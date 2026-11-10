import { memo, useEffect, useRef, useState } from 'react';

import styles from './apple-music-background.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { usePlayerSong, usePlayerStatus } from '/@/renderer/store';
import { LibraryItem } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';

export interface AppleMusicBackgroundProps {
    dynamicBackground?: boolean;
    opacity?: number;
}

interface LayerProps {
    blur: number;
    grid: null | number[][][];
    seam?: number;
    seed: number | string;
    size: null | { height: number; width: number };
    visible: boolean;
}

const GRID = 6;
const BLUR = 64; // Exact blur value from Lokal FullscreenPlayer.jsx:853

/**
 * Extracts a 6x6 grid of tuned RGB values from an image.
 * Row 0 comes from the bottom of the cover so the color flows out of the artwork (Lokal mesh.js).
 */
function extractMeshFromImage(img: HTMLImageElement): null | number[][][] {
    try {
        if (!img.naturalWidth || !img.naturalHeight) return null;
        const size = GRID * 16;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return null;

        // Center-crop to 1:1 square so 16:9 video thumbnails (like YouTube)
        // do not pull dark pillarbox/letterbox side padding into the mesh!
        const minDim = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = (img.naturalWidth - minDim) / 2;
        const sy = (img.naturalHeight - minDim) / 2;

        ctx.drawImage(img, sx, sy, minDim, minDim, 0, 0, size, size);
        const imgData = ctx.getImageData(0, 0, size, size);
        const data = imgData.data;
        const cell = size / GRID;
        const grid: number[][][] = [];

        for (let gy = 0; gy < GRID; gy++) {
            const row: number[][] = [];
            // Flipped: row 0 comes from the bottom of the cover (Lokal mesh.js:69)
            const srcY = GRID - 1 - gy;
            for (let gx = 0; gx < GRID; gx++) {
                let r = 0;
                let g = 0;
                let b = 0;
                let n = 0;
                for (let y = srcY * cell; y < (srcY + 1) * cell; y++) {
                    for (let x = gx * cell; x < (gx + 1) * cell; x++) {
                        const i = (y * size + x) * 4;
                        r += data[i];
                        g += data[i + 1];
                        b += data[i + 2];
                        n++;
                    }
                }
                row.push(tune([r / n, g / n, b / n]));
            }
            grid.push(row);
        }
        return grid;
    } catch {
        return null;
    }
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
    if (s === 0) {
        const v = Math.round(l * 255);
        return [v, v, v];
    }
    const hue = (p: number, q: number, t: number) => {
        let normalized = t;
        if (normalized < 0) normalized += 1;
        if (normalized > 1) normalized -= 1;
        if (normalized < 1 / 6) return p + (q - p) * 6 * normalized;
        if (normalized < 1 / 2) return q;
        if (normalized < 2 / 3) return p + (q - p) * (2 / 3 - normalized) * 6;
        return p;
    };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)].map((v) =>
        Math.round(v * 255),
    ) as [number, number, number];
}

const meshCache = new Map<string, number[][][]>();
const CACHE_VERSION = 'v2:';

async function loadMeshFromUrl(url: string): Promise<null | number[][][]> {
    if (!url) return null;
    const cacheKey = CACHE_VERSION + url;
    if (meshCache.has(cacheKey)) return meshCache.get(cacheKey)!;

    let blobUrl: null | string = null;
    try {
        const response = await fetch(url);
        if (response.ok) {
            const blob = await response.blob();
            blobUrl = URL.createObjectURL(blob);
        }
    } catch {
        // Fall back to direct image loading
    }

    return new Promise((resolve) => {
        const img = new Image();
        if (!blobUrl) {
            img.crossOrigin = 'anonymous';
        }

        const cleanup = () => {
            if (blobUrl) {
                try {
                    URL.revokeObjectURL(blobUrl);
                } catch {
                    // Ignore object URL revocation failures
                }
            }
        };

        img.onload = () => {
            const mesh = extractMeshFromImage(img);
            cleanup();
            if (mesh) {
                if (meshCache.size > 100) {
                    const firstKey = meshCache.keys().next().value;
                    if (firstKey) meshCache.delete(firstKey);
                }
                meshCache.set(cacheKey, mesh);
            }
            resolve(mesh);
        };

        img.onerror = () => {
            cleanup();
            if (blobUrl) {
                const directImg = new Image();
                directImg.crossOrigin = 'anonymous';
                directImg.onload = () => {
                    const mesh = extractMeshFromImage(directImg);
                    if (mesh) meshCache.set(cacheKey, mesh);
                    resolve(mesh);
                };
                directImg.onerror = () => resolve(null);
                directImg.src = url;
            } else {
                resolve(null);
            }
        };

        img.src = blobUrl || url;
    });
}

/**
 * Paints the whole backdrop (the cap above seam, the mesh below) into canvas,
 * sized for an area of width x height css px, and blurs it there
 * (exact logic from Lokal ArtworkBackdrop.jsx:137-165).
 */
function paint(
    canvas: HTMLCanvasElement,
    grid: number[][][],
    {
        blur,
        height,
        seam = 0,
        width,
    }: { blur: number; height: number; seam?: number; width: number },
) {
    const scale = Math.max(4, blur / 4); // css px per canvas px (16 for blur=64)
    const w = Math.max(2, Math.round(width / scale));
    const h = Math.max(2, Math.round(height / scale));
    const cap = [grid[0], grid[0]];
    const flat = document.createElement('canvas');
    flat.width = w;
    flat.height = h;
    const ctxFlat = flat.getContext('2d');
    if (!ctxFlat) return;
    const img = ctxFlat.createImageData(w, h);
    for (let y = 0; y < h; y++) {
        const cssY = (y + 0.5) * scale;
        const inCap = cssY < seam;
        const v = inCap ? 0 : Math.min(1, (cssY - seam) / Math.max(1, height - seam));
        for (let x = 0; x < w; x++) {
            const u = w > 1 ? x / (w - 1) : 0;
            const [r, g, b] = inCap ? sample(cap, u, 0) : sample(grid, u, v);
            const i = (y * w + x) * 4;
            img.data[i] = r;
            img.data[i + 1] = g;
            img.data[i + 2] = b;
            img.data[i + 3] = 255;
        }
    }
    flat.getContext('2d').putImageData(img, 0, 0);
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.filter = `blur(${blur / scale}px)`; // blur(4px)
    ctx.drawImage(flat, 0, 0);
    ctx.filter = 'none';
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    const red = r / 255;
    const green = g / 255;
    const blue = b / 255;
    const max = Math.max(red, green, blue);
    const min = Math.min(red, green, blue);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        h =
            max === red
                ? (green - blue) / d + (green < blue ? 6 : 0)
                : max === green
                  ? (blue - red) / d + 2
                  : (red - green) / d + 4;
        h /= 6;
    }
    return [h, s, l];
}

function sample(grid: number[][][], u: number, v: number): [number, number, number] {
    const rows = grid.length;
    const cols = grid[0].length;
    const x = u * (cols - 1);
    const y = v * (rows - 1);
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const x1 = Math.min(cols - 1, x0 + 1);
    const y1 = Math.min(rows - 1, y0 + 1);
    const tx = smooth(x - x0);
    const ty = smooth(y - y0);
    const mix = (a: number, b: number, t: number) => a + (b - a) * t;
    const out: [number, number, number] = [0, 0, 0];
    for (let c = 0; c < 3; c++) {
        out[c] = mix(
            mix(grid[y0][x0][c], grid[y0][x1][c], tx),
            mix(grid[y1][x0][c], grid[y1][x1][c], tx),
            ty,
        );
    }
    return out;
}

function seeded(seed: number | string) {
    let s = 0;
    for (const ch of String(seed)) s = (s * 31 + ch.charCodeAt(0)) | 0;
    return () => {
        s = (s * 1664525 + 1013904223) | 0;
        return ((s >>> 0) % 10000) / 10000;
    };
}

/** Rows 1..n: a cyclic column shift and maybe a mirror, so it isn't just the cover blurred (Lokal ArtworkBackdrop.jsx:106-115). */
function shuffleRows(grid: number[][][], seed: number | string): number[][][] {
    const rand = seeded(seed);
    return grid.map((row, i) => {
        if (i === 0) return row;
        const shift = Math.floor(rand() * row.length);
        let out = row.map((_, x) => row[(x + shift) % row.length]);
        if (rand() < 0.5) out = out.slice().reverse();
        return out;
    });
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** Tune one cell: a little more colour, never quite black (Lokal mesh.js:48-51) */
function tune([r, g, b]: [number, number, number]): [number, number, number] {
    const [h, s, l] = rgbToHsl(r, g, b);
    return hslToRgb(h, Math.min(1, s * 1.12), Math.max(0.045, l));
}

// Exact Layer component from Lokal (ArtworkBackdrop.jsx:167-178)
const Layer = memo(({ blur, grid, seam = 0, seed, size, visible }: LayerProps) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);

    useEffect(() => {
        if (!grid || !size || !canvasRef.current) return;
        paint(canvasRef.current, shuffleRows(grid, seed), {
            blur,
            height: size.height,
            seam,
            width: size.width,
        });
    }, [grid, seed, seam, blur, size]);

    return (
        <div className={styles.layer} style={{ opacity: visible ? 1 : 0 }}>
            <canvas className={styles.canvas} ref={canvasRef} />
        </div>
    );
});

Layer.displayName = 'Layer';

export const AppleMusicBackground = memo(
    ({ dynamicBackground = true }: AppleMusicBackgroundProps) => {
        const currentSong = usePlayerSong();
        const isRadioActive = useIsRadioActive();
        const { currentStationArt } = useRadioPlayer();
        const playerStatus = usePlayerStatus();
        const isPlaying = playerStatus === PlayerStatus.PLAYING;

        const areaRef = useRef<HTMLDivElement>(null);
        const [size, setSize] = useState<null | { height: number; width: number }>(null);

        // Two slots so the previous song fades out while the new one fades in (Lokal crossfade)
        const [slots, setSlots] = useState<{ grid: null | number[][][]; id: string }[]>([
            { grid: null, id: '' },
            { grid: null, id: '' },
        ]);
        const [front, setFront] = useState(0);

        const imageId = isRadioActive ? currentStationArt?.imageId : currentSong?.imageId;
        const fallbackUrl = isRadioActive ? currentStationArt?.imageUrl : currentSong?.imageUrl;

        const currentImageUrl = useItemImageUrl({
            id: imageId || undefined,
            imageUrl: fallbackUrl,
            itemType: isRadioActive ? LibraryItem.RADIO_STATION : LibraryItem.SONG,
            serverId: currentSong?._serverId,
            type: 'itemCard',
        });

        // Exact ResizeObserver logic from Lokal ArtworkBackdrop.jsx:201-214
        useEffect(() => {
            const el = areaRef.current;
            if (!el) return;
            let frame = 0;
            const measure = () => {
                frame = 0;
                const width = Math.round(el.clientWidth);
                const height = Math.round(el.clientHeight);
                setSize((prev) =>
                    prev && prev.width === width && prev.height === height
                        ? prev
                        : { height, width },
                );
            };
            measure();
            const observer = new ResizeObserver(() => {
                if (!frame) frame = requestAnimationFrame(measure);
            });
            observer.observe(el);
            return () => {
                observer.disconnect();
                cancelAnimationFrame(frame);
            };
        }, []);

        // Load mesh when cover image changes and crossfade smoothly
        const currentKey = currentSong?._uniqueId || currentSong?.id || currentImageUrl || '';
        useEffect(() => {
            if (!currentImageUrl) {
                setSlots([
                    { grid: null, id: '' },
                    { grid: null, id: '' },
                ]);
                return;
            }

            let isCancelled = false;
            loadMeshFromUrl(currentImageUrl).then((grid) => {
                if (isCancelled || !grid) return;
                setFront((prev) => {
                    const next = 1 - prev;
                    setSlots((s) =>
                        s.map((slot, i) => (i === next ? { grid, id: currentKey } : slot)),
                    );
                    return next;
                });
            });

            return () => {
                isCancelled = true;
            };
        }, [currentImageUrl, currentKey]);

        if (!dynamicBackground) {
            return null;
        }

        return (
            /* Exact container from Lokal FullscreenPlayer.jsx:849 (<div className="absolute inset-0 bg-black">) */
            <div className={styles.container}>
                {/* Exact ArtworkBackdrop from Lokal ArtworkBackdrop.jsx:239 */}
                <div className={styles.backdropWrapper}>
                    {/* Rotating stage with 80s continuous ambient rotation, pauses when music is paused */}
                    <div
                        className={styles.area}
                        ref={areaRef}
                        style={{
                            animationPlayState: isPlaying ? 'running' : 'paused',
                        }}
                    >
                        {slots.map(
                            (slot, i) =>
                                slot.grid && (
                                    <Layer
                                        blur={BLUR}
                                        grid={slot.grid}
                                        key={i}
                                        seam={0}
                                        seed={slot.id}
                                        size={size}
                                        visible={i === front}
                                    />
                                ),
                        )}
                    </div>
                    {/* Exact internal ArtworkBackdrop gradient overlay from Lokal ArtworkBackdrop.jsx:247 */}
                    <div className={styles.backdropGradientOverlay} />
                </div>

                {/* Exact FullscreenPlayer gradient overlay from Lokal FullscreenPlayer.jsx:878 */}
                <div className={styles.fullscreenGradientOverlay} />
            </div>
        );
    },
);

AppleMusicBackground.displayName = 'AppleMusicBackground';
