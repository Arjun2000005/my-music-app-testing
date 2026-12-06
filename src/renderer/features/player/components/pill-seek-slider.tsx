import clsx from 'clsx';
import { motion } from 'motion/react';
import {
    type KeyboardEvent,
    memo,
    type PointerEvent as ReactPointerEvent,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';

import styles from './pill-seek-slider.module.css';

import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useIsRadioActive } from '/@/renderer/features/radio/hooks/use-radio-player';
import { usePlayerSong, usePlayerStatus } from '/@/renderer/store';
import { subscribePlayerSpeed, usePlayerStoreBase } from '/@/renderer/store/player.store';
import {
    setTimestamp,
    subscribePlayerProgress,
    useTimestampStoreBase,
} from '/@/renderer/store/timestamp.store';
import { PlayerStatus } from '/@/shared/types/types';

export interface PillSeekSliderProps {
    appearance?: 'fullscreen' | 'theme';
    maxDurationSec?: number;
    onDisplayPositionChange?: (posSec: number, durationSec: number) => void;
    size?: 'bar' | 'fullscreen';
    suspended?: boolean;
}

const TRACK_SPRING = {
    damping: 30,
    mass: 0.8,
    stiffness: 400,
    type: 'spring',
} as const;

const SEEK_RESOLVE_MS = 900;
const MAX_FLOW_CARRY_SEC = 1.1;

/** Smooth 60fps pill-shaped seek bar shared by the fullscreen lyrics timeline and bottom player bar. */
export const PillSeekSlider = memo(
    ({
        appearance = 'fullscreen',
        maxDurationSec,
        onDisplayPositionChange,
        size = 'fullscreen',
        suspended = false,
    }: PillSeekSliderProps) => {
        const currentSong = usePlayerSong();
        const isRadioActive = useIsRadioActive();
        const status = usePlayerStatus();
        const { mediaSeekToTimestamp } = usePlayer();

        const [staticTimeSec, setStaticTimeSec] = useState(
            () => useTimestampStoreBase.getState().timestamp,
        );
        const [isHovered, setIsHovered] = useState(false);
        const [isDragging, setIsDragging] = useState(false);
        const [scrubSec, setScrubSec] = useState<null | number>(null);
        const [pendingSeek, setPendingSeek] = useState<null | number>(null);

        const hitboxRef = useRef<HTMLDivElement | null>(null);
        const trackRef = useRef<HTMLDivElement | null>(null);
        const fillRef = useRef<HTMLDivElement | null>(null);
        const dragCleanupRef = useRef<(() => void) | null>(null);
        const seekTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);
        const pendingSeekRef = useRef<null | number>(null);
        const flowSeekRef = useRef<((targetSec: number) => void) | null>(null);
        const latestPosSecRef = useRef(staticTimeSec);
        const onDisplayRef = useRef(onDisplayPositionChange);

        pendingSeekRef.current = pendingSeek;
        onDisplayRef.current = onDisplayPositionChange;

        useEffect(() => {
            return () => {
                dragCleanupRef.current?.();
                if (seekTimerRef.current !== null) {
                    clearTimeout(seekTimerRef.current);
                }
            };
        }, []);

        useEffect(() => {
            setPendingSeek(null);
            pendingSeekRef.current = null;
            if (seekTimerRef.current !== null) {
                clearTimeout(seekTimerRef.current);
                seekTimerRef.current = null;
            }
        }, [currentSong?.id]);

        const songDurationSec = currentSong?.duration
            ? currentSong.duration > 1000
                ? currentSong.duration / 1000
                : currentSong.duration
            : 0;
        const durationSec = maxDurationSec !== undefined ? maxDurationSec : songDurationSec;

        const disabled = isRadioActive || durationSec <= 0;
        const clampedLiveSec =
            durationSec > 0 ? Math.min(Math.max(0, staticTimeSec), durationSec) : 0;
        const holdingSeek = pendingSeek !== null && Math.abs(clampedLiveSec - pendingSeek) >= 1.5;
        const currentPosSec =
            isDragging && scrubSec !== null ? scrubSec : holdingSeek ? pendingSeek : clampedLiveSec;
        const percentage =
            durationSec > 0 ? Math.min(100, Math.max(0, (currentPosSec / durationSec) * 100)) : 0;

        const isFlowing =
            !suspended &&
            !disabled &&
            !isDragging &&
            !holdingSeek &&
            status === PlayerStatus.PLAYING;

        if (!isFlowing) {
            latestPosSecRef.current = currentPosSec;
        }

        useLayoutEffect(() => {
            if (!isFlowing) {
                onDisplayRef.current?.(currentPosSec, durationSec);
            }
        }, [currentPosSec, durationSec, isFlowing]);

        // Keep paused/seeking UI synced without triggering React re-renders during smooth RAF playback
        useLayoutEffect(() => {
            if (suspended) return undefined;
            if (!isFlowing) {
                setStaticTimeSec(useTimestampStoreBase.getState().timestamp);
            }

            const unsubscribe = subscribePlayerProgress(({ timestamp }) => {
                const target = pendingSeekRef.current;
                if (target !== null && Math.abs(timestamp - target) < 1.5) {
                    if (seekTimerRef.current !== null) {
                        clearTimeout(seekTimerRef.current);
                        seekTimerRef.current = null;
                    }
                    pendingSeekRef.current = null;
                    setPendingSeek(null);
                }
                if (!isFlowing) {
                    setStaticTimeSec(timestamp);
                }
            });

            return () => unsubscribe();
        }, [currentSong?.id, isFlowing, suspended]);

        // Phase-locked monotonic RAF loop driving GPU transform directly for jitter-free subpixel slide
        useLayoutEffect(() => {
            if (!isFlowing || durationSec <= 0) {
                flowSeekRef.current = null;
                return undefined;
            }

            const clampSec = (s: number) => Math.min(Math.max(0, s), durationSec);
            let speed = usePlayerStoreBase.getState().player.speed || 1;
            let targetSec = clampSec(useTimestampStoreBase.getState().timestamp);
            let targetPerf = performance.now();
            let smoothSec = targetSec;
            let lastFramePerf = targetPerf;
            let rafId = 0;
            let lastAriaSec = -1;

            const renderFrame = (posSec: number) => {
                latestPosSecRef.current = posSec;

                if (fillRef.current) {
                    const pct = Math.min(100, Math.max(0, (posSec / durationSec) * 100));
                    fillRef.current.style.transform = `translate3d(${pct - 100}%, 0, 0)`;
                }

                onDisplayRef.current?.(posSec, durationSec);

                const roundedSec = Math.round(posSec);
                if (hitboxRef.current && roundedSec !== lastAriaSec) {
                    lastAriaSec = roundedSec;
                    hitboxRef.current.setAttribute('aria-valuenow', String(roundedSec));
                }
            };

            flowSeekRef.current = (seekSec: number) => {
                const clamped = clampSec(seekSec);
                targetSec = clamped;
                smoothSec = clamped;
                targetPerf = performance.now();
                lastFramePerf = targetPerf;
                renderFrame(clamped);
            };

            const unsubProgress = subscribePlayerProgress(({ timestamp }) => {
                targetSec = clampSec(timestamp);
                targetPerf = performance.now();
            });

            const unsubSpeed = subscribePlayerSpeed(({ speed: nextSpeed }) => {
                speed = nextSpeed || 1;
            });

            const tick = (now: number) => {
                const dtSec = Math.min(0.1, Math.max(0, (now - lastFramePerf) / 1000));
                lastFramePerf = now;

                const rawSinceTargetSec = Math.max(0, (now - targetPerf) / 1000);
                const stalled = rawSinceTargetSec > MAX_FLOW_CARRY_SEC;
                const sinceTargetSec = Math.min(MAX_FLOW_CARRY_SEC, rawSinceTargetSec);
                const projectedTargetSec = clampSec(targetSec + sinceTargetSec * speed);
                const drift = projectedTargetSec - smoothSec;

                if (Math.abs(drift) > 1.2) {
                    smoothSec = projectedTargetSec;
                } else if (!stalled || drift > 0.01) {
                    const correction = Math.max(-0.25, Math.min(0.25, drift * 1.2));
                    const effectiveRate = Math.max(0.2, speed + correction);
                    smoothSec = clampSec(smoothSec + dtSec * effectiveRate);
                }

                renderFrame(smoothSec);
                rafId = requestAnimationFrame(tick);
            };

            renderFrame(smoothSec);
            rafId = requestAnimationFrame(tick);

            return () => {
                cancelAnimationFrame(rafId);
                unsubProgress();
                unsubSpeed();
                flowSeekRef.current = null;
            };
        }, [currentSong?.id, durationSec, isFlowing]);

        const commitSeek = useCallback(
            (targetSec: number) => {
                const clampedTarget = Math.min(Math.max(0, targetSec), durationSec);
                if (seekTimerRef.current !== null) {
                    clearTimeout(seekTimerRef.current);
                }
                pendingSeekRef.current = clampedTarget;
                setPendingSeek(clampedTarget);
                seekTimerRef.current = setTimeout(() => {
                    pendingSeekRef.current = null;
                    setPendingSeek(null);
                    seekTimerRef.current = null;
                }, SEEK_RESOLVE_MS);
                flowSeekRef.current?.(clampedTarget);
                setTimestamp(clampedTarget);
                mediaSeekToTimestamp(clampedTarget);
            },
            [durationSec, mediaSeekToTimestamp],
        );

        const calcPositionSec = useCallback(
            (clientX: number): number => {
                const rect = trackRef.current?.getBoundingClientRect();
                if (!rect || rect.width === 0 || durationSec <= 0) return latestPosSecRef.current;
                const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
                return ratio * durationSec;
            },
            [durationSec],
        );

        const handlePointerDown = useCallback(
            (e: ReactPointerEvent<HTMLDivElement>) => {
                if (disabled) return;
                e.stopPropagation();
                e.preventDefault();

                const target = e.currentTarget;
                const pointerId = e.pointerId;
                target.setPointerCapture?.(pointerId);

                setIsDragging(true);
                pendingSeekRef.current = null;
                setPendingSeek(null);
                setScrubSec(calcPositionSec(e.clientX));

                const onPointerMove = (ev: PointerEvent) => {
                    setScrubSec(calcPositionSec(ev.clientX));
                };

                const cleanup = () => {
                    window.removeEventListener('pointermove', onPointerMove);
                    window.removeEventListener('pointerup', onPointerUp);
                    window.removeEventListener('pointercancel', onPointerUp);
                    try {
                        target.releasePointerCapture?.(pointerId);
                    } catch {
                        // Pointer capture may already be released on unmount
                    }
                    dragCleanupRef.current = null;
                };

                const onPointerUp = (ev: PointerEvent) => {
                    const finalSec = calcPositionSec(ev.clientX);
                    setIsDragging(false);
                    setScrubSec(null);
                    cleanup();
                    commitSeek(finalSec);
                };

                dragCleanupRef.current = cleanup;
                window.addEventListener('pointermove', onPointerMove);
                window.addEventListener('pointerup', onPointerUp);
                window.addEventListener('pointercancel', onPointerUp);
            },
            [calcPositionSec, commitSeek, disabled],
        );

        const handleKeyDown = useCallback(
            (e: KeyboardEvent<HTMLDivElement>) => {
                if (disabled) return;
                const stepSec = 5;
                const baseSec = latestPosSecRef.current;
                if (e.key === 'ArrowRight') {
                    e.preventDefault();
                    e.stopPropagation();
                    commitSeek(baseSec + stepSec);
                } else if (e.key === 'ArrowLeft') {
                    e.preventDefault();
                    e.stopPropagation();
                    commitSeek(baseSec - stepSec);
                } else if (e.key === 'Home') {
                    e.preventDefault();
                    e.stopPropagation();
                    commitSeek(0);
                } else if (e.key === 'End') {
                    e.preventDefault();
                    e.stopPropagation();
                    commitSeek(durationSec);
                }
            },
            [commitSeek, disabled, durationSec],
        );

        const isActive = !disabled && (isHovered || isDragging);
        const isTheme = appearance === 'theme';
        const isBar = size === 'bar';

        return (
            <div
                className={clsx(styles.sliderContainer, isBar && styles.sliderContainerBar)}
                onMouseEnter={() => setIsHovered(true)}
                onMouseLeave={() => setIsHovered(false)}
            >
                <div
                    aria-disabled={disabled}
                    aria-label="Seek"
                    aria-valuemax={Math.round(durationSec)}
                    aria-valuemin={0}
                    aria-valuenow={Math.round(currentPosSec)}
                    className={clsx(styles.sliderHitbox, disabled && styles.sliderHitboxDisabled)}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={handleKeyDown}
                    onPointerDown={handlePointerDown}
                    ref={hitboxRef}
                    role="slider"
                    tabIndex={disabled ? -1 : 0}
                >
                    <motion.div
                        animate={{ scaleY: isActive ? (isBar ? 1.3 : 1.25) : 1 }}
                        className={clsx(
                            styles.sliderTrack,
                            isBar && styles.sliderTrackBar,
                            isTheme && styles.sliderTrackTheme,
                            isActive && styles.sliderTrackActive,
                        )}
                        initial={false}
                        ref={trackRef}
                        transition={TRACK_SPRING}
                    >
                        <div
                            className={clsx(
                                styles.sliderFill,
                                isTheme && styles.sliderFillTheme,
                                isFlowing && styles.sliderFillFlowing,
                                isActive && styles.sliderFillActive,
                                isDragging && styles.sliderFillDragging,
                            )}
                            ref={fillRef}
                            style={
                                isFlowing
                                    ? undefined
                                    : { transform: `translate3d(${percentage - 100}%, 0, 0)` }
                            }
                        />
                    </motion.div>
                </div>
            </div>
        );
    },
);

PillSeekSlider.displayName = 'PillSeekSlider';
