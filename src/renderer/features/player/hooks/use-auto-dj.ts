import { useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useRef } from 'react';

import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { eventEmitter } from '/@/renderer/events/event-emitter';
import { runAutoDjAlbumIds } from '/@/renderer/features/player/auto-dj/auto-dj-albums';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    collectAndRankSongRecommendations,
    createPlaybackController,
    createZustandPlaybackStoreAdapter,
} from '/@/renderer/features/player/engine/playback-controller';
import { recordPlayedTrack } from '/@/renderer/features/player/engine/playback-history';
import {
    AUTO_DJ_STRATEGY,
    isShuffleEnabled,
    mapShuffledToQueueIndex,
    registerPlaybackResolutionHandlers,
    useAutoDJSettings,
    useCurrentServer,
    useCurrentServerId,
    usePlayerStore,
    usePlayerStoreBase,
} from '/@/renderer/store';
import { hasFeature } from '/@/shared/api/utils';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';
import { Play } from '/@/shared/types/types';

export const useAutoDJ = () => {
    const queryClient = useQueryClient();
    const serverId = useCurrentServerId();
    const server = useCurrentServer();
    const player = usePlayer();
    const settings = useAutoDJSettings();
    const lastRecordedPlayUniqueIdRef = useRef<null | string>(null);

    const hasSimilarSongsMusicFolder = hasFeature(server, ServerFeature.SIMILAR_SONGS_MUSIC_FOLDER);

    useEffect(() => {
        const albumStrategy = settings.albumStrategy ?? AUTO_DJ_STRATEGY.SIMILAR;
        const songStrategy = settings.songStrategy ?? AUTO_DJ_STRATEGY.SIMILAR;
        const hasMusicFolder = Boolean(server?.musicFolderId && server.musicFolderId.length > 0);
        const musicFolderId =
            hasMusicFolder && server?.musicFolderId ? server.musicFolderId : undefined;
        const trySimilarSongs = !hasMusicFolder || (hasMusicFolder && hasSimilarSongsMusicFolder);
        const effectiveServerId = serverId || SERVER_ID_ECHO;

        const storeAdapter = createZustandPlaybackStoreAdapter();
        const controller = createPlaybackController({
            provider: {
                collectAlbums: async ({ currentSong, queueItems }) => {
                    if (!serverId) return [];
                    const queueAlbumIdSet = new Set(
                        queueItems
                            .map((item) => item.albumId)
                            .filter((id): id is string => Boolean(id)),
                    );
                    return runAutoDjAlbumIds({
                        albumStrategy,
                        allowDuplicates: settings.allowDuplicates,
                        currentSong,
                        itemCount: settings.itemCount,
                        musicFolderId,
                        onlySimilar: settings.onlySimilar,
                        queryClient,
                        queueAlbumIdSet,
                        server,
                        serverId,
                        trySimilarSongs,
                    });
                },
                collectSongs: async ({
                    continuation,
                    count,
                    playbackContext,
                    queueSongs,
                    seedSong,
                    signal,
                }) =>
                    collectAndRankSongRecommendations({
                        allowDuplicates: settings.allowDuplicates,
                        continuation,
                        count,
                        musicFolderId,
                        onlySimilar: settings.onlySimilar,
                        playbackContext,
                        queryClient,
                        queueSongs,
                        seedSong,
                        server,
                        serverId: effectiveServerId,
                        signal,
                        songStrategy,
                        trySimilarSongs,
                    }),
                enqueueAlbums: async (albumsToAdd) => {
                    if (!serverId || albumsToAdd.length === 0) return;
                    await player.addToQueueByFetch(
                        serverId,
                        albumsToAdd,
                        LibraryItem.ALBUM,
                        Play.LAST,
                    );
                },
            },
            store: storeAdapter,
        });

        const unregisterHandlers = registerPlaybackResolutionHandlers({
            onEndOfQueueAutoplay: (args) => {
                void controller.handleEndOfQueueAutoplay(args);
            },
            onManualNextAtEnd: (args) => {
                void controller.handleManualNextAtEnd(args);
            },
        });

        const runSync = () => {
            void controller.syncOnStateChange({
                allowDuplicates: settings.allowDuplicates,
                autoDjEnabled: settings.enabled,
                autoDjTiming: settings.timing,
                itemCount: settings.itemCount,
                mode: settings.mode,
            });
        };

        const unsubscribeStore = usePlayerStoreBase.subscribe(
            (state) => {
                const queue = state.getQueue();
                let index = state.player.index;
                let remaining: number;

                if (isShuffleEnabled(state)) {
                    remaining = Math.max(0, state.queue.shuffled.length - index - 1);
                    index = mapShuffledToQueueIndex(index, state.queue.shuffled);
                } else {
                    remaining = Math.max(0, queue.items.length - index - 1);
                }

                return {
                    generation: state.playbackContext.generation,
                    index,
                    remaining,
                    repeat: state.player.repeat,
                    song: queue.items[index],
                    status: state.player.status,
                };
            },
            (properties, prev) => {
                if (properties.generation !== prev?.generation) {
                    controller.cancelGeneration(properties.generation);
                }

                if (
                    properties.song?.id &&
                    properties.song._uniqueId !== lastRecordedPlayUniqueIdRef.current
                ) {
                    lastRecordedPlayUniqueIdRef.current = properties.song._uniqueId;
                    recordPlayedTrack(properties.song, { playedMs: 0, skipped: false });
                }

                if (!properties.song?.id) {
                    return;
                }

                runSync();
            },
            {
                equalityFn: (a, b) =>
                    a.song?._uniqueId === b.song?._uniqueId &&
                    a.remaining === b.remaining &&
                    a.generation === b.generation &&
                    a.repeat === b.repeat,
            },
        );

        const handleTrackStarted = () => {
            const current = usePlayerStore.getState().getCurrentSong();
            if (current?.id && current._uniqueId !== lastRecordedPlayUniqueIdRef.current) {
                lastRecordedPlayUniqueIdRef.current = current._uniqueId;
                recordPlayedTrack(current, { playedMs: 0, skipped: false });
            }
            runSync();
        };

        eventEmitter.on('PLAYER_PLAY', handleTrackStarted);

        // Run initial check if a single song queue was active before mount/server change.
        runSync();

        return () => {
            controller.cancelGeneration();
            unregisterHandlers();
            unsubscribeStore();
            eventEmitter.off('PLAYER_PLAY', handleTrackStarted);
        };
    }, [
        hasSimilarSongsMusicFolder,
        player,
        queryClient,
        server,
        serverId,
        settings.albumStrategy,
        settings.allowDuplicates,
        settings.enabled,
        settings.itemCount,
        settings.mode,
        settings.onlySimilar,
        settings.songStrategy,
        settings.timing,
    ]);
};

const AutoDJHookInner = () => {
    useAutoDJ();
    return null;
};

// Always mounted so individual song recommendations stay active regardless of the
// legacy library-wide AutoDJ toggle; album/playlist collections still gate on settings.autoDJ.enabled.
export const AutoDJHook = () => {
    return React.createElement(AutoDJHookInner);
};
