import clsx from 'clsx';
import { useCallback, useEffect, useMemo, useState } from 'react';

import styles from './guided-tour.module.css';

import { useAppStore } from '/@/renderer/store';
import { useOnboardingStore } from '/@/renderer/store/onboarding.store';

interface RectBox {
    height: number;
    left: number;
    top: number;
    width: number;
}

type TooltipPlacement = 'bottom' | 'center' | 'left' | 'right' | 'top';

interface TourStepDef {
    body: string;
    fitWidthSelector?: string;
    id: string;
    pad?: number;
    placement?: Exclude<TooltipPlacement, 'center'>;
    radius?: number;
    selector: string;
    title: string;
}

const TOUR_STEPS: TourStepDef[] = [
    {
        body: 'Search any song, album, artist, or playlist instantly from here.',
        id: 'search',
        pad: 4,
        placement: 'bottom',
        radius: 9999,
        selector: '[data-tour="top-search"]',
        title: 'Search',
    },
    {
        body: 'Jump back to your mixes, recent plays, and personalized picks anytime.',
        id: 'home',
        pad: 4,
        placement: 'right',
        radius: 14,
        selector: '[data-tour="sidebar-home"]',
        title: 'Home',
    },
    {
        body: 'All your liked songs, albums, and artists live right here.',
        id: 'likes',
        pad: 4,
        placement: 'right',
        radius: 18,
        selector: '[data-tour="sidebar-likes"]',
        title: 'Likes',
    },
    {
        body: 'Play audio files stored on your computer anytime - even offline.',
        id: 'local',
        pad: 4,
        placement: 'right',
        radius: 18,
        selector: '[data-tour="sidebar-local"]',
        title: 'Local Music',
    },
    {
        body: 'Browse and manage all your playlists in one place.',
        id: 'playlists',
        pad: 4,
        placement: 'right',
        radius: 18,
        selector: '[data-tour="sidebar-playlists"]',
        title: 'Playlists',
    },
    {
        body: 'Tap + to create a playlist, drag to reorder, and jump straight into your saved playlists and artists.',
        fitWidthSelector: 'button',
        id: 'playlist-area',
        pad: 4,
        placement: 'right',
        radius: 14,
        selector: '[data-tour="sidebar-playlist-area"]',
        title: 'Playlist Area',
    },
    {
        body: 'Play, pause, skip, scrub, download, or open synced fullscreen lyrics from the bottom player.',
        id: 'player',
        pad: 4,
        placement: 'top',
        radius: 24,
        selector: '#player-bar',
        title: 'Bottom Player',
    },
    {
        body: 'Follow live synced lyrics, track details, and ambient artwork right beside your music.',
        id: 'lyrics',
        pad: 4,
        placement: 'left',
        radius: 18,
        selector: '#sidebar-queue',
        title: 'Lyrics & Details',
    },
];

const DEFAULT_PAD = 6;
const DEFAULT_RADIUS = 14;
const TOOLTIP_GAP = 16;
const TOOLTIP_WIDTH = 324;
const TOOLTIP_EST_HEIGHT = 204;
const VIEWPORT_MARGIN = 14;

function clamp(val: number, min: number, max: number): number {
    return Math.min(Math.max(val, min), Math.max(min, max));
}

function computeTooltipPosition(
    box: null | RectBox,
    pad: number,
    preferred: Exclude<TooltipPlacement, 'center'> | undefined,
    vw: number,
    vh: number,
): { arrowOffset: number; left: number; placement: TooltipPlacement; top: number } {
    const clampedW = Math.min(TOOLTIP_WIDTH, vw - VIEWPORT_MARGIN * 2);
    if (!box) {
        return {
            arrowOffset: 0,
            left: Math.round(Math.max(VIEWPORT_MARGIN, (vw - clampedW) / 2)),
            placement: 'center',
            top: Math.round(Math.max(VIEWPORT_MARGIN, (vh - TOOLTIP_EST_HEIGHT) / 2)),
        };
    }

    const paddedLeft = Math.max(0, box.left - pad);
    const paddedTop = Math.max(0, box.top - pad);
    const paddedRight = Math.min(vw, box.left + box.width + pad);
    const paddedBottom = Math.min(vh, box.top + box.height + pad);
    const centerX = (paddedLeft + paddedRight) / 2;
    const centerY = (paddedTop + paddedBottom) / 2;

    const fitsRight = paddedRight + TOOLTIP_GAP + clampedW <= vw - VIEWPORT_MARGIN;
    const fitsLeft = paddedLeft - TOOLTIP_GAP - clampedW >= VIEWPORT_MARGIN;
    const fitsBottom = paddedBottom + TOOLTIP_GAP + TOOLTIP_EST_HEIGHT <= vh - VIEWPORT_MARGIN;
    const fitsTop = paddedTop - TOOLTIP_GAP - TOOLTIP_EST_HEIGHT >= VIEWPORT_MARGIN;

    let placement: TooltipPlacement = preferred ?? 'bottom';
    if (placement === 'right' && !fitsRight) placement = fitsBottom ? 'bottom' : 'left';
    if (placement === 'left' && !fitsLeft) placement = fitsRight ? 'right' : 'bottom';
    if (placement === 'bottom' && !fitsBottom) placement = fitsTop ? 'top' : 'center';
    if (placement === 'top' && !fitsTop) placement = fitsBottom ? 'bottom' : 'center';

    let left = (vw - clampedW) / 2;
    let top = (vh - TOOLTIP_EST_HEIGHT) / 2;
    let arrowOffset = 0;

    if (placement === 'right') {
        left = paddedRight + TOOLTIP_GAP;
        top = clamp(
            centerY - TOOLTIP_EST_HEIGHT / 2,
            VIEWPORT_MARGIN,
            vh - TOOLTIP_EST_HEIGHT - VIEWPORT_MARGIN,
        );
        // Anchor arrow near top for very tall vertical rails so it sits cleanly inside the card
        const targetY = box.height > 260 ? paddedTop + 42 : centerY;
        arrowOffset = clamp(targetY - top, 24, TOOLTIP_EST_HEIGHT - 24);
    } else if (placement === 'left') {
        left = paddedLeft - TOOLTIP_GAP - clampedW;
        top = clamp(
            centerY - TOOLTIP_EST_HEIGHT / 2,
            VIEWPORT_MARGIN,
            vh - TOOLTIP_EST_HEIGHT - VIEWPORT_MARGIN,
        );
        arrowOffset = clamp(centerY - top, 24, TOOLTIP_EST_HEIGHT - 24);
    } else if (placement === 'top') {
        top = paddedTop - TOOLTIP_GAP - TOOLTIP_EST_HEIGHT;
        left = clamp(centerX - clampedW / 2, VIEWPORT_MARGIN, vw - clampedW - VIEWPORT_MARGIN);
        arrowOffset = clamp(centerX - left, 24, clampedW - 24);
    } else if (placement === 'bottom') {
        top = paddedBottom + TOOLTIP_GAP;
        left = clamp(centerX - clampedW / 2, VIEWPORT_MARGIN, vw - clampedW - VIEWPORT_MARGIN);
        arrowOffset = clamp(centerX - left, 24, clampedW - 24);
    }

    return {
        arrowOffset: Math.round(arrowOffset),
        left: Math.round(left),
        placement,
        top: Math.round(top),
    };
}

function measureSelector(selector: string, fitWidthSelector?: string): null | RectBox {
    if (typeof document === 'undefined') return null;
    const el = document.querySelector(selector);
    if (!(el instanceof HTMLElement)) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    if (fitWidthSelector) {
        const inner = el.querySelector(fitWidthSelector);
        if (inner instanceof HTMLElement) {
            const ir = inner.getBoundingClientRect();
            if (ir.width > 0) {
                return { height: r.height, left: ir.left, top: r.top, width: ir.width };
            }
        }
    }
    return { height: r.height, left: r.left, top: r.top, width: r.width };
}

export const GuidedTour = () => {
    const rawStep = useOnboardingStore((state) => state.tourStep);
    const { finishTour, setTourStep } = useOnboardingStore((state) => state.actions);

    const [viewport, setViewport] = useState(() => ({
        h: typeof window !== 'undefined' ? window.innerHeight : 720,
        w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    }));

    const availableSteps = useMemo(() => {
        if (typeof document === 'undefined') return TOUR_STEPS;
        return TOUR_STEPS.filter(
            (step) => step.id === 'lyrics' || measureSelector(step.selector) !== null,
        );
        // Re-evaluate targets on viewport size changes only
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [viewport.h, viewport.w]);

    const safeIndex = Math.min(rawStep, Math.max(0, availableSteps.length - 1));
    const activeStep = availableSteps[safeIndex];

    const [targetBox, setTargetBox] = useState<null | RectBox>(() =>
        activeStep ? measureSelector(activeStep.selector, activeStep.fitWidthSelector) : null,
    );

    const remeasure = useCallback(() => {
        setViewport({ h: window.innerHeight, w: window.innerWidth });
        if (activeStep) {
            setTargetBox(measureSelector(activeStep.selector, activeStep.fitWidthSelector));
        } else {
            setTargetBox(null);
        }
    }, [activeStep]);

    useEffect(() => {
        let timerId: number | undefined;
        if (activeStep?.id === 'lyrics' && !useAppStore.getState().sidebar.rightExpanded) {
            useAppStore.getState().actions.setSideBar({ rightExpanded: true });
            timerId = window.setTimeout(remeasure, 340);
        }
        remeasure();
        let rafId = 0;
        const onResize = () => {
            if (!rafId) {
                rafId = requestAnimationFrame(() => {
                    rafId = 0;
                    remeasure();
                });
            }
        };
        window.addEventListener('resize', onResize, { passive: true });
        return () => {
            window.removeEventListener('resize', onResize);
            if (rafId) cancelAnimationFrame(rafId);
            if (timerId !== undefined) window.clearTimeout(timerId);
        };
    }, [activeStep?.id, remeasure]);

    const handleNext = useCallback(() => {
        if (safeIndex + 1 >= availableSteps.length) {
            finishTour();
        } else {
            setTourStep(safeIndex + 1);
        }
    }, [availableSteps.length, finishTour, safeIndex, setTourStep]);

    const handleBack = useCallback(() => {
        setTourStep(Math.max(0, safeIndex - 1));
    }, [safeIndex, setTourStep]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                finishTour();
            } else if (
                event.key === 'ArrowRight' ||
                (event.key === 'Enter' && !(event.target instanceof HTMLButtonElement))
            ) {
                event.preventDefault();
                handleNext();
            } else if (event.key === 'ArrowLeft') {
                handleBack();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [finishTour, handleBack, handleNext]);

    if (!activeStep) {
        return null;
    }

    const pad = activeStep.pad ?? DEFAULT_PAD;
    const radius = activeStep.radius ?? DEFAULT_RADIUS;
    const tooltipPos = computeTooltipPosition(
        targetBox,
        pad,
        activeStep.placement,
        viewport.w,
        viewport.h,
    );
    const isLast = safeIndex === availableSteps.length - 1;
    const progressPercent = ((safeIndex + 1) / availableSteps.length) * 100;

    const spotX = targetBox ? Math.max(2, targetBox.left - pad) : 0;
    const spotY = targetBox ? Math.max(2, targetBox.top - pad) : 0;
    const spotRight = targetBox
        ? Math.min(viewport.w - 2, targetBox.left + targetBox.width + pad)
        : 0;
    const spotBottom = targetBox
        ? Math.min(viewport.h - 2, targetBox.top + targetBox.height + pad)
        : 0;
    const spotW = Math.max(0, spotRight - spotX);
    const spotH = Math.max(0, spotBottom - spotY);

    return (
        <div aria-modal="true" className={styles.root} role="dialog">
            <div aria-hidden="true" className={styles.backdropBlocker} />

            {targetBox && (
                <div
                    aria-hidden="true"
                    className={styles.spotlightBox}
                    style={{
                        borderRadius: `${radius}px`,
                        height: `${spotH}px`,
                        left: `${spotX}px`,
                        top: `${spotY}px`,
                        width: `${spotW}px`,
                    }}
                />
            )}

            <div
                className={clsx(styles.tooltip, {
                    [styles.arrowBottom]: tooltipPos.placement === 'top',
                    [styles.arrowLeft]: tooltipPos.placement === 'right',
                    [styles.arrowRight]: tooltipPos.placement === 'left',
                    [styles.arrowTop]: tooltipPos.placement === 'bottom',
                })}
                key={activeStep.id}
                style={
                    {
                        '--tour-arrow-offset': `${tooltipPos.arrowOffset}px`,
                        left: tooltipPos.left,
                        top: tooltipPos.top,
                    } as React.CSSProperties
                }
            >
                <div aria-hidden="true" className={styles.progressTrack}>
                    <div className={styles.progressFill} style={{ width: `${progressPercent}%` }} />
                </div>

                <div className={styles.header}>
                    <span className={styles.stepBadge}>
                        {safeIndex + 1} / {availableSteps.length}
                    </span>
                    <button className={styles.skipBtn} onClick={finishTour} type="button">
                        Skip
                    </button>
                </div>

                <h2 className={styles.title}>{activeStep.title}</h2>
                <p className={styles.body}>{activeStep.body}</p>

                <div className={styles.footer}>
                    <div className={styles.dots}>
                        {availableSteps.map((step, idx) => (
                            <button
                                aria-label={`Go to step ${idx + 1}: ${step.title}`}
                                className={clsx(styles.dot, idx === safeIndex && styles.dotActive)}
                                key={step.id}
                                onClick={() => setTourStep(idx)}
                                type="button"
                            />
                        ))}
                    </div>
                    <div className={styles.actions}>
                        {safeIndex > 0 && (
                            <button className={styles.backBtn} onClick={handleBack} type="button">
                                Back
                            </button>
                        )}
                        <button className={styles.nextBtn} onClick={handleNext} type="button">
                            {isLast ? 'Done' : 'Next'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};
