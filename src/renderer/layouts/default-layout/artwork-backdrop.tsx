import { memo, useEffect, useRef, useState } from 'react';

import styles from './right-sidebar.module.css';

import { fetchSquareSource } from '/@/renderer/features/player/components/kawarp-engine';
import { useVisualEffects } from '/@/renderer/store';

interface ArtworkBackdropProps {
    blur?: number;
    imageUrl?: string;
    seam?: number;
    seed?: string;
}

type MeshGrid = RGB[][];

interface MeshLayerProps {
    blur: number;
    grid: MeshGrid;
    seam: number;
    seed: string;
    size: null | { height: number; width: number };
    visible: boolean;
}

interface MeshSlot {
    grid: MeshGrid | null;
    id: null | string;
}

type RGB = [number, number, number];

const GRID_SIZE = 6;
const SAMPLE_SIZE = GRID_SIZE * 16;
const meshCache = new Map<string, MeshGrid>();

function hslToRgb(h: number, s: number, l: number): RGB {
    if (s === 0) {
        const v = Math.round(l * 255);
        return [v, v, v];
    }

    const hue = (p: number, q: number, t: number) => {
        if (t < 0) t += 1;
        if (t > 1) t -= 1;
        if (t < 1 / 6) return p + (q - p) * 6 * t;
        if (t < 1 / 2) return q;
        if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
        return p;
    };

    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    return [
        Math.round(hue(p, q, h + 1 / 3) * 255),
        Math.round(hue(p, q, h) * 255),
        Math.round(hue(p, q, h - 1 / 3) * 255),
    ];
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    let h = 0;
    let s = 0;
    const l = (max + min) / 2;

    if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        h =
            max === r
                ? (g - b) / d + (g < b ? 6 : 0)
                : max === g
                  ? (b - r) / d + 2
                  : (r - g) / d + 4;
        h /= 6;
    }

    return [h, s, l];
}

function seeded(seed: string): () => number {
    let s = 0;
    for (const ch of seed) {
        s = (s * 31 + ch.charCodeAt(0)) | 0;
    }
    return () => {
        s = (s * 1664525 + 1013904223) | 0;
        return ((s >>> 0) % 10000) / 10000;
    };
}

/** Rows 1..5 are deterministically shifted/mirrored while row 0 preserves the cover's bottom edge. */
function shuffleRows(grid: MeshGrid, seed: string): MeshGrid {
    const rand = seeded(seed);
    return grid.map((row, i) => {
        if (i === 0) return row;
        const shift = Math.floor(rand() * row.length);
        const shifted = row.map((_, x) => row[(x + shift) % row.length]);
        return rand() < 0.5 ? shifted.reverse() : shifted;
    });
}

/** Boost saturation slightly and keep cell lightness above pure black (matching Lokal). */
function tuneCell([r, g, b]: RGB): RGB {
    const [h, s, l] = rgbToHsl(r, g, b);
    return hslToRgb(h, Math.min(1, s * 1.12), Math.max(0.045, l));
}

const smooth = (t: number): number => t * t * (3 - 2 * t);

let sampleScratchCanvas: HTMLCanvasElement | null = null;
let sampleScratchCtx: CanvasRenderingContext2D | null = null;
let meshFlatCanvas: HTMLCanvasElement | null = null;
let meshFlatCtx: CanvasRenderingContext2D | null = null;

async function extractMeshFromUrl(url: string): Promise<MeshGrid | null> {
    if (!url) return null;
    const cached = meshCache.get(url);
    if (cached) {
        meshCache.delete(url);
        meshCache.set(url, cached);
        return cached;
    }

    try {
        const drawable = await fetchSquareSource(url, SAMPLE_SIZE);
        if (!sampleScratchCanvas || !sampleScratchCtx) {
            sampleScratchCanvas = document.createElement('canvas');
            sampleScratchCanvas.width = SAMPLE_SIZE;
            sampleScratchCanvas.height = SAMPLE_SIZE;
            sampleScratchCtx = sampleScratchCanvas.getContext('2d', { willReadFrequently: true });
        }
        if (!sampleScratchCtx) return null;

        try {
            sampleScratchCtx.clearRect(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
            sampleScratchCtx.drawImage(drawable, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        } finally {
            if (typeof ImageBitmap !== 'undefined' && drawable instanceof ImageBitmap) {
                drawable.close();
            }
        }

        const { data } = sampleScratchCtx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
        const cell = SAMPLE_SIZE / GRID_SIZE;
        const grid: MeshGrid = [];

        for (let gy = 0; gy < GRID_SIZE; gy++) {
            const row: RGB[] = [];
            // Row 0 sits at the cover's bottom edge so colors flow seamlessly downward
            const srcY = GRID_SIZE - 1 - gy;
            for (let gx = 0; gx < GRID_SIZE; gx++) {
                let r = 0;
                let g = 0;
                let b = 0;
                let count = 0;
                for (let y = srcY * cell; y < (srcY + 1) * cell; y++) {
                    for (let x = gx * cell; x < (gx + 1) * cell; x++) {
                        const i = (y * SAMPLE_SIZE + x) * 4;
                        r += data[i];
                        g += data[i + 1];
                        b += data[i + 2];
                        count++;
                    }
                }
                row.push(tuneCell([r / count, g / count, b / count]));
            }
            grid.push(row);
        }

        if (meshCache.size > 200) {
            const firstKey = meshCache.keys().next().value;
            if (firstKey) meshCache.delete(firstKey);
        }
        meshCache.set(url, grid);
        return grid;
    } catch {
        return null;
    }
}

function paintMeshCanvas(
    canvas: HTMLCanvasElement,
    grid: MeshGrid,
    { blur, height, seam, width }: { blur: number; height: number; seam: number; width: number },
): void {
    if (width <= 0 || height <= 0) return;
    const scale = Math.max(4, blur / 4);
    const w = Math.max(2, Math.round(width / scale));
    const h = Math.max(2, Math.round(height / scale));
    const cap: MeshGrid = [grid[0], grid[0]];
    if (!meshFlatCanvas || !meshFlatCtx) {
        meshFlatCanvas = document.createElement('canvas');
        meshFlatCtx = meshFlatCanvas.getContext('2d');
    }
    if (!meshFlatCtx) return;
    if (meshFlatCanvas.width !== w) meshFlatCanvas.width = w;
    if (meshFlatCanvas.height !== h) meshFlatCanvas.height = h;

    const img = meshFlatCtx.createImageData(w, h);
    const out = img.data;
    const gridRows = grid.length;
    const gridCols = grid[0].length;
    const maxRow = gridRows - 1;
    const maxCol = gridCols - 1;
    const capRow = cap[0];
    const heightSpan = Math.max(1, height - seam);

    for (let y = 0; y < h; y++) {
        const cssY = (y + 0.5) * scale;
        const inCap = cssY < seam;
        const v = inCap ? 0 : Math.min(1, (cssY - seam) / heightSpan);
        const gy = inCap ? 0 : v * maxRow;
        const y0 = Math.floor(gy);
        const y1 = y0 < maxRow ? y0 + 1 : maxRow;
        const ty = inCap ? 0 : smooth(gy - y0);
        const row0 = inCap ? capRow : grid[y0];
        const row1 = inCap ? capRow : grid[y1];

        for (let x = 0; x < w; x++) {
            const u = w > 1 ? x / (w - 1) : 0;
            const gx = u * maxCol;
            const x0 = Math.floor(gx);
            const x1 = x0 < maxCol ? x0 + 1 : maxCol;
            const tx = smooth(gx - x0);
            const p00 = row0[x0];
            const p01 = row0[x1];
            const p10 = row1[x0];
            const p11 = row1[x1];

            const r0 = p00[0] + (p01[0] - p00[0]) * tx;
            const r1 = p10[0] + (p11[0] - p10[0]) * tx;
            const g0 = p00[1] + (p01[1] - p00[1]) * tx;
            const g1 = p10[1] + (p11[1] - p10[1]) * tx;
            const b0 = p00[2] + (p01[2] - p00[2]) * tx;
            const b1 = p10[2] + (p11[2] - p10[2]) * tx;

            const i = (y * w + x) * 4;
            out[i] = r0 + (r1 - r0) * ty;
            out[i + 1] = g0 + (g1 - g0) * ty;
            out[i + 2] = b0 + (b1 - b0) * ty;
            out[i + 3] = 255;
        }
    }
    meshFlatCtx.putImageData(img, 0, 0);

    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    ctx.filter = `blur(${blur / scale}px)`;
    ctx.drawImage(meshFlatCanvas, 0, 0);
    ctx.filter = 'none';
}

const MeshLayer = ({ blur, grid, seam, seed, size, visible }: MeshLayerProps) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);

    useEffect(() => {
        if (!grid || !size || !canvasRef.current) return;
        paintMeshCanvas(canvasRef.current, shuffleRows(grid, seed), {
            blur,
            height: size.height,
            seam,
            width: size.width,
        });
    }, [blur, grid, seam, seed, size]);

    return (
        <div
            className={styles.backdropLayer}
            style={{
                opacity: visible ? 1 : 0,
            }}
        >
            <canvas className={styles.backdropCanvas} ref={canvasRef} />
        </div>
    );
};

/**
 * Port of Lokal's PlayerArtworkQuality rules to resolve the highest-res cover candidates
 * while always keeping the provider's original URL as the final fallback.
 */
export function artworkCandidates(raw?: string): string[] {
    if (!raw || typeof raw !== 'string') return [];
    let uri: URL;
    try {
        uri = new URL(raw);
    } catch {
        return [raw];
    }
    if (!['http:', 'https:'].includes(uri.protocol)) return [raw];

    const host = uri.hostname.toLowerCase();
    const path = uri.pathname;
    let upgraded: null | string = null;

    const replacePath = (next: string) => {
        if (next !== path) {
            upgraded = new URL(raw).href.replace(path, next);
        }
    };

    if (host === 'i.scdn.co' && path.startsWith('/image/')) {
        replacePath(path.replace(/ab67616d(?:00004851|000082c1|00001e02)/, 'ab67616d0000b273'));
    } else if (/^(?:is[1-5]-ssl|a1)\.mzstatic\.com$/.test(host)) {
        replacePath(
            path.replace(/\/(\d{2,4})x(\d{2,4})bb\./, (original, w, h) =>
                Number(w) < 1200 && Number(h) < 1200 ? '/1200x1200bb.' : original,
            ),
        );
    } else if (host.endsWith('.dzcdn.net') && path.startsWith('/images/cover/')) {
        replacePath(
            path.replace(/\/(\d{2,4})x(\d{2,4})-/, (original, w, h) =>
                Number(w) < 1000 && Number(h) < 1000 ? '/1000x1000-' : original,
            ),
        );
    } else if (host === 'resources.tidal.com' && path.startsWith('/images/')) {
        replacePath(
            path.replace(/\/(\d{2,4})x(\d{2,4})\.jpg$/i, (original, w, h) =>
                Number(w) < 1280 && Number(h) < 1280 ? '/1280x1280.jpg' : original,
            ),
        );
    } else if (
        [
            'ecx.images-amazon.com',
            'images-eu.ssl-images-amazon.com',
            'images-fe.ssl-images-amazon.com',
            'images-na.ssl-images-amazon.com',
            'images.amazon.com',
            'm.media-amazon.com',
        ].includes(host)
    ) {
        replacePath(path.replace(/\._[^/.]+_\.(?=(?:jpg|jpeg|png|webp)$)/i, '.'));
    }

    if (!upgraded && /(^|\.)googleusercontent\.com$|(^|\.)ggpht\.com$/.test(host)) {
        if (/=w\d+-h\d+/.test(raw)) {
            upgraded = raw.replace(/=w(\d+)-h(\d+)/, (original, w, h) =>
                Number(w) < 1200 || Number(h) < 1200 ? '=w1200-h1200' : original,
            );
        } else if (/=s\d+(?=-|$)/.test(raw)) {
            upgraded = raw.replace(/=s(\d+)(?=-|$)/, (original, n) =>
                Number(n) < 1200 ? '=s1200' : original,
            );
        }
    }

    if (!upgraded && ['i.ytimg.com', 'img.youtube.com'].includes(host)) {
        const match = path.match(/\/(?:default|mqdefault|hqdefault|sddefault|hq720)\.jpg$/i);
        if (match) {
            const withVariant = (variant: string) => {
                const url = new URL(raw);
                url.pathname = url.pathname.replace(match[0], `/${variant}.jpg`);
                return url.href;
            };
            return [withVariant('maxresdefault'), withVariant('sddefault'), raw].filter(
                (item, idx, arr) => arr.indexOf(item) === idx,
            );
        }
    }

    return [upgraded, raw].filter(
        (item, idx, arr): item is string => Boolean(item) && arr.indexOf(item) === idx,
    );
}

const EMPTY_MESH_STATE: { front: 0 | 1; slots: [MeshSlot, MeshSlot] } = {
    front: 0,
    slots: [
        { grid: null, id: null },
        { grid: null, id: null },
    ],
};

export const ArtworkBackdrop = memo(
    ({ blur = 32, imageUrl, seam = 0, seed = '' }: ArtworkBackdropProps) => {
        const visualEffects = useVisualEffects();
        const [meshState, setMeshState] = useState(EMPTY_MESH_STATE);
        const [fallbackActive, setFallbackActive] = useState(false);
        const [size, setSize] = useState<null | { height: number; width: number }>(null);
        const areaRef = useRef<HTMLDivElement | null>(null);

        useEffect(() => {
            if (!visualEffects) return undefined;
            const el = areaRef.current;
            if (!el) return undefined;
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
        }, [visualEffects]);

        useEffect(() => {
            if (!visualEffects || !imageUrl) {
                setMeshState(EMPTY_MESH_STATE);
                setFallbackActive(false);
                return undefined;
            }

            let cancelled = false;
            extractMeshFromUrl(imageUrl).then((grid) => {
                if (cancelled) return;
                if (grid) {
                    setFallbackActive(false);
                    setMeshState((prev) => {
                        const nextFront: 0 | 1 = prev.front === 0 ? 1 : 0;
                        const nextSlots: [MeshSlot, MeshSlot] = [
                            nextFront === 0 ? { grid, id: seed || imageUrl } : prev.slots[0],
                            nextFront === 1 ? { grid, id: seed || imageUrl } : prev.slots[1],
                        ];
                        return { front: nextFront, slots: nextSlots };
                    });
                } else {
                    setFallbackActive(true);
                    setMeshState(EMPTY_MESH_STATE);
                }
            });

            return () => {
                cancelled = true;
            };
        }, [imageUrl, seed, visualEffects]);

        if (!visualEffects) {
            return (
                <div aria-hidden="true" className={styles.detailsBackdrop}>
                    <div className={styles.detailsBackdropShade} />
                </div>
            );
        }

        return (
            <div aria-hidden="true" className={styles.detailsBackdrop}>
                <div className={styles.backdropBleed} ref={areaRef} style={{ inset: -blur * 2 }}>
                    {fallbackActive && imageUrl && (
                        <img
                            alt=""
                            className={styles.backdropFallbackImg}
                            decoding="async"
                            src={imageUrl}
                        />
                    )}
                    {meshState.slots.map(
                        (slot, idx) =>
                            slot.grid && (
                                <MeshLayer
                                    blur={blur}
                                    grid={slot.grid}
                                    key={idx}
                                    seam={seam > 0 ? seam + blur * 2 : 0}
                                    seed={slot.id || ''}
                                    size={size}
                                    visible={idx === meshState.front}
                                />
                            ),
                    )}
                </div>
                <div className={styles.detailsBackdropShade} />
            </div>
        );
    },
);

ArtworkBackdrop.displayName = 'ArtworkBackdrop';
