import type { QueryClient } from '@tanstack/react-query';

import {
    canFallbackResolveOnEnd,
    PlaybackContextState,
    shouldAutoExtendQueue,
} from './playback-context';
import {
    getPlaybackHistorySnapshot,
    recordPlayedTrack,
    recordRecommendedTracks,
} from './playback-history';
import { rankRecommendationCandidates, TaggedCandidate } from './recommendation-engine';

import { api } from '/@/renderer/api';
import {
    fetchEchoNextRadio,
    fetchEchoRelatedPage,
    getEchoAlbumPlaylistId,
    getEchoAllPlaylistSongs,
    getEchoFavoriteSongsList,
    getEchoPlayHistory,
} from '/@/renderer/api/echo/echo-controller';
import {
    EchoSongItem,
    mapEchoSongToFeishinSong,
    SERVER_ID_ECHO,
} from '/@/renderer/api/echo/echo-data-adapter';
import { queryKeys } from '/@/renderer/api/query-keys';
import { eventEmitter } from '/@/renderer/events/event-emitter';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import {
    AUTO_DJ_STRATEGY,
    type AutoDJStrategy,
    isShuffleEnabled,
    mapShuffledToQueueIndex,
    usePlayerStoreBase,
} from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { shuffleInPlace } from '/@/renderer/utils/shuffle';
import {
    Played,
    QueueSong,
    ServerListItem,
    Song,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Play, PlayerRepeat, PlayerStatus } from '/@/shared/types/types';
import { resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

export interface CollectSongRecommendationsArgs {
    allowDuplicates?: boolean;
    continuation?: null | string;
    count: number;
    musicFolderId?: string | string[];
    onlySimilar?: boolean;
    playbackContext?: PlaybackContextState;
    queryClient: QueryClient;
    queueSongs: Song[];
    seedSong: Song;
    server?: null | ServerListItem;
    serverId: string;
    signal?: AbortSignal;
    songStrategy?: AutoDJStrategy;
    trySimilarSongs?: boolean;
}

export interface CollectSongRecommendationsResult {
    continuation: null | string;
    songs: Song[];
}

export interface PlaybackControllerRuntimeConfig {
    albumStrategy: AutoDJStrategy;
    allowDuplicates: boolean;
    autoDjEnabled: boolean;
    autoDjTiming: number;
    itemCount: number;
    mode: 'albums' | 'songs';
    musicFolderId?: string | string[];
    onlySimilar: boolean;
    queryClient: QueryClient;
    server?: null | ServerListItem;
    serverId: string;
    songStrategy: AutoDJStrategy;
    trySimilarSongs: boolean;
}

export interface PlaybackStoreAdapter {
    appendSongs: (songs: Song[]) => number;
    clearContinuation: (expectedGeneration: number) => void;
    getSnapshot: () => PlaybackStoreSnapshot;
    playIndex: (index: number) => void;
    playNewlyAppended?: (prevQueueLength: number) => void;
    setContinuation: (
        expectedGeneration: number,
        continuation: null | string,
        seedSongId?: null | string,
    ) => void;
    stopPlayback: () => void;
}

export interface PlaybackStoreSnapshot {
    currentIndex: number;
    currentSong: QueueSong | undefined;
    playbackContext: PlaybackContextState;
    queueItems: QueueSong[];
    remainingInOrder: number;
    repeat: PlayerRepeat;
    status: PlayerStatus;
}

export interface RecommendationProviderAdapter {
    collectAlbums?: (args: {
        currentSong: QueueSong;
        queueItems: QueueSong[];
        signal: AbortSignal;
    }) => Promise<string[]>;
    collectSongs: (args: {
        continuation: null | string;
        count: number;
        playbackContext?: PlaybackContextState;
        queueSongs: Song[];
        seedSong: Song;
        signal: AbortSignal;
    }) => Promise<CollectSongRecommendationsResult>;
    enqueueAlbums?: (albumIds: string[]) => Promise<void>;
}

const DEFAULT_SONG_RADIO_BATCH_SIZE = 5;

const isAbortError = (error: unknown): boolean => {
    if (!error || typeof error !== 'object') return false;
    const err = error as { code?: string; name?: string };
    return err.name === 'AbortError' || err.name === 'CanceledError' || err.code === 'ERR_CANCELED';
};

export const isEchoTrackOrServer = (seedSong: Song, serverId?: string): boolean => {
    if (serverId === SERVER_ID_ECHO) return true;
    return seedSong._serverId === SERVER_ID_ECHO;
};

const collectEchoSongCandidates = async (args: {
    continuation?: null | string;
    count: number;
    playbackContext?: PlaybackContextState;
    seedSong: Song;
    serverId: string;
    signal?: AbortSignal;
}): Promise<{
    candidates: TaggedCandidate[];
    nextContinuation: null | string;
    relatedArtistNames: string[];
}> => {
    const { continuation, count, playbackContext, seedSong, serverId, signal } = args;
    const candidates: TaggedCandidate[] = [];
    const relatedArtistNames: string[] = [];
    const rawVideoId = resolveSongVideoId(seedSong) || seedSong.id;
    const seedVideoId = rawVideoId?.startsWith('local_') ? '' : rawVideoId;
    let nextContinuation: null | string = null;

    // 0. Echo Album Radio (YouTubeAlbumRadio / LocalAlbumRadio) when an album finishes:
    // Fetch /next with the album's OLAK5uy_ playlistId first so YouTube's album automix drives the transition.
    if (!continuation && playbackContext?.type === 'album' && playbackContext.contextId) {
        const albumPlaylistId = getEchoAlbumPlaylistId(playbackContext.contextId);
        if (albumPlaylistId) {
            try {
                const albumRadio = await fetchEchoNextRadio({
                    playlistId: albumPlaylistId,
                    signal,
                });
                nextContinuation = albumRadio.continuation || null;
                albumRadio.items.forEach((song, rankIndex) => {
                    candidates.push({ rankIndex, song, source: 'next' });
                });
            } catch (error) {
                if (isAbortError(error)) throw error;
                logger.debug('Echo album /next radio fetch failed, falling back to track seed', {
                    albumPlaylistId,
                    error: error instanceof Error ? error.message : String(error),
                });
            }
        }
    }

    // 1. Primary Watch-Next / Automix radio (or continuation tail after album tracks)
    if (
        (seedVideoId && (!nextContinuation || candidates.length < Math.max(count * 2, 10))) ||
        continuation
    ) {
        try {
            const radio = await fetchEchoNextRadio({
                continuation: continuation || undefined,
                signal,
                videoId: seedVideoId,
            });
            nextContinuation = radio.continuation || nextContinuation;
            radio.items.forEach((song, rankIndex) => {
                candidates.push({ rankIndex, song, source: 'next' });
            });
        } catch (error) {
            if (isAbortError(error)) throw error;
            logger.debug('Echo /next radio fetch failed, falling back', {
                error: error instanceof Error ? error.message : String(error),
                seedVideoId,
            });
        }
    }

    // 2. YouTube Related shelf (companion recommendations & related artists)
    if (seedVideoId && (!continuation || candidates.length < Math.max(count * 2, 10))) {
        try {
            const related = await fetchEchoRelatedPage(seedVideoId, signal);
            let relatedRank = 0;
            for (const section of related.sections || []) {
                for (const item of section.items || []) {
                    if (!item) continue;
                    if (item.type === 'artist' && item.title) {
                        relatedArtistNames.push(item.title);
                        continue;
                    }
                    if (item.type === 'song' || !('browseId' in item)) {
                        const song = mapEchoSongToFeishinSong(item as EchoSongItem, relatedRank);
                        candidates.push({ rankIndex: relatedRank, song, source: 'related' });
                        relatedRank++;
                    }
                }
            }
        } catch (error) {
            if (isAbortError(error)) throw error;
            logger.debug('Echo /related fetch failed, continuing with available pools', {
                error: error instanceof Error ? error.message : String(error),
                seedVideoId,
            });
        }
    }

    // 3. Seed artist top songs when primary + related pools are sparse
    if (candidates.length < Math.max(count * 2, 6)) {
        const primaryArtist = seedSong.artists?.[0] ?? seedSong.albumArtists?.[0];
        const artistName = primaryArtist?.name || seedSong.artistName;
        const artistId = primaryArtist?.id;
        if (artistId || artistName) {
            try {
                const topRes = await api.controller.getTopSongs({
                    apiClientProps: { serverId: serverId || SERVER_ID_ECHO, signal },
                    query: {
                        artist: artistName || '',
                        artistId: artistId || '',
                        limit: 25,
                    },
                });
                (topRes?.items || []).forEach((song, rankIndex) => {
                    candidates.push({ rankIndex, song, source: 'artist' });
                });
            } catch (error) {
                if (isAbortError(error)) throw error;
            }
        }
    }

    // 4. Local Echo favorites, play history & playlist cache (zero-network offline resilience)
    const favorites = getEchoFavoriteSongsList();
    favorites.forEach((song, idx) => {
        candidates.push({ rankIndex: idx, song, source: 'history' });
    });

    const playHistory = getEchoPlayHistory();
    playHistory.forEach((entry, idx) => {
        candidates.push({ rankIndex: idx, song: entry.song, source: 'history' });
    });

    if (candidates.length < count * 2) {
        const playlistSongs = getEchoAllPlaylistSongs();
        playlistSongs.slice(0, 40).forEach((song, idx) => {
            candidates.push({ rankIndex: idx, song, source: 'library' });
        });
    }

    return { candidates, nextContinuation, relatedArtistNames };
};

const collectStandardLibraryCandidates = async (args: {
    count: number;
    onlySimilar: boolean;
    queryClient: QueryClient;
    seedSong: Song;
    serverId: string;
    trySimilarSongs: boolean;
}): Promise<TaggedCandidate[]> => {
    const { count, onlySimilar, queryClient, seedSong, serverId, trySimilarSongs } = args;
    const candidates: TaggedCandidate[] = [];

    if (trySimilarSongs && seedSong.id) {
        try {
            const similarSongs = await queryClient.fetchQuery({
                ...songsQueries.similar({
                    query: {
                        count: Math.max(count * 4, 20),
                        songId: seedSong.id,
                    },
                    serverId,
                }),
                queryKey: queryKeys.player.fetch({ similarSongs: seedSong.id }),
            });
            similarSongs.forEach((song, rankIndex) => {
                candidates.push({ rankIndex, song, source: 'similar' });
            });
        } catch {
            // Continue into genre/artist fallback
        }
    }

    if (onlySimilar && candidates.length >= count) {
        return candidates;
    }

    const genre = seedSong.genres?.[0];
    if (genre && candidates.length < count * 2) {
        try {
            const genreSongs = await queryClient.fetchQuery({
                ...songsQueries.random({
                    query: {
                        genre: genre.id,
                        limit: 40,
                        played: Played.All,
                    },
                    serverId,
                }),
                queryKey: queryKeys.player.fetch({
                    genre,
                    similarSongs: seedSong.id,
                }),
            });
            genreSongs.items.forEach((song, rankIndex) => {
                candidates.push({ rankIndex, song, source: 'genre' });
            });
        } catch {
            // Continue into artist fallback
        }
    }

    if (onlySimilar && candidates.length >= count) {
        return candidates;
    }

    const albumArtist = seedSong.albumArtists?.[0] ?? seedSong.artists?.[0];
    if (albumArtist && candidates.length < count * 2) {
        try {
            const artistSongs = await queryClient.fetchQuery({
                ...songsQueries.list({
                    query: {
                        albumArtistIds: [albumArtist.id],
                        limit: 40,
                        sortBy: SongListSort.RANDOM,
                        sortOrder: SortOrder.ASC,
                        startIndex: 0,
                    },
                    serverId,
                }),
                queryKey: queryKeys.player.fetch({
                    albumArtist,
                    similarSongs: seedSong.id,
                }),
            });
            artistSongs.items.forEach((song, rankIndex) => {
                candidates.push({ rankIndex, song, source: 'artist' });
            });
        } catch {
            // Continue into random library fallback
        }
    }

    if (!onlySimilar && candidates.length < count) {
        try {
            const randomSongs = await queryClient.fetchQuery({
                ...songsQueries.random({
                    query: { limit: 50, played: Played.All },
                    serverId,
                }),
            });
            randomSongs.items.forEach((song, rankIndex) => {
                candidates.push({ rankIndex, song, source: 'library' });
            });
        } catch {
            // Best effort
        }
    }

    return candidates;
};

export const collectAndRankSongRecommendations = async (
    args: CollectSongRecommendationsArgs,
): Promise<CollectSongRecommendationsResult> => {
    const {
        allowDuplicates = false,
        continuation = null,
        count,
        onlySimilar = false,
        playbackContext,
        queryClient,
        queueSongs,
        seedSong,
        serverId,
        signal,
        songStrategy = AUTO_DJ_STRATEGY.SIMILAR,
        trySimilarSongs = true,
    } = args;

    if (songStrategy === AUTO_DJ_STRATEGY.LIBRARY_RANDOM) {
        const randomSongs = await queryClient.fetchQuery({
            ...songsQueries.random({
                query: {
                    limit: Math.max(count * 3, 50),
                    played: Played.All,
                },
                serverId,
            }),
            queryKey: queryKeys.player.fetch({ autoDjLibraryRandomSongs: seedSong.id }),
        });
        const queueIdSet = new Set(queueSongs.map((item) => item.id));
        const pool = randomSongs.items.filter(
            (song) => allowDuplicates || !queueIdSet.has(song.id),
        );
        return {
            continuation: null,
            songs: shuffleInPlace(pool).slice(0, count),
        };
    }

    const useEcho = isEchoTrackOrServer(seedSong, serverId);
    const echoHistory = useEcho ? getEchoPlayHistory() : undefined;
    const historySnapshot = getPlaybackHistorySnapshot({ externalHistory: echoHistory });

    if (useEcho) {
        const firstPass = await collectEchoSongCandidates({
            continuation,
            count,
            playbackContext,
            seedSong,
            serverId: serverId || SERVER_ID_ECHO,
            signal,
        });

        let ranked = rankRecommendationCandidates({
            allowDuplicates,
            candidates: firstPass.candidates,
            count,
            historySnapshot,
            queuedSongs: queueSongs,
            relatedArtistNames: firstPass.relatedArtistNames,
            seedSong,
        });

        let resolvedContinuation = firstPass.nextContinuation;

        // If a continuation token or album playlist radio returned only already-queued/seen items,
        // fall back cleanly to watch-next / related seeded from the last track.
        if (ranked.length === 0 && (continuation || playbackContext?.type === 'album')) {
            const freshPass = await collectEchoSongCandidates({
                continuation: null,
                count,
                seedSong,
                serverId: serverId || SERVER_ID_ECHO,
                signal,
            });
            ranked = rankRecommendationCandidates({
                allowDuplicates,
                candidates: freshPass.candidates,
                count,
                historySnapshot,
                queuedSongs: queueSongs,
                relatedArtistNames: freshPass.relatedArtistNames,
                seedSong,
            });
            resolvedContinuation = freshPass.nextContinuation;
        }

        return {
            continuation: resolvedContinuation,
            songs: ranked.map((entry) => entry.song),
        };
    }

    const candidates = await collectStandardLibraryCandidates({
        count,
        onlySimilar,
        queryClient,
        seedSong,
        serverId,
        trySimilarSongs,
    });

    const ranked = rankRecommendationCandidates({
        allowDuplicates,
        candidates,
        count,
        historySnapshot,
        queuedSongs: queueSongs,
        seedSong,
    });

    return {
        continuation: null,
        songs: ranked.map((entry) => entry.song),
    };
};

export interface PlaybackControllerInstance {
    cancelGeneration: (generation?: number) => void;
    handleEndOfQueueAutoplay: (args: {
        generation: number;
        song: QueueSong | undefined;
    }) => Promise<boolean>;
    handleManualNextAtEnd: (args: {
        generation: number;
        song: QueueSong | undefined;
    }) => Promise<boolean>;
    isExtending: () => boolean;
    syncOnStateChange: (options: {
        allowDuplicates?: boolean;
        autoDjEnabled: boolean;
        autoDjTiming: number;
        itemCount: number;
        mode?: 'albums' | 'songs';
    }) => Promise<boolean>;
}

export const createPlaybackController = (deps: {
    provider: RecommendationProviderAdapter;
    store: PlaybackStoreAdapter;
}): PlaybackControllerInstance => {
    const { provider, store } = deps;
    let activeGeneration = -1;
    let activeAbortController: AbortController | null = null;
    let inflightPromise: null | Promise<boolean> = null;
    let inflightGeneration = -1;
    let manualNextInflightGeneration = -1;
    let manualNextInflightPromise: null | Promise<boolean> = null;

    const cancelGeneration = (nextGeneration?: number) => {
        if (nextGeneration !== undefined && nextGeneration === activeGeneration) {
            return;
        }
        if (activeAbortController) {
            activeAbortController.abort();
            activeAbortController = null;
        }
        if (nextGeneration !== undefined) {
            activeGeneration = nextGeneration;
        }
        inflightPromise = null;
        inflightGeneration = -1;
    };

    const runExtensionForGeneration = async (args: {
        allowDuplicates: boolean;
        autoDjEnabled: boolean;
        autoDjTiming: number;
        forceSongFallback?: boolean;
        itemCount: number;
        mode: 'albums' | 'songs';
        targetGeneration: number;
        triggerSong?: QueueSong;
    }): Promise<boolean> => {
        const {
            allowDuplicates,
            autoDjEnabled,
            autoDjTiming,
            forceSongFallback = false,
            itemCount,
            mode,
            targetGeneration,
            triggerSong,
        } = args;

        if (inflightPromise && inflightGeneration === targetGeneration) {
            return inflightPromise;
        }

        cancelGeneration(targetGeneration);
        const controller = new AbortController();
        activeGeneration = targetGeneration;
        activeAbortController = controller;
        inflightGeneration = targetGeneration;

        const work = (async (): Promise<boolean> => {
            try {
                const initialSnap = store.getSnapshot();
                if (initialSnap.playbackContext.generation !== targetGeneration) {
                    return false;
                }

                const useSongMode =
                    initialSnap.playbackContext.type === 'song' ||
                    forceSongFallback ||
                    mode === 'songs';

                // Respect explicit Album mode when user enabled album-mode AutoDJ at the end of an album
                if (
                    !useSongMode &&
                    mode === 'albums' &&
                    autoDjEnabled &&
                    provider.collectAlbums &&
                    provider.enqueueAlbums
                ) {
                    const seed = triggerSong ?? initialSnap.currentSong;
                    if (!seed) return false;

                    const albums = await provider.collectAlbums({
                        currentSong: seed,
                        queueItems: initialSnap.queueItems,
                        signal: controller.signal,
                    });
                    const latest = store.getSnapshot();
                    if (
                        controller.signal.aborted ||
                        latest.playbackContext.generation !== targetGeneration
                    ) {
                        return false;
                    }
                    if (albums.length > 0) {
                        await provider.enqueueAlbums(albums);
                        eventEmitter.emit('AUTODJ_QUEUE_ADDED', {
                            songCount: albums.length,
                        });
                        return true;
                    }
                    // Fall through to song radio when no album could be collected (e.g. Echo albums)
                }

                const lastQueuedSong = initialSnap.queueItems[initialSnap.queueItems.length - 1];
                const seedSong =
                    initialSnap.playbackContext.continuation && lastQueuedSong
                        ? lastQueuedSong
                        : (lastQueuedSong ?? initialSnap.currentSong ?? triggerSong);

                if (!seedSong?.id) {
                    return false;
                }

                const requestedCount =
                    initialSnap.playbackContext.type === 'song'
                        ? Math.max(
                              itemCount || DEFAULT_SONG_RADIO_BATCH_SIZE,
                              DEFAULT_SONG_RADIO_BATCH_SIZE,
                          )
                        : Math.max(1, itemCount || DEFAULT_SONG_RADIO_BATCH_SIZE);

                const result = await provider.collectSongs({
                    continuation: initialSnap.playbackContext.continuation,
                    count: requestedCount,
                    playbackContext: initialSnap.playbackContext,
                    queueSongs: initialSnap.queueItems,
                    seedSong,
                    signal: controller.signal,
                });

                const latest = store.getSnapshot();
                if (
                    controller.signal.aborted ||
                    latest.playbackContext.generation !== targetGeneration ||
                    latest.queueItems.length === 0
                ) {
                    return false;
                }

                // Re-check policy with latest store state before committing (prevents late race append)
                if (
                    !forceSongFallback &&
                    !shouldAutoExtendQueue({
                        autoDjEnabled,
                        autoDjTiming,
                        context: latest.playbackContext,
                        queueLength: latest.queueItems.length,
                        remainingInOrder: latest.remainingInOrder,
                        repeat: latest.repeat,
                    })
                ) {
                    return false;
                }

                // Re-filter against any tracks manually inserted into the queue while in-flight
                const currentQueueIds = new Set<string>();
                if (!allowDuplicates) {
                    for (const qItem of latest.queueItems) {
                        currentQueueIds.add(qItem.id);
                        const vid = resolveSongVideoId(qItem);
                        if (vid) currentQueueIds.add(vid);
                    }
                }

                const songsToAppend = result.songs.filter((song) => {
                    if (allowDuplicates) return true;
                    const vid = resolveSongVideoId(song);
                    return !currentQueueIds.has(song.id) && !(vid && currentQueueIds.has(vid));
                });

                store.setContinuation(targetGeneration, result.continuation, seedSong.id);

                if (songsToAppend.length === 0) {
                    return false;
                }

                store.appendSongs(songsToAppend);
                recordRecommendedTracks(songsToAppend);
                eventEmitter.emit('AUTODJ_QUEUE_ADDED', {
                    songCount: songsToAppend.length,
                });

                return true;
            } catch (error) {
                if (isAbortError(error)) {
                    return false;
                }
                logger.error('Playback recommendation resolution failed', {
                    error: error instanceof Error ? error.message : String(error),
                    generation: targetGeneration,
                });
                return false;
            } finally {
                if (inflightGeneration === targetGeneration) {
                    inflightPromise = null;
                    inflightGeneration = -1;
                }
                if (activeAbortController === controller) {
                    activeAbortController = null;
                }
            }
        })();

        inflightPromise = work;
        return work;
    };

    const syncOnStateChange: PlaybackControllerInstance['syncOnStateChange'] = async (options) => {
        const snap = store.getSnapshot();
        if (snap.playbackContext.generation !== activeGeneration && activeGeneration !== -1) {
            cancelGeneration(snap.playbackContext.generation);
        }

        if (!snap.currentSong?.id && snap.queueItems.length === 0) {
            return false;
        }

        const allowExtend = shouldAutoExtendQueue({
            autoDjEnabled: options.autoDjEnabled,
            autoDjTiming: options.autoDjTiming,
            context: snap.playbackContext,
            queueLength: snap.queueItems.length,
            remainingInOrder: snap.remainingInOrder,
            repeat: snap.repeat,
        });

        if (!allowExtend) {
            return false;
        }

        return runExtensionForGeneration({
            allowDuplicates: options.allowDuplicates ?? false,
            autoDjEnabled: options.autoDjEnabled,
            autoDjTiming: options.autoDjTiming,
            itemCount: options.itemCount,
            mode: options.mode ?? 'songs',
            targetGeneration: snap.playbackContext.generation,
            triggerSong: snap.currentSong,
        });
    };

    const resolveAndAdvanceAtEnd = async (args: {
        generation: number;
        song: QueueSong | undefined;
    }): Promise<boolean> => {
        const { generation, song } = args;

        if (manualNextInflightPromise && manualNextInflightGeneration === generation) {
            return manualNextInflightPromise;
        }

        const task = (async () => {
            const snapBefore = store.getSnapshot();
            if (snapBefore.playbackContext.generation !== generation) {
                return false;
            }

            if (snapBefore.remainingInOrder > 0) {
                store.playIndex(snapBefore.currentIndex + 1);
                return true;
            }

            const prevLength = snapBefore.queueItems.length;
            const added = await runExtensionForGeneration({
                allowDuplicates: false,
                autoDjEnabled: true,
                autoDjTiming: 1,
                forceSongFallback: true,
                itemCount: DEFAULT_SONG_RADIO_BATCH_SIZE,
                mode: 'songs',
                targetGeneration: generation,
                triggerSong: song,
            });

            const snapAfter = store.getSnapshot();
            if (snapAfter.playbackContext.generation !== generation) {
                return false;
            }

            if (added && snapAfter.queueItems.length > prevLength) {
                if (store.playNewlyAppended) {
                    store.playNewlyAppended(prevLength);
                } else {
                    store.playIndex(prevLength);
                }
                return true;
            }

            if (snapAfter.remainingInOrder > 0) {
                store.playIndex(snapAfter.currentIndex + 1);
                return true;
            }

            return false;
        })().finally(() => {
            if (manualNextInflightGeneration === generation) {
                manualNextInflightPromise = null;
                manualNextInflightGeneration = -1;
            }
        });

        manualNextInflightGeneration = generation;
        manualNextInflightPromise = task;
        return task;
    };

    const advanceOrStopAtEnd = async (args: {
        generation: number;
        song: QueueSong | undefined;
    }): Promise<boolean> => {
        const snap = store.getSnapshot();
        if (snap.playbackContext.generation !== args.generation) {
            return false;
        }
        if (
            !canFallbackResolveOnEnd({
                context: snap.playbackContext,
                pauseOnNextSongEnd: false,
                repeat: snap.repeat,
            })
        ) {
            return false;
        }
        const ok = await resolveAndAdvanceAtEnd(args);
        if (!ok) {
            const latest = store.getSnapshot();
            if (latest.playbackContext.generation === args.generation) {
                store.stopPlayback();
            }
        }
        return ok;
    };

    const handleEndOfQueueAutoplay: PlaybackControllerInstance['handleEndOfQueueAutoplay'] = async (
        args,
    ) => advanceOrStopAtEnd(args);

    const handleManualNextAtEnd: PlaybackControllerInstance['handleManualNextAtEnd'] = async (
        args,
    ) => advanceOrStopAtEnd(args);

    return {
        cancelGeneration,
        handleEndOfQueueAutoplay,
        handleManualNextAtEnd,
        isExtending: () => inflightPromise !== null,
        syncOnStateChange,
    };
};

export const createZustandPlaybackStoreAdapter = (): PlaybackStoreAdapter => ({
    appendSongs: (songs) => {
        const stateBefore = usePlayerStoreBase.getState();
        const prevLen = stateBefore.getQueueOrder().items.length;
        stateBefore.addToQueueByType(songs, Play.LAST);
        return prevLen;
    },
    clearContinuation: (expectedGeneration) => {
        usePlayerStoreBase.getState().setPlaybackContextContinuation(expectedGeneration, null);
    },
    getSnapshot: () => {
        const state = usePlayerStoreBase.getState();
        const queueOrder = state.getQueueOrder();
        let queueIndex = state.player.index;
        let remainingInOrder: number;

        if (isShuffleEnabled(state)) {
            remainingInOrder = Math.max(0, state.queue.shuffled.length - state.player.index - 1);
            queueIndex = mapShuffledToQueueIndex(state.player.index, state.queue.shuffled);
        } else {
            remainingInOrder = Math.max(0, queueOrder.items.length - state.player.index - 1);
        }

        return {
            currentIndex: queueIndex,
            currentSong: queueOrder.items[queueIndex],
            playbackContext: state.playbackContext,
            queueItems: queueOrder.items,
            remainingInOrder,
            repeat: state.player.repeat,
            status: state.player.status,
        };
    },
    playIndex: (index) => {
        usePlayerStoreBase.getState().mediaPlayByIndex(index);
    },
    playNewlyAppended: (prevQueueLength) => {
        const state = usePlayerStoreBase.getState();
        const targetQueueIndex = isShuffleEnabled(state)
            ? mapShuffledToQueueIndex(prevQueueLength, state.queue.shuffled)
            : prevQueueLength;
        state.mediaPlayByIndex(targetQueueIndex);
    },
    setContinuation: (expectedGeneration, continuation, seedSongId) => {
        usePlayerStoreBase
            .getState()
            .setPlaybackContextContinuation(expectedGeneration, continuation, seedSongId);
    },
    stopPlayback: () => {
        usePlayerStoreBase.getState().mediaStop({ reset: true });
    },
});

export const recordCompletedSongFromTransition = (
    song: QueueSong | undefined,
    elapsedSeconds = 0,
): void => {
    if (!song?.id) return;
    recordPlayedTrack(song, {
        playedMs: Math.max(0, elapsedSeconds * 1000),
        skipped: false,
    });
};
