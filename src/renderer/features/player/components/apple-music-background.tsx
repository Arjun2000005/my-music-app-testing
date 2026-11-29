import clsx from 'clsx';
import { memo, useEffect, useRef, useState } from 'react';

import styles from './apple-music-background.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { KawarpEngine } from '/@/renderer/features/player/components/kawarp-engine';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { usePlayerSong } from '/@/renderer/store';
import { LibraryItem } from '/@/shared/types/domain-types';

const KAWARP_FADE_IN_MS = 600;
const KAWARP_RENDER_SCALE = 0.5;
const KAWARP_RESIZE_SETTLE_MS = 300;

export interface AppleMusicBackgroundProps {
    dynamicBackground?: boolean;
    opacity?: number;
}

const prefersReducedMotion = (): boolean =>
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches);

export const AppleMusicBackground = memo(
    ({ dynamicBackground = true }: AppleMusicBackgroundProps) => {
        const currentSong = usePlayerSong();
        const isRadioActive = useIsRadioActive();
        const { currentStationArt } = useRadioPlayer();

        const containerRef = useRef<HTMLDivElement | null>(null);
        const canvasRef = useRef<HTMLCanvasElement | null>(null);
        const engineRef = useRef<KawarpEngine | null>(null);
        const fadeTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);

        const [kawarpLoaded, setKawarpLoaded] = useState(false);
        const [kawarpShown, setKawarpShown] = useState(false);
        const [kawarpFailed, setKawarpFailed] = useState(false);

        const imageId = isRadioActive ? currentStationArt?.imageId : currentSong?.imageId;
        const fallbackUrl = isRadioActive ? currentStationArt?.imageUrl : currentSong?.imageUrl;

        const currentImageUrl = useItemImageUrl({
            id: imageId || undefined,
            imageUrl: fallbackUrl,
            itemType: isRadioActive ? LibraryItem.RADIO_STATION : LibraryItem.SONG,
            serverId: currentSong?._serverId,
            type: 'itemCard',
        });

        const reducedMotion = prefersReducedMotion();

        useEffect(() => {
            if (!dynamicBackground || kawarpFailed) return;
            const canvas = canvasRef.current;
            if (!canvas) return;

            let engine: KawarpEngine | null = null;
            try {
                engine = new KawarpEngine(canvas, {
                    animationSpeed: 1.0,
                    blurPasses: 8,
                    dithering: 0.008,
                    saturation: 1.3,
                    scale: 1.18,
                    transitionDuration: 1000,
                    warpIntensity: 1.1,
                });
                engineRef.current = engine;
                if (!reducedMotion) {
                    engine.start();
                }
            } catch {
                setKawarpFailed(true);
                return;
            }

            return () => {
                if (fadeTimerRef.current) {
                    clearTimeout(fadeTimerRef.current);
                    fadeTimerRef.current = null;
                }
                engine?.dispose();
                engineRef.current = null;
            };
        }, [dynamicBackground, kawarpFailed, reducedMotion]);

        useEffect(() => {
            if (!dynamicBackground || kawarpFailed) return;
            const container = containerRef.current;
            const canvas = canvasRef.current;
            if (!container || !canvas) return;

            let settleTimer: null | ReturnType<typeof setTimeout> = null;

            const applySize = () => {
                const rect = container.getBoundingClientRect();
                if (rect.width <= 0 || rect.height <= 0) return;
                const width = Math.max(1, Math.round(rect.width * KAWARP_RENDER_SCALE));
                const height = Math.max(1, Math.round(rect.height * KAWARP_RENDER_SCALE));
                if (canvas.width === width && canvas.height === height) return;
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
        }, [dynamicBackground, kawarpFailed]);

        useEffect(() => {
            if (!dynamicBackground || kawarpFailed) return;
            const engine = engineRef.current;
            if (!engine) return;

            if (!currentImageUrl) {
                setKawarpLoaded(false);
                setKawarpShown(false);
                return;
            }

            let cancelled = false;

            engine
                .loadImage(currentImageUrl)
                .then(() => {
                    if (cancelled) return;
                    if (reducedMotion) {
                        engine.renderSingleFrame();
                    }
                    setKawarpLoaded(true);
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
                    }
                });

            return () => {
                cancelled = true;
            };
        }, [currentImageUrl, dynamicBackground, kawarpFailed, reducedMotion]);

        if (!dynamicBackground) {
            return null;
        }

        return (
            <div aria-hidden="true" className={styles.container}>
                <div className={styles.kawarpLayer} ref={containerRef}>
                    {currentImageUrl && (!kawarpShown || kawarpFailed) && (
                        <img
                            alt=""
                            aria-hidden="true"
                            className={styles.fallbackImage}
                            decoding="async"
                            draggable={false}
                            src={currentImageUrl}
                        />
                    )}
                    {!kawarpFailed && (
                        <canvas
                            className={clsx(styles.canvas)}
                            ref={canvasRef}
                            style={{ opacity: kawarpLoaded ? 1 : 0 }}
                        />
                    )}
                </div>
                <div className={styles.scrim} />
            </div>
        );
    },
);

AppleMusicBackground.displayName = 'AppleMusicBackground';
