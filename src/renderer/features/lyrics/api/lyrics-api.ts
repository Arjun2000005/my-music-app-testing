import { queryOptions } from '@tanstack/react-query';
import isElectron from 'is-electron';

import { api } from '/@/renderer/api';
import { queryKeys } from '/@/renderer/api/query-keys';
import {
    getDefaultStructuredIndex,
    parseLrcToSynchronizedLyrics,
} from '/@/renderer/features/lyrics/api/lyrics-utils';
import { queryClient, QueryHookArgs } from '/@/renderer/lib/react-query';
import { getServerById, useSettingsStore } from '/@/renderer/store';
import { hasFeature } from '/@/shared/api/utils';
import {
    FullLyricsMetadata,
    InternetProviderLyricSearchResponse,
    LyricGetQuery,
    LyricsAlternateMetadata,
    LyricSearchQuery,
    LyricSource,
    LyricsOverride,
    LyricsQuery,
    LyricsResponse,
    QueueSong,
    Song,
    StructuredLyric,
    SynchronizedLyricLine,
} from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';
import { resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

const lyricsIpc = isElectron() ? window.api.lyrics : null;

const MAX_PENDING_UPGRADES = 25;
const SYNC_LEVEL_PRIORITY: Record<string, number> = {
    line: 1,
    plain: 0,
    syllable: 2,
    word: 3,
};
const pendingUpgradesByTrackKey = new Map<string, FullLyricsMetadata>();

export type LyricsQueryResult = {
    local: FullLyricsMetadata | null | StructuredLyric[];
    overrideData: FullLyricsMetadata | null;
    overrideSelection: LyricsOverride | null;
    remoteAuto: FullLyricsMetadata | null;
    selected: FullLyricsMetadata | null | StructuredLyric;
    selectedOffsetMs: null | number;
    selectedStructuredIndex: number;
    selectedSynced: boolean;
    suppressRemoteAuto: boolean;
};

export function alternateToMetadata(
    alt: LyricsAlternateMetadata,
    base: {
        attempts?: Record<string, string>;
        offsetMs?: null | number;
        song: QueueSong | Song;
        trackKey?: string;
    },
): FullLyricsMetadata {
    const syncLevel = alt.lyrics.syncLevel;
    const isSynced = syncLevel !== 'plain';
    const isWord = syncLevel === 'word' || syncLevel === 'syllable';
    const syncedLines = isSynced
        ? normalizeUiSyncedLines(
              alt.lyrics.lines.map((l) => ({
                  ...l,
                  isBackground: l.background,
                  timeMs: l.startMs,
              })),
          )
        : undefined;
    const plain =
        alt.lyrics.plainText ||
        alt.lyrics.lines
            .filter((l) => !l.isGap)
            .map((l) => l.text)
            .join('\n');

    return {
        artist: base.song.artistName || base.song.artists?.map((a) => a.name).join(', ') || '',
        attempts: base.attempts ?? {},
        id: base.song.id?.toString() || base.trackKey || 'v2',
        isInstrumental: alt.lyrics.isInstrumental,
        lyrics: syncedLines && syncedLines.length > 0 ? syncedLines : plain,
        name: base.song.name || '',
        offsetMs: base.offsetMs ?? null,
        rawLrc: plain,
        remote: alt.provider !== 'LocalFile',
        score: alt.score,
        source: alt.provider,
        synced: Boolean(syncedLines && syncedLines.length > 0),
        syncedLyrics: syncedLines,
        syncLevel,
        trackKey: base.trackKey,
        wordSynced: isWord,
    };
}

export function computeSelectedFromResult(
    result: Pick<
        LyricsQueryResult,
        'local' | 'overrideData' | 'overrideSelection' | 'remoteAuto' | 'selectedOffsetMs'
    >,
    preferLocalLyrics: boolean,
    selectedStructuredIndex: number,
): { selected: FullLyricsMetadata | null | StructuredLyric; selectedSynced: boolean } {
    const { local, overrideData, overrideSelection, remoteAuto, selectedOffsetMs } = result;

    // 1. User manually searched and picked an explicit override / provider
    if (overrideSelection && overrideData) {
        const syncedOverride =
            Boolean(overrideData.synced) ||
            Array.isArray(overrideData.lyrics) ||
            Boolean(overrideData.syncedLyrics?.length);
        const overrideLyrics: FullLyricsMetadata = {
            ...overrideData,
            artist: overrideData.artist || overrideSelection.artist,
            name: overrideData.name || overrideSelection.name,
            offsetMs: selectedOffsetMs ?? overrideData.offsetMs ?? null,
            remote: overrideSelection.remote ?? overrideData.remote,
            source: overrideData.source || overrideSelection.source,
        };

        return {
            selected: overrideLyrics,
            selectedSynced: syncedOverride,
        };
    }

    // 2. LocalFile top-priority remoteAuto always wins over server tags
    if (remoteAuto?.source === 'LocalFile') {
        return {
            selected: remoteAuto,
            selectedSynced: Boolean(remoteAuto.synced || remoteAuto.syncedLyrics?.length),
        };
    }

    // 3. Server library embedded lyrics when preferLocalLyrics is enabled
    if (preferLocalLyrics && hasLocalLyrics(local)) {
        if (Array.isArray(local) && local.length > 0) {
            const item = local[Math.min(selectedStructuredIndex, local.length - 1)];
            return { selected: item, selectedSynced: item.synced };
        }

        if (local != null && !Array.isArray(local) && 'lyrics' in local && local.lyrics) {
            return { selected: local, selectedSynced: Array.isArray(local.lyrics) };
        }
    }

    // 4. Engine remoteAuto
    if (remoteAuto) {
        return {
            selected: remoteAuto,
            selectedSynced: Boolean(
                remoteAuto.synced ||
                Array.isArray(remoteAuto.lyrics) ||
                remoteAuto.syncedLyrics?.length,
            ),
        };
    }

    // 5. Fallback local server library lyrics
    if (Array.isArray(local) && local.length > 0) {
        const item = local[Math.min(selectedStructuredIndex, local.length - 1)];
        const isSynced =
            item.synced ||
            (Array.isArray(item.lyrics) && item.lyrics.length > 0 && 'startMs' in item.lyrics[0]);
        return { selected: item, selectedSynced: isSynced };
    }

    if (local != null && !Array.isArray(local) && 'lyrics' in local && local.lyrics) {
        return {
            selected: local,
            selectedSynced: Boolean(local.synced || Array.isArray(local.lyrics)),
        };
    }

    return { selected: null, selectedSynced: false };
}

export function consumePendingLyricsUpgrade(trackKey?: string): FullLyricsMetadata | null {
    if (!trackKey) return null;
    const found = pendingUpgradesByTrackKey.get(trackKey) ?? null;
    if (found) {
        pendingUpgradesByTrackKey.delete(trackKey);
    }
    return found;
}

export async function fetchLocalLyrics(params: {
    serverId: string;
    signal?: AbortSignal;
    song: QueueSong;
}): Promise<FullLyricsMetadata | null | StructuredLyric[]> {
    const { serverId, signal, song } = params;

    const server = getServerById(serverId);
    if (hasFeature(server, ServerFeature.LYRICS_MULTIPLE_STRUCTURED)) {
        const subsonicLyrics = await api.controller
            .getStructuredLyrics({
                apiClientProps: { serverId, signal },
                query: { songId: song.id },
            })
            .catch(() => null);

        if (subsonicLyrics?.length) {
            return subsonicLyrics;
        }
    } else if (hasFeature(server, ServerFeature.LYRICS_SINGLE_STRUCTURED)) {
        const jfLyrics = await api.controller
            .getLyrics({
                apiClientProps: { serverId, signal },
                query: { songId: song.id },
            })
            .catch(() => null);

        if (jfLyrics) {
            return {
                artist: song.artists?.[0]?.name,
                lyrics: jfLyrics,
                name: song.name,
                remote: false,
                source: server?.name ?? 'music server',
            };
        }
    } else if (song.lyrics) {
        return {
            artist: song.artists?.[0]?.name,
            lyrics: formatLyrics(song.lyrics),
            name: song.name,
            remote: false,
            source: server?.name ?? 'music server',
        };
    }
    return null;
}

export async function fetchLyricsFromSource(
    song: QueueSong | Song,
    source: LyricSource,
): Promise<FullLyricsMetadata | null> {
    if (!lyricsIpc) return null;
    const query = songToV2Query(song);

    if (lyricsIpc.getByProviderV2) {
        const res = await lyricsIpc.getByProviderV2({
            artist: query.artist,
            durationSec: query.durationSec,
            filePath: query.filePath,
            id: query.id,
            isrc: query.isrc,
            providerName: source,
            saveAsPreference: true,
            title: query.title,
            videoId: query.videoId,
        });
        if (res) {
            return v2PayloadToMetadata(res, song);
        }
    }

    const remoteSongId = JSON.stringify({
        album: query.album,
        albumArtist: query.albumArtist,
        artist: query.artist,
        duration: query.durationSec ? Math.round(query.durationSec) : undefined,
        id: query.id,
        isrc: query.isrc,
        title: query.title,
        videoId: query.videoId,
    });

    const result = await lyricsIpc.getRemoteLyricsByRemoteId({
        remoteSongId,
        remoteSource: source,
        song,
    } as any);
    if (result) {
        return {
            ...result,
            lyrics: formatLyrics(result.lyrics),
            remote: true,
        };
    }
    return null;
}

export async function fetchRemoteLyricsAuto(
    song: QueueSong,
    opts?: { bypassCache?: boolean; signal?: AbortSignal },
): Promise<FullLyricsMetadata | null> {
    const { fetch } = useSettingsStore.getState().lyrics;
    if (!fetch || !lyricsIpc) return null;

    const query = {
        ...songToV2Query(song),
        bypassCache: opts?.bypassCache,
    };

    const remoteLyricsResult = await lyricsIpc.getLyricsV2(query);

    if (opts?.signal?.aborted) {
        return null;
    }

    const parsed = v2PayloadToMetadata(remoteLyricsResult, song);
    const pending = consumePendingLyricsUpgrade(parsed?.trackKey ?? remoteLyricsResult?.trackKey);
    if (pending) {
        return parsed ? (mergeUpgradedRemoteAuto(parsed, pending) ?? parsed) : pending;
    }
    return parsed;
}

export async function fetchRemoteLyricsById(params: {
    preview?: boolean;
    remoteSongId: string;
    remoteSource: LyricSource;
    song?: QueueSong | Song;
}): Promise<FullLyricsMetadata | null> {
    if (!lyricsIpc) return null;

    const artistName =
        params.song?.artistName ||
        params.song?.artists?.map((a) => a.name).join(', ') ||
        (params.song as { artist?: string })?.artist ||
        '';
    const albumName =
        (typeof params.song?.album === 'string'
            ? params.song.album
            : (params.song as { albumName?: string })?.albumName) || undefined;
    const albumArtist = params.song?.albumArtistName || undefined;
    const songName = params.song?.name || '';
    const duration = params.song?.duration
        ? Math.round(
              params.song.duration > 10_000 ? params.song.duration / 1000 : params.song.duration,
          )
        : undefined;

    const videoId = resolveSongVideoId(params.song as Song & { shareLink?: string });

    const idToSend =
        params.remoteSongId && !params.remoteSongId.startsWith('{')
            ? JSON.stringify({
                  album: albumName,
                  albumArtist,
                  artist: artistName,
                  duration,
                  id: params.remoteSongId,
                  title: songName,
                  videoId,
              })
            : params.remoteSongId;

    const result = await lyricsIpc.getRemoteLyricsByRemoteId({
        ...params,
        preview: params.preview,
        remoteSongId: idToSend,
    } as any);

    if (result) {
        if (
            (result as any).syncedLyrics?.length ||
            (result as any).synced ||
            (result as any).isInstrumental
        ) {
            return v2PayloadToMetadata(result, {
                artistName,
                artists: params.song?.artists ?? [],
                id: params.song?.id ?? params.remoteSongId,
                name: result.name || songName,
            });
        }
        return {
            ...result,
            lyrics: formatLyrics(result.lyrics),
            remote: true,
        };
    }
    return null;
}

export function getDisplayOffset(
    selected: FullLyricsMetadata | null | StructuredLyric,
    storedOffsetMs: null | number,
    selectedStructuredIndex: number,
    local: FullLyricsMetadata | null | StructuredLyric[],
    defaultOffsetMs = 0,
): number {
    if (storedOffsetMs != null) {
        return storedOffsetMs;
    }

    if (selected && 'offsetMs' in selected && selected.offsetMs != null) {
        return selected.offsetMs;
    }

    if (Array.isArray(local) && local.length > 0) {
        const item = local[Math.min(selectedStructuredIndex, local.length - 1)];
        if (item.offsetMs != null) {
            return item.offsetMs;
        }
    }

    return defaultOffsetMs;
}

export function hasLocalLyrics(local: FullLyricsMetadata | null | StructuredLyric[]): boolean {
    return (
        (Array.isArray(local) && local.length > 0) ||
        (local != null && !Array.isArray(local) && 'lyrics' in local && Boolean(local.lyrics))
    );
}

export function isBetterLyricsMetadata(
    next: FullLyricsMetadata,
    current: FullLyricsMetadata | null | undefined,
): boolean {
    if (!current) return true;
    if (current.source === 'LocalFile' && next.source !== 'LocalFile') return false;
    if (next.source === 'LocalFile' && current.source !== 'LocalFile') return true;

    const syncDiff = syncPriority(next) - syncPriority(current);
    if (syncDiff !== 0) return syncDiff > 0;

    const nextScore = next.score?.total ?? 0;
    const currentScore = current.score?.total ?? 0;
    if (Math.abs(nextScore - currentScore) > 0.01) {
        return nextScore > currentScore;
    }

    return false;
}

export function mergeUpgradedRemoteAuto(
    current: FullLyricsMetadata | null | undefined,
    upgraded: FullLyricsMetadata,
): FullLyricsMetadata | null {
    if (!current) return upgraded;
    if (isBetterLyricsMetadata(upgraded, current)) {
        return upgraded;
    }

    const currAlts = current.alternates?.length ?? 0;
    const nextAlts = upgraded.alternates?.length ?? 0;
    if (
        nextAlts > currAlts ||
        (upgraded.attempts &&
            Object.keys(upgraded.attempts).length > Object.keys(current.attempts ?? {}).length)
    ) {
        return {
            ...current,
            alternates: nextAlts > currAlts ? upgraded.alternates : current.alternates,
            attempts: upgraded.attempts ?? current.attempts,
        };
    }

    return null;
}

export function prefetchQueueLyrics(nextSongs: QueueSong[]): void {
    if (!lyricsIpc?.prefetchLyricsV2 || !nextSongs.length) return;
    if (!useSettingsStore.getState().lyrics.fetch) return;
    const queries = nextSongs.slice(0, 2).map((s) => songToV2Query(s));
    void lyricsIpc.prefetchLyricsV2(queries);
}

export function recordPendingLyricsUpgrade(trackKey: string, metadata: FullLyricsMetadata): void {
    if (!trackKey) return;
    const existing = pendingUpgradesByTrackKey.get(trackKey);
    const merged = mergeUpgradedRemoteAuto(existing, metadata);
    if (!merged) return;

    pendingUpgradesByTrackKey.delete(trackKey);
    pendingUpgradesByTrackKey.set(trackKey, merged);
    while (pendingUpgradesByTrackKey.size > MAX_PENDING_UPGRADES) {
        const oldestKey = pendingUpgradesByTrackKey.keys().next().value;
        if (!oldestKey) break;
        pendingUpgradesByTrackKey.delete(oldestKey);
    }
}

export function songToV2Query(song: QueueSong | Song) {
    const rawSong = song as QueueSong & {
        albumName?: string;
        artist?: string;
        file_path?: string;
        filePath?: string;
        isrc?: string;
        path?: null | string;
        videoId?: string;
    };

    const artist =
        song.artistName || song.artists?.map((a) => a.name).join(', ') || rawSong.artist || '';
    const album =
        (typeof song.album === 'string'
            ? song.album
            : (rawSong.album as { name?: string })?.name) ||
        rawSong.albumName ||
        undefined;
    const rawDur = song.duration;
    const durationSec = rawDur ? (rawDur > 10_000 ? rawDur / 1000 : rawDur) : undefined;

    return {
        album,
        albumArtist: song.albumArtistName || undefined,
        artist,
        artists: song.artists?.length ? song.artists.map((a) => a.name) : artist ? [artist] : [],
        durationMs: rawDur
            ? rawDur > 10_000
                ? Math.round(rawDur)
                : Math.round(rawDur * 1000)
            : undefined,
        durationSec,
        filePath: rawSong.filePath || rawSong.file_path || rawSong.path || undefined,
        id: song.id?.toString(),
        isrc: rawSong.isrc || undefined,
        title: song.name || '',
        videoId: resolveSongVideoId(rawSong),
    };
}

export function v2PayloadToMetadata(
    payload: any,
    song: Pick<QueueSong, 'artistName' | 'artists' | 'id' | 'name'>,
): FullLyricsMetadata | null {
    if (!payload) return null;

    if (payload.isInstrumental || payload.kind === 'instrumental') {
        return {
            alternates: payload.alternates,
            artist: song.artistName || song.artists?.map((a) => a.name).join(', ') || '',
            attempts: payload.attempts ?? {},
            id: song.id?.toString() || payload.trackKey || 'v2',
            isInstrumental: true,
            lyrics: '',
            name: song.name || '',
            offsetMs: typeof payload.offsetMs === 'number' ? payload.offsetMs : null,
            remote: true,
            score: payload.score ?? null,
            source: payload.provider || 'none',
            synced: false,
            syncLevel: payload.syncLevel ?? 'plain',
            trackKey: payload.trackKey,
            wordSynced: false,
        };
    }

    if (!payload.lyrics && !payload.syncedLyrics?.length && !payload.plainLyrics) {
        return null;
    }

    const syncedLines =
        payload.synced && Array.isArray(payload.syncedLyrics) && payload.syncedLyrics.length > 0
            ? normalizeUiSyncedLines(payload.syncedLyrics)
            : undefined;

    const rawText =
        payload.rawLrc ||
        payload.lyrics ||
        payload.plainLyrics ||
        (syncedLines
            ? syncedLines.map((l) => `${formatTimeMs(l.startMs)}${l.text}`).join('\n')
            : '');

    const returnLyrics: LyricsResponse =
        payload.synced && syncedLines && syncedLines.length > 0 ? syncedLines : rawText;

    return {
        alternates: payload.alternates,
        artist: song.artistName || song.artists?.map((a) => a.name).join(', ') || '',
        attempts: payload.attempts ?? {},
        id: song.id?.toString() || payload.trackKey || 'v2',
        isInstrumental: false,
        lyrics: returnLyrics,
        name: song.name || '',
        offsetMs: typeof payload.offsetMs === 'number' ? payload.offsetMs : null,
        rawLrc: rawText,
        remote: payload.provider !== 'LocalFile',
        score: payload.score ?? null,
        source: payload.provider || 'none',
        synced: Boolean(payload.synced && syncedLines && syncedLines.length > 0),
        syncedLyrics: syncedLines,
        syncLevel:
            payload.syncLevel ?? (payload.wordSynced ? 'word' : payload.synced ? 'line' : 'plain'),
        trackKey: payload.trackKey,
        wordSynced: Boolean(payload.wordSynced),
    };
}

function formatTimeMs(timeMs: number): string {
    const totalSec = Math.floor(timeMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const ms = Math.floor((timeMs % 1000) / 10);
    return `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}]`;
}

function normalizeUiSyncedLines(rawLines: any[]): SynchronizedLyricLine[] {
    return rawLines
        .filter(
            (l) =>
                !l.isGap && typeof (l.text ?? l.lyrics) === 'string' && (l.text ?? l.lyrics).trim(),
        )
        .map((l, idx) => {
            const startMs = l.startMs ?? l.timeMs ?? 0;
            const cueLines =
                l.cueLines ??
                (Array.isArray(l.words) && l.words.length > 0
                    ? [
                          {
                              agentId: l.agent,
                              endMs: l.endMs ?? l.words[l.words.length - 1]?.endMs ?? startMs + 300,
                              index: idx,
                              startMs,
                              value: l.text ?? l.lyrics ?? '',
                              words: l.words.map((w: any) => ({
                                  endMs: w.endMs ?? (w.startMs ?? w.timeMs ?? startMs) + 300,
                                  startMs: w.startMs ?? w.timeMs ?? startMs,
                                  text: w.text ?? w.word ?? '',
                              })),
                          },
                      ]
                    : undefined);

            return {
                ...l,
                cueLines,
                startMs,
                text: l.text ?? l.lyrics ?? '',
            };
        });
}

function syncPriority(meta: FullLyricsMetadata): number {
    if (meta.syncLevel && meta.syncLevel in SYNC_LEVEL_PRIORITY) {
        return SYNC_LEVEL_PRIORITY[meta.syncLevel];
    }
    if (meta.wordSynced) return 3;
    if (meta.synced) return 1;
    return 0;
}

const emptyResult = (): LyricsQueryResult => ({
    local: null,
    overrideData: null,
    overrideSelection: null,
    remoteAuto: null,
    selected: null,
    selectedOffsetMs: null,
    selectedStructuredIndex: 0,
    selectedSynced: false,
    suppressRemoteAuto: false,
});

export const lyricsQueries = {
    search: (args: Omit<QueryHookArgs<LyricSearchQuery>, 'serverId'>) => {
        return queryOptions({
            gcTime: 1000 * 60 * 1,
            queryFn: () => {
                if (lyricsIpc) {
                    return lyricsIpc.searchRemoteLyrics(args.query);
                }
                return {} as Record<LyricSource, InternetProviderLyricSearchResponse[]>;
            },
            queryKey: queryKeys.songs.lyricsSearch(args.query),
            staleTime: 1000 * 60 * 1,
            ...args.options,
        });
    },
    songLyrics: (args: QueryHookArgs<LyricsQuery>, song: QueueSong | undefined) => {
        const lyricsKey = queryKeys.songs.lyrics(args.serverId, args.query);
        return queryOptions({
            gcTime: Infinity,
            queryFn: async ({ signal }): Promise<LyricsQueryResult> => {
                if (!song) return emptyResult();

                const prev = queryClient.getQueryData<LyricsQueryResult>(lyricsKey);
                const overrideSelection = prev?.overrideSelection ?? null;
                const suppressRemoteAuto = prev?.suppressRemoteAuto ?? false;
                let selectedOffsetMs = prev?.selectedOffsetMs ?? null;
                const preferLocalLyrics = useSettingsStore.getState().lyrics.preferLocalLyrics;

                const canFetchRemote =
                    !suppressRemoteAuto && useSettingsStore.getState().lyrics.fetch;

                const overrideDataPromise = overrideSelection
                    ? fetchRemoteLyricsById({
                          preview: false,
                          remoteSongId: overrideSelection.id,
                          remoteSource: overrideSelection.source as LyricSource,
                          song,
                      })
                    : null;

                const localPromise = fetchLocalLyrics({ serverId: args.serverId, signal, song });

                let local: FullLyricsMetadata | null | StructuredLyric[];
                let remoteAuto: FullLyricsMetadata | null;
                let overrideData: FullLyricsMetadata | null;

                if (preferLocalLyrics) {
                    local = await localPromise;

                    if (hasLocalLyrics(local)) {
                        overrideData = overrideDataPromise ? await overrideDataPromise : null;
                        remoteAuto = null;
                    } else {
                        const remoteAutoPromise = canFetchRemote
                            ? fetchRemoteLyricsAuto(song, { signal })
                            : null;
                        [remoteAuto, overrideData] = await Promise.all([
                            remoteAutoPromise,
                            overrideDataPromise,
                        ]);
                    }
                } else {
                    const remoteAutoPromise = canFetchRemote
                        ? fetchRemoteLyricsAuto(song, { signal })
                        : null;
                    [local, remoteAuto, overrideData] = await Promise.all([
                        localPromise,
                        remoteAutoPromise,
                        overrideDataPromise,
                    ]);
                }

                // Drain any upgrade that arrived while local/override promises were settling
                const latePending = consumePendingLyricsUpgrade(remoteAuto?.trackKey);
                if (latePending) {
                    remoteAuto = remoteAuto
                        ? (mergeUpgradedRemoteAuto(remoteAuto, latePending) ?? remoteAuto)
                        : latePending;
                }

                if (selectedOffsetMs == null && remoteAuto?.offsetMs != null) {
                    selectedOffsetMs = remoteAuto.offsetMs;
                }

                const selectedStructuredIndex =
                    prev?.selectedStructuredIndex ??
                    (Array.isArray(local) && local.length > 0
                        ? getDefaultStructuredIndex(local)
                        : 0);

                const partial: Pick<
                    LyricsQueryResult,
                    | 'local'
                    | 'overrideData'
                    | 'overrideSelection'
                    | 'remoteAuto'
                    | 'selectedOffsetMs'
                > = {
                    local,
                    overrideData,
                    overrideSelection,
                    remoteAuto,
                    selectedOffsetMs,
                };
                const { selected, selectedSynced } = computeSelectedFromResult(
                    partial,
                    preferLocalLyrics,
                    selectedStructuredIndex,
                );

                return {
                    ...emptyResult(),
                    ...partial,
                    selected,
                    selectedOffsetMs,
                    selectedStructuredIndex,
                    selectedSynced,
                    suppressRemoteAuto,
                };
            },
            queryKey: lyricsKey,
            staleTime: Infinity,
            ...args.options,
        });
    },
    songLyricsByRemoteId: (args: QueryHookArgs<Partial<LyricGetQuery>>) => {
        return queryOptions({
            gcTime: Infinity,
            queryFn: async () => {
                const q = args.query;
                if (!q?.remoteSongId || !q?.remoteSource) return null;
                return fetchRemoteLyricsById({
                    preview: true,
                    remoteSongId: q.remoteSongId,
                    remoteSource: q.remoteSource as LyricSource,
                    song: q.song,
                });
            },
            queryKey: queryKeys.songs.lyricsByRemoteId(args.query),
            staleTime: Infinity,
            ...args.options,
        });
    },
};

function formatLyrics(lyrics: LyricsResponse | string): LyricsResponse {
    if (Array.isArray(lyrics)) {
        return lyrics;
    }

    if (typeof lyrics === 'string') {
        const synced = parseLrcToSynchronizedLyrics(lyrics);
        if (synced.length > 0) {
            return synced;
        }
    }

    return lyrics;
}
