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

/**
 * Format milliseconds to LRC timestamp (e.g., 123456 -> 02:03.45)
 */
function formatTimeMs(timeMs: number): string {
    const totalSec = Math.floor(timeMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const ms = Math.floor((timeMs % 1000) / 10);
    return `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}]`;
}
import {
    FullLyricsMetadata,
    InternetProviderLyricSearchResponse,
    LyricGetQuery,
    LyricSearchQuery,
    LyricsOverride,
    LyricsQuery,
    QueueSong,
    Song,
    StructuredLyric,
} from '/@/shared/types/domain-types';
import { LyricSource } from '/@/shared/types/domain-types';
import { LyricsResponse } from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';

const lyricsIpc = isElectron() ? window.api.lyrics : null;

export type LyricsQueryResult = {
    local: FullLyricsMetadata | null | StructuredLyric[];
    overrideData: LyricsResponse | null;
    overrideSelection: LyricsOverride | null;
    remoteAuto: FullLyricsMetadata | null;
    selected: FullLyricsMetadata | null | StructuredLyric;
    selectedOffsetMs: null | number;
    selectedStructuredIndex: number;
    selectedSynced: boolean;
    suppressRemoteAuto: boolean;
};

export const formatLyrics = parseLrcToSynchronizedLyrics;
export const formatLyricsForDisplay = parseLrcToSynchronizedLyrics;

export function computeSelectedFromResult(
    result: Pick<
        LyricsQueryResult,
        'local' | 'overrideData' | 'overrideSelection' | 'remoteAuto' | 'selectedOffsetMs'
    >,
    preferLocalLyrics: boolean,
    selectedStructuredIndex: number,
): {
    selected: FullLyricsMetadata | null | StructuredLyric;
    selectedSynced: boolean;
} {
    const { local, overrideData, overrideSelection, remoteAuto, selectedOffsetMs } = result;

    // Override takes precedence over local and remote lyrics in all scenarios if available
    if (overrideSelection && overrideData) {
        const overrideLyrics: FullLyricsMetadata = {
            artist: overrideSelection.artist,
            attempts: (overrideData as any)?.attempts ?? {},
            lyrics: overrideData,
            name: overrideSelection.name,
            offsetMs: selectedOffsetMs,
            remote: overrideSelection.remote ?? true,
            source: overrideSelection.source,
        };
        return {
            selected: overrideLyrics,
            selectedSynced: Array.isArray(overrideData),
        };
    }

    // If setting is set to prefer local lyrics, return the local lyrics if available
    if (preferLocalLyrics && hasLocalLyrics(local)) {
        if (Array.isArray(local) && local.length > 0) {
            const item = local[Math.min(selectedStructuredIndex, local.length - 1)];
            return { selected: item, selectedSynced: item.synced };
        }

        if (local != null && !Array.isArray(local) && 'lyrics' in local && local.lyrics) {
            return { selected: local, selectedSynced: Array.isArray(local.lyrics) };
        }
    }

    // If remote lyrics are automatically fetched and available, return the remote auto lyrics
    if (remoteAuto) {
        return {
            selected: remoteAuto,
            selectedSynced: remoteAuto.synced || !!remoteAuto.syncedLyrics,
        };
    }

    // Otherwise, we just return the local lyrics if available, using structured lyrics if available
    if (Array.isArray(local) && local.length > 0) {
        const item = local[Math.min(selectedStructuredIndex, local.length - 1)];
        // Derive synced state from timestamps if not explicitly set
        const isSynced = item.synced || !!item.startMs || !!(item as any).cueLines;
        return { selected: item, selectedSynced: isSynced };
    }

    if (local != null && !Array.isArray(local) && 'lyrics' in local && local.lyrics) {
        // Handle FullLyricsMetadata with string lyrics
        return { selected: local, selectedSynced: Array.isArray((local as any).syncedLyrics) };
    }

    // If no lyrics are available, return null
    return { selected: null, selectedSynced: false };
}

export async function fetchLocalLyrics(params: {
    serverId: string;
    signal?: AbortSignal;
    song: QueueSong;
}): Promise<FullLyricsMetadata | null | StructuredLyric[]> {
    const { serverId, signal, song } = params;

    const server = getServerById(serverId);
    if (!server) throw new Error('Server not found');

    if (hasFeature(server, ServerFeature.LYRICS_MULTIPLE_STRUCTURED)) {
        const subsonicLyrics = await api.controller
            .getStructuredLyrics({
                apiClientProps: { serverId, signal },
                query: { songId: song.id },
            })
            .catch(console.error);
        if (subsonicLyrics?.length) return subsonicLyrics;
    } else if (hasFeature(server, ServerFeature.LYRICS_SINGLE_STRUCTURED)) {
        const jfLyrics = await api.controller
            .getLyrics({
                apiClientProps: { serverId, signal },
                query: { songId: song.id },
            })
            .catch((err) => console.error(err));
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
    const artistName =
        song.artistName ||
        song.artists?.map((a) => a.name).join(', ') ||
        (song as any).artist ||
        '';
    const albumName =
        (typeof song.album === 'string' ? song.album : (song as any).album?.name) ||
        (song as any).albumName ||
        undefined;
    const albumArtist = song.albumArtistName || undefined;
    const songName = song.name || '';
    const duration = song.duration
        ? Math.round(song.duration > 10000 ? song.duration / 1000 : song.duration)
        : undefined;
    const filePath = (song as any).filePath || (song as any).file_path || (song as any).path;
    const isrc = (song as any).isrc;

    // Build the remote song ID with all metadata
    const remoteSongId = JSON.stringify({
        album: albumName,
        albumArtist,
        artist: artistName,
        duration,
        filePath,
        id: song.id?.toString(),
        isrc,
        title: songName,
    });

    const result = await lyricsIpc?.getRemoteLyricsByRemoteId({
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

export async function fetchRemoteLyricsAuto(song: QueueSong): Promise<FullLyricsMetadata | null> {
    const { fetch } = useSettingsStore.getState().lyrics;
    if (!fetch) return null;

    const lyricsIpcV2 = isElectron() ? window.api.lyrics : null;
    if (!lyricsIpcV2) return null;

    const query = {
        album: typeof song.album === 'string' ? song.album : (song as any).album?.name,
        artist: song.artistName || song.artists?.map((a) => a.name).join(', ') || '',
        durationSec: song.duration
            ? song.duration > 10000
                ? song.duration / 1000
                : song.duration
            : undefined,
        id: song.id?.toString(),
        isrc: (song as any).isrc,
        title: song.name,
        videoId: (song as any).videoId,
    };

    const remoteLyricsResult: any = await lyricsIpcV2?.getLyricsV2(query);

    if (remoteLyricsResult && (remoteLyricsResult.lyrics || remoteLyricsResult.syncedLyrics)) {
        // Handle syncedLyrics from v2 engine - convert timeMs to startMs format expected by UI
        let syncedLyricsForUI: any = remoteLyricsResult.syncedLyrics;
        let lyricsText: string;

        if (syncedLyricsForUI && syncedLyricsForUI.length > 0) {
            // Normalize syncedLyrics to use startMs instead of timeMs
            syncedLyricsForUI = syncedLyricsForUI.map((l: any) => ({
                ...l,
                startMs: l.startMs ?? l.timeMs,
                text: l.text ?? l.lyrics ?? '',
                cueLines: l.cueLines,
                words: l.words,
            })).filter((l: any) => l.text?.trim());

            lyricsText = syncedLyricsForUI.map((l: any) => `${l.timestamp || formatTimeMs(l.startMs)}${l.text}`).join('\n');
        } else {
            lyricsText = remoteLyricsResult.rawLrc || remoteLyricsResult.lyrics || '';
        }

        // For synced lyrics, return the array as 'lyrics' so UI can render properly
            const returnLyrics: string | typeof syncedLyricsForUI =
                (remoteLyricsResult.synced && syncedLyricsForUI) ? syncedLyricsForUI : lyricsText;

            return {
                artist: query.artist,
                attempts: remoteLyricsResult.attempts ?? {},
                id: song.id?.toString() || 'v2',
                lyrics: returnLyrics,
                name: song.name,
                remote: true,
                source: remoteLyricsResult.provider,
                synced: remoteLyricsResult.synced,
                syncedLyrics: syncedLyricsForUI,
                wordSynced: remoteLyricsResult.wordSynced,
            };
        }
        return null;
}

// Classic engine - search and fetch-by-id stay on the Classic path
// until the new engine has an equivalent fetch-by-id capability.
// Only the automatic lyrics fetch uses lyrics-v2.
export async function fetchRemoteLyricsById(params: {
    remoteSongId: string;
    remoteSource: LyricSource;
    song?: QueueSong | Song;
}): Promise<FullLyricsMetadata | null> {
    // The new engine doesn't have a fetch-by-id equivalent yet,
    // so always use the classic path for fetch-by-id
    const artistName =
        params.song?.artistName ||
        params.song?.artists?.map((a) => a.name).join(', ') ||
        (params.song as any)?.artist ||
        '';
    const albumName = params.song?.album || (params.song as any)?.albumName || undefined;
    const albumArtist = params.song?.albumArtistName || undefined;
    const songName = params.song?.name || '';
    const duration = params.song?.duration
        ? Math.round(
              params.song.duration > 10000 ? params.song.duration / 1000 : params.song.duration,
          )
        : undefined;

    const idToSend =
        params.remoteSongId && !params.remoteSongId.startsWith('{')
            ? JSON.stringify({
                  album: albumName,
                  albumArtist,
                  artist: artistName,
                  duration,
                  id: params.remoteSongId,
                  title: songName,
              })
            : params.remoteSongId;

    const result = await lyricsIpc?.getRemoteLyricsByRemoteId({
        ...params,
        remoteSongId: idToSend,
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

export function getDisplayOffset(
    selected: FullLyricsMetadata | null | StructuredLyric,
    storedOffsetMs: null | number,
    selectedStructuredIndex: number,
    local: FullLyricsMetadata | null | StructuredLyric[],
    defaultOffsetMs = 0,
): number {
    if (selected && 'offsetMs' in selected && selected.offsetMs != null) {
        return selected.offsetMs;
    }

    if (Array.isArray(local) && local.length > 0) {
        const item = local[Math.min(selectedStructuredIndex, local.length - 1)];
        if (item.offsetMs != null) {
            return item.offsetMs;
        }
    }

    return storedOffsetMs ?? defaultOffsetMs;
}

export function hasLocalLyrics(local: FullLyricsMetadata | null | StructuredLyric[]): boolean {
    return (
        (Array.isArray(local) && local.length > 0) ||
        (local != null && !Array.isArray(local) && 'lyrics' in local && Boolean(local.lyrics))
    );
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
                const selectedOffsetMs = prev?.selectedOffsetMs ?? null;
                const preferLocalLyrics = useSettingsStore.getState().lyrics.preferLocalLyrics;

                const remoteAutoPromise =
                    suppressRemoteAuto || !useSettingsStore.getState().lyrics.fetch
                        ? null
                        : fetchRemoteLyricsAuto(song);

                const overrideDataPromise = overrideSelection
                    ? fetchRemoteLyricsById({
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

                        if (remoteAutoPromise) {
                            void remoteAutoPromise.then((fetchedRemoteAuto) => {
                                if (signal.aborted || !fetchedRemoteAuto) return;
                                queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (prev) =>
                                    prev ? { ...prev, remoteAuto: fetchedRemoteAuto } : prev,
                                );
                            });
                        }
                    } else {
                        [remoteAuto, overrideData] = await Promise.all([
                            remoteAutoPromise,
                            overrideDataPromise,
                        ]);
                    }
                } else {
                    [local, remoteAuto, overrideData] = await Promise.all([
                        localPromise,
                        remoteAutoPromise,
                        overrideDataPromise,
                    ]);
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
                    remoteSongId: q.remoteSongId,
                    remoteSource: q.remoteSource as LyricSource,
                    song: q.song as QueueSong | Song | undefined,
                });
            },
            queryKey: queryKeys.songs.lyricsByRemoteId(args.query),
            staleTime: Infinity,
            ...args.options,
        });
    },
};
