import clsx from 'clsx';
import { useCallback, useEffect, useMemo, useState } from 'react';

import styles from './guided-tour.module.css';

import { useOnboardingStore } from '/@/renderer/store/onboarding.store';
import { useProfileStore } from '/@/renderer/store/profile.store';

interface RectBox {
    height: number;
    left: number;
    top: number;
    width: number;
}

interface TourStepDef {
    body: (name: string) => string;
    id: string;
    selector: string;
    title: string;
}

const TOUR_STEPS: TourStepDef[] = [
    {
        body: () =>
            'Jump between Home, Favorites, Local Music, and your playlists anytime from the sidebar rail.',
        id: 'sidebar',
        selector: '[data-tour="sidebar-nav"]',
        title: 'Your Library & Navigation',
    },
    {
        body: () => 'Find any song, album, artist, or playlist instantly right from the top bar.',
        id: 'search',
        selector: '[data-tour="top-search"]',
        title: 'Instant Search',
    },
    {
        body: (name) =>
            `Tailored for ${name} using your chosen languages, mixes, and listening history.`,
        id: 'home',
        selector: '[data-tour="home-header"]',
        title: 'Your Home Feed',
    },
    {
        body: () =>
            'Play, pause, scrub tracks, and launch synced fullscreen lyrics from the player bar. Starboy is queued up for you.',
        id: 'player',
        selector: '#player-bar',
        title: 'Now Playing Controls',
    },
    {
        body: () =>
            'Follow live synced lyrics, track details, and ambient artwork glow right beside your music.',
        id: 'lyrics',
        selector: '#sidebar-queue',
        title: 'Live Lyrics & Details',
    },
    {
        body: () =>
            'Click your avatar anytime to update your name or picture, or open Settings and Report right above it.',
        id: 'profile',
        selector: '[data-tour="profile-button"]',
        title: 'Profile & Settings',
    },
];

const SPOTLIGHT_PAD = 8;
const SPOTLIGHT_RADIUS = 14;
const TOOLTIP_GAP = 14;
const TOOLTIP_WIDTH = 328;
const TOOLTIP_EST_HEIGHT = 178;

function buildCutoutPath(vw: number, vh: number, box: null | RectBox): string {
    const outer = `M0 0H${vw}V${vh}H0Z`;
    if (!box) return outer;

    const x = Math.max(0, box.left - SPOTLIGHT_PAD);
    const y = Math.max(0, box.top - SPOTLIGHT_PAD);
    const w = Math.min(vw - x, box.width + SPOTLIGHT_PAD * 2);
    const h = Math.min(vh - y, box.height + SPOTLIGHT_PAD * 2);
    const r = Math.min(SPOTLIGHT_RADIUS, w / 2, h / 2);

    return `${outer} M${x + r} ${y}H${x + w - r}A${r} ${r} 0 0 1 ${x + w} ${y + r}V${y + h - r}A${r} ${r} 0 0 1 ${x + w - r} ${y + h}H${x + r}A${r} ${r} 0 0 1 ${x} ${y + h - r}V${y + r}A${r} ${r} 0 0 1 ${x + r} ${y}Z`;
}

function computeTooltipPosition(
    box: null | RectBox,
    vw: number,
    vh: number,
): { left: number; top: number } {
    const clampedW = Math.min(TOOLTIP_WIDTH, vw - 28);
    if (!box) {
        return {
            left: Math.max(14, (vw - clampedW) / 2),
            top: Math.max(14, (vh - TOOLTIP_EST_HEIGHT) / 2),
        };
    }

    const paddedLeft = box.left - SPOTLIGHT_PAD;
    const paddedRight = box.left + box.width + SPOTLIGHT_PAD;
    const paddedTop = box.top - SPOTLIGHT_PAD;
    const paddedBottom = box.top + box.height + SPOTLIGHT_PAD;

    let left = paddedLeft;
    let top = paddedBottom + TOOLTIP_GAP;

    if (paddedRight + TOOLTIP_GAP + clampedW <= vw - 14 && box.height > box.width * 0.9) {
        // Tall vertical panel (sidebar rail): place to the right
        left = paddedRight + TOOLTIP_GAP;
        top = Math.min(Math.max(14, paddedTop + 12), vh - TOOLTIP_EST_HEIGHT - 14);
    } else if (paddedLeft - TOOLTIP_GAP - clampedW >= 14 && box.height > box.width * 0.9) {
        // Right sidebar: place to the left
        left = paddedLeft - TOOLTIP_GAP - clampedW;
        top = Math.min(Math.max(14, paddedTop + 48), vh - TOOLTIP_EST_HEIGHT - 14);
    } else if (paddedBottom + TOOLTIP_GAP + TOOLTIP_EST_HEIGHT > vh - 14) {
        // Near bottom (player bar): place above
        top = Math.max(14, paddedTop - TOOLTIP_GAP - TOOLTIP_EST_HEIGHT);
        left = Math.min(Math.max(14, box.left + box.width / 2 - clampedW / 2), vw - clampedW - 14);
    } else {
        left = Math.min(Math.max(14, box.left + box.width / 2 - clampedW / 2), vw - clampedW - 14);
    }

    return { left: Math.round(left), top: Math.round(top) };
}

function measureSelector(selector: string): null | RectBox {
    if (typeof document === 'undefined') return null;
    const el = document.querySelector(selector);
    if (!(el instanceof HTMLElement)) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return { height: r.height, left: r.left, top: r.top, width: r.width };
}

export const GuidedTour = () => {
    const rawStep = useOnboardingStore((state) => state.tourStep);
    const { finishTour, setTourStep } = useOnboardingStore((state) => state.actions);
    const displayName = useProfileStore((state) => state.displayName);

    const [viewport, setViewport] = useState(() => ({
        h: typeof window !== 'undefined' ? window.innerHeight : 720,
        w: typeof window !== 'undefined' ? window.innerWidth : 1280,
    }));

    const availableSteps = useMemo(() => {
        if (typeof document === 'undefined') return TOUR_STEPS;
        return TOUR_STEPS.filter((step) => measureSelector(step.selector) !== null);
        // Re-evaluate targets on viewport size changes only
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [viewport.h, viewport.w]);

    const safeIndex = Math.min(rawStep, Math.max(0, availableSteps.length - 1));
    const activeStep = availableSteps[safeIndex];

    const [targetBox, setTargetBox] = useState<null | RectBox>(() =>
        activeStep ? measureSelector(activeStep.selector) : null,
    );

    const remeasure = useCallback(() => {
        setViewport({ h: window.innerHeight, w: window.innerWidth });
        if (activeStep) {
            setTargetBox(measureSelector(activeStep.selector));
        } else {
            setTargetBox(null);
        }
    }, [activeStep]);

    useEffect(() => {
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
        };
    }, [remeasure]);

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

    const cutoutPath = buildCutoutPath(viewport.w, viewport.h, targetBox);
    const tooltipPos = computeTooltipPosition(targetBox, viewport.w, viewport.h);
    const isLast = safeIndex === availableSteps.length - 1;
    const friendlyName = displayName && displayName !== 'Music Listener' ? displayName : 'you';

    return (
        <div aria-modal="true" className={styles.root} role="dialog">
            <svg
                aria-hidden="true"
                className={styles.overlaySvg}
                height={viewport.h}
                width={viewport.w}
            >
                <path d={cutoutPath} fill="rgba(0, 0, 0, 0.72)" fillRule="evenodd" />
                {targetBox && (
                    <rect
                        className={styles.highlightRing}
                        height={Math.min(viewport.h, targetBox.height + SPOTLIGHT_PAD * 2)}
                        rx={SPOTLIGHT_RADIUS}
                        ry={SPOTLIGHT_RADIUS}
                        width={Math.min(viewport.w, targetBox.width + SPOTLIGHT_PAD * 2)}
                        x={Math.max(0, targetBox.left - SPOTLIGHT_PAD)}
                        y={Math.max(0, targetBox.top - SPOTLIGHT_PAD)}
                    />
                )}
            </svg>

            <div
                className={styles.tooltip}
                key={activeStep.id}
                style={{ left: tooltipPos.left, top: tooltipPos.top }}
            >
                <div className={styles.header}>
                    <span className={styles.stepBadge}>
                        Step {safeIndex + 1} of {availableSteps.length}
                    </span>
                    <button className={styles.skipBtn} onClick={finishTour} type="button">
                        Skip
                    </button>
                </div>

                <h2 className={styles.title}>{activeStep.title}</h2>
                <p className={styles.body}>{activeStep.body(friendlyName)}</p>

                <div className={styles.footer}>
                    <div aria-hidden="true" className={styles.dots}>
                        {availableSteps.map((step, idx) => (
                            <span
                                className={clsx(styles.dot, idx === safeIndex && styles.dotActive)}
                                key={step.id}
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
                            {isLast ? 'Finish' : 'Next'}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};
