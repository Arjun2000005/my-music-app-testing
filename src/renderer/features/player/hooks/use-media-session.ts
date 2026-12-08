import isElectron from 'is-electron';
import { debounce } from 'lodash';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';

import { getItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { usePlayerEvents } from '/@/renderer/features/player/audio-player/hooks/use-player-events';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    buildMediaSessionArtwork,
    buildMediaSessionPositionState,
    MediaSessionSyncSnapshot,
    resolveMediaSessionDurationSeconds,
    resolveSeekTargetSeconds,
    shouldResyncMediaSessionPosition,
} from '/@/renderer/features/player/hooks/media-session-utils';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import {
    subscribeCurrentTrack,
    subscribePlayerStatus,
    usePlaybackSettings,
    usePlayerStore,
    useSettingsStore,
    useSkipButtons,
    useTimestampStoreBase,
} from '/@/renderer/store';
import { LibraryItem, QueueSong } from '/@/shared/types/domain-types';
import { PlayerStatus, PlayerType } from '/@/shared/types/types';

const mediaSession = typeof navigator !== 'undefined' ? navigator.mediaSession : undefined;

const ALL_MEDIA_SESSION_ACTIONS: MediaSessionAction[] = [
    'nexttrack',
    'pause',
    'play',
    'previoustrack',
    'seekto',
    'stop',
    'seekbackward',
    'seekforward',
];

function clearMediaSessionActionHandlers(): void {
    if (!mediaSession) return;
    for (const action of ALL_MEDIA_SESSION_ACTIONS) {
        try {
            mediaSession.setActionHandler(action, null);
        } catch {
            // Ignore unsupported actions
        }
    }
}

function clearMediaSessionPositionState(): void {
    if (!mediaSession || typeof mediaSession.setPositionState !== 'function') return;
    try {
        mediaSession.setPositionState();
    } catch {
        // Ignore engines that do not support empty setPositionState reset
    }
}

export const useMediaSession = () => {
    const { mediaSession: mediaSessionEnabled } = usePlaybackSettings();
    const player = usePlayer();
    const skip = useSkipButtons();
    const playbackType = useSettingsStore((state) => state.playback.type);
    const isRadioActive = useIsRadioActive();
    const { isPlaying: isRadioPlaying, metadata: radioMetadata, stationName } = useRadioPlayer();

    // Keep refs to current values to avoid dependency changes triggering handler re-registration
    const playerRef = useRef(player);
    const skipRef = useRef(skip);
    const isRadioActiveRef = useRef(isRadioActive);
    const isRadioPlayingRef = useRef(isRadioPlaying);
    const radioMetadataRef = useRef(radioMetadata);
    const stationNameRef = useRef(stationName);
    const isMediaSessionEnabledRef = useRef(false);
    const lastPositionSyncRef = useRef<MediaSessionSyncSnapshot | null>(null);

    // Update refs whenever values change, but don't trigger effects
    useEffect(() => {
        playerRef.current = player;
    }, [player]);

    useEffect(() => {
        skipRef.current = skip;
    }, [skip]);

    useEffect(() => {
        isRadioActiveRef.current = isRadioActive;
    }, [isRadioActive]);

    useEffect(() => {
        isRadioPlayingRef.current = isRadioPlaying;
    }, [isRadioPlaying]);

    useEffect(() => {
        radioMetadataRef.current = radioMetadata;
    }, [radioMetadata]);

    useEffect(() => {
        stationNameRef.current = stationName;
    }, [stationName]);

    const isMediaSessionEnabled = useMemo(() => {
        if (!mediaSession) {
            return false;
        }

        // Always enable media session on web
        if (!isElectron()) {
            return true;
        }

        return Boolean(mediaSessionEnabled && playbackType === PlayerType.WEB);
    }, [mediaSessionEnabled, playbackType]);

    isMediaSessionEnabledRef.current = isMediaSessionEnabled;

    const syncPositionState = useCallback((positionOverride?: number, songOverride?: QueueSong) => {
        if (
            !mediaSession ||
            !isMediaSessionEnabledRef.current ||
            typeof mediaSession.setPositionState !== 'function'
        ) {
            return;
        }

        if (isRadioActiveRef.current && isRadioPlayingRef.current) {
            clearMediaSessionPositionState();
            lastPositionSyncRef.current = null;
            return;
        }

        const playerState = usePlayerStore.getState();
        const song = songOverride ?? playerState.getCurrentSong();
        if (!song) {
            clearMediaSessionPositionState();
            lastPositionSyncRef.current = null;
            return;
        }

        const durationSeconds = resolveMediaSessionDurationSeconds(song.duration);
        const positionSeconds =
            positionOverride != null && Number.isFinite(positionOverride)
                ? positionOverride
                : useTimestampStoreBase.getState().timestamp;

        const positionState = buildMediaSessionPositionState({
            durationSeconds,
            playbackRate: playerState.player.speed,
            positionSeconds,
        });

        if (!positionState) {
            return;
        }

        try {
            mediaSession.setPositionState(positionState);
            lastPositionSyncRef.current = {
                ...positionState,
                status: playerState.player.status,
                syncedAtMs: performance.now(),
            };
        } catch {
            // Ignore invalid transient MediaSession position state
        }
    }, []);

    const updateMediaSessionMetadata = useCallback(
        (song: QueueSong | undefined) => {
            if (!mediaSession || !isMediaSessionEnabledRef.current) {
                return;
            }

            const status = usePlayerStore.getState().player.status;

            // Handle radio metadata when radio is active and playing
            if (isRadioActiveRef.current && isRadioPlayingRef.current) {
                const title = radioMetadataRef.current?.title || stationNameRef.current || 'Radio';
                const artist = radioMetadataRef.current?.artist || stationNameRef.current || '';

                mediaSession.metadata = new MediaMetadata({
                    album: stationNameRef.current || '',
                    artist,
                    artwork: [],
                    title,
                });
                mediaSession.playbackState = 'playing';
                clearMediaSessionPositionState();
                lastPositionSyncRef.current = null;
                return;
            }

            // Handle regular song metadata
            if (!song) {
                mediaSession.metadata = null;
                mediaSession.playbackState = 'none';
                clearMediaSessionPositionState();
                lastPositionSyncRef.current = null;
                return;
            }

            const imageUrl = getItemImageUrl({
                id: song?.imageId || undefined,
                imageUrl: song?.imageUrl,
                itemType: LibraryItem.SONG,
                type: 'itemCard',
            });

            mediaSession.metadata = new MediaMetadata({
                album: song?.album ?? '',
                artist: song?.artistName ?? '',
                artwork: buildMediaSessionArtwork(imageUrl),
                title: song?.name ?? '',
            });
            mediaSession.playbackState = status === PlayerStatus.PLAYING ? 'playing' : 'paused';
            syncPositionState(undefined, song);
        },
        [syncPositionState],
    );

    // Debounced version to handle rapid skipping - only the last skip in a burst commits
    // to the media session. Without this, rapid MediaMetadata assignments can tear the
    // browser's media session state and permanently drop the handlers.
    const debouncedUpdateMetadata = useRef(
        debounce((song: QueueSong | undefined) => {
            updateMediaSessionMetadata(song);
        }, 100),
    ).current;

    // Cancel any pending debounced update on unmount
    useEffect(() => {
        return () => {
            debouncedUpdateMetadata.cancel();
        };
    }, [debouncedUpdateMetadata]);

    // Register/unregister handlers and sync initial state whenever isMediaSessionEnabled changes
    useEffect(() => {
        if (!mediaSession) {
            return;
        }

        if (!isMediaSessionEnabled) {
            clearMediaSessionActionHandlers();
            clearMediaSessionPositionState();
            lastPositionSyncRef.current = null;
            mediaSession.playbackState = 'none';
            return;
        }

        mediaSession.setActionHandler('nexttrack', () => {
            if (isRadioActiveRef.current && isRadioPlayingRef.current) {
                return;
            }

            playerRef.current.mediaNext(false);
        });

        mediaSession.setActionHandler('pause', () => {
            playerRef.current.mediaPause();
        });

        mediaSession.setActionHandler('play', () => {
            playerRef.current.mediaPlay();
        });

        mediaSession.setActionHandler('previoustrack', () => {
            if (isRadioActiveRef.current && isRadioPlayingRef.current) {
                return;
            }

            playerRef.current.mediaPrevious(false);
        });

        mediaSession.setActionHandler('seekto', (details) => {
            if (isRadioActiveRef.current && isRadioPlayingRef.current) {
                return;
            }

            const currentSong = usePlayerStore.getState().getCurrentSong();
            const durationSeconds = resolveMediaSessionDurationSeconds(currentSong?.duration);

            let targetTime: null | number = null;
            if (details.seekTime != null && Number.isFinite(details.seekTime)) {
                targetTime = details.seekTime;
            } else if (details.seekOffset != null && Number.isFinite(details.seekOffset)) {
                targetTime = useTimestampStoreBase.getState().timestamp + details.seekOffset;
            }

            if (targetTime === null) {
                return;
            }

            const clampedTime = resolveSeekTargetSeconds(targetTime, durationSeconds);
            playerRef.current.mediaSeekToTimestamp(clampedTime);
            syncPositionState(clampedTime, currentSong);
        });

        mediaSession.setActionHandler('stop', () => {
            playerRef.current.mediaStop();
        });

        mediaSession.setActionHandler('seekbackward', (details) => {
            if (isRadioActiveRef.current && isRadioPlayingRef.current) {
                return;
            }

            const currentSong = usePlayerStore.getState().getCurrentSong();
            const durationSeconds = resolveMediaSessionDurationSeconds(currentSong?.duration);
            const currentTimestamp = useTimestampStoreBase.getState().timestamp;
            const offset = details.seekOffset || skipRef.current?.skipBackwardSeconds || 5;
            const targetTime = resolveSeekTargetSeconds(currentTimestamp - offset, durationSeconds);

            playerRef.current.mediaSeekToTimestamp(targetTime);
            syncPositionState(targetTime, currentSong);
        });

        mediaSession.setActionHandler('seekforward', (details) => {
            if (isRadioActiveRef.current && isRadioPlayingRef.current) {
                return;
            }

            const currentSong = usePlayerStore.getState().getCurrentSong();
            const durationSeconds = resolveMediaSessionDurationSeconds(currentSong?.duration);
            const currentTimestamp = useTimestampStoreBase.getState().timestamp;
            const offset = details.seekOffset || skipRef.current?.skipForwardSeconds || 5;
            const targetTime = resolveSeekTargetSeconds(currentTimestamp + offset, durationSeconds);

            playerRef.current.mediaSeekToTimestamp(targetTime);
            syncPositionState(targetTime, currentSong);
        });

        updateMediaSessionMetadata(usePlayerStore.getState().getCurrentSong());

        return () => {
            clearMediaSessionActionHandlers();
        };
    }, [isMediaSessionEnabled, syncPositionState, updateMediaSessionMetadata]);

    // Update metadata when radio metadata changes
    useEffect(() => {
        if (!isMediaSessionEnabled) {
            return;
        }

        if (isRadioActiveRef.current && isRadioPlayingRef.current) {
            debouncedUpdateMetadata(undefined);
        }
    }, [radioMetadata, isRadioPlaying, isMediaSessionEnabled, debouncedUpdateMetadata]);

    // Subscribe directly to track & status changes with stable subscriptions
    useEffect(() => {
        if (!mediaSession) {
            return;
        }

        const unsubscribeCurrentSong = subscribeCurrentTrack(({ song }) => {
            if (!isMediaSessionEnabledRef.current) {
                return;
            }

            if (isRadioActiveRef.current && isRadioPlayingRef.current) {
                return;
            }

            lastPositionSyncRef.current = null;
            debouncedUpdateMetadata(song);
        });

        const unsubscribeStatus = subscribePlayerStatus(({ status }) => {
            if (!isMediaSessionEnabledRef.current) {
                return;
            }

            const currentSong = usePlayerStore.getState().getCurrentSong();
            mediaSession.playbackState =
                status === PlayerStatus.PLAYING ? 'playing' : currentSong ? 'paused' : 'none';
            syncPositionState(undefined, currentSong);
        });

        return () => {
            unsubscribeCurrentSong();
            unsubscribeStatus();
        };
    }, [debouncedUpdateMetadata, syncPositionState]);

    usePlayerEvents(
        {
            onPlayerPlay: () => {
                if (!isMediaSessionEnabledRef.current) {
                    return;
                }

                syncPositionState();
            },
            onPlayerProgress: ({ timestamp }) => {
                if (!isMediaSessionEnabledRef.current) {
                    return;
                }

                const state = usePlayerStore.getState();
                const currentSong = state.getCurrentSong();
                const durationSeconds = resolveMediaSessionDurationSeconds(currentSong?.duration);

                if (
                    shouldResyncMediaSessionPosition({
                        currentPositionSeconds: timestamp,
                        currentStatus: state.player.status,
                        durationSeconds,
                        lastSync: lastPositionSyncRef.current,
                        nowMs: performance.now(),
                        playbackRate: state.player.speed,
                        playingStatus: PlayerStatus.PLAYING,
                    })
                ) {
                    syncPositionState(timestamp, currentSong);
                }
            },
            onPlayerQueueChange: () => {
                if (!isMediaSessionEnabledRef.current) {
                    return;
                }

                const currentSong = usePlayerStore.getState().getCurrentSong();
                const durationSeconds = resolveMediaSessionDurationSeconds(currentSong?.duration);
                if (
                    durationSeconds > 0 &&
                    (!lastPositionSyncRef.current ||
                        Math.abs(lastPositionSyncRef.current.duration - durationSeconds) > 0.5)
                ) {
                    syncPositionState(undefined, currentSong);
                }
            },
            onPlayerRepeated: () => {
                if (!isMediaSessionEnabledRef.current) {
                    return;
                }

                if (isRadioActiveRef.current && isRadioPlayingRef.current) {
                    return;
                }

                const currentSong = usePlayerStore.getState().getCurrentSong();
                lastPositionSyncRef.current = null;
                debouncedUpdateMetadata(currentSong);
                syncPositionState(0, currentSong);
            },
            onPlayerSeekToTimestamp: ({ timestamp }) => {
                if (!isMediaSessionEnabledRef.current) {
                    return;
                }

                syncPositionState(timestamp);
            },
            onPlayerSpeed: () => {
                if (!isMediaSessionEnabledRef.current) {
                    return;
                }

                syncPositionState();
            },
            onQueueRestored: ({ position }) => {
                if (!isMediaSessionEnabledRef.current) {
                    return;
                }

                syncPositionState(position);
            },
        },
        [debouncedUpdateMetadata, syncPositionState],
    );
};

const MediaSessionHookInner = () => {
    useMediaSession();
    return null;
};

export const MediaSessionHook = () => {
    // Always render the hook - let the internal guard logic decide whether to act.
    // Conditional rendering here causes unmount/remount cycles that destroy handlers mid-session.
    return React.createElement(MediaSessionHookInner);
};
