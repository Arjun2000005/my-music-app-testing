import clsx from 'clsx';
import { memo, useEffect, useRef, useState } from 'react';

import styles from './apple-music-background.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { KawarpEngine } from '/@/renderer/features/player/components/kawarp-engine';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { useFullScreenPlayerStore, usePlayerSong } from '/@/renderer/store';
import { LibraryItem } from '/@/shared/types/domain-types';

const KAWARP_FADE_IN_MS = 600;
const KAWARP_MAX_DIMENSION = 640;
const KAWARP_RENDER_SCALE = 0.5;
const KAWARP_RESIZE_SETTLE_MS = 300;

export interface AppleMusicBackgroundProps {
    dynamicBackground?: boolean;
    onReady?: () => void;
    opacity?: number;
    showFallback?: boolean;
}

export interface KawarpBackgroundProps {
    animationSpeed?: number;
    bottomFade?: boolean;
    className?: string;
    dynamicBackground?: boolean;
    imageUrl?: null | string;
    maxDimension?: number;
    maxFps?: number;
    onReady?: () => void;
    opacity?: number;
    paused?: boolean;
    pauseWhenOffscreen?: boolean;
    renderScale?: number;
    showFallback?: boolean;
}

const prefersReducedMotion = (): boolean =>
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

export const KawarpBackground = memo(
    ({
        animationSpeed = 1.0,
        bottomFade = false,
        className,
        dynamicBackground = true,
        imageUrl,
        maxDimension = KAWARP_MAX_DIMENSION,
        maxFps,
        onReady,
        paused = false,
        pauseWhenOffscreen = false,
        renderScale = KAWARP_RENDER_SCALE,
        showFallback = true,
    }: KawarpBackgroundProps) => {
        const containerRef = useRef<HTMLDivElement | null>(null);
        const canvasRef = useRef<HTMLCanvasElement | null>(null);
        const engineRef = useRef<KawarpEngine | null>(null);
        const fadeTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);
        const onReadyRef = useRef(onReady);

        useEffect(() => {
            onReadyRef.current = onReady;
        }, [onReady]);

        const [kawarpLoaded, setKawarpLoaded] = useState(false);
        const [kawarpShown, setKawarpShown] = useState(false);
        const [kawarpFailed, setKawarpFailed] = useState(false);
        const [isVisible, setIsVisible] = useState(true);
        const [engineVersion, setEngineVersion] = useState(0);

        const isCoveredByFullscreen = useFullScreenPlayerStore(
            (state) =>
                pauseWhenOffscreen &&
                (state.expanded || state.visualizerExpanded || state.videoExpanded),
        );

        const reducedMotion = prefersReducedMotion();
        const shouldAnimate =
            dynamicBackground &&
            !kawarpFailed &&
            !reducedMotion &&
            !paused &&
            isVisible &&
            !isCoveredByFullscreen;

        useEffect(() => {
            if (!dynamicBackground || kawarpFailed) return;
            const canvas = canvasRef.current;
            if (!canvas) return;

            let engine: KawarpEngine | null = null;
            // Defer WebGL context creation & shader compilation by 1 frame so initial route paint never blocks
            const rafId = requestAnimationFrame(() => {
                try {
                    engine = new KawarpEngine(canvas, {
                        animationSpeed,
                        blurPasses: 8,
                        bottomFade,
                        dithering: 0.008,
                        maxFps,
                        saturation: 1.3,
                        scale: 1.18,
                        transitionDuration: 1000,
                        warpIntensity: 1.1,
                    });
                    engineRef.current = engine;
                    setEngineVersion((v) => v + 1);
                } catch {
                    setKawarpFailed(true);
                    onReadyRef.current?.();
                }
            });

            return () => {
                cancelAnimationFrame(rafId);
                if (fadeTimerRef.current) {
                    clearTimeout(fadeTimerRef.current);
                    fadeTimerRef.current = null;
                }
                engine?.dispose();
                engineRef.current = null;
            };
        }, [animationSpeed, bottomFade, dynamicBackground, kawarpFailed, maxFps]);

        useEffect(() => {
            if (!pauseWhenOffscreen || !dynamicBackground || kawarpFailed) {
                setIsVisible(true);
                return;
            }
            const container = containerRef.current;
            if (!container || typeof IntersectionObserver === 'undefined') return;

            const observer = new IntersectionObserver(
                (entries) => {
                    const entry = entries[0];
                    if (entry) {
                        setIsVisible(entry.isIntersecting);
                    }
                },
                { rootMargin: '0px', threshold: 0.02 },
            );
            observer.observe(container);
            return () => observer.disconnect();
        }, [dynamicBackground, kawarpFailed, pauseWhenOffscreen]);

        useEffect(() => {
            const engine = engineRef.current;
            if (!engine) return;
            if (shouldAnimate) {
                engine.start();
            } else {
                engine.stop();
            }
        }, [engineVersion, shouldAnimate]);

        useEffect(() => {
            if (!dynamicBackground || kawarpFailed) return;
            const container = containerRef.current;
            const canvas = canvasRef.current;
            if (!container || !canvas) return;

            let settleTimer: null | ReturnType<typeof setTimeout> = null;

            const applySize = () => {
                const rect = container.getBoundingClientRect();
                if (rect.width <= 0 || rect.height <= 0) return;
                const maxDim = Math.max(rect.width, rect.height);
                const scale = Math.min(renderScale, maxDimension / maxDim);
                const width = Math.max(1, Math.round(rect.width * scale));
                const height = Math.max(1, Math.round(rect.height * scale));
                if (canvas.width === width && canvas.height === height) {
                    engineRef.current?.resize();
                    return;
                }
                canvas.width = width;
                canvas.height = height;
                engineRef.current?.resize();
            };

            const scheduleSize = () => {
                if (settleTimer) clearTimeout(settleTimer);
                settleTimer = setTimeout(() => {
                    settleTimer = null;
                    applySize();
                }, KAWARP_RESIZE_SETTLE_MS);
            };

            const resizeObserver = new ResizeObserver(scheduleSize);
            resizeObserver.observe(container);
            window.addEventListener('resize', scheduleSize, { passive: true });
            applySize();

            return () => {
                if (settleTimer) clearTimeout(settleTimer);
                resizeObserver.disconnect();
                window.removeEventListener('resize', scheduleSize);
            };
        }, [dynamicBackground, engineVersion, kawarpFailed, maxDimension, renderScale]);

        useEffect(() => {
            if (!dynamicBackground || kawarpFailed) {
                onReadyRef.current?.();
                return;
            }
            if (!imageUrl) {
                setKawarpLoaded(false);
                setKawarpShown(false);
                onReadyRef.current?.();
                return;
            }
            const engine = engineRef.current;
            if (!engine) return;

            let cancelled = false;
            let readyRafId: null | number = null;

            engine
                .loadImage(imageUrl)
                .then(() => {
                    if (cancelled) return;
                    engine.renderSingleFrame();
                    setKawarpLoaded(true);
                    // Wait one frame for React to flush opacity: 1 onto <canvas> before parent animates in.
                    readyRafId = requestAnimationFrame(() => {
                        readyRafId = null;
                        if (!cancelled) onReadyRef.current?.();
                    });
                    if (fadeTimerRef.current) clearTimeout(fadeTimerRef.current);
                    fadeTimerRef.current = setTimeout(() => {
                        fadeTimerRef.current = null;
                        if (!cancelled) setKawarpShown(true);
                    }, KAWARP_FADE_IN_MS);
                })
                .catch(() => {
                    if (!cancelled) {
                        setKawarpLoaded(false);
                        setKawarpShown(false);
                        onReadyRef.current?.();
                    }
                });

            return () => {
                cancelled = true;
                if (readyRafId !== null) {
                    cancelAnimationFrame(readyRafId);
                }
            };
        }, [dynamicBackground, engineVersion, imageUrl, kawarpFailed]);

        if (!dynamicBackground) {
            return null;
        }

        return (
            <div aria-hidden="true" className={clsx(styles.container, className)}>
                <div className={styles.kawarpLayer} ref={containerRef}>
                    {imageUrl && (kawarpFailed || (showFallback && !kawarpShown)) && (
                        <img
                            alt=""
                            aria-hidden="true"
                            className={styles.fallbackImage}
                            decoding="async"
                            draggable={false}
                            src={imageUrl}
                        />
                    )}
                    {!kawarpFailed && (
                        <canvas
                            className={clsx(styles.canvas, !showFallback && styles.canvasInstant)}
                            ref={canvasRef}
                            style={{ opacity: kawarpLoaded ? 1 : 0 }}
                        />
                    )}
                </div>
                {!bottomFade && <div className={styles.scrim} />}
            </div>
        );
    },
);

KawarpBackground.displayName = 'KawarpBackground';

export const AppleMusicBackground = memo(
    ({
        dynamicBackground = true,
        onReady,
        opacity,
        showFallback = true,
    }: AppleMusicBackgroundProps) => {
        const currentSong = usePlayerSong();
        const isRadioActive = useIsRadioActive();
        const { currentStationArt } = useRadioPlayer();

        const imageId = isRadioActive ? currentStationArt?.imageId : currentSong?.imageId;
        const fallbackUrl = isRadioActive ? currentStationArt?.imageUrl : currentSong?.imageUrl;

        const currentImageUrl = useItemImageUrl({
            id: imageId || undefined,
            imageUrl: fallbackUrl,
            itemType: isRadioActive ? LibraryItem.RADIO_STATION : LibraryItem.SONG,
            serverId: currentSong?._serverId,
            type: 'itemCard',
        });

        return (
            <KawarpBackground
                dynamicBackground={dynamicBackground}
                imageUrl={currentImageUrl}
                onReady={onReady}
                opacity={opacity}
                showFallback={showFallback}
            />
        );
    },
);

AppleMusicBackground.displayName = 'AppleMusicBackground';
