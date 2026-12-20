import clsx from 'clsx';
import { memo, useEffect, useMemo, useState } from 'react';

import styles from './static-hero-backdrop.module.css';

import {
    type CoverVisuals,
    getCachedCoverVisuals,
    resolveCoverVisuals,
} from '/@/renderer/utils/cover-palette';

interface StaticHeroBackdropProps {
    className?: string;
    imageUrl?: null | string;
    visuals?: CoverVisuals | null;
}

const GLOW_CANVAS_WIDTH = 64;
const GLOW_CANVAS_HEIGHT = 32;
const GLOW_BLUR_PX = 3.4;
const GLOW_PAD_PX = 8;
const MAX_GLOW_CACHE_ENTRIES = 64;
const glowDataUrlCache = new Map<string, string>();
let colorProbeCtx: CanvasRenderingContext2D | null = null;
let scratchSrcCanvas: HTMLCanvasElement | null = null;
let scratchSrcCtx: CanvasRenderingContext2D | null = null;
let scratchOutCanvas: HTMLCanvasElement | null = null;
let scratchOutCtx: CanvasRenderingContext2D | null = null;

function getHeroGlowDataUrl(heroColor: string | undefined, isLight: boolean): null | string {
    if (!heroColor || typeof document === 'undefined') return null;

    const cacheKey = `${isLight ? 'light' : 'dark'}|${heroColor}`;
    const existing = glowDataUrlCache.get(cacheKey);
    if (existing) {
        glowDataUrlCache.delete(cacheKey);
        glowDataUrlCache.set(cacheKey, existing);
        return existing;
    }

    const rgb = resolveRgbComponents(heroColor);
    if (!rgb) return null;
    const [r, g, b] = rgb;
    const rgba = (alpha: number) => `rgba(${r}, ${g}, ${b}, ${alpha})`;

    const srcW = GLOW_CANVAS_WIDTH + GLOW_PAD_PX * 2;
    const srcH = GLOW_CANVAS_HEIGHT + GLOW_PAD_PX;
    if (!scratchSrcCanvas || !scratchSrcCtx) {
        scratchSrcCanvas = document.createElement('canvas');
        scratchSrcCanvas.width = srcW;
        scratchSrcCanvas.height = srcH;
        scratchSrcCtx = scratchSrcCanvas.getContext('2d');
    }
    if (!scratchOutCanvas || !scratchOutCtx) {
        scratchOutCanvas = document.createElement('canvas');
        scratchOutCanvas.width = GLOW_CANVAS_WIDTH;
        scratchOutCanvas.height = GLOW_CANVAS_HEIGHT;
        scratchOutCtx = scratchOutCanvas.getContext('2d');
    }
    if (!scratchSrcCtx || !scratchOutCtx) return null;

    scratchSrcCtx.clearRect(0, 0, srcW, srcH);

    const linearTopAlpha = isLight ? 0.32 : 0.58;
    const linearMidAlpha = isLight ? 0.14 : 0.24;
    const lin = scratchSrcCtx.createLinearGradient(
        0,
        GLOW_PAD_PX,
        0,
        GLOW_PAD_PX + GLOW_CANVAS_HEIGHT,
    );
    lin.addColorStop(0, rgba(linearTopAlpha));
    lin.addColorStop(0.5, rgba(linearMidAlpha));
    lin.addColorStop(1, rgba(0));
    scratchSrcCtx.fillStyle = lin;
    scratchSrcCtx.fillRect(0, 0, srcW, srcH);

    const radialStartAlpha = isLight ? 0.42 : 0.72;
    const radialMidAlpha = isLight ? 0.2 : 0.38;
    const cx = GLOW_PAD_PX + GLOW_CANVAS_WIDTH * 0.5;
    const cy = GLOW_PAD_PX + GLOW_CANVAS_HEIGHT * 0.1;
    const rx = GLOW_CANVAS_WIDTH * 0.92;
    const ry = GLOW_CANVAS_HEIGHT * 0.78;
    scratchSrcCtx.save();
    scratchSrcCtx.translate(cx, cy);
    scratchSrcCtx.scale(1, ry / rx);
    const rad = scratchSrcCtx.createRadialGradient(0, 0, 0, 0, 0, rx);
    rad.addColorStop(0, rgba(radialStartAlpha));
    rad.addColorStop(0.48, rgba(radialMidAlpha));
    rad.addColorStop(0.84, rgba(0));
    rad.addColorStop(1, rgba(0));
    scratchSrcCtx.fillStyle = rad;
    scratchSrcCtx.fillRect(-srcW, -srcH * (rx / ry), srcW * 2, srcH * 2 * (rx / ry));
    scratchSrcCtx.restore();

    scratchOutCtx.save();
    scratchOutCtx.clearRect(0, 0, GLOW_CANVAS_WIDTH, GLOW_CANVAS_HEIGHT);
    scratchOutCtx.filter = `blur(${GLOW_BLUR_PX}px)`;
    scratchOutCtx.drawImage(scratchSrcCanvas, -GLOW_PAD_PX, -GLOW_PAD_PX);
    scratchOutCtx.restore();

    const dataUrl = scratchOutCanvas.toDataURL('image/png');
    if (glowDataUrlCache.size >= MAX_GLOW_CACHE_ENTRIES) {
        const oldestKey = glowDataUrlCache.keys().next().value;
        if (oldestKey !== undefined) {
            glowDataUrlCache.delete(oldestKey);
        }
    }
    glowDataUrlCache.set(cacheKey, dataUrl);
    return dataUrl;
}

function resolveRgbComponents(color: string): [number, number, number] | null {
    if (typeof document === 'undefined') return null;
    if (!colorProbeCtx) {
        const probe = document.createElement('canvas');
        probe.width = 1;
        probe.height = 1;
        colorProbeCtx = probe.getContext('2d', { willReadFrequently: true });
    }
    if (!colorProbeCtx) return null;
    colorProbeCtx.clearRect(0, 0, 1, 1);
    colorProbeCtx.fillStyle = 'rgba(0, 0, 0, 0)';
    colorProbeCtx.fillStyle = color;
    colorProbeCtx.fillRect(0, 0, 1, 1);
    const data = colorProbeCtx.getImageData(0, 0, 1, 1).data;
    return [data[0], data[1], data[2]];
}

/**
 * Static single-color header wash extracted from cover art pixels with smooth top-to-bottom feathering.
 */
export const StaticHeroBackdrop = memo(
    ({ className, imageUrl, visuals }: StaticHeroBackdropProps) => {
        const [resolvedState, setResolvedState] = useState<{
            url: string;
            visuals: CoverVisuals | null;
        }>(() => ({
            url: imageUrl || '',
            visuals: imageUrl ? getCachedCoverVisuals(imageUrl) : null,
        }));

        const [isLightTheme, setIsLightTheme] = useState(() =>
            typeof document !== 'undefined'
                ? document.documentElement.getAttribute('data-mantine-color-scheme') === 'light'
                : false,
        );

        useEffect(() => {
            if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
                return undefined;
            }
            const root = document.documentElement;
            const syncTheme = () => {
                setIsLightTheme(root.getAttribute('data-mantine-color-scheme') === 'light');
            };
            syncTheme();
            const observer = new MutationObserver(syncTheme);
            observer.observe(root, {
                attributeFilter: ['data-mantine-color-scheme'],
                attributes: true,
            });
            return () => observer.disconnect();
        }, []);

        useEffect(() => {
            if (visuals !== undefined || !imageUrl) {
                return undefined;
            }

            const cached = getCachedCoverVisuals(imageUrl);
            if (cached) {
                setResolvedState({ url: imageUrl, visuals: cached });
                return undefined;
            }

            let cancelled = false;
            void resolveCoverVisuals(imageUrl).then((nextVisuals) => {
                if (!cancelled) {
                    setResolvedState({ url: imageUrl, visuals: nextVisuals });
                }
            });

            return () => {
                cancelled = true;
            };
        }, [imageUrl, visuals]);

        const activeVisuals =
            visuals !== undefined
                ? visuals
                : imageUrl
                  ? (getCachedCoverVisuals(imageUrl) ??
                    (resolvedState.url === imageUrl ? resolvedState.visuals : null))
                  : null;

        const heroColor = activeVisuals?.auraStops?.[0] ?? activeVisuals?.palette?.ring0[0];
        const glowDataUrl = useMemo(
            () => getHeroGlowDataUrl(heroColor, isLightTheme),
            [heroColor, isLightTheme],
        );

        return (
            <div
                aria-hidden="true"
                className={clsx(
                    styles.heroBackdrop,
                    heroColor && styles.heroBackdropVisible,
                    className,
                )}
            >
                <div
                    className={styles.heroGlow}
                    style={glowDataUrl ? { backgroundImage: `url("${glowDataUrl}")` } : undefined}
                />
            </div>
        );
    },
);

StaticHeroBackdrop.displayName = 'StaticHeroBackdrop';
