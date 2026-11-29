import type { RefObject } from 'react';
import type ReactPlayer from 'react-player';

import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';

import { AudioPlayer, PlayerOnProgressProps } from '/@/renderer/features/player/audio-player/types';
import { convertToLogVolume } from '/@/renderer/features/player/audio-player/utils/player-utils';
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
    preservesPitch: boolean;
    speed?: number;
    src1: string | undefined;
    src2: string | undefined;
    volume: number;
}

const MAX_NETWORK_RETRIES = 5;
const NETWORK_RETRY_DELAY_MS = 2000;

// Store volume is 0-100; clamp the normalized result so HTMLMediaElement.volume
// never receives a value outside [0, 1] (throws IndexSizeError in some engines)
const normalizeVolume = (volume: number) => {
    return Math.min(1, Math.max(0, volume / 100 || 0));
};

// Credits: https://gist.github.com/novwhisky/8a1a0168b94f3b6abfaa?permalink_comment_id=1551393#gistcomment-1551393
// This is used so that the player will always have an <audio> element. This means that
// player1Source and player2Source are connected BEFORE the user presses play for
// the first time. This workaround is important for Safari, which seems to require the
// source to be connected PRIOR to resuming audio context
const EMPTY_SOURCE =
    'data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU2LjM2LjEwMAAAAAAAAAAAAAAA//OEAAAAAAAAAAAAAAAAAAAAAAAASW5mbwAAAA8AAAAEAAABIADAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDV1dXV1dXV1dXV1dXV1dXV1dXV1dXV1dXV6urq6urq6urq6urq6urq6urq6urq6urq6v////////////////////////////////8AAAAATGF2YzU2LjQxAAAAAAAAAAAAAAAAJAAAAAAAAAAAASDs90hvAAAAAAAAAAAAAAAAAAAA//MUZAAAAAGkAAAAAAAAA0gAAAAATEFN//MUZAMAAAGkAAAAAAAAA0gAAAAARTMu//MUZAYAAAGkAAAAAAAAA0gAAAAAOTku//MUZAkAAAGkAAAAAAAAA0gAAAAANVVV';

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

    const [internalVolume1, setInternalVolume1] = useState(() => normalizeVolume(volume));
    const [internalVolume2, setInternalVolume2] = useState(() => normalizeVolume(volume));

    useImperativeHandle<WebPlayerEngineHandle, WebPlayerEngineHandle>(playerRef, () => ({
        decreaseVolume(by: number) {
            setInternalVolume1(Math.max(0, internalVolume1 - by / 100));
            setInternalVolume2(Math.max(0, internalVolume2 - by / 100));
        },
        increaseVolume(by: number) {
            setInternalVolume1(Math.min(1, internalVolume1 + by / 100));
            setInternalVolume2(Math.min(1, internalVolume2 + by / 100));
        },
        pause() {
            player1Ref.current?.getInternalPlayer()?.pause();
            player2Ref.current?.getInternalPlayer()?.pause();
        },
        play() {
            player1Ref.current?.getInternalPlayer()?.pause();
            player2Ref.current?.getInternalPlayer()?.pause();
            if (playerNum === 1) {
                player1Ref.current?.getInternalPlayer()?.play();
            } else {
                player2Ref.current?.getInternalPlayer()?.play();
            }
        },
        player1() {
            return {
                ref: player1Ref?.current,
                setVolume: (volume: number) => setInternalVolume1(normalizeVolume(volume)),
            };
        },
        player2() {
            return {
                ref: player2Ref?.current,
                setVolume: (volume: number) => setInternalVolume2(normalizeVolume(volume)),
            };
        },
        seekTo(seekTo: number) {
            let type: 'fraction' | 'seconds' | undefined = undefined;

            if (seekTo < 1) {
                type = 'seconds';
            }

            playerNum === 1
                ? player1Ref.current?.seekTo(seekTo, type)
                : player2Ref.current?.seekTo(seekTo, type);
        },
        setVolume(volume: number) {
            setInternalVolume1(normalizeVolume(volume));
            setInternalVolume2(normalizeVolume(volume));
        },
        setVolume1(volume: number) {
            setInternalVolume1(normalizeVolume(volume));
        },
        setVolume2(volume: number) {
            setInternalVolume2(normalizeVolume(volume));
        },
    }));

    const volume1 = convertToLogVolume(internalVolume1);
    const volume2 = convertToLogVolume(internalVolume2);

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
            const label = mediaErrorLabel(code);
            const isDeckActive = deckNum === playerNumRef.current || isTransitioningRef.current;

            if (!isDeckActive) {
                // Preload error on the inactive deck must never pause or retry over the active track
                logger.warn('Preload playback error on inactive deck', {
                    code,
                    deckNum,
                    label,
                });
                deferredErrorSrcRef.current = currentSrc;
                return;
            }

            const isNetworkError =
                code === MediaError.MEDIA_ERR_NETWORK ||
                code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED;

            if (isNetworkError) {
                const audio = target;
                void (async () => {
                    const permanentFailure =
                        code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
                            ? await probePermanentStreamFailure(currentSrc)
                            : null;

                    if (
                        playerStatusRef.current !== PlayerStatus.PLAYING ||
                        (deckNum !== playerNumRef.current && !isTransitioningRef.current)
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
                        networkRetryCountRef.current += 1;
                        logger.warn('Playback error, retrying', {
                            code,
                            label,
                            retryCount: networkRetryCountRef.current,
                        });
                        setTimeout(() => {
                            if (
                                playerStatusRef.current !== PlayerStatus.PLAYING ||
                                (deckNum !== playerNumRef.current && !isTransitioningRef.current)
                            ) {
                                return;
                            }
                            if (!isTransitioningRef.current) {
                                pauseBothPlayers();
                            }
                            audio.load();
                            audio.play().catch(() => {
                                logger.error('Playback error, retries exhausted', {
                                    code,
                                    label,
                                    retryCount: networkRetryCountRef.current,
                                });
                            });
                        }, NETWORK_RETRY_DELAY_MS);
                        return;
                    }

                    pauseBothPlayers();
                    logger.error('Playback error, pausing', {
                        code,
                        label,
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
                label,
                retryCount: networkRetryCountRef.current,
            });
            onEnded();
        };
    };

    useEffect(() => {
        networkRetryCount1.current = 0;
        deferredErrorSrc1.current = null;
    }, [src1]);

    useEffect(() => {
        networkRetryCount2.current = 0;
        deferredErrorSrc2.current = null;
    }, [src2]);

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
                internal.load();
                internal.play().catch(() => {});
            }
        })();
    }, [handlePermanentFailure, playerNum, playerStatus, src1, src2]);

    // When not playing, always pause both players — even during a transition
    useEffect(() => {
        if (playerStatus !== PlayerStatus.PLAYING) {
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
            }
            onStartedPlayer2(player);
        },
        [onStartedPlayer2, preservesPitch],
    );

    if (isLoading || !ReactPlayerComponent) {
        return <div id="web-player-engine" style={{ display: 'none' }} />;
    }

    return (
        <div id="web-player-engine" style={{ display: 'none' }}>
            <ReactPlayerComponent
                config={{
                    file: { attributes: { crossOrigin: 'anonymous' }, forceAudio: true },
                }}
                controls={false}
                height={0}
                id="web-player-1"
                loop={loopPlayer1}
                muted={isMuted}
                onDuration={onDurationPlayer1}
                onEnded={src1 && !loopPlayer1 ? () => onEndedPlayer1() : undefined}
                onError={handleOnError(
                    1,
                    player1Ref,
                    () => onEndedPlayer1(),
                    onErrorPause,
                    networkRetryCount1,
                    deferredErrorSrc1,
                )}
                onProgress={onProgressPlayer1}
                onReady={handleOnReadyPlayer1}
                playbackRate={speed || 1}
                playing={playerNum === 1 && playerStatus === PlayerStatus.PLAYING}
                progressInterval={isTransitioning ? 10 : 100}
                ref={player1Ref}
                url={src1 || EMPTY_SOURCE}
                volume={volume1}
                width={0}
            />
            <ReactPlayerComponent
                config={{
                    file: { attributes: { crossOrigin: 'anonymous' }, forceAudio: true },
                }}
                controls={false}
                height={0}
                id="web-player-2"
                loop={loopPlayer2}
                muted={isMuted}
                onDuration={onDurationPlayer2}
                onEnded={src2 && !loopPlayer2 ? () => onEndedPlayer2() : undefined}
                onError={handleOnError(
                    2,
                    player2Ref,
                    () => onEndedPlayer2(),
                    onErrorPause,
                    networkRetryCount2,
                    deferredErrorSrc2,
                )}
                onProgress={onProgressPlayer2}
                onReady={handleOnReadyPlayer2}
                playbackRate={speed || 1}
                playing={playerNum === 2 && playerStatus === PlayerStatus.PLAYING}
                progressInterval={isTransitioning ? 10 : 100}
                ref={player2Ref}
                url={src2 || EMPTY_SOURCE}
                volume={volume2}
                width={0}
            />
        </div>
    );
};

WebPlayerEngine.displayName = 'WebPlayerEngine';
