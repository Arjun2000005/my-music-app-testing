import type { RefObject } from 'react';
import type ReactPlayer from 'react-player';

import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';

import { AudioPlayer, PlayerOnProgressProps } from '/@/renderer/features/player/audio-player/types';
import { convertToLogVolume } from '/@/renderer/features/player/audio-player/utils/player-utils';
import { isOfflineNow, showOfflinePlayToast } from '/@/renderer/store/network.store';
import { logger } from '/@/renderer/utils/logger';
import { PlayerStatus } from '/@/shared/types/types';

export interface WebPlayerEngineHandle extends AudioPlayer {
    player1(): {
        ref: null | ReactPlayer;
        setVolume: (volume: number) => void;
    };
    player2(): {
        ref: null | ReactPlayer;
        setVolume: (volume: number) => void;
    };
}

interface WebPlayerEngineProps {
    isMuted: boolean;
    isTransitioning: boolean;
    loopPlayer1: boolean;
    loopPlayer2: boolean;
    onDurationPlayer1?: (duration: number) => void;
    onDurationPlayer2?: (duration: number) => void;
    onEndedPlayer1: () => void;
    onEndedPlayer2: () => void;
    onErrorPause: () => void;
    onProgressPlayer1: (e: PlayerOnProgressProps) => void;
    onProgressPlayer2: (e: PlayerOnProgressProps) => void;
    onStartedPlayer1: (player: ReactPlayer) => void;
    onStartedPlayer2: (player: ReactPlayer) => void;
    playerNum: number;
    playerRef: RefObject<null | WebPlayerEngineHandle>;
    playerStatus: PlayerStatus;
    preloadInactive?: boolean;
    preservesPitch: boolean;
    speed?: number;
    src1: string | undefined;
    src2: string | undefined;
    volume: number;
}

const MAX_NETWORK_RETRIES = 5;
const NETWORK_RETRY_DELAYS_MS = [600, 1200, 2000, 3000, 4000];
const NETWORK_RETRY_RESET_SEC = 10;
const STALL_RECOVERY_TIMEOUT_MS = 6000;

// react-player@2.16.1 reads disableDeferredLoading in Player.js (FilePlayer does not set
// forceLoad), but omits it from propTypes so ReactPlayer forwards it to the DOM wrapper div.
export const PlayerWrapper = ({
    disableDeferredLoading: _ignored,
    ...rest
}: React.HTMLAttributes<HTMLDivElement> & { disableDeferredLoading?: boolean }) => {
    void _ignored;
    return <div {...rest} />;
};

const pendingReloadCleanups = new WeakMap<HTMLAudioElement, () => void>();

const clearPendingReload = (audio: HTMLAudioElement | null | undefined) => {
    if (!audio) return;
    pendingReloadCleanups.get(audio)?.();
    pendingReloadCleanups.delete(audio);
};

const reloadAudioPreservingPosition = (
    audio: HTMLAudioElement,
    expectedSrc: string,
    resumeTimeRef: React.RefObject<null | number>,
    lastProgressSecondsRef: React.RefObject<number>,
    shouldPlay: () => boolean,
    onPlayError?: (err: unknown) => void,
) => {
    clearPendingReload(audio);

    const bestKnownTime = Math.max(
        resumeTimeRef.current ?? 0,
        Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
        Number.isFinite(lastProgressSecondsRef.current) ? lastProgressSecondsRef.current : 0,
    );
    if (bestKnownTime > 0.5) {
        resumeTimeRef.current = bestKnownTime;
    }
    const targetTime = resumeTimeRef.current;

    const applySeek = () => {
        if (targetTime === null || targetTime <= 0.5) {
            return;
        }
        const safeMax =
            Number.isFinite(audio.duration) && audio.duration > 1
                ? audio.duration - 0.5
                : targetTime;
        const clamped = Math.min(targetTime, Math.max(0, safeMax));
        try {
            audio.currentTime = clamped;
        } catch {
            // Ignore seek failures on unseekable live/data streams
        }
    };

    const cleanup = () => {
        audio.removeEventListener('loadedmetadata', onLoadedMetadata);
        audio.removeEventListener('canplay', onCanPlay);
        if (pendingReloadCleanups.get(audio) === cleanup) {
            pendingReloadCleanups.delete(audio);
        }
    };

    const onCanPlay = () => {
        cleanup();
        const liveSrc = audio.currentSrc || audio.getAttribute('src') || '';
        if (!shouldPlay() || liveSrc !== expectedSrc) {
            return;
        }
        // Chromium occasionally ignores a seek issued during loadedmetadata on streamed MP4/WebM.
        if (
            targetTime !== null &&
            targetTime > 0.5 &&
            Math.abs(audio.currentTime - targetTime) > 1
        ) {
            applySeek();
        }
        audio.play().catch((err) => onPlayError?.(err));
    };

    const onLoadedMetadata = () => {
        const liveSrc = audio.currentSrc || audio.getAttribute('src') || '';
        if (!shouldPlay() || liveSrc !== expectedSrc) {
            cleanup();
            return;
        }
        applySeek();
    };

    if (targetTime !== null && targetTime > 0.5) {
        pendingReloadCleanups.set(audio, cleanup);
        audio.addEventListener('loadedmetadata', onLoadedMetadata, { once: true });
        audio.addEventListener('canplay', onCanPlay, { once: true });
        audio.load();
        return;
    }

    audio.load();
    audio.play().catch((err) => onPlayError?.(err));
};

const FILE_CONFIG_ACTIVE = {
    file: { attributes: { crossOrigin: 'anonymous', preload: 'auto' }, forceAudio: true },
};
const FILE_CONFIG_METADATA = {
    file: { attributes: { crossOrigin: 'anonymous', preload: 'metadata' }, forceAudio: true },
};

// Store volume is 0-100; clamp the normalized result so HTMLMediaElement.volume
// never receives a value outside [0, 1] (throws IndexSizeError in some engines)
const normalizeVolume = (volume: number) => {
    return Math.min(1, Math.max(0, volume / 100 || 0));
};

const clearTimerRef = (timerRef: React.RefObject<null | ReturnType<typeof setTimeout>>) => {
    if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
    }
};

// Credits: https://gist.github.com/novwhisky/8a1a0168b94f3b6abfaa?permalink_comment_id=1551393#gistcomment-1551393
// This is used so that the player will always have an <audio> element. This means that
// player1Source and player2Source are connected BEFORE the user presses play for
// the first time. This workaround is important for Safari, which seems to require the
// source to be connected PRIOR to resuming audio context
const EMPTY_SOURCE =
    'data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU2LjM2LjEwMAAAAAAAAAAAAAAA//OEAAAAAAAAAAAAAAAAAAAAAAAASW5mbwAAAA8AAAAEAAABIADAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV6urq6urq6urq6urq6urq6urq6urq6urq6v////////////////////////////////8AAAAATGF2YzU2LjQxAAAAAAAAAAAAAAAAJAAAAAAAAAAAASDs90hvAAAAAAAAAAAAAAAAAAAA//MUZAAAAAGkAAAAAAAAA0gAAAAATEFN//MUZAMAAAGkAAAAAAAAA0gAAAAARTMu//MUZAYAAAGkAAAAAAAAA0gAAAAAOTku//MUZAkAAAGkAAAAAAAAA0gAAAAANVVV';

const applyDeckVolume = (
    deckRef: React.RefObject<null | ReactPlayer>,
    volRef: React.RefObject<number>,
    normalized: number,
) => {
    volRef.current = normalized;
    const internal = deckRef.current?.getInternalPlayer() as HTMLMediaElement | undefined;
    if (internal && typeof internal.volume === 'number') {
        internal.volume = convertToLogVolume(normalized);
    }
};

export const WebPlayerEngine = (props: WebPlayerEngineProps) => {
    const {
        isMuted,
        isTransitioning,
        loopPlayer1,
        loopPlayer2,
        onDurationPlayer1,
        onDurationPlayer2,
        onEndedPlayer1,
        onEndedPlayer2,
        onErrorPause,
        onProgressPlayer1,
        onProgressPlayer2,
        onStartedPlayer1,
        onStartedPlayer2,
        playerNum,
        playerRef,
        playerStatus,
        preloadInactive = true,
        preservesPitch,
        speed,
        src1,
        src2,
        volume,
    } = props;

    const player1Ref = useRef<null | ReactPlayer>(null);
    const player2Ref = useRef<null | ReactPlayer>(null);
    const networkRetryCount1 = useRef(0);
    const networkRetryCount2 = useRef(0);
    const resumeTime1Ref = useRef<null | number>(null);
    const resumeTime2Ref = useRef<null | number>(null);
    const lastProgressSeconds1Ref = useRef(0);
    const lastProgressSeconds2Ref = useRef(0);
    const retryTimer1 = useRef<null | ReturnType<typeof setTimeout>>(null);
    const retryTimer2 = useRef<null | ReturnType<typeof setTimeout>>(null);
    const stallTimer1 = useRef<null | ReturnType<typeof setTimeout>>(null);
    const stallTimer2 = useRef<null | ReturnType<typeof setTimeout>>(null);
    const deferredErrorSrc1 = useRef<null | string>(null);
    const deferredErrorSrc2 = useRef<null | string>(null);
    const consecutivePermanentFailuresRef = useRef(0);
    const playerNumRef = useRef(playerNum);
    const isTransitioningRef = useRef(isTransitioning);
    const playerStatusRef = useRef(playerStatus);
    const onErrorPauseRef = useRef(onErrorPause);
    const onEnded1Ref = useRef(onEndedPlayer1);
    const onEnded2Ref = useRef(onEndedPlayer2);
    const loop1Ref = useRef(loopPlayer1);
    const loop2Ref = useRef(loopPlayer2);
    playerNumRef.current = playerNum;
    isTransitioningRef.current = isTransitioning;
    playerStatusRef.current = playerStatus;
    onErrorPauseRef.current = onErrorPause;
    onEnded1Ref.current = onEndedPlayer1;
    onEnded2Ref.current = onEndedPlayer2;
    loop1Ref.current = loopPlayer1;
    loop2Ref.current = loopPlayer2;
    const [ReactPlayerComponent, setReactPlayerComponent] = useState<any>(null);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        let isMounted = true;

        const loadReactPlayer = async () => {
            try {
                const module = await import('react-player');
                if (isMounted) {
                    setReactPlayerComponent(() => module.default);
                    setIsLoading(false);
                }
            } catch (error) {
                console.error('Failed to load react-player:', error);
                setIsLoading(false);
            }
        };

        loadReactPlayer();

        return () => {
            isMounted = false;
        };
    }, []);

    const rawVolume1Ref = useRef(normalizeVolume(volume));
    const rawVolume2Ref = useRef(normalizeVolume(volume));

    if (!isTransitioning) {
        const normalizedPropVolume = normalizeVolume(volume);
        rawVolume1Ref.current = normalizedPropVolume;
        rawVolume2Ref.current = normalizedPropVolume;
    }

    useImperativeHandle<WebPlayerEngineHandle, WebPlayerEngineHandle>(playerRef, () => ({
        decreaseVolume(by: number) {
            applyDeckVolume(
                player1Ref,
                rawVolume1Ref,
                normalizeVolume(rawVolume1Ref.current * 100 - by),
            );
            applyDeckVolume(
                player2Ref,
                rawVolume2Ref,
                normalizeVolume(rawVolume2Ref.current * 100 - by),
            );
        },
        increaseVolume(by: number) {
            applyDeckVolume(
                player1Ref,
                rawVolume1Ref,
                normalizeVolume(rawVolume1Ref.current * 100 + by),
            );
            applyDeckVolume(
                player2Ref,
                rawVolume2Ref,
                normalizeVolume(rawVolume2Ref.current * 100 + by),
            );
        },
        pause() {
            player1Ref.current?.getInternalPlayer()?.pause();
            player2Ref.current?.getInternalPlayer()?.pause();
        },
        play() {
            if (playerNum === 1) {
                player2Ref.current?.getInternalPlayer()?.pause();
                player1Ref.current?.getInternalPlayer()?.play();
            } else {
                player1Ref.current?.getInternalPlayer()?.pause();
                player2Ref.current?.getInternalPlayer()?.play();
            }
        },
        player1() {
            return {
                ref: player1Ref?.current,
                setVolume: (nextVol: number) =>
                    applyDeckVolume(player1Ref, rawVolume1Ref, normalizeVolume(nextVol)),
            };
        },
        player2() {
            return {
                ref: player2Ref?.current,
                setVolume: (nextVol: number) =>
                    applyDeckVolume(player2Ref, rawVolume2Ref, normalizeVolume(nextVol)),
            };
        },
        seekTo(seekTo: number) {
            let type: 'fraction' | 'seconds' | undefined = undefined;

            if (seekTo < 1) {
                type = 'seconds';
            }

            if (playerNum === 1) {
                resumeTime1Ref.current = null;
                lastProgressSeconds1Ref.current = seekTo;
                player1Ref.current?.seekTo(seekTo, type);
            } else {
                resumeTime2Ref.current = null;
                lastProgressSeconds2Ref.current = seekTo;
                player2Ref.current?.seekTo(seekTo, type);
            }
        },
        setVolume(nextVol: number) {
            const norm = normalizeVolume(nextVol);
            applyDeckVolume(player1Ref, rawVolume1Ref, norm);
            applyDeckVolume(player2Ref, rawVolume2Ref, norm);
        },
        setVolume1(nextVol: number) {
            applyDeckVolume(player1Ref, rawVolume1Ref, normalizeVolume(nextVol));
        },
        setVolume2(nextVol: number) {
            applyDeckVolume(player2Ref, rawVolume2Ref, normalizeVolume(nextVol));
        },
    }));

    const baseLogVolume = convertToLogVolume(normalizeVolume(volume));

    const pauseBothPlayers = useCallback(() => {
        player1Ref.current?.getInternalPlayer()?.pause();
        player2Ref.current?.getInternalPlayer()?.pause();
    }, []);

    const mediaErrorLabel = (code: number | undefined) => {
        switch (code) {
            case MediaError.MEDIA_ERR_ABORTED:
                return 'ABORTED';
            case MediaError.MEDIA_ERR_DECODE:
                return 'DECODE';
            case MediaError.MEDIA_ERR_NETWORK:
                return 'NETWORK';
            case MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED:
                return 'SRC_NOT_SUPPORTED';
            default:
                return 'unknown';
        }
    };

    const probePermanentStreamFailure = async (
        src: string,
    ): Promise<null | { playabilityStatus?: string; reason?: string; status: number }> => {
        if (!src || src.startsWith('data:')) return null;
        try {
            const res = await fetch(src, {
                headers: { Range: 'bytes=0-0' },
                signal: AbortSignal.timeout(4000),
            });
            if (res.ok) {
                void res.body?.cancel();
                return null;
            }
            if (
                res.status === 404 ||
                res.status === 403 ||
                res.status === 410 ||
                res.status === 451
            ) {
                const payload = (await res.json().catch(() => null)) as null | {
                    playabilityStatus?: string;
                    reason?: string;
                };
                return {
                    playabilityStatus: payload?.playabilityStatus,
                    reason: payload?.reason,
                    status: res.status,
                };
            }
        } catch {
            // Network timeout / offline -> allow bounded retry path
        }
        return null;
    };

    const handlePermanentFailure = useCallback(
        (
            deckNum: 1 | 2,
            probeResult: { playabilityStatus?: string; reason?: string; status: number },
            contextMeta?: { code?: number; label?: string; retryCount?: number },
        ) => {
            const isLoop = deckNum === 1 ? loop1Ref.current : loop2Ref.current;
            pauseBothPlayers();
            if (!isLoop && consecutivePermanentFailuresRef.current < 3) {
                consecutivePermanentFailuresRef.current += 1;
                logger.warn('Playback source unavailable, skipping track', {
                    deckNum,
                    ...contextMeta,
                    ...probeResult,
                });
                if (deckNum === 1) {
                    onEnded1Ref.current();
                } else {
                    onEnded2Ref.current();
                }
                return;
            }
            logger.error('Playback source unavailable, pausing', {
                deckNum,
                ...contextMeta,
                ...probeResult,
            });
            onErrorPauseRef.current();
        },
        [pauseBothPlayers],
    );

    const handleOnError = (
        deckNum: 1 | 2,
        playerRef: React.RefObject<null | ReactPlayer>,
        onEnded: () => void,
        onErrorPauseFn: () => void,
        networkRetryCountRef: React.RefObject<number>,
        deferredErrorSrcRef: React.RefObject<null | string>,
        retryTimerRef: React.RefObject<null | ReturnType<typeof setTimeout>>,
        resumeTimeRef: React.RefObject<null | number>,
        lastProgressSecondsRef: React.RefObject<number>,
    ) => {
        return ({ target }: ErrorEvent) => {
            const { current: player } = playerRef;

            if (!player || !(target instanceof Audio)) {
                return;
            }

            const currentSrc = target.currentSrc || target.getAttribute('src') || '';
            if (!currentSrc || currentSrc === EMPTY_SOURCE) {
                return;
            }

            const { error } = target;
            const code = error?.code;
            const message = error?.message || undefined;
            const label = mediaErrorLabel(code);
            const isDeckActive = deckNum === playerNumRef.current || isTransitioningRef.current;

            if (!isDeckActive) {
                // Preload error on the inactive deck must never pause or retry over the active track
                logger.warn('Preload playback error on inactive deck', {
                    code,
                    deckNum,
                    label,
                    ...(message ? { message } : {}),
                });
                deferredErrorSrcRef.current = currentSrc;
                return;
            }

            const isNetworkError =
                code === MediaError.MEDIA_ERR_NETWORK ||
                code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED;

            if (isNetworkError) {
                const isLocalStream = currentSrc.includes('/local/stream');
                if (!isLocalStream && isOfflineNow()) {
                    pauseBothPlayers();
                    logger.warn('Playback paused because device is offline', {
                        code,
                        deckNum,
                        label,
                    });
                    onErrorPauseFn();
                    showOfflinePlayToast('Connection lost - only local music can play');
                    return;
                }
                const audio = target;
                const expectedSrc = currentSrc;
                void (async () => {
                    const permanentFailure =
                        code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
                            ? await probePermanentStreamFailure(expectedSrc)
                            : null;

                    const currentAudioSrc = audio.currentSrc || audio.getAttribute('src') || '';
                    if (
                        playerStatusRef.current !== PlayerStatus.PLAYING ||
                        (deckNum !== playerNumRef.current && !isTransitioningRef.current) ||
                        currentAudioSrc !== expectedSrc
                    ) {
                        return;
                    }

                    if (permanentFailure) {
                        handlePermanentFailure(deckNum, permanentFailure, {
                            code,
                            label,
                            retryCount: networkRetryCountRef.current,
                        });
                        return;
                    }

                    if (networkRetryCountRef.current < MAX_NETWORK_RETRIES) {
                        const retryIndex = networkRetryCountRef.current;
                        networkRetryCountRef.current += 1;
                        const knownTime = Math.max(
                            resumeTimeRef.current ?? 0,
                            Number.isFinite(audio.currentTime) ? audio.currentTime : 0,
                            Number.isFinite(lastProgressSecondsRef.current)
                                ? lastProgressSecondsRef.current
                                : 0,
                        );
                        if (knownTime > 0.5) {
                            resumeTimeRef.current = knownTime;
                        }
                        const retryDelay =
                            NETWORK_RETRY_DELAYS_MS[
                                Math.min(retryIndex, NETWORK_RETRY_DELAYS_MS.length - 1)
                            ];
                        logger.warn('Playback error, retrying', {
                            code,
                            deckNum,
                            label,
                            ...(message ? { message } : {}),
                            resumeTime: resumeTimeRef.current ?? 0,
                            retryCount: networkRetryCountRef.current,
                        });
                        clearTimerRef(retryTimerRef);
                        retryTimerRef.current = setTimeout(() => {
                            retryTimerRef.current = null;
                            const liveSrc = audio.currentSrc || audio.getAttribute('src') || '';
                            if (
                                playerStatusRef.current !== PlayerStatus.PLAYING ||
                                (deckNum !== playerNumRef.current && !isTransitioningRef.current) ||
                                liveSrc !== expectedSrc
                            ) {
                                return;
                            }
                            if (!isTransitioningRef.current) {
                                pauseBothPlayers();
                            }
                            reloadAudioPreservingPosition(
                                audio,
                                expectedSrc,
                                resumeTimeRef,
                                lastProgressSecondsRef,
                                () =>
                                    playerStatusRef.current === PlayerStatus.PLAYING &&
                                    (deckNum === playerNumRef.current ||
                                        isTransitioningRef.current),
                                (playErr: unknown) => {
                                    if (playErr instanceof Error && playErr.name === 'AbortError') {
                                        return;
                                    }
                                    logger.warn('Playback retry play interrupted', {
                                        code,
                                        deckNum,
                                        error:
                                            playErr instanceof Error
                                                ? playErr.message
                                                : String(playErr),
                                        label,
                                        retryCount: networkRetryCountRef.current,
                                    });
                                },
                            );
                        }, retryDelay);
                        return;
                    }

                    pauseBothPlayers();
                    logger.error('Playback error, pausing', {
                        code,
                        deckNum,
                        label,
                        ...(message ? { message } : {}),
                        retryCount: networkRetryCountRef.current,
                    });
                    onErrorPauseFn();
                })();
                return;
            }

            if (code !== MediaError.MEDIA_ERR_DECODE) {
                return;
            }

            pauseBothPlayers();
            logger.error('Playback decode error, skipping track', {
                code,
                deckNum,
                label,
                ...(message ? { message } : {}),
                retryCount: networkRetryCountRef.current,
            });
            onEnded();
        };
    };

    useEffect(() => {
        networkRetryCount1.current = 0;
        resumeTime1Ref.current = null;
        lastProgressSeconds1Ref.current = 0;
        deferredErrorSrc1.current = null;
        clearTimerRef(retryTimer1);
        clearTimerRef(stallTimer1);
        clearPendingReload(player1Ref.current?.getInternalPlayer() as HTMLAudioElement | undefined);
    }, [src1]);

    useEffect(() => {
        networkRetryCount2.current = 0;
        resumeTime2Ref.current = null;
        lastProgressSeconds2Ref.current = 0;
        deferredErrorSrc2.current = null;
        clearTimerRef(retryTimer2);
        clearTimerRef(stallTimer2);
        clearPendingReload(player2Ref.current?.getInternalPlayer() as HTMLAudioElement | undefined);
    }, [src2]);

    useEffect(() => {
        return () => {
            clearTimerRef(retryTimer1);
            clearTimerRef(retryTimer2);
            clearTimerRef(stallTimer1);
            clearTimerRef(stallTimer2);
        };
    }, []);

    useEffect(() => {
        if (playerStatus !== PlayerStatus.PLAYING) {
            return;
        }
        const activeDeck: 1 | 2 = playerNum === 1 ? 1 : 2;
        const activeSrc = activeDeck === 1 ? src1 : src2;
        const deferredRef = activeDeck === 1 ? deferredErrorSrc1 : deferredErrorSrc2;
        const deckRef = activeDeck === 1 ? player1Ref : player2Ref;

        if (!activeSrc || deferredRef.current !== activeSrc) {
            return;
        }
        deferredRef.current = null;

        void (async () => {
            const permanentFailure = await probePermanentStreamFailure(activeSrc);
            if (
                playerStatusRef.current !== PlayerStatus.PLAYING ||
                playerNumRef.current !== activeDeck
            ) {
                return;
            }
            if (permanentFailure) {
                handlePermanentFailure(activeDeck, permanentFailure);
                return;
            }
            const internal = deckRef.current?.getInternalPlayer() as HTMLAudioElement | undefined;
            if (internal) {
                const resumeRef = activeDeck === 1 ? resumeTime1Ref : resumeTime2Ref;
                const progressRef =
                    activeDeck === 1 ? lastProgressSeconds1Ref : lastProgressSeconds2Ref;
                reloadAudioPreservingPosition(
                    internal,
                    activeSrc,
                    resumeRef,
                    progressRef,
                    () =>
                        playerStatusRef.current === PlayerStatus.PLAYING &&
                        playerNumRef.current === activeDeck,
                );
            }
        })();
    }, [handlePermanentFailure, playerNum, playerStatus, src1, src2]);

    // When not playing, always pause both players — even during a transition
    useEffect(() => {
        if (playerStatus !== PlayerStatus.PLAYING) {
            clearTimerRef(retryTimer1);
            clearTimerRef(retryTimer2);
            clearTimerRef(stallTimer1);
            clearTimerRef(stallTimer2);
            clearPendingReload(
                player1Ref.current?.getInternalPlayer() as HTMLAudioElement | undefined,
            );
            clearPendingReload(
                player2Ref.current?.getInternalPlayer() as HTMLAudioElement | undefined,
            );
            pauseBothPlayers();
            return;
        }
        if (isTransitioning) {
            return;
        }
        if (playerNum === 1) {
            player2Ref.current?.getInternalPlayer()?.pause();
        } else {
            player1Ref.current?.getInternalPlayer()?.pause();
        }
    }, [isTransitioning, playerNum, playerStatus, pauseBothPlayers]);

    // Recover silently stalled streams (e.g. half-open socket after a long pause) without restarting at 0:00.
    useEffect(() => {
        if (playerStatus !== PlayerStatus.PLAYING || isLoading || !ReactPlayerComponent) {
            return undefined;
        }
        const activeDeck: 1 | 2 = playerNum === 1 ? 1 : 2;
        const deckRef = activeDeck === 1 ? player1Ref : player2Ref;
        const audio = deckRef.current?.getInternalPlayer() as HTMLAudioElement | undefined;
        if (!audio || !(audio instanceof HTMLAudioElement)) {
            return undefined;
        }
        const stallTimerRef = activeDeck === 1 ? stallTimer1 : stallTimer2;
        const retryCountRef = activeDeck === 1 ? networkRetryCount1 : networkRetryCount2;
        const resumeRef = activeDeck === 1 ? resumeTime1Ref : resumeTime2Ref;
        const progressRef = activeDeck === 1 ? lastProgressSeconds1Ref : lastProgressSeconds2Ref;

        const cancelStallTimer = () => clearTimerRef(stallTimerRef);

        const scheduleStallRecovery = () => {
            if (stallTimerRef.current) return;
            const initialSrc = audio.currentSrc || audio.getAttribute('src') || '';
            if (!initialSrc || initialSrc === EMPTY_SOURCE) return;
            if (!initialSrc.includes('/local/stream') && isOfflineNow()) return;

            const startTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
            stallTimerRef.current = setTimeout(() => {
                stallTimerRef.current = null;
                const liveSrc = audio.currentSrc || audio.getAttribute('src') || '';
                if (
                    playerStatusRef.current !== PlayerStatus.PLAYING ||
                    playerNumRef.current !== activeDeck ||
                    liveSrc !== initialSrc ||
                    audio.paused ||
                    audio.ended ||
                    audio.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA
                ) {
                    return;
                }
                const currentTime = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
                if (currentTime > startTime + 0.1) {
                    return;
                }
                if (retryCountRef.current >= MAX_NETWORK_RETRIES) {
                    return;
                }
                retryCountRef.current += 1;
                logger.warn('Playback stalled, reloading at position', {
                    deckNum: activeDeck,
                    readyState: audio.readyState,
                    resumeTime: Math.max(resumeRef.current ?? 0, currentTime, progressRef.current),
                    retryCount: retryCountRef.current,
                });
                reloadAudioPreservingPosition(
                    audio,
                    initialSrc,
                    resumeRef,
                    progressRef,
                    () =>
                        playerStatusRef.current === PlayerStatus.PLAYING &&
                        playerNumRef.current === activeDeck,
                );
            }, STALL_RECOVERY_TIMEOUT_MS);
        };

        audio.addEventListener('waiting', scheduleStallRecovery);
        audio.addEventListener('stalled', scheduleStallRecovery);
        audio.addEventListener('playing', cancelStallTimer);
        audio.addEventListener('canplay', cancelStallTimer);
        audio.addEventListener('timeupdate', cancelStallTimer);
        audio.addEventListener('pause', cancelStallTimer);
        audio.addEventListener('ended', cancelStallTimer);

        return () => {
            cancelStallTimer();
            audio.removeEventListener('waiting', scheduleStallRecovery);
            audio.removeEventListener('stalled', scheduleStallRecovery);
            audio.removeEventListener('playing', cancelStallTimer);
            audio.removeEventListener('canplay', cancelStallTimer);
            audio.removeEventListener('timeupdate', cancelStallTimer);
            audio.removeEventListener('pause', cancelStallTimer);
            audio.removeEventListener('ended', cancelStallTimer);
        };
    }, [isLoading, playerNum, playerStatus, ReactPlayerComponent, src1, src2]);

    useEffect(() => {
        const player1 = player1Ref.current?.getInternalPlayer();
        if (player1 && player1 instanceof HTMLAudioElement) {
            player1.preservesPitch = preservesPitch;
        }
        const player2 = player2Ref.current?.getInternalPlayer();
        if (player2 && player2 instanceof HTMLAudioElement) {
            player2.preservesPitch = preservesPitch;
        }
    }, [preservesPitch]);

    const handleOnReadyPlayer1 = useCallback(
        (player: ReactPlayer) => {
            const internal = player.getInternalPlayer();
            if (internal && internal instanceof HTMLAudioElement) {
                internal.preservesPitch = preservesPitch;
                if (internal.currentSrc && internal.currentSrc !== EMPTY_SOURCE) {
                    consecutivePermanentFailuresRef.current = 0;
                }
                const targetVolume = convertToLogVolume(rawVolume1Ref.current);
                internal.volume = targetVolume;
                queueMicrotask(() => {
                    internal.volume = convertToLogVolume(rawVolume1Ref.current);
                });
            }
            onStartedPlayer1(player);
        },
        [onStartedPlayer1, preservesPitch],
    );

    const handleOnReadyPlayer2 = useCallback(
        (player: ReactPlayer) => {
            const internal = player.getInternalPlayer();
            if (internal && internal instanceof HTMLAudioElement) {
                internal.preservesPitch = preservesPitch;
                if (internal.currentSrc && internal.currentSrc !== EMPTY_SOURCE) {
                    consecutivePermanentFailuresRef.current = 0;
                }
                const targetVolume = convertToLogVolume(rawVolume2Ref.current);
                internal.volume = targetVolume;
                queueMicrotask(() => {
                    internal.volume = convertToLogVolume(rawVolume2Ref.current);
                });
            }
            onStartedPlayer2(player);
        },
        [onStartedPlayer2, preservesPitch],
    );

    const handleErrorPlayer1 = useCallback(
        (e: ErrorEvent) =>
            handleOnError(
                1,
                player1Ref,
                () => onEnded1Ref.current(),
                onErrorPauseRef.current,
                networkRetryCount1,
                deferredErrorSrc1,
                retryTimer1,
                resumeTime1Ref,
                lastProgressSeconds1Ref,
            )(e),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [],
    );

    const handleErrorPlayer2 = useCallback(
        (e: ErrorEvent) =>
            handleOnError(
                2,
                player2Ref,
                () => onEnded2Ref.current(),
                onErrorPauseRef.current,
                networkRetryCount2,
                deferredErrorSrc2,
                retryTimer2,
                resumeTime2Ref,
                lastProgressSeconds2Ref,
            )(e),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [],
    );

    const handleProgressPlayer1Cb = useCallback(
        (e: PlayerOnProgressProps) => {
            if (playerStatusRef.current === PlayerStatus.PLAYING && playerNumRef.current === 1) {
                const advanced = e.playedSeconds > lastProgressSeconds1Ref.current + 0.05;
                lastProgressSeconds1Ref.current = e.playedSeconds;
                if (
                    advanced &&
                    (networkRetryCount1.current > 0 || resumeTime1Ref.current !== null) &&
                    e.playedSeconds >= (resumeTime1Ref.current ?? 0) + NETWORK_RETRY_RESET_SEC
                ) {
                    networkRetryCount1.current = 0;
                    resumeTime1Ref.current = null;
                }
            }
            onProgressPlayer1(e);
        },
        [onProgressPlayer1],
    );

    const handleProgressPlayer2Cb = useCallback(
        (e: PlayerOnProgressProps) => {
            if (playerStatusRef.current === PlayerStatus.PLAYING && playerNumRef.current === 2) {
                const advanced = e.playedSeconds > lastProgressSeconds2Ref.current + 0.05;
                lastProgressSeconds2Ref.current = e.playedSeconds;
                if (
                    advanced &&
                    (networkRetryCount2.current > 0 || resumeTime2Ref.current !== null) &&
                    e.playedSeconds >= (resumeTime2Ref.current ?? 0) + NETWORK_RETRY_RESET_SEC
                ) {
                    networkRetryCount2.current = 0;
                    resumeTime2Ref.current = null;
                }
            }
            onProgressPlayer2(e);
        },
        [onProgressPlayer2],
    );

    const handleEndedPlayer1Cb = useCallback(() => onEnded1Ref.current(), []);
    const handleEndedPlayer2Cb = useCallback(() => onEnded2Ref.current(), []);

    if (isLoading || !ReactPlayerComponent) {
        return <div id="web-player-engine" style={{ display: 'none' }} />;
    }

    const config1 = playerNum === 1 || preloadInactive ? FILE_CONFIG_ACTIVE : FILE_CONFIG_METADATA;
    const config2 = playerNum === 2 || preloadInactive ? FILE_CONFIG_ACTIVE : FILE_CONFIG_METADATA;

    return (
        <div id="web-player-engine" style={{ display: 'none' }}>
            <ReactPlayerComponent
                config={config1}
                controls={false}
                disableDeferredLoading
                height={0}
                id="web-player-1"
                loop={loopPlayer1}
                muted={isMuted}
                onDuration={onDurationPlayer1}
                onEnded={src1 && !loopPlayer1 ? handleEndedPlayer1Cb : undefined}
                onError={handleErrorPlayer1}
                onProgress={handleProgressPlayer1Cb}
                onReady={handleOnReadyPlayer1}
                playbackRate={speed || 1}
                playing={playerNum === 1 && playerStatus === PlayerStatus.PLAYING}
                progressInterval={isTransitioning ? 10 : 100}
                ref={player1Ref}
                url={src1 || EMPTY_SOURCE}
                volume={isTransitioning ? convertToLogVolume(rawVolume1Ref.current) : baseLogVolume}
                width={0}
                wrapper={PlayerWrapper}
            />
            <ReactPlayerComponent
                config={config2}
                controls={false}
                disableDeferredLoading
                height={0}
                id="web-player-2"
                loop={loopPlayer2}
                muted={isMuted}
                onDuration={onDurationPlayer2}
                onEnded={src2 && !loopPlayer2 ? handleEndedPlayer2Cb : undefined}
                onError={handleErrorPlayer2}
                onProgress={handleProgressPlayer2Cb}
                onReady={handleOnReadyPlayer2}
                playbackRate={speed || 1}
                playing={playerNum === 2 && playerStatus === PlayerStatus.PLAYING}
                progressInterval={isTransitioning ? 10 : 100}
                ref={player2Ref}
                url={src2 || EMPTY_SOURCE}
                volume={isTransitioning ? convertToLogVolume(rawVolume2Ref.current) : baseLogVolume}
                width={0}
                wrapper={PlayerWrapper}
            />
        </div>
    );
};

WebPlayerEngine.displayName = 'WebPlayerEngine';
