import { FastAverageColor } from 'fast-average-color';

import {
    AuroraAuraStops,
    BanglePalette,
    buildAuraStopsFromRgb,
    buildBanglePaletteFromRgb,
    extractCoverAuraStopsFromPixels,
    extractCoverBanglePaletteFromPixels,
} from '/@/renderer/features/home/components/audio-reactive-blobs-math';
import { fetchSquareSource } from '/@/renderer/features/player/components/kawarp-engine';

export interface CoverVisuals {
    auraStops: AuroraAuraStops | null;
    palette: BanglePalette | null;
}

const MAX_PALETTE_CACHE = 64;
const coverVisualsCache = new Map<string, CoverVisuals>();
const pendingVisualRequests = new Map<string, Promise<CoverVisuals | null>>();

export function getCachedCoverVisuals(url?: null | string): CoverVisuals | null {
    if (!url) return null;
    return coverVisualsCache.get(url) ?? null;
}

export async function resolveCoverVisuals(url?: null | string): Promise<CoverVisuals | null> {
    if (!url) return null;

    const cached = coverVisualsCache.get(url);
    if (cached) return cached;

    const inFlight = pendingVisualRequests.get(url);
    if (inFlight) return inFlight;

    const request = computeCoverVisuals(url);
    pendingVisualRequests.set(url, request);
    try {
        return await request;
    } finally {
        pendingVisualRequests.delete(url);
    }
}

async function computeCoverVisuals(url: string): Promise<CoverVisuals | null> {
    try {
        const drawable = await fetchSquareSource(url, 32);
        try {
            const pixels = extractPixelsFromDrawable(drawable);
            if (pixels) {
                const visuals: CoverVisuals = {
                    auraStops: extractCoverAuraStopsFromPixels(pixels),
                    palette: extractCoverBanglePaletteFromPixels(pixels),
                };
                if (visuals.palette || visuals.auraStops) {
                    storeCachedVisuals(url, visuals);
                    return visuals;
                }
            }
        } finally {
            if (typeof ImageBitmap !== 'undefined' && drawable instanceof ImageBitmap) {
                drawable.close();
            }
        }
    } catch {
        // Fall back to FastAverageColor if pixel canvas extraction fails
    }

    const fac = new FastAverageColor();
    try {
        const fallbackResult = await fac.getColorAsync(url, {
            algorithm: 'dominant',
            ignoredColor: [
                [255, 255, 255, 255, 75],
                [0, 0, 0, 255, 35],
                [0, 0, 0, 0, 40],
            ],
            mode: 'speed',
        });
        const fallbackVisuals: CoverVisuals = {
            auraStops: buildAuraStopsFromRgb(fallbackResult.rgb),
            palette: buildBanglePaletteFromRgb(fallbackResult.rgb),
        };
        if (fallbackVisuals.palette || fallbackVisuals.auraStops) {
            storeCachedVisuals(url, fallbackVisuals);
            return fallbackVisuals;
        }
    } catch {
        // Return null cleanly so callers keep their fallback theme
    } finally {
        fac.destroy();
    }

    return null;
}

let paletteScratchCanvas: HTMLCanvasElement | null = null;
let paletteScratchCtx: CanvasRenderingContext2D | null = null;

function extractPixelsFromDrawable(
    drawable: HTMLCanvasElement | HTMLImageElement | ImageBitmap,
): null | Uint8ClampedArray {
    if (!paletteScratchCanvas || !paletteScratchCtx) {
        paletteScratchCanvas = document.createElement('canvas');
        paletteScratchCanvas.width = 32;
        paletteScratchCanvas.height = 32;
        paletteScratchCtx = paletteScratchCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (!paletteScratchCtx) return null;
    paletteScratchCtx.clearRect(0, 0, 32, 32);
    paletteScratchCtx.drawImage(drawable, 0, 0, 32, 32);
    return paletteScratchCtx.getImageData(0, 0, 32, 32).data;
}

function storeCachedVisuals(url: string, visuals: CoverVisuals): void {
    if (coverVisualsCache.size >= MAX_PALETTE_CACHE) {
        const oldestKey = coverVisualsCache.keys().next().value;
        if (oldestKey !== undefined) {
            coverVisualsCache.delete(oldestKey);
        }
    }
    coverVisualsCache.set(url, visuals);
}
