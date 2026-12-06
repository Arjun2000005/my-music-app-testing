import clsx from 'clsx';
import { motion } from 'motion/react';
import {
    type CSSProperties,
    type KeyboardEvent,
    memo,
    type ReactNode,
    type PointerEvent as ReactPointerEvent,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
    type WheelEvent,
} from 'react';
import { useTranslation } from 'react-i18next';

import styles from './fullscreen-volume-control.module.css';

import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { usePlayerMuted, usePlayerVolume, useVolumeWheelStep } from '/@/renderer/store';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';

export interface FullscreenVolumeProps {
    appearance?: 'fullscreen' | 'theme';
    compact?: boolean;
    hideSlider?: boolean;
    onDraggingChange?: (dragging: boolean) => void;
    onInteract?: () => void;
    renderMuteButton?: (button: ReactNode) => ReactNode;
    showTooltip?: boolean;
    sliderWidth?: number | string;
}

const TRACK_SPRING = {
    damping: 30,
    mass: 0.8,
    stiffness: 400,
    type: 'spring',
} as const;

const VolumeMorphIcon = ({
    level,
    size = 22,
}: {
    level: 'high' | 'low' | 'mute';
    size?: number;
}) => (
    <span className={styles.volumeIconStack}>
        <svg aria-hidden="true" fill="currentColor" height={size} viewBox="0 0 24 24" width={size}>
            <motion.path
                animate={{ opacity: level === 'mute' ? 0.65 : 1 }}
                d="M2.00299 11.7155C2.04033 9.87326 2.059 8.95215 2.67093 8.16363C2.78262 8.0197 2.9465 7.8487 3.08385 7.73274C3.83639 7.09741 4.82995 7.09741 6.81706 7.09741C7.527 7.09741 7.88198 7.09741 8.22035 7.00452C8.29067 6.98522 8.36024 6.96296 8.4289 6.93781C8.75936 6.81674 9.05574 6.60837 9.64851 6.19161C11.9872 4.54738 13.1565 3.72527 14.138 4.08241C14.3261 4.15088 14.5083 4.24972 14.671 4.37162C15.5194 5.00744 15.5839 6.48675 15.7128 9.44537C15.7606 10.5409 15.7931 11.4785 15.7931 12C15.7931 12.5215 15.7606 13.4591 15.7128 14.5546C15.5839 17.5132 15.5194 18.9926 14.671 19.6284C14.5083 19.7503 14.3261 19.8491 14.138 19.9176C13.1565 20.2747 11.9872 19.4526 9.64851 17.8084C9.05574 17.3916 8.75936 17.1833 8.4289 17.0622C8.36024 17.037 8.29067 17.0148 8.22035 16.9955C7.88198 16.9026 7.527 16.9026 6.81706 16.9026C4.82995 16.9026 3.83639 16.9026 3.08385 16.2673C2.9465 16.1513 2.78262 15.9803 2.67093 15.8364C2.059 15.0478 2.04033 14.1267 2.00299 12.2845C2.00103 12.1878 2 12.0928 2 12C2 11.9072 2.00103 11.8122 2.00299 11.7155Z"
                initial={false}
                transition={{ duration: 0.14, ease: 'easeOut' }}
            />
            <motion.path
                animate={{
                    opacity: level === 'mute' ? 0 : 1,
                    scale: level === 'mute' ? 0.65 : 1,
                }}
                clipRule="evenodd"
                d="M17.7571 8.41595C18.0901 8.21871 18.51 8.34663 18.6949 8.70166L18.0921 9.0588C18.6949 8.70166 18.6948 8.70134 18.6949 8.70166L18.6956 8.70295L18.6963 8.70432L18.6978 8.7073L18.7014 8.71428L18.7102 8.73227C18.7169 8.74607 18.7251 8.76348 18.7345 8.78457C18.7533 8.82676 18.7772 8.88363 18.8042 8.95574C18.8584 9.10004 18.9251 9.3049 18.99 9.57476C19.1199 10.115 19.2415 10.9119 19.2415 12.0003C19.2415 13.0888 19.1199 13.8857 18.99 14.4259C18.9251 14.6958 18.8584 14.9007 18.8042 15.045C18.7772 15.1171 18.7533 15.1739 18.7345 15.2161C18.7251 15.2372 18.7169 15.2546 18.7102 15.2684L18.7014 15.2864L18.6978 15.2934L18.6963 15.2964L18.6956 15.2978C18.6954 15.2981 18.6949 15.299 18.0921 14.9419L18.6949 15.299C18.51 15.6541 18.0901 15.782 17.7571 15.5847C17.427 15.3892 17.3063 14.9474 17.4846 14.5938L17.4892 14.5838C17.4955 14.5697 17.5075 14.5415 17.5236 14.4987C17.5557 14.4132 17.6039 14.2688 17.6539 14.0606C17.7539 13.6448 17.8622 12.9709 17.8622 12.0003C17.8622 11.0298 17.7539 10.3559 17.6539 9.94007C17.6039 9.73193 17.5557 9.58748 17.5236 9.50197C17.5075 9.45918 17.4955 9.43102 17.4892 9.41691L17.4846 9.40687C17.3063 9.05332 17.427 8.61152 17.7571 8.41595Z"
                fillRule="evenodd"
                initial={false}
                style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                transition={{ duration: 0.14, ease: 'easeOut' }}
            />
            <motion.path
                animate={{
                    opacity: level === 'high' ? 1 : 0,
                    scale: level === 'high' ? 1 : 0.65,
                }}
                clipRule="evenodd"
                d="M19.4895 5.55219C19.7821 5.29218 20.217 5.33434 20.4608 5.64635L19.931 6.11713C20.4608 5.64635 20.4606 5.64602 20.4608 5.64635L20.4619 5.6477L20.4631 5.64921L20.4658 5.65275L20.4727 5.66184C20.4779 5.6688 20.4844 5.67756 20.4921 5.68814C20.5075 5.70929 20.5275 5.73772 20.5515 5.77358C20.5995 5.84529 20.6635 5.94667 20.7379 6.07889C20.8868 6.34345 21.077 6.73092 21.2644 7.25038C21.6397 8.29107 22 9.85136 22 12.0002C22 14.1491 21.6397 15.7094 21.2644 16.7501C21.077 17.2695 20.8868 17.657 20.7379 17.9216C20.6635 18.0538 20.5995 18.1552 20.5515 18.2269C20.5275 18.2627 20.5075 18.2912 20.4921 18.3123C20.4844 18.3229 20.4779 18.3317 20.4727 18.3386L20.4658 18.3477L20.4631 18.3513L20.4619 18.3528C20.4616 18.3531 20.4608 18.3541 19.931 17.8833L20.4608 18.3541C20.217 18.6661 19.7821 18.7083 19.4895 18.4483C19.1983 18.1895 19.1578 17.729 19.3977 17.417C19.3983 17.4163 19.3994 17.4148 19.4009 17.4127C19.4058 17.406 19.4154 17.3925 19.4291 17.372C19.4565 17.3311 19.5003 17.2625 19.5552 17.1649C19.6649 16.9698 19.8195 16.6587 19.977 16.2221C20.2913 15.3508 20.6207 13.9695 20.6207 12.0002C20.6207 10.0309 20.2913 8.64968 19.977 7.77836C19.8195 7.34181 19.6649 7.03066 19.5552 6.8356C19.5003 6.73802 19.4565 6.66934 19.4291 6.62845C19.4154 6.608 19.4058 6.59449 19.4009 6.58778C19.3994 6.58561 19.3983 6.58416 19.3977 6.5834C19.3977 6.5834 19.3977 6.58341 19.3977 6.5834"
                fillRule="evenodd"
                initial={false}
                style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                transition={{ duration: 0.14, ease: 'easeOut' }}
            />
            <motion.g
                animate={{
                    opacity: level === 'mute' ? 1 : 0,
                    scale: level === 'mute' ? 1 : 0.6,
                }}
                fill="none"
                initial={false}
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth={2}
                style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                transition={{ duration: 0.14, ease: 'easeOut' }}
            >
                <line x1="17.6" x2="21.4" y1="10.1" y2="13.9" />
                <line x1="21.4" x2="17.6" y1="10.1" y2="13.9" />
            </motion.g>
        </svg>
    </span>
);

/** Fullscreen pill volume slider and morphing mute control shared between lyrics and video players. */
export const FullscreenVolumeControl = memo(
    ({
        appearance = 'fullscreen',
        compact = false,
        hideSlider = false,
        onDraggingChange,
        onInteract,
        renderMuteButton,
        showTooltip,
        sliderWidth,
    }: FullscreenVolumeProps) => {
        const { t } = useTranslation();
        const volume = usePlayerVolume();
        const muted = usePlayerMuted();
        const volumeWheelStep = useVolumeWheelStep();
        const { mediaToggleMute, setVolume } = usePlayer();

        const [isHovered, setIsHovered] = useState(false);
        const [isDragging, setIsDragging] = useState(false);
        const [dragVolume, setDragVolume] = useState<null | number>(null);
        const trackRef = useRef<HTMLDivElement | null>(null);
        const fillRef = useRef<HTMLDivElement | null>(null);
        const lastSentRef = useRef(0);
        const commitTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);
        const dragVolRef = useRef<null | number>(null);
        const lastUiVolRef = useRef(-1);
        const dragCleanupRef = useRef<(() => void) | null>(null);

        useEffect(() => {
            return () => {
                dragCleanupRef.current?.();
                if (commitTimerRef.current !== null) {
                    clearTimeout(commitTimerRef.current);
                }
            };
        }, []);

        const effectiveVolume = isDragging && dragVolume !== null ? dragVolume : muted ? 0 : volume;
        const roundedVolume = Math.round(effectiveVolume);
        const latestVolRef = useRef(effectiveVolume);
        latestVolRef.current = effectiveVolume;

        useLayoutEffect(() => {
            if (isDragging && fillRef.current && dragVolRef.current !== null) {
                fillRef.current.style.transform = `translate3d(${dragVolRef.current - 100}%, 0, 0)`;
            }
        }, [isDragging]);

        const commitVolume = useCallback(
            (nextPct: number, force = false) => {
                const clamped = Math.round(Math.min(100, Math.max(0, nextPct)));
                if (usePlayerStoreBase.getState().player.muted && clamped > 0) {
                    mediaToggleMute();
                }

                const now = performance.now();
                const elapsed = now - lastSentRef.current;
                if (force || elapsed >= 40) {
                    if (commitTimerRef.current !== null) {
                        clearTimeout(commitTimerRef.current);
                        commitTimerRef.current = null;
                    }
                    lastSentRef.current = now;
                    setVolume(clamped);
                } else {
                    if (commitTimerRef.current !== null) {
                        clearTimeout(commitTimerRef.current);
                    }
                    commitTimerRef.current = setTimeout(() => {
                        commitTimerRef.current = null;
                        lastSentRef.current = performance.now();
                        setVolume(clamped);
                    }, 40 - elapsed);
                }
            },
            [mediaToggleMute, setVolume],
        );

        const handlePointerDown = useCallback(
            (e: ReactPointerEvent<HTMLDivElement>) => {
                e.stopPropagation();
                e.preventDefault();

                const target = e.currentTarget;
                const pointerId = e.pointerId;
                target.setPointerCapture?.(pointerId);

                const rect = trackRef.current?.getBoundingClientRect();
                const pctFromPointer = (clientX: number): number => {
                    if (!rect || rect.width === 0) return latestVolRef.current;
                    return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * 100;
                };

                const initialVol = pctFromPointer(e.clientX);
                dragVolRef.current = initialVol;
                lastUiVolRef.current = Math.round(initialVol);
                setIsDragging(true);
                onDraggingChange?.(true);
                setDragVolume(initialVol);
                if (fillRef.current) {
                    fillRef.current.style.transform = `translate3d(${initialVol - 100}%, 0, 0)`;
                }
                commitVolume(initialVol, true);

                const onPointerMove = (ev: PointerEvent) => {
                    const nextVol = pctFromPointer(ev.clientX);
                    dragVolRef.current = nextVol;
                    if (fillRef.current) {
                        fillRef.current.style.transform = `translate3d(${nextVol - 100}%, 0, 0)`;
                    }
                    const nextRounded = Math.round(nextVol);
                    if (nextRounded !== lastUiVolRef.current) {
                        lastUiVolRef.current = nextRounded;
                        setDragVolume(nextVol);
                    }
                    commitVolume(nextVol);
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
                    const finalVol = pctFromPointer(ev.clientX);
                    dragVolRef.current = null;
                    lastUiVolRef.current = -1;
                    setIsDragging(false);
                    onDraggingChange?.(false);
                    setDragVolume(null);
                    cleanup();
                    commitVolume(finalVol, true);
                    onInteract?.();
                };

                dragCleanupRef.current = cleanup;
                window.addEventListener('pointermove', onPointerMove);
                window.addEventListener('pointerup', onPointerUp);
                window.addEventListener('pointercancel', onPointerUp);
            },
            [commitVolume, onDraggingChange, onInteract],
        );

        const handleKeyDown = useCallback(
            (e: KeyboardEvent<HTMLDivElement>) => {
                const step = 5;
                if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    e.stopPropagation();
                    commitVolume(effectiveVolume + step, true);
                    onInteract?.();
                } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    e.stopPropagation();
                    commitVolume(effectiveVolume - step, true);
                    onInteract?.();
                } else if (e.key === 'Home') {
                    e.preventDefault();
                    e.stopPropagation();
                    commitVolume(0, true);
                    onInteract?.();
                } else if (e.key === 'End') {
                    e.preventDefault();
                    e.stopPropagation();
                    commitVolume(100, true);
                    onInteract?.();
                }
            },
            [commitVolume, effectiveVolume, onInteract],
        );

        const handleWheel = useCallback(
            (e: WheelEvent<HTMLDivElement>) => {
                e.stopPropagation();
                const delta = e.deltaY < 0 || e.deltaX < 0 ? volumeWheelStep : -volumeWheelStep;
                commitVolume((muted ? 0 : volume) + delta, true);
                onInteract?.();
            },
            [commitVolume, muted, onInteract, volume, volumeWheelStep],
        );

        const isActive = isHovered || isDragging;
        const volumeLevel: 'high' | 'low' | 'mute' =
            muted || roundedVolume === 0 ? 'mute' : roundedVolume < 40 ? 'low' : 'high';

        const muteButton = (
            <button
                aria-label={
                    muted ? t('common.unmute', { defaultValue: 'Unmute' }) : t('player.mute')
                }
                className={styles.volumeIconButton}
                onClick={(e) => {
                    e.stopPropagation();
                    mediaToggleMute();
                    onInteract?.();
                }}
                type="button"
            >
                <VolumeMorphIcon level={volumeLevel} size={compact ? 20 : 22} />
            </button>
        );

        const shouldShowTooltip = showTooltip ?? !compact;

        const muteControl = shouldShowTooltip ? (
            <Tooltip
                label={muted ? t('player.muted') : `${roundedVolume}%`}
                openDelay={appearance === 'theme' ? 0 : 300}
            >
                {muteButton}
            </Tooltip>
        ) : (
            muteButton
        );

        const pickerStyle: CSSProperties | undefined =
            sliderWidth !== undefined
                ? ({
                      '--volume-slider-width':
                          typeof sliderWidth === 'number' ? `${sliderWidth}px` : sliderWidth,
                  } as CSSProperties)
                : undefined;

        const picker = (
            <div
                className={clsx(
                    styles.volumePicker,
                    compact && styles.volumePickerCompact,
                    appearance === 'theme' && styles.volumePickerTheme,
                )}
                onMouseEnter={() => setIsHovered(true)}
                onMouseLeave={() => setIsHovered(false)}
                onWheel={handleWheel}
                style={pickerStyle}
            >
                {renderMuteButton ? renderMuteButton(muteControl) : muteControl}

                {!hideSlider && (
                    <div
                        aria-label="Volume"
                        aria-valuemax={100}
                        aria-valuemin={0}
                        aria-valuenow={roundedVolume}
                        className={styles.sliderHitbox}
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={handleKeyDown}
                        onPointerDown={handlePointerDown}
                        role="slider"
                        tabIndex={0}
                    >
                        <motion.div
                            animate={{ scaleY: isActive ? 1.25 : 1 }}
                            className={clsx(
                                styles.sliderTrack,
                                isActive && styles.sliderTrackActive,
                            )}
                            initial={false}
                            ref={trackRef}
                            transition={TRACK_SPRING}
                        >
                            <div
                                className={clsx(
                                    styles.sliderFill,
                                    isActive && styles.sliderFillActive,
                                    isDragging && styles.sliderFillDragging,
                                )}
                                ref={fillRef}
                                style={
                                    isDragging
                                        ? undefined
                                        : {
                                              transform: `translate3d(${effectiveVolume - 100}%, 0, 0)`,
                                          }
                                }
                            />
                        </motion.div>
                    </div>
                )}
            </div>
        );

        if (compact) {
            return picker;
        }

        return <div className={styles.volumeSection}>{picker}</div>;
    },
);

FullscreenVolumeControl.displayName = 'FullscreenVolumeControl';
