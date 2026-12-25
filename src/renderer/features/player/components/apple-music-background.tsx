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
const KAWARP_MAX_DIMENSION = 480;
const KAWARP_RENDER_SCALE = 0.5;
const KAWARP_RESIZE_SETTLE_MS = 300;

interface PooledFullscreenEntry {
    canvas: HTMLCanvasElement;
    engine: KawarpEngine;
    inUse: boolean;
}

let fullscreenPool: null | PooledFullscreenEntry = null;

export interface AppleMusicBackgroundProps {
    dynamicBackground?: boolean;
    onReady?: () => void;
    opacity?: number;
    paused?: boolean;
    showFallback?: boolean;
    suspended?: boolean;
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
    suspended?: boolean;
}

/**
 * Compiles fullscreen Kawarp shaders + FBOs during browser idle time and warms the active cover
 * so opening Full Lyrics on Windows has zero WebGL shader-compilation stutter.
 */
export function prewarmFullscreenKawarp(imageUrl?: null | string): void {
    if (prefersReducedMotion()) return;
    if (fullscreenPool && fullscreenPool.engine.isContextLost()) {
        fullscreenPool.engine.dispose();
        fullscreenPool = null;
    }
    if (!fullscreenPool) {
        fullscreenPool = createFullscreenPoolEntry();
    }
    if (fullscreenPool && imageUrl && !fullscreenPool.inUse) {
        void fullscreenPool.engine.loadImage(imageUrl).catch(() => {});
    }
}

function createFullscreenPoolEntry(): null | PooledFullscreenEntry {
    if (typeof document === 'undefined') return null;

    const vw = Math.max(1, window.innerWidth || 1280);
    const vh = Math.max(1, window.innerHeight || 720);
    const maxDim = Math.max(vw, vh);
    const scale = Math.min(KAWARP_RENDER_SCALE, KAWARP_MAX_DIMENSION / maxDim);

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(vw * scale));
    canvas.height = Math.max(1, Math.round(vh * scale));

    const onContextLost = () => {
        if (fullscreenPool?.canvas === canvas) {
            fullscreenPool = null;
        }
    };
    canvas.addEventListener('webglcontextlost', onContextLost, { once: true });

    try {
        const engine = new KawarpEngine(canvas, {
            animationSpeed: 1.0,
            blurPasses: 8,
            bottomFade: false,
            dithering: 0.008,
            saturation: 1.3,
            scale: 1.18,
            transitionDuration: 1000,
            warpIntensity: 1.1,
        });
        return { canvas, engine, inUse: false };
    } catch {
        canvas.removeEventListener('webglcontextlost', onContextLost);
        return null;
    }
}

function isFullscreenPoolEligible(opts: {
    animationSpeed: number;
    bottomFade: boolean;
    maxDimension: number;
    maxFps?: number;
    renderScale: number;
}): boolean {
    return (
        !opts.bottomFade &&
        opts.animationSpeed === 1.0 &&
        !opts.maxFps &&
        opts.maxDimension === KAWARP_MAX_DIMENSION &&
        opts.renderScale === KAWARP_RENDER_SCALE
    );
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
        suspended = false,
    }: KawarpBackgroundProps) => {
        const containerRef = useRef<HTMLDivElement | null>(null);
        const canvasRef = useRef<HTMLCanvasElement | null>(null);
        const engineRef = useRef<KawarpEngine | null>(null);
        const applySizeRef = useRef<((force?: boolean) => boolean) | null>(null);
        const pendingResizeRef = useRef(false);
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
            !suspended &&
            isVisible &&
            !isCoveredByFullscreen;
        const suspendedRef = useRef(suspended);
        suspendedRef.current = suspended;
        const pausedRef = useRef(paused);
        pausedRef.current = paused;
        const wasSuspendedRef = useRef(suspended);

        useEffect(() => {
            if (!dynamicBackground || kawarpFailed) return;
            const container = containerRef.current;
            if (!container) return;

            const usePool = isFullscreenPoolEligible({
                animationSpeed,
                bottomFade,
                maxDimension,
                maxFps,
                renderScale,
            });

            if (usePool) {
                if (fullscreenPool && fullscreenPool.engine.isContextLost()) {
                    fullscreenPool.engine.dispose();
                    fullscreenPool = null;
                }
                if (!fullscreenPool) {
                    fullscreenPool = createFullscreenPoolEntry();
                }
                const entry = fullscreenPool;
                if (entry && !entry.inUse) {
                    entry.inUse = true;
                    canvasRef.current = entry.canvas;
                    engineRef.current = entry.engine;
                    container.appendChild(entry.canvas);
                    setEngineVersion((v) => v + 1);

                    return () => {
                        if (fadeTimerRef.current) {
                            clearTimeout(fadeTimerRef.current);
                            fadeTimerRef.current = null;
                        }
                        entry.engine.stop();
                        entry.canvas.remove();
                        entry.inUse = false;
                        canvasRef.current = null;
                        engineRef.current = null;
                    };
                }
            }

            let engine: KawarpEngine | null = null;
            let localCanvas: HTMLCanvasElement | null = null;
            // Defer standalone WebGL shader compilation by 1 frame so initial route paint never blocks
            const rafId = requestAnimationFrame(() => {
                const host = containerRef.current;
                if (!host) return;
                const canvas = document.createElement('canvas');
                localCanvas = canvas;
                canvasRef.current = canvas;
                host.appendChild(canvas);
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
                    canvas.remove();
                    canvasRef.current = null;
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
                localCanvas?.remove();
                canvasRef.current = null;
                engineRef.current = null;
            };
        }, [
            animationSpeed,
            bottomFade,
            dynamicBackground,
            kawarpFailed,
            maxDimension,
            maxFps,
            renderScale,
        ]);

        useEffect(() => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            canvas.className = clsx(styles.canvas, !showFallback && styles.canvasInstant);
            canvas.style.opacity = kawarpLoaded ? '1' : '0';
        }, [engineVersion, kawarpLoaded, showFallback]);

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
                const resized = pendingResizeRef.current
                    ? (applySizeRef.current?.(true) ?? false)
                    : false;
                pendingResizeRef.current = false;
                engine.start(resized);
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

            const applySize = (force = false): boolean => {
                if (suspendedRef.current || (!force && pausedRef.current)) {
                    pendingResizeRef.current = true;
                    return false;
                }
                pendingResizeRef.current = false;
                const rect = container.getBoundingClientRect();
                if (rect.width <= 0 || rect.height <= 0) return false;
                const maxDim = Math.max(rect.width, rect.height);
                const scale = Math.min(renderScale, maxDimension / maxDim);
                const width = Math.max(1, Math.round(rect.width * scale));
                const height = Math.max(1, Math.round(rect.height * scale));
                if (Math.abs(canvas.width - width) <= 2 && Math.abs(canvas.height - height) <= 2) {
                    return false;
                }
                canvas.width = width;
                canvas.height = height;
                engineRef.current?.resize();
                return true;
            };

            const scheduleSize = () => {
                if (suspendedRef.current || pausedRef.current) {
                    pendingResizeRef.current = true;
                    return;
                }
                if (settleTimer) clearTimeout(settleTimer);
                settleTimer = setTimeout(() => {
                    settleTimer = null;
                    applySize();
                }, KAWARP_RESIZE_SETTLE_MS);
            };

            applySizeRef.current = applySize;
            const resizeObserver = new ResizeObserver(scheduleSize);
            resizeObserver.observe(container);
            window.addEventListener('resize', scheduleSize, { passive: true });
            applySize();

            return () => {
                if (applySizeRef.current === applySize) {
                    applySizeRef.current = null;
                }
                if (settleTimer) clearTimeout(settleTimer);
                resizeObserver.disconnect();
                window.removeEventListener('resize', scheduleSize);
            };
        }, [dynamicBackground, engineVersion, kawarpFailed, maxDimension, renderScale]);

        useEffect(() => {
            const wasSuspended = wasSuspendedRef.current;
            wasSuspendedRef.current = suspended;
            if (suspended || !wasSuspended || !dynamicBackground || kawarpFailed) return undefined;
            // Defer WebGL repaint off the opening slide's first frame; resize waits until slide settles.
            const rafId = requestAnimationFrame(() => {
                if (!suspendedRef.current) {
                    engineRef.current?.renderSingleFrame();
                }
            });
            return () => cancelAnimationFrame(rafId);
        }, [dynamicBackground, kawarpFailed, suspended]);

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

            if (engine.hasImageFor(imageUrl)) {
                const rafId = requestAnimationFrame(() => {
                    if (!suspendedRef.current) {
                        engineRef.current?.renderSingleFrame();
                    }
                });
                setKawarpLoaded(true);
                setKawarpShown(true);
                onReadyRef.current?.();
                return () => cancelAnimationFrame(rafId);
            }

            let cancelled = false;
            let readyRafId: null | number = null;

            engine
                .loadImage(imageUrl)
                .then(() => {
                    if (cancelled) return;
                    setKawarpLoaded(true);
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
        paused = false,
        showFallback = true,
        suspended = false,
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
                paused={paused}
                showFallback={showFallback}
                suspended={suspended}
            />
        );
    },
);

AppleMusicBackground.displayName = 'AppleMusicBackground';
