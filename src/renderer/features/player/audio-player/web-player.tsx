import type { Dispatch } from 'react';
import type ReactPlayer from 'react-player';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { playerHandoff } from './engine/player-handoff';

import { prefetchNextTrackAssets } from '/@/renderer/api/echo/echo-controller';
import { eventEmitter } from '/@/renderer/events/event-emitter';
import {
    WebPlayerEngine,
    WebPlayerEngineHandle,
} from '/@/renderer/features/player/audio-player/engine/web-player-engine';
import { usePlayerEvents } from '/@/renderer/features/player/audio-player/hooks/use-player-events';
import { useSongUrl } from '/@/renderer/features/player/audio-player/hooks/use-stream-url';
import { PlayerOnProgressProps } from '/@/renderer/features/player/audio-player/types';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';
import {
    updateQueueSong,
    useMpvSettings,
    usePlaybackSettings,
    usePlayerActions,
    usePlayerData,
    usePlayerMuted,
    usePlayerProperties,
    usePlayerRepeat,
    usePlayerStoreBase,
    usePlayerVolume,
} from '/@/renderer/store';
import { toast } from '/@/shared/components/toast/toast';
import { QueueSong } from '/@/shared/types/domain-types';
import { CrossfadeStyle, PlayerRepeat, PlayerStatus, PlayerStyle } from '/@/shared/types/types';

type CrossfadeState = {
    fadeSpan: number;
    playAttempted: boolean;
    player: string;
    startedAtTimeLeft: null | number;
};

type GaplessState = {
    player: 1 | 2;
    primed: boolean;
    started: boolean;
    warming: boolean;
};

const PLAY_PAUSE_FADE_DURATION = 300;
const PLAY_PAUSE_FADE_INTERVAL = 10;
const GAPLESS_TAIL_FADE_SEC = 0.05;

export function WebPlayer() {
    const playerRef = useRef<null | WebPlayerEngineHandle>(null);
    const { t } = useTranslation();
    const { num, player1, player2, status } = usePlayerData();
    const repeat = usePlayerRepeat();
    const repeatOneProgressRef = useRef({ player1: 0, player2: 0 });
    const crossfadeStateRef = useRef<CrossfadeState | null>(null);
    const gaplessStateRef = useRef<GaplessState | null>(null);
    const lastEndedEventRef = useRef<{ ts: number; uniqueId: null | string }>({
        ts: 0,
        uniqueId: null,
    });
    const { mediaAutoNext, mediaPause, setTimestamp } = usePlayerActions();
    const playback = useMpvSettings();
    const { webAudio } = useWebAudio();

    const { crossfadeDuration, crossfadeStyle, speed, transitionType } = usePlayerProperties();
    const isMuted = usePlayerMuted();
    const volume = usePlayerVolume();
    const { audioFadeOnStatusChange, preservePitch, transcode } = usePlaybackSettings();

    const pendingLocalSeekRef = useRef(-1);

    const [localPlayerStatus, setLocalPlayerStatus] = useState<PlayerStatus>(() => {
        if (playerHandoff.pendingLocalSeek > 0) {
            pendingLocalSeekRef.current = playerHandoff.pendingLocalSeek;
            playerHandoff.pendingLocalSeek = -1;
            return PlayerStatus.PAUSED;
        }
        return status;
    });
    const [isTransitioning, setIsTransitioning] = useState<boolean | string>(false);
    const fadeIntervalRef = useRef<NodeJS.Timeout | null>(null);

    const [player1Source, setPlayer1Source] = useState<MediaElementAudioSourceNode | null>(null);
    const [player2Source, setPlayer2Source] = useState<MediaElementAudioSourceNode | null>(null);

    const fadeAndSetStatus = useCallback(
        async (startVolume: number, endVolume: number, duration: number, status: PlayerStatus) => {
            // Cancel any in-progress fade
            if (fadeIntervalRef.current) {
                clearInterval(fadeIntervalRef.current);
                fadeIntervalRef.current = null;
            }

            // Set initial volume immediately to ensure we start from the correct position
            // This is especially important when cancelling a previous fade
            playerRef.current?.setVolume(startVolume);

            const steps = duration / PLAY_PAUSE_FADE_INTERVAL;
            const volumeStep = (endVolume - startVolume) / steps;
            let currentStep = 0;

            const promise = new Promise<void>((resolve) => {
                fadeIntervalRef.current = setInterval(() => {
                    currentStep++;
                    const newVolume = startVolume + volumeStep * currentStep;

                    playerRef.current?.setVolume(newVolume);

                    if (currentStep >= steps) {
                        if (fadeIntervalRef.current) {
                            clearInterval(fadeIntervalRef.current);
                            fadeIntervalRef.current = null;
                        }
                        // Ensure final volume is exactly the target
                        playerRef.current?.setVolume(endVolume);
                        resolve();
                    }
                }, PLAY_PAUSE_FADE_INTERVAL);
            });

            if (status === PlayerStatus.PLAYING) {
                setLocalPlayerStatus(status);
                await promise;
            } else {
                await promise;
                setLocalPlayerStatus(status);
                playerRef.current?.setVolume(startVolume);
            }
        },
        [],
    );

    const handleRepeatOne = useCallback(
        (playerId: 1 | 2, playedSeconds: number, duration: number) => {
            if (repeat !== PlayerRepeat.ONE || duration <= 0 || num !== playerId) {
                return;
            }

            const key = playerId === 1 ? 'player1' : 'player2';
            const last = repeatOneProgressRef.current[key];
            repeatOneProgressRef.current[key] = playedSeconds;

            if (last > duration * 0.85 && playedSeconds < duration * 0.15) {
                setTimestamp(0);
                eventEmitter.emit('PLAYER_REPEATED', {
                    index: usePlayerStoreBase.getState().player.index,
                });
            }
        },
        [num, repeat, setTimestamp],
    );

    const onProgressPlayer1 = useCallback(
        (e: PlayerOnProgressProps) => {
            if (!playerRef.current?.player1()) {
                return;
            }

            if (usePlayerStoreBase.getState().player.status !== PlayerStatus.PLAYING) {
                return;
            }

            if (num === 1) {
                setTimestamp(e.playedSeconds);
            }

            if (repeat === PlayerRepeat.ONE) {
                handleRepeatOne(1, e.playedSeconds, getDuration(playerRef.current.player1().ref));
                return;
            }

            switch (transitionType) {
                case PlayerStyle.CROSSFADE:
                    crossfadeHandler({
                        crossfadeDuration: crossfadeDuration,
                        crossfadeStateRef,
                        crossfadeStyle,
                        currentPlayer: playerRef.current.player1(),
                        currentPlayerNum: num,
                        currentTime: e.playedSeconds,
                        duration: getDuration(playerRef.current.player1().ref),
                        hasNextSong: Boolean(player2),
                        isTransitioning,
                        nextPlayer: playerRef.current.player2(),
                        playerNum: 1,
                        setIsTransitioning,
                        volume,
                    });
                    break;
                case PlayerStyle.GAPLESS:
                    gaplessHandler({
                        currentTime: e.playedSeconds,
                        duration: getDuration(playerRef.current.player1().ref),
                        hasNextSong: Boolean(player2),
                        isTransitioning,
                        nextPlayer: playerRef.current.player2(),
                        setIsTransitioning,
                    });
                    break;
            }
        },
        [
            crossfadeDuration,
            crossfadeStyle,
            handleRepeatOne,
            isTransitioning,
            num,
            player2,
            repeat,
            setTimestamp,
            transitionType,
            volume,
        ],
    );

    const onProgressPlayer2 = useCallback(
        (e: PlayerOnProgressProps) => {
            if (!playerRef.current?.player2()) {
                return;
            }

            if (usePlayerStoreBase.getState().player.status !== PlayerStatus.PLAYING) {
                return;
            }

            if (num === 2) {
                setTimestamp(e.playedSeconds);
            }

            if (repeat === PlayerRepeat.ONE) {
                handleRepeatOne(2, e.playedSeconds, getDuration(playerRef.current.player2().ref));
                return;
            }

            switch (transitionType) {
                case PlayerStyle.CROSSFADE:
                    crossfadeHandler({
                        crossfadeDuration: crossfadeDuration,
                        crossfadeStateRef,
                        crossfadeStyle,
                        currentPlayer: playerRef.current.player2(),
                        currentPlayerNum: num,
                        currentTime: e.playedSeconds,
                        duration: getDuration(playerRef.current.player2().ref),
                        hasNextSong: Boolean(player1),
                        isTransitioning,
                        nextPlayer: playerRef.current.player1(),
                        playerNum: 2,
                        setIsTransitioning,
                        volume,
                    });
                    break;
                case PlayerStyle.GAPLESS:
                    gaplessHandler({
                        currentTime: e.playedSeconds,
                        duration: getDuration(playerRef.current.player2().ref),
                        hasNextSong: Boolean(player1),
                        isTransitioning,
                        nextPlayer: playerRef.current.player1(),
                        setIsTransitioning,
                    });
                    break;
            }
        },
        [
            crossfadeDuration,
            crossfadeStyle,
            handleRepeatOne,
            isTransitioning,
            num,
            player1,
            repeat,
            setTimestamp,
            transitionType,
            volume,
        ],
    );

    const handleOnEndedPlayer1 = useCallback(() => {
        const snapshot = usePlayerStoreBase.getState();
        if (snapshot.player.playerNum !== 1 || snapshot.player.status !== PlayerStatus.PLAYING) {
            return;
        }
        const activeUniqueId = snapshot.getCurrentSong()?._uniqueId ?? null;
        const now = Date.now();
        if (
            activeUniqueId &&
            lastEndedEventRef.current.uniqueId === activeUniqueId &&
            now - lastEndedEventRef.current.ts < 500
        ) {
            return;
        }
        lastEndedEventRef.current = { ts: now, uniqueId: activeUniqueId };
        crossfadeStateRef.current = null;
        gaplessStateRef.current = null;

        mediaAutoNext();
        const storeStatus = usePlayerStoreBase.getState().player.status;
        if (storeStatus === PlayerStatus.PAUSED) {
            setLocalPlayerStatus(PlayerStatus.PAUSED);
            playerRef.current?.pause();
        } else {
            playerRef.current?.player1()?.ref?.getInternalPlayer().pause();

            // If mediaAutoNext resulted in a stopped/paused state (e.g. end of queue,
            // or pauseOnNextSongEnd flag), stop all audio instead of restoring volume.
            const currentStatus = usePlayerStoreBase.getState().player.status;
            if (currentStatus !== PlayerStatus.PLAYING) {
                playerRef.current?.pause();
            } else {
                playerRef.current?.setVolume(volume);
                const nextInternal = playerRef.current?.player2()?.ref?.getInternalPlayer() as
                    | HTMLAudioElement
                    | undefined;
                if (nextInternal?.paused) {
                    nextInternal.play().catch(() => {});
                }
            }
            setIsTransitioning(false);
        }
    }, [mediaAutoNext, volume]);
    const handleOnEndedPlayer2 = useCallback(() => {
        const snapshot = usePlayerStoreBase.getState();
        if (snapshot.player.playerNum !== 2 || snapshot.player.status !== PlayerStatus.PLAYING) {
            return;
        }
        const activeUniqueId = snapshot.getCurrentSong()?._uniqueId ?? null;
        const now = Date.now();
        if (
            activeUniqueId &&
            lastEndedEventRef.current.uniqueId === activeUniqueId &&
            now - lastEndedEventRef.current.ts < 500
        ) {
            return;
        }
        lastEndedEventRef.current = { ts: now, uniqueId: activeUniqueId };
        crossfadeStateRef.current = null;
        gaplessStateRef.current = null;

        mediaAutoNext();
        const storeStatus = usePlayerStoreBase.getState().player.status;
        if (storeStatus === PlayerStatus.PAUSED) {
            setLocalPlayerStatus(PlayerStatus.PAUSED);
            playerRef.current?.pause();
        } else {
            playerRef.current?.player2()?.ref?.getInternalPlayer().pause();

            const currentStatus = usePlayerStoreBase.getState().player.status;
            if (currentStatus !== PlayerStatus.PLAYING) {
                playerRef.current?.pause();
            } else {
                playerRef.current?.setVolume(volume);
                const nextInternal = playerRef.current?.player1()?.ref?.getInternalPlayer() as
                    | HTMLAudioElement
                    | undefined;
                if (nextInternal?.paused) {
                    nextInternal.play().catch(() => {});
                }
            }
            setIsTransitioning(false);
        }
    }, [mediaAutoNext, volume]);

    const player = usePlayer();

    usePlayerEvents(
        {
            onCurrentSongChange: () => {
                crossfadeStateRef.current = null;
                gaplessStateRef.current = null;
                setIsTransitioning(false);
                const activeNum = usePlayerStoreBase.getState().player.playerNum;
                const activeInternal = (
                    activeNum === 1 ? playerRef.current?.player1() : playerRef.current?.player2()
                )?.ref?.getInternalPlayer() as HTMLAudioElement | undefined;
                const activeSrc = activeInternal?.currentSrc || '';
                if (
                    activeInternal &&
                    !activeSrc.startsWith('data:') &&
                    Number.isFinite(activeInternal.currentTime) &&
                    activeInternal.currentTime > 0.5
                ) {
                    setTimestamp(activeInternal.currentTime);
                } else {
                    setTimestamp(0);
                }
            },
            onPlayerQueueChange: () => {
                if (usePlayerStoreBase.getState().player.status !== PlayerStatus.PLAYING) {
                    setIsTransitioning(false);
                }
            },
            onPlayerSeekToTimestamp: (properties) => {
                crossfadeStateRef.current = null;
                gaplessStateRef.current = null;
                setIsTransitioning(false);

                const timestamp = properties.timestamp;
                setTimestamp(timestamp);

                // Reset transition state if seeking during a crossfade transition
                if (isTransitioning && transitionType === PlayerStyle.CROSSFADE) {
                    setIsTransitioning(false);

                    if (num === 1) {
                        playerRef.current?.player1()?.setVolume(volume);
                        playerRef.current?.player2()?.setVolume(0);
                        playerRef.current?.player2()?.ref?.getInternalPlayer()?.pause();
                    } else {
                        playerRef.current?.player2()?.setVolume(volume);
                        playerRef.current?.player1()?.setVolume(0);
                        playerRef.current?.player1()?.ref?.getInternalPlayer()?.pause();
                    }
                }

                let type: 'fraction' | 'seconds' | undefined = undefined;

                if (timestamp < 1) {
                    type = 'seconds';
                }

                const activeNum = usePlayerStoreBase.getState().player.playerNum;
                const activeDeck =
                    activeNum === 1 ? playerRef.current?.player1() : playerRef.current?.player2();
                const reactPlayer = activeDeck?.ref;
                if (reactPlayer) {
                    const internal = reactPlayer.getInternalPlayer() as
                        | HTMLAudioElement
                        | undefined;
                    if (timestamp === 0 && internal && typeof internal.currentTime === 'number') {
                        try {
                            internal.currentTime = 0;
                        } catch {
                            // Fall through to ReactPlayer seekTo below
                        }
                    }
                    reactPlayer.seekTo(timestamp, type);
                }
            },
            onPlayerStatus: async (properties) => {
                crossfadeStateRef.current = null;
                gaplessStateRef.current = null;
                setIsTransitioning(false);

                const status = properties.status;

                // Reset crossfade transition if paused/stopped during a crossfade transition
                if (
                    status !== PlayerStatus.PLAYING &&
                    isTransitioning &&
                    transitionType === PlayerStyle.CROSSFADE
                ) {
                    if (num === 1) {
                        playerRef.current?.player1()?.setVolume(volume);
                        playerRef.current?.player2()?.setVolume(0);
                        playerRef.current?.player2()?.ref?.getInternalPlayer()?.pause();
                    } else {
                        playerRef.current?.player2()?.setVolume(volume);
                        playerRef.current?.player1()?.setVolume(0);
                        playerRef.current?.player1()?.ref?.getInternalPlayer()?.pause();
                    }
                }

                if (audioFadeOnStatusChange) {
                    if (status === PlayerStatus.PLAYING) {
                        fadeAndSetStatus(0, volume, PLAY_PAUSE_FADE_DURATION, PlayerStatus.PLAYING);
                    } else {
                        fadeAndSetStatus(volume, 0, PLAY_PAUSE_FADE_DURATION, status);
                    }
                } else {
                    if (status === PlayerStatus.PLAYING) {
                        playerRef.current?.setVolume(volume);
                        setLocalPlayerStatus(PlayerStatus.PLAYING);
                    } else {
                        playerRef.current?.setVolume(volume);
                        setLocalPlayerStatus(status);
                    }
                }
            },
            onPlayerVolume: (properties) => {
                const volume = properties.volume;
                playerRef.current?.setVolume(volume);
            },
            onQueueCleared: () => {
                player.mediaStop();
            },
        },
        [volume, num, isTransitioning, transitionType, audioFadeOnStatusChange],
    );

    // Cleanup fade interval on unmount
    useEffect(() => {
        return () => {
            if (fadeIntervalRef.current) {
                clearInterval(fadeIntervalRef.current);
                fadeIntervalRef.current = null;
            }
        };
    }, []);

    useEffect(() => {
        if (status !== PlayerStatus.PLAYING) {
            return;
        }

        const interval = setInterval(() => {
            const activePlayer =
                num === 1 ? playerRef.current?.player1() : playerRef.current?.player2();
            const internalPlayer =
                activePlayer?.ref?.getInternalPlayer() as HTMLAudioElement | null;

            if (!internalPlayer) {
                return;
            }

            const currentTime = internalPlayer.currentTime;

            if (
                transitionType === PlayerStyle.CROSSFADE ||
                transitionType === PlayerStyle.GAPLESS
            ) {
                setTimestamp(currentTime);
            }
        }, 500);

        return () => clearInterval(interval);
    }, [status, num, setTimestamp, transitionType]);

    // Drive active gapless and crossfade transitions on rAF from live audio clock for smooth handoff.
    useEffect(() => {
        if (
            status !== PlayerStatus.PLAYING ||
            !isTransitioning ||
            repeat === PlayerRepeat.ONE ||
            (transitionType !== PlayerStyle.GAPLESS && transitionType !== PlayerStyle.CROSSFADE)
        ) {
            return undefined;
        }

        let rafId = 0;
        let cancelled = false;

        const tick = () => {
            if (cancelled) {
                return;
            }
            const store = usePlayerStoreBase.getState().player;
            if (store.status !== PlayerStatus.PLAYING) {
                return;
            }

            const activeNum: 1 | 2 = num === 1 ? 1 : 2;
            const currentPlayer =
                activeNum === 1 ? playerRef.current?.player1() : playerRef.current?.player2();
            const nextPlayer =
                activeNum === 1 ? playerRef.current?.player2() : playerRef.current?.player1();
            const hasNextSong = activeNum === 1 ? Boolean(player2) : Boolean(player1);

            if (!currentPlayer || !nextPlayer) {
                rafId = requestAnimationFrame(tick);
                return;
            }

            const activeInternal = getPlayableInternalAudio(currentPlayer);
            if (
                !activeInternal ||
                !Number.isFinite(activeInternal.duration) ||
                activeInternal.duration < 2
            ) {
                rafId = requestAnimationFrame(tick);
                return;
            }

            if (transitionType === PlayerStyle.CROSSFADE) {
                crossfadeHandler({
                    crossfadeDuration,
                    crossfadeStateRef,
                    crossfadeStyle,
                    currentPlayer,
                    currentPlayerNum: num,
                    currentTime: activeInternal.currentTime,
                    duration: activeInternal.duration,
                    hasNextSong,
                    isTransitioning,
                    nextPlayer,
                    playerNum: activeNum,
                    setIsTransitioning,
                    volume,
                });
                rafId = requestAnimationFrame(tick);
                return;
            }

            if (!hasNextSong || store.pauseOnNextSongEnd) {
                rafId = requestAnimationFrame(tick);
                return;
            }

            const nextInternal = getPlayableInternalAudio(nextPlayer);
            if (!nextInternal) {
                rafId = requestAnimationFrame(tick);
                return;
            }

            let state = gaplessStateRef.current;
            if (!state || state.player !== activeNum) {
                state = { player: activeNum, primed: false, started: false, warming: false };
                gaplessStateRef.current = state;
            }

            const timeLeft = activeInternal.duration - activeInternal.currentTime;
            const ctxLatency = Math.min(
                0.12,
                Math.max(
                    0,
                    (webAudio?.context?.baseLatency || 0) + (webAudio?.context?.outputLatency || 0),
                ),
            );
            const startLeadSec = Math.min(0.14, Math.max(0.055, 0.045 + ctxLatency));

            // Silently prime the next deck's decoder/audio graph before the boundary so handoff starts immediately.
            if (
                !state.primed &&
                !state.warming &&
                !state.started &&
                timeLeft > 0.6 &&
                timeLeft <= 1.6 &&
                nextInternal.paused &&
                nextInternal.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
            ) {
                const warmState = state;
                warmState.warming = true;
                nextPlayer.setVolume(0);
                try {
                    nextInternal.currentTime = 0;
                } catch {
                    // Ignore reset failure if stream is not seekable yet
                }
                nextInternal
                    .play()
                    .then(() => {
                        warmState.warming = false;
                        warmState.primed = true;
                        const liveStore = usePlayerStoreBase.getState().player;
                        if (
                            cancelled ||
                            gaplessStateRef.current !== warmState ||
                            warmState.started ||
                            liveStore.status !== PlayerStatus.PLAYING ||
                            liveStore.playerNum !== activeNum
                        ) {
                            return;
                        }
                        const liveTimeLeft = activeInternal.duration - activeInternal.currentTime;
                        if (liveTimeLeft <= 0.35) {
                            warmState.started = true;
                            nextPlayer.setVolume(volume);
                            return;
                        }
                        nextInternal.pause();
                        try {
                            nextInternal.currentTime = 0;
                        } catch {
                            // Ignore reset failure
                        }
                    })
                    .catch(() => {
                        warmState.warming = false;
                        warmState.primed = true;
                    });
            }

            if (!state.started && timeLeft <= startLeadSec) {
                state.started = true;
                if (nextInternal.paused && nextInternal.currentTime > 0.1) {
                    try {
                        nextInternal.currentTime = 0;
                    } catch {
                        // Ignore reset failure
                    }
                }
                nextPlayer.setVolume(volume);
                if (nextInternal.paused) {
                    nextInternal.play().catch(() => {});
                }
            }

            if (state.started && timeLeft >= 0 && timeLeft <= GAPLESS_TAIL_FADE_SEC) {
                currentPlayer.setVolume(volume * Math.max(0, timeLeft / GAPLESS_TAIL_FADE_SEC));
            }

            rafId = requestAnimationFrame(tick);
        };

        rafId = requestAnimationFrame(tick);
        return () => {
            cancelled = true;
            cancelAnimationFrame(rafId);
        };
    }, [
        crossfadeDuration,
        crossfadeStyle,
        isTransitioning,
        num,
        player1,
        player2,
        repeat,
        status,
        transitionType,
        volume,
        webAudio,
    ]);

    useEffect(() => {
        if (status !== PlayerStatus.PLAYING || localPlayerStatus === PlayerStatus.PLAYING) {
            return;
        }
        if (fadeIntervalRef.current) {
            clearInterval(fadeIntervalRef.current);
            fadeIntervalRef.current = null;
        }
        playerRef.current?.setVolume(volume);
        setLocalPlayerStatus(PlayerStatus.PLAYING);
    }, [status, localPlayerStatus, volume]);

    const calculateReplayGain = useCallback(
        (song: QueueSong): number => {
            if (playback.replayGainMode === 'no') {
                return 1;
            }

            let gain: number | undefined;
            let peak: number | undefined;

            if (playback.replayGainMode === 'track') {
                gain = song.gain?.track ?? song.gain?.album;
                peak = song.peak?.track ?? song.peak?.album;
            } else {
                gain = song.gain?.album ?? song.gain?.track;
                peak = song.peak?.album ?? song.peak?.track;
            }

            if (gain === undefined) {
                gain = playback.replayGainFallbackDB;

                if (!gain) {
                    return 1;
                }
            }

            if (peak === undefined) {
                peak = 1;
            }

            const preAmp = playback.replayGainPreampDB ?? 0;

            // https://wiki.hydrogenaud.io/index.php?title=ReplayGain_1.0_specification&section=19
            // Normalized to max gain
            let expectedGain = 10 ** ((gain + preAmp) / 20);

            // Nothing in the system should allow this. But, in the case that preAmp is a
            // bad value (not a number, for example), a NaN gain will cause the entire system to panic
            if (isNaN(expectedGain)) {
                expectedGain = 1;
            }

            if (playback.replayGainClip) {
                return Math.min(expectedGain, 1 / peak);
            }
            return expectedGain;
        },
        [
            playback.replayGainClip,
            playback.replayGainFallbackDB,
            playback.replayGainMode,
            playback.replayGainPreampDB,
        ],
    );

    useEffect(() => {
        if (!webAudio || !player1 || !player1Source) return;

        const newGain = calculateReplayGain(player1);

        // Apply per player slot whenever its song/source is ready so pre-started
        // inactive players have correct gain before gapless/crossfade transitions.
        try {
            webAudio.gains[0].gain.setValueAtTime(
                Math.max(0, newGain),
                webAudio.context.currentTime,
            );
        } catch (error) {
            console.error('Error setting gain', error);
        }
    }, [calculateReplayGain, player1, player1Source, webAudio]);

    useEffect(() => {
        if (!webAudio || !player2 || !player2Source) return;

        const newGain = calculateReplayGain(player2);

        try {
            webAudio.gains[1].gain.setValueAtTime(
                Math.max(0, newGain),
                webAudio.context.currentTime,
            );
        } catch (error) {
            console.error('Error setting gain', error);
        }
    }, [calculateReplayGain, player2, player2Source, webAudio]);

    const [readyTrackUniqueId, setReadyTrackUniqueId] = useState('');
    const [hasBootstrappedPlayback, setHasBootstrappedPlayback] = useState(false);
    const activeSong = num === 1 ? player1 : player2;
    const inactiveSong = num === 1 ? player2 : player1;
    const isActiveTrackReady = Boolean(
        activeSong?._uniqueId && readyTrackUniqueId === activeSong._uniqueId,
    );
    const shouldPreloadInactive =
        isActiveTrackReady || hasBootstrappedPlayback || Boolean(isTransitioning);

    useEffect(() => {
        if (isActiveTrackReady && !hasBootstrappedPlayback) {
            setHasBootstrappedPlayback(true);
        }
    }, [hasBootstrappedPlayback, isActiveTrackReady]);

    useEffect(() => {
        if (!activeSong?._uniqueId || readyTrackUniqueId === activeSong._uniqueId) {
            return;
        }
        const activeDeck = num === 1 ? playerRef.current?.player1() : playerRef.current?.player2();
        const internal = activeDeck?.ref?.getInternalPlayer() as HTMLMediaElement | undefined;
        if (
            internal &&
            !internal.currentSrc?.startsWith('data:') &&
            internal.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
        ) {
            setReadyTrackUniqueId(activeSong._uniqueId);
        }
    }, [activeSong?._uniqueId, num, readyTrackUniqueId]);

    useEffect(() => {
        if (!isActiveTrackReady || !inactiveSong) return;
        prefetchNextTrackAssets(inactiveSong);
    }, [inactiveSong, isActiveTrackReady]);

    const player1Url = useSongUrl(
        player1,
        num === 1,
        transcode,
        num === 1 || shouldPreloadInactive,
    );
    const player2Url = useSongUrl(
        player2,
        num === 2,
        transcode,
        num === 2 || shouldPreloadInactive,
    );

    const applyPendingSeekIfNeeded = useCallback(
        (reactPlayer: ReactPlayer, activeSlot: 1 | 2) => {
            if (pendingLocalSeekRef.current <= 0) return;
            if (activeSlot !== num) return;
            const seekTo = pendingLocalSeekRef.current;
            pendingLocalSeekRef.current = -1;
            reactPlayer.seekTo(seekTo, 'seconds');
            if (status === PlayerStatus.PLAYING) {
                playerRef.current?.setVolume(volume);
                setLocalPlayerStatus(PlayerStatus.PLAYING);
            }
        },
        [num, status, volume],
    );

    const handleDurationPlayer1 = useCallback(
        (duration: number) => {
            if (!duration || !Number.isFinite(duration) || duration <= 0) return;
            const currentSong = player1;
            if (
                currentSong &&
                (!currentSong.duration || Math.abs(currentSong.duration / 1000 - duration) > 5)
            ) {
                updateQueueSong(currentSong.id, {
                    ...currentSong,
                    duration: Math.round(duration * 1000),
                });
            }
        },
        [player1],
    );

    const handleDurationPlayer2 = useCallback(
        (duration: number) => {
            if (!duration || !Number.isFinite(duration) || duration <= 0) return;
            const currentSong = player2;
            if (
                currentSong &&
                (!currentSong.duration || Math.abs(currentSong.duration / 1000 - duration) > 5)
            ) {
                updateQueueSong(currentSong.id, {
                    ...currentSong,
                    duration: Math.round(duration * 1000),
                });
            }
        },
        [player2],
    );

    const handlePlayer1Start = useCallback(
        async (reactPlayer: ReactPlayer) => {
            applyPendingSeekIfNeeded(reactPlayer, 1);
            const internal = reactPlayer.getInternalPlayer() as HTMLMediaElement | undefined;
            const isRealSource =
                Boolean(player1Url) &&
                (!internal?.currentSrc || !internal.currentSrc.startsWith('data:'));
            if (isRealSource && num === 1 && player1?._uniqueId) {
                setReadyTrackUniqueId(player1._uniqueId);
            }
            if (internal?.duration && Number.isFinite(internal.duration) && internal.duration > 0) {
                handleDurationPlayer1(internal.duration);
            }
            if (!webAudio || player1Source) return;
            if (player1Url) {
                // This should fire once, only if the source is real (meaning we
                // saw the dummy source) and the context is not ready
                if (webAudio.context.state !== 'running') {
                    await webAudio.context.resume();
                }
            }

            if (internal) {
                const { context, gains } = webAudio;
                const source = context.createMediaElementSource(internal);
                source.connect(gains[0]);
                setPlayer1Source(source);
            }
        },
        [
            applyPendingSeekIfNeeded,
            handleDurationPlayer1,
            num,
            player1,
            player1Source,
            player1Url,
            webAudio,
        ],
    );

    const handlePlayer2Start = useCallback(
        async (reactPlayer: ReactPlayer) => {
            applyPendingSeekIfNeeded(reactPlayer, 2);
            const internal = reactPlayer.getInternalPlayer() as HTMLMediaElement | undefined;
            const isRealSource =
                Boolean(player2Url) &&
                (!internal?.currentSrc || !internal.currentSrc.startsWith('data:'));
            if (isRealSource && num === 2 && player2?._uniqueId) {
                setReadyTrackUniqueId(player2._uniqueId);
            }
            if (internal?.duration && Number.isFinite(internal.duration) && internal.duration > 0) {
                handleDurationPlayer2(internal.duration);
            }
            if (!webAudio || player2Source) return;
            if (player2Url) {
                if (webAudio.context.state !== 'running') {
                    await webAudio.context.resume();
                }
            }

            if (internal) {
                const { context, gains } = webAudio;
                const source = context.createMediaElementSource(internal);
                source.connect(gains[1]);
                setPlayer2Source(source);
            }
        },
        [
            applyPendingSeekIfNeeded,
            handleDurationPlayer2,
            num,
            player2,
            player2Source,
            player2Url,
            webAudio,
        ],
    );

    const handleOnErrorPause = useCallback(() => {
        mediaPause();
        toast.error({
            message: t('error.playbackPausedDueToError'),
        });
    }, [mediaPause, t]);

    const loopPlayer1 = repeat === PlayerRepeat.ONE && num === 1;
    const loopPlayer2 = repeat === PlayerRepeat.ONE && num === 2;

    return (
        <WebPlayerEngine
            isMuted={isMuted}
            isTransitioning={Boolean(isTransitioning)}
            loopPlayer1={loopPlayer1}
            loopPlayer2={loopPlayer2}
            onDurationPlayer1={handleDurationPlayer1}
            onDurationPlayer2={handleDurationPlayer2}
            onEndedPlayer1={handleOnEndedPlayer1}
            onEndedPlayer2={handleOnEndedPlayer2}
            onErrorPause={handleOnErrorPause}
            onProgressPlayer1={onProgressPlayer1}
            onProgressPlayer2={onProgressPlayer2}
            onStartedPlayer1={handlePlayer1Start}
            onStartedPlayer2={handlePlayer2Start}
            playerNum={num}
            playerRef={playerRef}
            playerStatus={localPlayerStatus}
            preloadInactive={shouldPreloadInactive}
            preservesPitch={preservePitch}
            speed={speed}
            src1={player1Url}
            src2={player2Url}
            volume={volume}
        />
    );
}

function crossfadeHandler(args: {
    crossfadeDuration: number;
    crossfadeStateRef: React.RefObject<CrossfadeState | null>;
    crossfadeStyle: CrossfadeStyle;
    currentPlayer: {
        ref: null | ReactPlayer;
        setVolume: (volume: number) => void;
    };
    currentPlayerNum: number;
    currentTime: number;
    duration: number;
    hasNextSong: boolean;
    isTransitioning: boolean | string;
    nextPlayer: {
        ref: null | ReactPlayer;
        setVolume: (volume: number) => void;
    };
    playerNum: number;
    setIsTransitioning: Dispatch<boolean | string>;
    volume: number;
}) {
    const {
        crossfadeDuration,
        crossfadeStateRef,
        crossfadeStyle,
        currentPlayer,
        currentPlayerNum,
        currentTime,
        duration,
        hasNextSong,
        isTransitioning,
        nextPlayer,
        playerNum,
        setIsTransitioning,
        volume,
    } = args;
    const player = `player${playerNum}`;

    if (usePlayerStoreBase.getState().player.status !== PlayerStatus.PLAYING) {
        if (isTransitioning) {
            crossfadeStateRef.current = null;
            setIsTransitioning(false);
        }
        return;
    }

    // If there is no next song to transition to, ensure we don't enter or stay in a transition
    if (!hasNextSong) {
        currentPlayer.setVolume(volume);
        nextPlayer.setVolume(0);
        nextPlayer.ref?.getInternalPlayer()?.pause();

        if (isTransitioning) {
            crossfadeStateRef.current = null;
            setIsTransitioning(false);
        }

        return;
    }

    const effectiveFadeDuration = duration > 0 ? Math.min(crossfadeDuration, duration * 0.45) : 0;
    const timeLeft = duration - currentTime;
    const nextInternal = getPlayableInternalAudio(nextPlayer);

    if (!isTransitioning) {
        if (effectiveFadeDuration > 0 && timeLeft <= effectiveFadeDuration) {
            // Skip pre-starting next player if pauseOnNextSongEnd is set
            if (usePlayerStoreBase.getState().player.pauseOnNextSongEnd) {
                return;
            }
            if (!nextInternal) {
                return;
            }

            if (nextInternal.paused && nextInternal.currentTime > 0.25) {
                try {
                    nextInternal.currentTime = 0;
                } catch {
                    // Ignore reset error if stream is not seekable yet
                }
            }
            nextPlayer.setVolume(0);
            crossfadeStateRef.current = {
                fadeSpan: effectiveFadeDuration,
                playAttempted: true,
                player,
                startedAtTimeLeft: null,
            };
            nextInternal.play().catch(() => {});
            setIsTransitioning(player);
        }

        return;
    }

    if (isTransitioning !== player && currentPlayerNum !== playerNum) {
        return;
    }

    if (!nextInternal) {
        currentPlayer.setVolume(volume);
        nextPlayer.setVolume(0);
        return;
    }

    const nextIsPlaying =
        !nextInternal.paused && nextInternal.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA;
    if (!nextIsPlaying) {
        // Hold current track at full volume until next track actually outputs audio (no silence gap).
        currentPlayer.setVolume(volume);
        nextPlayer.setVolume(0);
        if (!crossfadeStateRef.current?.playAttempted) {
            crossfadeStateRef.current = {
                fadeSpan: effectiveFadeDuration,
                playAttempted: true,
                player,
                startedAtTimeLeft: null,
            };
            nextInternal.play().catch(() => {});
        }
        return;
    }

    let state = crossfadeStateRef.current;
    if (!state || state.player !== player) {
        state = {
            fadeSpan: effectiveFadeDuration,
            playAttempted: true,
            player,
            startedAtTimeLeft: null,
        };
        crossfadeStateRef.current = state;
    }

    if (state.startedAtTimeLeft === null) {
        state.startedAtTimeLeft = Math.max(0.25, timeLeft);
        state.fadeSpan = Math.max(0.25, Math.min(effectiveFadeDuration, state.startedAtTimeLeft));
    }

    const progress = Math.max(
        0,
        Math.min(1, (state.startedAtTimeLeft - timeLeft) / state.fadeSpan),
    );

    const { easeIn, easeOut } = getCrossfadeEasing(crossfadeStyle);

    const easedProgressOut = easeOut(progress);
    const easedProgressIn = easeIn(progress);

    const currentPlayerVolume = (1 - easedProgressOut) * volume;
    const nextPlayerVolume = easedProgressIn * volume;

    // Set volumes for both players
    currentPlayer.setVolume(currentPlayerVolume);
    nextPlayer.setVolume(nextPlayerVolume);
}

/**
 * Equal power easing - maintains constant power during crossfade
 * Fade in: sin(π/2 * t)
 * Fade out: 1 - cos(π/2 * t) so that (1 - result) = cos(π/2 * t)
 */
function equalPowerEaseIn(t: number): number {
    const clampedT = Math.max(0, Math.min(1, t));
    return Math.sin((Math.PI / 2) * clampedT);
}

function equalPowerEaseOut(t: number): number {
    const clampedT = Math.max(0, Math.min(1, t));
    return 1 - Math.cos((Math.PI / 2) * clampedT);
}

/**
 * Exponential easing - natural exponential decay/rise
 * Fade in: 1 - exp(-k * t) where k controls the curve steepness
 * Fade out: exp(-k * t) normalized to go from 1 to 0
 */
function exponentialEaseIn(t: number): number {
    const clampedT = Math.max(0, Math.min(1, t));
    const k = 5;
    return 1 - Math.exp(-k * clampedT);
}

function exponentialEaseOut(t: number): number {
    const clampedT = Math.max(0, Math.min(1, t));
    const k = 5;
    // Exponential decay: exp(-k * t) goes from 1 (at t=0) to exp(-k) (at t=1)
    // Normalize to go from 1 to 0
    const startValue = Math.exp(0); // = 1
    const endValue = Math.exp(-k);
    return (Math.exp(-k * clampedT) - endValue) / (startValue - endValue);
}

function gaplessHandler(args: {
    currentTime: number;
    duration: number;
    hasNextSong: boolean;
    isTransitioning: boolean | string;
    nextPlayer: {
        ref: null | ReactPlayer;
        setVolume: (volume: number) => void;
    };
    setIsTransitioning: Dispatch<boolean | string>;
}) {
    const { currentTime, duration, hasNextSong, isTransitioning, nextPlayer, setIsTransitioning } =
        args;

    if (usePlayerStoreBase.getState().player.status !== PlayerStatus.PLAYING) {
        if (isTransitioning) {
            setIsTransitioning(false);
        }
        return null;
    }

    if (!hasNextSong) {
        nextPlayer.ref?.getInternalPlayer()?.pause();
        if (isTransitioning) setIsTransitioning(false);
        return null;
    }

    // Ignore invalid durations (e.g. during URL load or empty source placeholder)
    if (!Number.isFinite(duration) || duration < 2) {
        if (isTransitioning) {
            setIsTransitioning(false);
        }
        return null;
    }

    if (!isTransitioning && currentTime > duration - 2) {
        return setIsTransitioning(true);
    }

    return null;
}

function getCrossfadeEasing(style: CrossfadeStyle): {
    easeIn: (t: number) => number;
    easeOut: (t: number) => number;
} {
    switch (style) {
        case CrossfadeStyle.EQUAL_POWER:
            return {
                easeIn: equalPowerEaseIn,
                easeOut: equalPowerEaseOut,
            };
        case CrossfadeStyle.EXPONENTIAL:
            return {
                easeIn: exponentialEaseIn,
                easeOut: exponentialEaseOut,
            };
        case CrossfadeStyle.LINEAR:
            return {
                easeIn: linearEase,
                easeOut: linearEase,
            };
        case CrossfadeStyle.S_CURVE:
            return {
                easeIn: sCurveEase,
                easeOut: sCurveEase,
            };
        // Default to equal power for other styles
        default:
            return {
                easeIn: equalPowerEaseIn,
                easeOut: equalPowerEaseOut,
            };
    }
}

function getDuration(ref: null | ReactPlayer | undefined) {
    return ref?.getInternalPlayer()?.duration || 0;
}

function getPlayableInternalAudio(player: { ref: null | ReactPlayer }): HTMLAudioElement | null {
    const internal = player.ref?.getInternalPlayer() as HTMLAudioElement | undefined;
    if (!internal) {
        return null;
    }
    const src = internal.currentSrc || internal.getAttribute?.('src') || '';
    if (!src || src.startsWith('data:')) {
        return null;
    }
    return internal;
}

/**
 * Linear easing - simple linear interpolation
 */
function linearEase(t: number): number {
    return Math.max(0, Math.min(1, t));
}

/**
 * S-Curve easing (smoothstep) - smooth S-shaped curve
 * Uses smoothstep function: t²(3 - 2t)
 */
function sCurveEase(t: number): number {
    const clampedT = Math.max(0, Math.min(1, t));
    return clampedT * clampedT * (3 - 2 * clampedT);
}
