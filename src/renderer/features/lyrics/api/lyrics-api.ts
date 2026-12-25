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
import { ECHO_SERVER_ID, resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

const lyricsIpc = isElectron() ? window.api.lyrics : null;

const MAX_PENDING_UPGRADES = 25;
const MAX_TRACKED_QUERIES = 30;
const SYNC_LEVEL_PRIORITY: Record<string, number> = {
    line: 1,
    syllable: 2,
    word: 3,
};
const pendingUpgradesByTrackKey = new Map<string, FullLyricsMetadata>();
const trackedQueriesByKey = new Map<string, TrackedLyricsQuery>();
let backgroundUpgradeUnsubscribe: (() => void) | null = null;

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

type TrackedLyricsQuery = {
    lyricsKey: ReturnType<typeof queryKeys.songs.lyrics>;
    song: QueueSong;
    trackKey?: string;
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
    const isWord = syncLevel === 'word' || syncLevel === 'syllable';
    const syncedLines = normalizeUiSyncedLines(
        alt.lyrics.lines.map((l) => ({
            ...l,
            isBackground: l.background,
            timeMs: l.startMs,
        })),
    );
    const lrcText =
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
        lyrics: syncedLines,
        name: base.song.name || '',
        offsetMs: base.offsetMs ?? null,
        rawLrc: lrcText,
        remote: alt.provider !== 'LocalFile',
        score: alt.score,
        source: alt.provider,
        synced: syncedLines.length > 0,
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
    if (overrideSelection && overrideData && isSyncedOrInstrumental(overrideData)) {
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
    if (remoteAuto?.source === 'LocalFile' && isSyncedOrInstrumental(remoteAuto)) {
        return {
            selected: remoteAuto,
            selectedSynced: Boolean(remoteAuto.synced || remoteAuto.syncedLyrics?.length),
        };
    }

    // 3. Server library embedded lyrics when preferLocalLyrics is enabled
    if (preferLocalLyrics && hasLocalLyrics(local)) {
        if (Array.isArray(local) && local.length > 0) {
            const item = local[Math.min(selectedStructuredIndex, local.length - 1)];
            if (isSyncedOrInstrumental(item)) {
                return { selected: item, selectedSynced: item.synced };
            }
        }

        if (
            local != null &&
            !Array.isArray(local) &&
            'lyrics' in local &&
            isSyncedOrInstrumental(local)
        ) {
            return { selected: local, selectedSynced: Array.isArray(local.lyrics) };
        }
    }

    // 4. Engine remoteAuto
    if (remoteAuto && isSyncedOrInstrumental(remoteAuto)) {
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
        if (isSynced && isSyncedOrInstrumental(item)) {
            return { selected: item, selectedSynced: isSynced };
        }
    }

    if (
        local != null &&
        !Array.isArray(local) &&
        'lyrics' in local &&
        isSyncedOrInstrumental(local)
    ) {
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

export function ensureBackgroundUpgradeListener(): void {
    if (backgroundUpgradeUnsubscribe || !lyricsIpc?.onBackgroundUpgradeV2) {
        return;
    }

    backgroundUpgradeUnsubscribe = lyricsIpc.onBackgroundUpgradeV2(({ payload, trackKey }) => {
        if (!trackKey || !payload) return;

        const preferLocalLyrics = useSettingsStore.getState().lyrics.preferLocalLyrics;
        let matchedAny = false;

        for (const entry of trackedQueriesByKey.values()) {
            if (!doesTrackKeyMatchEntry(trackKey, entry)) continue;
            matchedAny = true;
            entry.trackKey = trackKey;

            const upgraded = v2PayloadToMetadata(payload, entry.song);
            if (!upgraded) continue;

            const existing = queryClient.getQueryData<LyricsQueryResult>(entry.lyricsKey);
            if (!existing) {
                recordPendingLyricsUpgrade(trackKey, upgraded);
                continue;
            }

            queryClient.setQueryData<LyricsQueryResult>(entry.lyricsKey, (prev) => {
                if (!prev || prev.overrideSelection) return prev;
                if (prev.remoteAuto?.trackKey && prev.remoteAuto.trackKey !== trackKey) {
                    return prev;
                }
                const nextRemoteAuto = mergeUpgradedRemoteAuto(prev.remoteAuto, upgraded);
                if (!nextRemoteAuto) return prev;

                const { selected: nextSelected, selectedSynced: nextSynced } =
                    computeSelectedFromResult(
                        { ...prev, remoteAuto: nextRemoteAuto },
                        preferLocalLyrics,
                        prev.selectedStructuredIndex,
                    );

                return {
                    ...prev,
                    remoteAuto: nextRemoteAuto,
                    selected: nextSelected,
                    selectedSynced: nextSynced,
                };
            });
        }

        if (!matchedAny) {
            const fallbackSong = { artistName: '', artists: [], id: '', name: '' };
            const upgraded = v2PayloadToMetadata(payload, fallbackSong);
            if (upgraded) {
                recordPendingLyricsUpgrade(trackKey, upgraded);
            }
        }
    });
}

export async function fetchLocalLyrics(params: {
    serverId: string;
    signal?: AbortSignal;
    song: QueueSong;
}): Promise<FullLyricsMetadata | null | StructuredLyric[]> {
    const { serverId, signal, song } = params;

    if (isInstrumentalTitle(song.name, song.album)) {
        return null;
    }

    const server = getServerById(serverId);
    // Echo has no local embedded library lyrics; in Electron it runs through IPC lyrics-v2.
    // Treating its HTTP /api/lyrics proxy as local causes preferLocalLyrics to lock out upgrades.
    const isEchoDesktop = Boolean(
        lyricsIpc && (serverId === ECHO_SERVER_ID || server?.id === ECHO_SERVER_ID),
    );
    if (!isEchoDesktop && hasFeature(server, ServerFeature.LYRICS_MULTIPLE_STRUCTURED)) {
        const subsonicLyrics = await api.controller
            .getStructuredLyrics({
                apiClientProps: { serverId, signal },
                query: { songId: song.id },
            })
            .catch(() => null);

        const syncedSubsonic = subsonicLyrics?.filter(
            (item) => item.synced && Array.isArray(item.lyrics) && item.lyrics.length > 0,
        );
        if (syncedSubsonic?.length) {
            return syncedSubsonic;
        }
    } else if (!isEchoDesktop && hasFeature(server, ServerFeature.LYRICS_SINGLE_STRUCTURED)) {
        const jfLyrics = await api.controller
            .getLyrics({
                apiClientProps: { serverId, signal },
                query: { songId: song.id },
            })
            .catch(() => null);

        if (Array.isArray(jfLyrics) && jfLyrics.length > 0) {
            return {
                artist: song.artists?.[0]?.name,
                lyrics: jfLyrics,
                name: song.name,
                remote: false,
                source: server?.name ?? 'music server',
                synced: true,
            };
        }
    } else if (song.lyrics) {
        const parsed = formatLyrics(song.lyrics);
        if (Array.isArray(parsed) && parsed.length > 0) {
            return {
                artist: song.artists?.[0]?.name,
                lyrics: parsed,
                name: song.name,
                remote: false,
                source: server?.name ?? 'music server',
                synced: true,
            };
        }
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
        const formatted = formatLyrics(result.lyrics);
        if (!Array.isArray(formatted) || formatted.length === 0) {
            return null;
        }
        return {
            ...result,
            lyrics: formatted,
            remote: true,
            synced: true,
        };
    }
    return null;
}

export async function fetchRemoteLyricsAuto(
    song: QueueSong,
    opts?: {
        bypassCache?: boolean;
        onTrackKeyResolved?: (trackKey: string) => void;
        signal?: AbortSignal;
    },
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

    if (remoteLyricsResult?.trackKey) {
        opts?.onTrackKeyResolved?.(remoteLyricsResult.trackKey);
    }

    const parsed = v2PayloadToMetadata(remoteLyricsResult, song);
    const pending = consumePendingLyricsUpgrade(parsed?.trackKey ?? remoteLyricsResult?.trackKey);
    if (pending) {
        const pendingWithSong = withSongIdentity(pending, song);
        return parsed
            ? (mergeUpgradedRemoteAuto(parsed, pendingWithSong) ?? parsed)
            : pendingWithSong;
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
        const formatted = formatLyrics(result.lyrics);
        if (!Array.isArray(formatted) || formatted.length === 0) {
            return null;
        }
        return {
            ...result,
            lyrics: formatted,
            remote: true,
            synced: true,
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
    if (Array.isArray(local)) {
        return local.some(
            (item) => item.synced && Array.isArray(item.lyrics) && item.lyrics.length > 0,
        );
    }
    return Boolean(
        local && 'lyrics' in local && Array.isArray(local.lyrics) && local.lyrics.length > 0,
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

export function isInstrumentalTitle(title?: null | string, album?: null | string): boolean {
    return Boolean(
        (title && /instrument|\bbgm\b|\bbackground\s+score\b|\boriginal\s+score\b/i.test(title)) ||
        (album && /\b(?:original\s+(?:background\s+)?score|background\s+score)\b/i.test(album)),
    );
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
    ensureBackgroundUpgradeListener();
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
            syncLevel: undefined,
            trackKey: payload.trackKey,
            wordSynced: false,
        };
    }

    const parsedLrc =
        !payload.synced && typeof payload.lyrics === 'string'
            ? parseLrcToSynchronizedLyrics(payload.lyrics)
            : [];
    const syncedLines: SynchronizedLyricLine[] =
        payload.synced && Array.isArray(payload.syncedLyrics) && payload.syncedLyrics.length > 0
            ? normalizeUiSyncedLines(payload.syncedLyrics)
            : Array.isArray(parsedLrc) && parsedLrc.length > 0
              ? normalizeUiSyncedLines(parsedLrc)
              : [];

    if (syncedLines.length === 0) {
        return null;
    }

    const rawText =
        payload.rawLrc ||
        (typeof payload.lyrics === 'string' ? payload.lyrics : '') ||
        syncedLines.map((l) => `${formatTimeMs(l.startMs)}${l.text}`).join('\n');

    return {
        alternates: payload.alternates,
        artist: song.artistName || song.artists?.map((a) => a.name).join(', ') || '',
        attempts: payload.attempts ?? {},
        id: song.id?.toString() || payload.trackKey || 'v2',
        isInstrumental: false,
        lyrics: syncedLines,
        name: song.name || '',
        offsetMs: typeof payload.offsetMs === 'number' ? payload.offsetMs : null,
        rawLrc: rawText,
        remote: payload.provider !== 'LocalFile',
        score: payload.score ?? null,
        source: payload.provider || 'none',
        synced: true,
        syncedLyrics: syncedLines,
        syncLevel: payload.syncLevel ?? (payload.wordSynced ? 'word' : 'line'),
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

function isSyncedOrInstrumental(meta: FullLyricsMetadata | StructuredLyric): boolean {
    if ('isInstrumental' in meta && meta.isInstrumental) return true;
    if (Array.isArray(meta.lyrics) && meta.lyrics.length > 0) return true;
    if (
        'syncedLyrics' in meta &&
        Array.isArray(meta.syncedLyrics) &&
        meta.syncedLyrics.length > 0
    ) {
        return true;
    }
    return false;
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

                ensureBackgroundUpgradeListener();
                registerTrackedLyricsQuery(lyricsKey, song);
                let resolvedTrackKey: string | undefined;
                const onTrackKeyResolved = (tk: string) => {
                    resolvedTrackKey = tk;
                    registerTrackedLyricsQuery(lyricsKey, song, tk);
                };

                const prev = queryClient.getQueryData<LyricsQueryResult>(lyricsKey);
                const instrumentalTitle = isInstrumentalTitle(song.name, song.album);
                const overrideSelection = instrumentalTitle
                    ? null
                    : (prev?.overrideSelection ?? null);
                const suppressRemoteAuto = instrumentalTitle
                    ? false
                    : (prev?.suppressRemoteAuto ?? false);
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
                            ? fetchRemoteLyricsAuto(song, { onTrackKeyResolved, signal })
                            : null;
                        [remoteAuto, overrideData] = await Promise.all([
                            remoteAutoPromise,
                            overrideDataPromise,
                        ]);
                    }
                } else {
                    const remoteAutoPromise = canFetchRemote
                        ? fetchRemoteLyricsAuto(song, { onTrackKeyResolved, signal })
                        : null;
                    [local, remoteAuto, overrideData] = await Promise.all([
                        localPromise,
                        remoteAutoPromise,
                        overrideDataPromise,
                    ]);
                }

                // Drain any upgrade that arrived while local/override promises were settling
                const trackedKey = trackedQueriesByKey.get(JSON.stringify(lyricsKey))?.trackKey;
                const latePending = consumePendingLyricsUpgrade(
                    remoteAuto?.trackKey ?? resolvedTrackKey ?? trackedKey,
                );
                if (latePending) {
                    const pendingWithSong = withSongIdentity(latePending, song);
                    remoteAuto = remoteAuto
                        ? (mergeUpgradedRemoteAuto(remoteAuto, pendingWithSong) ?? remoteAuto)
                        : pendingWithSong;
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
            staleTime: (query) => {
                const selected = query.state.data?.selected;
                if (!selected) return 15_000;
                if (
                    isInstrumentalTitle(song?.name, song?.album) &&
                    !('isInstrumental' in selected && selected.isInstrumental)
                ) {
                    return 0;
                }
                return Infinity;
            },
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

function doesTrackKeyMatchEntry(trackKey: string, entry: TrackedLyricsQuery): boolean {
    if (!trackKey) return false;
    if (entry.trackKey && entry.trackKey === trackKey) {
        return true;
    }
    const cachedTrackKey = queryClient.getQueryData<LyricsQueryResult>(entry.lyricsKey)?.remoteAuto
        ?.trackKey;
    if (cachedTrackKey && cachedTrackKey === trackKey) {
        return true;
    }
    const rawSong = entry.song as QueueSong & {
        isrc?: string;
        shareLink?: string;
        videoId?: string;
    };
    const cleanIsrc = rawSong.isrc
        ?.trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
    if (cleanIsrc && cleanIsrc.length >= 10 && trackKey === `isrc:${cleanIsrc}`) {
        return true;
    }
    const cleanId = entry.song.id?.toString().trim();
    if (cleanId && trackKey === `id:${cleanId}`) {
        return true;
    }
    const videoId = resolveSongVideoId(rawSong);
    if (videoId && trackKey === `yt:${videoId}`) {
        return true;
    }
    return false;
}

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

function registerTrackedLyricsQuery(
    lyricsKey: ReturnType<typeof queryKeys.songs.lyrics>,
    song: QueueSong,
    trackKey?: string,
): void {
    const mapKey = JSON.stringify(lyricsKey);
    const existing = trackedQueriesByKey.get(mapKey);
    if (existing) {
        trackedQueriesByKey.delete(mapKey);
    }
    trackedQueriesByKey.set(mapKey, {
        lyricsKey,
        song,
        trackKey: trackKey ?? existing?.trackKey,
    });
    while (trackedQueriesByKey.size > MAX_TRACKED_QUERIES) {
        const oldestKey = trackedQueriesByKey.keys().next().value;
        if (!oldestKey) break;
        trackedQueriesByKey.delete(oldestKey);
    }
}

function withSongIdentity(meta: FullLyricsMetadata, song: QueueSong): FullLyricsMetadata {
    const artist =
        meta.artist || song.artistName || song.artists?.map((a) => a.name).join(', ') || '';
    const name = meta.name || song.name || '';
    const id = meta.id && meta.id !== 'v2' ? meta.id : song.id?.toString() || meta.trackKey || 'v2';
    if (artist === meta.artist && name === meta.name && id === meta.id) {
        return meta;
    }
    return { ...meta, artist, id, name };
}
