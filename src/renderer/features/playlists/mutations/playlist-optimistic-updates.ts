import { QueryClient } from '@tanstack/react-query';

import {
    cacheEchoSongs,
    getCachedEchoSong,
    resolvePlaylistAutoCoverMeta,
} from '/@/renderer/api/echo/echo-controller';
import { queryKeys } from '/@/renderer/api/query-keys';
import { infiniteLoaderDataQueryKey } from '/@/renderer/components/item-list/helpers/item-list-infinite-loader';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import {
    AddToPlaylistArgs,
    DeletePlaylistArgs,
    LibraryItem,
    Playlist,
    PlaylistListResponse,
    PlaylistSongListResponse,
    Song,
} from '/@/shared/types/domain-types';

export interface PreviousQueryData {
    data: unknown;
    queryKey: readonly unknown[];
}

const isSongLike = (value: unknown): value is Song =>
    Boolean(
        value &&
        typeof value === 'object' &&
        typeof (value as Song).id === 'string' &&
        typeof (value as Song).name === 'string' &&
        Array.isArray((value as Song).artists),
    );

export const resolveKnownSongsForPlaylist = (
    queryClient: QueryClient,
    serverId: string,
    songIds: string[],
): Song[] => {
    if (!songIds.length) return [];

    const byId = new Map<string, Song>();
    const missingIds = new Set<string>();

    for (const sid of songIds) {
        const cached = getCachedEchoSong(sid);
        if (cached) {
            byId.set(sid, cached);
        } else {
            missingIds.add(sid);
        }
    }

    if (missingIds.size > 0) {
        const playerState = usePlayerStoreBase.getState?.();
        const currentSong = playerState?.getCurrentSong?.();
        if (currentSong?.id && missingIds.has(currentSong.id)) {
            byId.set(currentSong.id, currentSong);
            missingIds.delete(currentSong.id);
        }

        if (missingIds.size > 0) {
            const queueItems = playerState?.getQueue?.()?.items;
            if (Array.isArray(queueItems)) {
                for (const item of queueItems) {
                    if (item?.id && missingIds.has(item.id)) {
                        byId.set(item.id, item);
                        missingIds.delete(item.id);
                        if (missingIds.size === 0) break;
                    }
                }
            }
        }
    }

    if (missingIds.size > 0 && serverId) {
        const serverQueries = queryClient.getQueriesData({
            exact: false,
            queryKey: [serverId],
        });
        for (const [, data] of serverQueries) {
            if (!data || typeof data !== 'object') continue;
            const candidateArrays: unknown[] = [];
            if ('items' in data && Array.isArray((data as { items?: unknown }).items)) {
                candidateArrays.push((data as { items: unknown[] }).items);
            }
            if ('songs' in data && Array.isArray((data as { songs?: unknown }).songs)) {
                candidateArrays.push((data as { songs: unknown[] }).songs);
            }
            for (const list of candidateArrays) {
                if (!Array.isArray(list)) continue;
                for (const entry of list) {
                    if (isSongLike(entry) && missingIds.has(entry.id)) {
                        byId.set(entry.id, entry);
                        missingIds.delete(entry.id);
                        if (missingIds.size === 0) break;
                    }
                }
                if (missingIds.size === 0) break;
            }
            if (missingIds.size === 0) break;
        }
    }

    const resolved: Song[] = [];
    for (const sid of songIds) {
        const song = byId.get(sid);
        if (song) resolved.push(song);
    }

    if (resolved.length > 0) {
        cacheEchoSongs(resolved);
    }

    return resolved;
};

const applyMetaAdditionToPlaylist = (
    playlist: Playlist,
    addedCount: number,
    addedDurationMs: number,
    nextSongsForCover: Song[],
): Playlist => {
    if (playlist.uploadedImage) {
        return {
            ...playlist,
            coverCollageUrls: undefined,
            duration: (playlist.duration ?? 0) + addedDurationMs,
            songCount: (playlist.songCount ?? 0) + addedCount,
        };
    }

    if (nextSongsForCover.length === 0) {
        return {
            ...playlist,
            duration: (playlist.duration ?? 0) + addedDurationMs,
            songCount: (playlist.songCount ?? 0) + addedCount,
        };
    }

    const coverMeta = resolvePlaylistAutoCoverMeta(playlist, nextSongsForCover);
    return {
        ...playlist,
        coverCollageUrls: coverMeta.coverCollageUrls,
        duration: (playlist.duration ?? 0) + addedDurationMs,
        imageId: coverMeta.imageId ?? playlist.imageId,
        imageUrl: coverMeta.imageUrl ?? playlist.imageUrl,
        songCount: (playlist.songCount ?? 0) + addedCount,
    };
};

export const applyAddToPlaylistOptimisticUpdates = (
    queryClient: QueryClient,
    variables: AddToPlaylistArgs,
): PreviousQueryData[] => {
    const previousQueries: PreviousQueryData[] = [];
    const serverId = variables.apiClientProps.serverId;
    const playlistId = variables.query.id;
    const songIds = Array.isArray(variables.body?.songId)
        ? variables.body.songId
        : [variables.body?.songId].filter(Boolean);

    if (!serverId || !playlistId || songIds.length === 0) {
        return previousQueries;
    }

    void queryClient.cancelQueries({
        exact: false,
        queryKey: queryKeys.playlists.songList(serverId, playlistId),
    });
    void queryClient.cancelQueries({
        exact: false,
        queryKey: queryKeys.playlists.detail(serverId, playlistId),
    });

    const resolvedSongs = resolveKnownSongsForPlaylist(queryClient, serverId, songIds);
    const addedDurationMs = resolvedSongs.reduce(
        (sum, song) => sum + Math.max(0, Number(song?.duration) || 0),
        0,
    );
    const baseTs = Date.now();
    let combinedSongsForCover: Song[] = resolvedSongs;

    const songListQueries = queryClient.getQueriesData<PlaylistSongListResponse>({
        exact: false,
        queryKey: queryKeys.playlists.songList(serverId, playlistId),
    });
    for (const [queryKey, data] of songListQueries) {
        if (!data?.items) continue;
        if (combinedSongsForCover === resolvedSongs) {
            combinedSongsForCover = [...data.items, ...resolvedSongs];
        }
        if (resolvedSongs.length === 0) continue;
        previousQueries.push({ data, queryKey });
        const optimisticItems = resolvedSongs.map((song, idx) => ({
            ...song,
            playlistItemId: `${playlistId}_${song.id}_opt_${baseTs}_${idx}`,
        }));
        queryClient.setQueryData(queryKey, {
            ...data,
            items: [...data.items, ...optimisticItems],
            totalRecordCount: (data.totalRecordCount ?? data.items.length) + optimisticItems.length,
        });
    }

    const songListIdsQueries = queryClient.getQueriesData<{
        items?: string[];
        startIndex?: number;
        totalRecordCount?: number;
    }>({
        exact: false,
        queryKey: queryKeys.playlists.songListIds(serverId, playlistId),
    });
    for (const [queryKey, data] of songListIdsQueries) {
        if (!data?.items) continue;
        previousQueries.push({ data, queryKey });
        const nextItems = [...data.items, ...songIds];
        queryClient.setQueryData(queryKey, {
            ...data,
            items: nextItems,
            totalRecordCount: nextItems.length,
        });
    }

    const detailQueries = queryClient.getQueriesData<Playlist>({
        exact: false,
        queryKey: queryKeys.playlists.detail(serverId, playlistId),
    });
    for (const [queryKey, data] of detailQueries) {
        if (!data) continue;
        previousQueries.push({ data, queryKey });
        queryClient.setQueryData(
            queryKey,
            applyMetaAdditionToPlaylist(
                data,
                songIds.length,
                addedDurationMs,
                combinedSongsForCover,
            ),
        );
    }

    const listQueries = queryClient.getQueriesData<PlaylistListResponse>({
        exact: false,
        queryKey: queryKeys.playlists.list(serverId),
    });
    for (const [queryKey, data] of listQueries) {
        if (!data?.items || !data.items.some((item) => item.id === playlistId)) continue;
        previousQueries.push({ data, queryKey });
        queryClient.setQueryData(queryKey, {
            ...data,
            items: data.items.map((item) =>
                item.id === playlistId
                    ? applyMetaAdditionToPlaylist(
                          item,
                          songIds.length,
                          addedDurationMs,
                          combinedSongsForCover,
                      )
                    : item,
            ),
        });
    }

    const infiniteLoaderQueries = queryClient.getQueriesData<{
        dataMap: Map<number, unknown>;
        idToIndexMap: Map<string, number>;
        pagesLoaded: Record<string, boolean>;
        version: number;
    }>({
        exact: false,
        queryKey: infiniteLoaderDataQueryKey(serverId, LibraryItem.PLAYLIST),
    });
    for (const [queryKey, data] of infiniteLoaderQueries) {
        if (!(data?.idToIndexMap instanceof Map) || !(data?.dataMap instanceof Map)) continue;
        const idx = data.idToIndexMap.get(playlistId);
        if (typeof idx !== 'number') continue;
        const existingItem = data.dataMap.get(idx) as Playlist | undefined;
        if (!existingItem) continue;
        previousQueries.push({ data, queryKey });
        const nextDataMap = new Map(data.dataMap);
        nextDataMap.set(
            idx,
            applyMetaAdditionToPlaylist(
                existingItem,
                songIds.length,
                addedDurationMs,
                combinedSongsForCover,
            ),
        );
        queryClient.setQueryData(queryKey, {
            ...data,
            dataMap: nextDataMap,
            version: (data.version ?? 0) + 1,
        });
    }

    return previousQueries;
};

export const applyDeletePlaylistOptimisticUpdates = (
    queryClient: QueryClient,
    variables: DeletePlaylistArgs,
): PreviousQueryData[] => {
    const previousQueries: PreviousQueryData[] = [];
    const playlistId = variables.query.id;

    // Update detail query - remove it
    const detailQueryKey = queryKeys.playlists.detail(
        variables.apiClientProps.serverId,
        playlistId,
    );

    const detailQueries = queryClient.getQueriesData({
        exact: false,
        queryKey: detailQueryKey,
    });

    if (detailQueries.length) {
        detailQueries.forEach(([queryKey, data]) => {
            if (data) {
                previousQueries.push({ data, queryKey });
                queryClient.setQueryData(queryKey, undefined);
            }
        });
    }

    // Update list queries - remove the playlist from items
    const listQueryKey = queryKeys.playlists.list(variables.apiClientProps.serverId);

    const listQueries = queryClient.getQueriesData({
        exact: false,
        queryKey: listQueryKey,
    });

    if (listQueries.length) {
        listQueries.forEach(([queryKey, data]) => {
            if (data) {
                previousQueries.push({ data, queryKey });
                queryClient.setQueryData(queryKey, (prev: PlaylistListResponse | undefined) => {
                    if (prev) {
                        return {
                            ...prev,
                            items: prev.items.filter((item: Playlist) => item.id !== playlistId),
                            totalRecordCount: Math.max(
                                0,
                                (prev.totalRecordCount || prev.items.length) - 1,
                            ),
                        };
                    }

                    return prev;
                });
            }
        });
    }

    // Update infinite loader queries - remove the playlist from data array
    const infiniteLoaderQueryKey = infiniteLoaderDataQueryKey(
        variables.apiClientProps.serverId,
        LibraryItem.PLAYLIST,
    );

    const infiniteLoaderQueries = queryClient.getQueriesData({
        exact: false,
        queryKey: infiniteLoaderQueryKey,
    });

    if (infiniteLoaderQueries.length) {
        infiniteLoaderQueries.forEach(([queryKey, data]) => {
            if (data) {
                previousQueries.push({ data, queryKey });
                queryClient.setQueryData(
                    queryKey,
                    (
                        prev:
                            | undefined
                            | {
                                  data: unknown[];
                                  pagesLoaded: Record<string, boolean>;
                              },
                    ) => {
                        if (prev && prev.data) {
                            return {
                                ...prev,
                                data: prev.data.filter((item: any) => {
                                    if (!item || !item.id) {
                                        return true;
                                    }

                                    return item.id !== playlistId;
                                }),
                            };
                        }

                        return prev;
                    },
                );
            }
        });
    }

    // Update songList query - remove it
    const songListQueryKey = queryKeys.playlists.songList(
        variables.apiClientProps.serverId,
        playlistId,
    );

    const songListQueries = queryClient.getQueriesData({
        exact: false,
        queryKey: songListQueryKey,
    });

    if (songListQueries.length) {
        songListQueries.forEach(([queryKey, data]) => {
            if (data) {
                previousQueries.push({ data, queryKey });
                queryClient.setQueryData(queryKey, undefined);
            }
        });
    }

    return previousQueries;
};

export const restorePlaylistQueryData = (
    queryClient: QueryClient,
    previousQueries: PreviousQueryData[],
): void => {
    previousQueries.forEach(({ data, queryKey }) => {
        queryClient.setQueryData(queryKey, data);
    });
};

export const invalidatePlaylistQueries = (
    queryClient: QueryClient,
    serverId: string | undefined,
    playlistId?: string,
): void => {
    if (!serverId) return;

    queryClient.invalidateQueries({
        exact: false,
        queryKey: queryKeys.playlists.list(serverId),
    });

    queryClient.invalidateQueries({
        exact: false,
        queryKey: queryKeys.playlists.count(serverId),
    });

    queryClient.invalidateQueries({
        exact: false,
        queryKey: infiniteLoaderDataQueryKey(serverId, LibraryItem.PLAYLIST),
    });

    if (playlistId) {
        queryClient.invalidateQueries({
            exact: false,
            queryKey: queryKeys.playlists.detail(serverId, playlistId),
        });
        queryClient.invalidateQueries({
            exact: false,
            queryKey: queryKeys.playlists.songList(serverId, playlistId),
        });
        queryClient.invalidateQueries({
            exact: false,
            queryKey: queryKeys.playlists.songListIds(serverId, playlistId),
        });
    }
};
