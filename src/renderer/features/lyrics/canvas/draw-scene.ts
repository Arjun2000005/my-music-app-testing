import type {
    LineLayout,
    LyricLineModel,
    LyricsClock,
    LyricsTypography,
    PlacedToken,
} from './types';

import { buildFeishinLines, type FeishinCanvasLyricsInput } from './build-lines';
import { createTextMeasure, type LayoutFrame, layoutLines, type TextMeasure } from './layout';
import {
    ACTIVE_BASE_ALPHA,
    activeFocusIndices,
    BACKGROUND_ALPHA_RATIO,
    backgroundFont,
    clamp01,
    createLyricsTypography,
    fogEasing,
    type InstrumentalState,
    instrumentalState,
    isLineAnimating,
    lineExitMs,
    lineFocusDistance,
    lineFocusStyle,
    loadLyricsFonts,
    mainFont,
    oscillationEasing,
    subtitleFont,
    tokenHighlight,
    type TokenHighlight,
} from './math-and-timing';
import { EdgeFog, maxScrollFor, ScrollFollower, ScrollMotion } from './scroll-motion';

// --- Constants ---

const BITMAP_PAD = 28;
const LINE_BOX_PAD = BITMAP_PAD + 16;
const SIDE_INSET = 24;
const NARROW_SIDE_INSET = 14;
const NARROW_BREAKPOINT_PX = 460;
const TOP_INSET = 32;
const POLL_MS = 50;

const BLUR_IN_MS = 280;
const BLUR_OUT_MS = 450;
const REM_PX = 16;

const NOTE_PATH =
    'M10 21q-1.65 0-2.825-1.175T6 17t1.175-2.825T10 13q.575 0 1.063.138t.937.412V4q0-.425.288-.712T13 3h4q.425 0 .713.288T18 4v2q0 .425-.288.713T17 7h-3v10q0 1.65-1.175 2.825T10 21';
const NOTE_VIEWBOX = 24;
const WAVE_FLOOR = 4;
const WAVE_MID = 3;
const OSCILLATION_MS = 1250;
const WAVE_POINTS: [number, number, number][] = [
    [1, 5, -1],
    [10, 14, 1],
    [18, 22, -1],
    [26, 30, 1],
];
const GLOW_RADIUS_REM = 0.8;
const TOKEN_GLOW_CACHE_MAX = 64;
const BLUR_STOP_CACHE_MAX = 6;
const NOTE_GLOW_SIGMA = 5;
const NOTE_GLOW_ALPHA = 0.6;
const NOTE_GLOW_PAD = 3;

const UNTIMED_HIGHLIGHT: TokenHighlight = {
    clear: 1.4,
    glowRem: 0,
    opacity: 1,
    solid: 1.4,
};

function white(alpha: number): string {
    return `rgba(255, 255, 255, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

// --- Instrumental musical note ---

let notePath: null | Path2D = null;
let noteScratch: HTMLCanvasElement | null = null;

export type EdgesListener = (atTop: boolean, atBottom: boolean) => void;

interface BlurTween {
    durationMs: number;
    from: number;
    startedAt: number;
    to: number;
}

interface CachedBitmap {
    blurred: Map<string, HTMLCanvasElement>;
    height: number;
    sharpCanvas: HTMLCanvasElement | null;
    sharpCtx: CanvasRenderingContext2D | null;
    sharpKey: string;
    width: number;
}

type FrameDemand = 'animate' | 'idle' | 'poll';

interface LineFocusEntry {
    alpha: BlurTween;
    blur: BlurTween;
}

interface LivePiece {
    alpha: number;
    baseAlpha: number;
    blurFrom: number;
    blurMix: number;
    blurTo: number;
    boxLeft: number;
    height: number;
    index: number;
    key: string;
    layout: LineLayout;
    live: boolean;
    moving: boolean;
    sharpKey: string;
    subtitleAlpha: number;
    top: number;
    width: number;
}

interface RenderedBitmap {
    canvas: HTMLCanvasElement;
    cssHeight: number;
    cssWidth: number;
    height: number;
    width: number;
}

interface SceneFrame {
    bitmaps: LineBitmaps;
    ctx: CanvasRenderingContext2D;
    dpr: number;
    focus: LineFocusTracker;
    fog: EdgeFog;
    following: boolean;
    instantFocus: boolean;
    motion: ScrollMotion;
    now: number;
    scene: LyricsScene;
    timeMs: number;
}

interface TokenGlowSprite {
    ascent: number;
    canvas: HTMLCanvasElement;
    cssHeight: number;
    cssWidth: number;
    pad: number;
}

interface TokenPaint {
    base: number;
    ctx: CanvasRenderingContext2D;
    dpr: number;
    remPx: number;
    rtl: boolean;
    top: number;
}

interface VisibleLine {
    baseAlpha: number;
    blurFrom: number;
    blurMix: number;
    blurTo: number;
    drawAlpha: number;
    fading: boolean;
    index: number;
    key: string;
    layout: LineLayout;
    live: boolean;
    moving: boolean;
    sharpKey: string;
    subtitleAlpha: number;
    top: number;
}

// --- Token & line painting ---

class FrameLoop {
    private lastFrame = 0;
    private paused = false;
    private pendingStatic = false;
    private pollId: null | number = null;
    private rafId: null | number = null;

    constructor(private readonly onTick: (now: number, elapsedMs: number) => FrameDemand) {
        document.addEventListener('visibilitychange', this.onVisibilityChange);
    }

    dispose() {
        if (this.rafId !== null) cancelAnimationFrame(this.rafId);
        if (this.pollId !== null) window.clearTimeout(this.pollId);
        this.rafId = null;
        this.pollId = null;
        this.pendingStatic = false;
        document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }

    poke(allowStaticWhenPaused = false) {
        if (this.paused) {
            if (allowStaticWhenPaused) {
                this.pendingStatic = true;
                if (this.rafId === null) {
                    this.rafId = requestAnimationFrame(this.onFrame);
                }
            } else {
                this.pendingStatic = false;
                if (this.rafId !== null) {
                    cancelAnimationFrame(this.rafId);
                    this.rafId = null;
                }
            }
            return;
        }
        this.pendingStatic = false;
        if (this.pollId !== null) {
            window.clearTimeout(this.pollId);
            this.pollId = null;
        }
        if (this.rafId !== null) return;
        this.rafId = requestAnimationFrame(this.onFrame);
    }

    setPaused(paused: boolean) {
        if (this.paused === paused) return;
        this.paused = paused;
        this.pendingStatic = false;
        if (paused) {
            if (this.rafId !== null) cancelAnimationFrame(this.rafId);
            if (this.pollId !== null) window.clearTimeout(this.pollId);
            this.rafId = null;
            this.pollId = null;
            return;
        }
        this.lastFrame = 0;
        this.poke();
    }

    private readonly onFrame = (now: number) => {
        this.rafId = null;
        if (document.visibilityState === 'hidden') return;
        if (this.paused) {
            if (!this.pendingStatic) return;
            this.pendingStatic = false;
            this.onTick(now, 0);
            return;
        }
        this.pendingStatic = false;
        const elapsed = this.lastFrame === 0 ? 16 : Math.min(100, now - this.lastFrame);
        this.lastFrame = now;
        const demand = this.onTick(now, elapsed);
        if (this.paused) return;
        if (demand === 'animate') {
            this.rafId = requestAnimationFrame(this.onFrame);
        } else if (demand === 'poll') {
            this.pollId = window.setTimeout(() => {
                this.pollId = null;
                this.poke();
            }, POLL_MS);
        }
    };

    private readonly onVisibilityChange = () => {
        if (document.visibilityState === 'visible' && (!this.paused || this.pendingStatic)) {
            this.poke(this.pendingStatic);
        }
    };
}

const tokenGlowCache = new Map<string, TokenGlowSprite>();

class LineBitmaps {
    private readonly bitmaps = new Map<number, CachedBitmap>();
    private blendCanvas: HTMLCanvasElement | null = null;
    private blendCtx: CanvasRenderingContext2D | null = null;
    private seen = new Set<number>();

    begin() {
        this.seen.clear();
    }

    clear() {
        for (const entry of this.bitmaps.values()) {
            releaseBitmapEntry(entry);
        }
        this.bitmaps.clear();
        releaseCanvas(this.blendCanvas);
        this.blendCanvas = null;
        this.blendCtx = null;
    }

    end() {
        for (const [index, entry] of this.bitmaps) {
            if (!this.seen.has(index)) {
                releaseBitmapEntry(entry);
                this.bitmaps.delete(index);
            }
        }
    }

    get(
        index: number,
        sharpKey: string,
        boxLeft: number,
        width: number,
        height: number,
        dpr: number,
        blurPx: number,
        paint: (ctx: CanvasRenderingContext2D, top: number) => void,
    ): null | RenderedBitmap {
        this.seen.add(index);
        const cssHeight = height + BITMAP_PAD * 2;
        const pixelWidth = Math.max(1, Math.ceil(width * dpr));
        const pixelHeight = Math.max(1, Math.ceil(cssHeight * dpr));
        const sharpCssWidth = pixelWidth / dpr;
        const sharpCssHeight = pixelHeight / dpr;

        let entry = this.bitmaps.get(index);
        if (!entry) {
            entry = {
                blurred: new Map(),
                height: 0,
                sharpCanvas: null,
                sharpCtx: null,
                sharpKey: '',
                width: 0,
            };
            this.bitmaps.set(index, entry);
        }

        const sizeChanged = entry.width !== pixelWidth || entry.height !== pixelHeight;
        if (sizeChanged || entry.sharpKey !== sharpKey) {
            entry.width = pixelWidth;
            entry.height = pixelHeight;
            for (const blurred of entry.blurred.values()) {
                releaseCanvas(blurred);
            }
            entry.blurred.clear();
            const sharp = this.ensureSharpBuffer(entry, pixelWidth, pixelHeight);
            if (!sharp || !entry.sharpCanvas) return null;
            sharp.setTransform(1, 0, 0, 1, 0, 0);
            sharp.clearRect(0, 0, pixelWidth, pixelHeight);
            sharp.setTransform(dpr, 0, 0, dpr, -boxLeft * dpr, 0);
            sharp.textAlign = 'left';
            sharp.textBaseline = 'alphabetic';
            paint(sharp, BITMAP_PAD);
            entry.sharpKey = sharpKey;
        }

        if (!entry.sharpCanvas) return null;
        if (blurPx <= 0.05 || !('filter' in entry.sharpCtx!)) {
            return {
                canvas: entry.sharpCanvas,
                cssHeight: sharpCssHeight,
                cssWidth: sharpCssWidth,
                height: pixelHeight,
                width: pixelWidth,
            };
        }

        // Quantize blur radius to 0.25px steps so animated fades reuse cached bitmaps without visible change
        const quantizedBlur = Math.round(blurPx * 4) / 4;
        const blurKey = quantizedBlur.toFixed(2);
        const cached = entry.blurred.get(blurKey);
        if (cached) {
            entry.blurred.delete(blurKey);
            entry.blurred.set(blurKey, cached);
            return {
                canvas: cached,
                cssHeight: sharpCssHeight,
                cssWidth: sharpCssWidth,
                height: cached.height,
                width: cached.width,
            };
        }

        const blurDpr = blurPx >= 1.5 ? Math.min(dpr, Math.max(0.6, dpr * 0.5)) : dpr;
        const blurPixelWidth = Math.max(1, Math.ceil(sharpCssWidth * blurDpr));
        const blurPixelHeight = Math.max(1, Math.ceil(sharpCssHeight * blurDpr));

        let target: HTMLCanvasElement;
        if (entry.blurred.size >= BLUR_STOP_CACHE_MAX) {
            const oldestKey = entry.blurred.keys().next().value;
            const oldest = oldestKey !== undefined ? entry.blurred.get(oldestKey) : undefined;
            if (oldestKey !== undefined) entry.blurred.delete(oldestKey);
            target = oldest ?? document.createElement('canvas');
        } else {
            target = document.createElement('canvas');
        }

        if (target.width !== blurPixelWidth) target.width = blurPixelWidth;
        if (target.height !== blurPixelHeight) target.height = blurPixelHeight;
        const ctx = target.getContext('2d');
        if (!ctx) {
            return {
                canvas: entry.sharpCanvas,
                cssHeight: sharpCssHeight,
                cssWidth: sharpCssWidth,
                height: pixelHeight,
                width: pixelWidth,
            };
        }

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, blurPixelWidth, blurPixelHeight);
        ctx.setTransform(blurDpr, 0, 0, blurDpr, 0, 0);
        ctx.filter = `blur(${quantizedBlur.toFixed(2)}px)`;
        ctx.drawImage(
            entry.sharpCanvas,
            0,
            0,
            pixelWidth,
            pixelHeight,
            0,
            0,
            sharpCssWidth,
            sharpCssHeight,
        );
        ctx.restore();
        entry.blurred.set(blurKey, target);
        return {
            canvas: target,
            cssHeight: sharpCssHeight,
            cssWidth: sharpCssWidth,
            height: blurPixelHeight,
            width: blurPixelWidth,
        };
    }

    getBlended(
        index: number,
        sharpKey: string,
        boxLeft: number,
        width: number,
        height: number,
        dpr: number,
        blurFrom: number,
        blurTo: number,
        blurMix: number,
        paint: (ctx: CanvasRenderingContext2D, top: number) => void,
    ): null | RenderedBitmap {
        if (Math.abs(blurFrom - blurTo) < 0.05 || blurMix >= 0.999) {
            return this.get(index, sharpKey, boxLeft, width, height, dpr, blurTo, paint);
        }
        if (blurMix <= 0.001) {
            return this.get(index, sharpKey, boxLeft, width, height, dpr, blurFrom, paint);
        }

        const fromBitmap = this.get(index, sharpKey, boxLeft, width, height, dpr, blurFrom, paint);
        const toBitmap = this.get(index, sharpKey, boxLeft, width, height, dpr, blurTo, paint);
        if (!fromBitmap) return toBitmap;
        if (!toBitmap || fromBitmap.canvas === toBitmap.canvas) return fromBitmap;

        const pixelWidth = Math.max(fromBitmap.width, toBitmap.width);
        const pixelHeight = Math.max(fromBitmap.height, toBitmap.height);
        if (!this.blendCanvas) {
            this.blendCanvas = document.createElement('canvas');
            this.blendCtx = this.blendCanvas.getContext('2d');
        }
        const ctx = this.blendCtx;
        if (!ctx || !this.blendCanvas) return toBitmap;

        if (this.blendCanvas.width < pixelWidth) this.blendCanvas.width = pixelWidth;
        if (this.blendCanvas.height < pixelHeight) this.blendCanvas.height = pixelHeight;

        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, pixelWidth, pixelHeight);
        ctx.globalCompositeOperation = 'source-over';
        ctx.globalAlpha = 1 - blurMix;
        ctx.drawImage(
            fromBitmap.canvas,
            0,
            0,
            fromBitmap.width,
            fromBitmap.height,
            0,
            0,
            pixelWidth,
            pixelHeight,
        );
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = blurMix;
        ctx.drawImage(
            toBitmap.canvas,
            0,
            0,
            toBitmap.width,
            toBitmap.height,
            0,
            0,
            pixelWidth,
            pixelHeight,
        );
        ctx.restore();
        return {
            canvas: this.blendCanvas,
            cssHeight: toBitmap.cssHeight,
            cssWidth: toBitmap.cssWidth,
            height: pixelHeight,
            width: pixelWidth,
        };
    }

    keep(index: number) {
        this.seen.add(index);
    }

    private ensureSharpBuffer(
        entry: CachedBitmap,
        pixelWidth: number,
        pixelHeight: number,
    ): CanvasRenderingContext2D | null {
        if (!entry.sharpCanvas) {
            entry.sharpCanvas = document.createElement('canvas');
            entry.sharpCtx = entry.sharpCanvas.getContext('2d');
        }
        if (entry.sharpCanvas.width !== pixelWidth || entry.sharpCanvas.height !== pixelHeight) {
            entry.sharpCanvas.width = pixelWidth;
            entry.sharpCanvas.height = pixelHeight;
            entry.sharpKey = '';
        }
        return entry.sharpCtx;
    }
}

class LineFocusTracker {
    private readonly entries = new Map<number, LineFocusEntry>();
    private moving = false;

    beginFrame() {
        this.moving = false;
    }

    isMoving(): boolean {
        return this.moving;
    }

    reset() {
        this.entries.clear();
        this.moving = false;
    }

    resolve(
        index: number,
        targetBlur: number,
        targetAlpha: number,
        now: number,
        instant: boolean,
    ): { alpha: number; blurFrom: number; blurMix: number; blurTo: number } {
        let entry = this.entries.get(index);
        if (!entry || instant) {
            entry = {
                alpha: { durationMs: 0, from: targetAlpha, startedAt: now, to: targetAlpha },
                blur: { durationMs: 0, from: targetBlur, startedAt: now, to: targetBlur },
            };
            this.entries.set(index, entry);
            return { alpha: targetAlpha, blurFrom: targetBlur, blurMix: 1, blurTo: targetBlur };
        }

        if (entry.blur.to !== targetBlur) {
            const current = sampleTween(entry.blur, now);
            const snappedFrom = Math.round(current * 2) / 2;
            entry.blur = {
                durationMs: targetBlur < current ? BLUR_IN_MS : BLUR_OUT_MS,
                from: snappedFrom,
                startedAt: now,
                to: targetBlur,
            };
        }

        if (entry.alpha.to !== targetAlpha) {
            const current = sampleTween(entry.alpha, now);
            entry.alpha = {
                durationMs: targetAlpha > current ? BLUR_IN_MS : BLUR_OUT_MS,
                from: current,
                startedAt: now,
                to: targetAlpha,
            };
        }

        const blurProgress = clamp01(
            (now - entry.blur.startedAt) / Math.max(1, entry.blur.durationMs),
        );
        const alphaMoving = now - entry.alpha.startedAt < entry.alpha.durationMs;
        if (blurProgress < 1 || alphaMoving) {
            this.moving = true;
        }

        const settled = blurProgress >= 1 || Math.abs(entry.blur.from - entry.blur.to) < 0.05;
        return {
            alpha: sampleTween(entry.alpha, now),
            blurFrom: settled ? entry.blur.to : entry.blur.from,
            blurMix: settled ? 1 : fogEasing(blurProgress),
            blurTo: entry.blur.to,
        };
    }
}

class LiveLayer {
    private capHeight = 0;
    private readonly ctx: CanvasRenderingContext2D | null;
    private lastDpr = 1;
    private lastUsedHeight = 0;
    private shown = false;

    constructor(private readonly canvas: HTMLCanvasElement) {
        this.ctx = canvas.getContext('2d');
        canvas.style.visibility = 'hidden';
    }

    draw(frame: SceneFrame, pieces: LivePiece[], width: number, dpr: number) {
        const ctx = this.ctx;
        if (!ctx || pieces.length === 0) {
            this.hide();
            return;
        }

        const snap = (value: number, round: (v: number) => number) => round(value * dpr) / dpr;
        let minTop = Number.POSITIVE_INFINITY;
        let maxBottom = Number.NEGATIVE_INFINITY;
        for (let i = 0; i < pieces.length; i += 1) {
            const p = pieces[i];
            const pieceTop = p.top - BITMAP_PAD;
            const pieceBottom = p.top + p.height + BITMAP_PAD;
            if (pieceTop < minTop) minTop = pieceTop;
            if (pieceBottom > maxBottom) maxBottom = pieceBottom;
        }
        const top = snap(minTop, Math.floor);
        const bottom = snap(maxBottom, Math.ceil);
        const usedHeight = Math.max(1, bottom - top);
        const pixelWidth = Math.max(1, Math.round(width * dpr));
        const neededPixelHeight = Math.max(1, Math.round(usedHeight * dpr));

        if (this.canvas.width !== pixelWidth || this.lastDpr !== dpr) {
            this.canvas.width = pixelWidth;
            this.capHeight = 0;
            this.lastDpr = dpr;
            this.lastUsedHeight = 0;
        }
        if (neededPixelHeight > this.capHeight) {
            this.capHeight = Math.ceil(neededPixelHeight * 1.25);
            this.canvas.height = this.capHeight;
            this.lastUsedHeight = 0;
        }

        const { style } = this.canvas;
        const cssHeight = `${this.capHeight / dpr}px`;
        const transform = `translateY(${top}px)`;
        if (style.height !== cssHeight) style.height = cssHeight;
        if (style.transform !== transform) style.transform = transform;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, Math.max(usedHeight, this.lastUsedHeight));
        this.lastUsedHeight = usedHeight;

        for (const piece of pieces) {
            drawLineBitmap(ctx, frame, piece, piece.top - top - BITMAP_PAD);
        }

        if (!this.shown) {
            this.shown = true;
            style.visibility = 'visible';
        }
    }

    hide() {
        if (!this.shown) return;
        this.shown = false;
        this.canvas.style.visibility = 'hidden';
    }
}

class LyricsScene {
    height = 0;
    layouts: LineLayout[] = [];
    lines: LyricLineModel[] = [];
    measure: TextMeasure;
    paddingLeft = 0;
    paddingRight = 0;
    shiftMs = 0;
    timed = true;
    typography: LyricsTypography = createLyricsTypography();
    version = 0;
    width = 0;

    get frame(): LayoutFrame {
        const inset =
            this.width > 0 && this.width < NARROW_BREAKPOINT_PX ? NARROW_SIDE_INSET : SIDE_INSET;
        const left = inset + this.paddingLeft + this.typography.paddingX;
        const right = inset + this.paddingRight + this.typography.paddingX;
        return {
            left,
            top: TOP_INSET,
            width: Math.max(1, this.width - left - right),
        };
    }

    private disposed = false;

    constructor(
        private readonly ctx: CanvasRenderingContext2D,
        private readonly onFontsReady: () => void,
    ) {
        this.measure = createTextMeasure(ctx);
        document.fonts?.addEventListener('loadingdone', this.onFontsLoadingDone);
        void loadLyricsFonts(this.typography).then((loaded) => {
            if (!this.disposed && loaded) this.remeasure();
        });
    }

    dispose() {
        this.disposed = true;
        document.fonts?.removeEventListener('loadingdone', this.onFontsLoadingDone);
    }

    lineAt(y: number, scroll: number): null | number {
        const contentY = y + scroll;
        const index = this.layouts.findIndex(
            (layout) => contentY >= layout.top && contentY < layout.top + layout.height,
        );
        return index >= 0 ? index : null;
    }

    maxScroll(): number {
        return maxScrollFor(this.layouts, this.height);
    }

    relayout() {
        this.version += 1;
        this.layouts =
            this.width > 0
                ? layoutLines(this.lines, this.measure, this.typography, this.frame)
                : [];
    }

    setLyrics(input: FeishinCanvasLyricsInput) {
        const model = buildFeishinLines(input);
        this.lines = model.lines;
        this.shiftMs = model.shiftMs;
        this.timed = model.timed;
        this.relayout();

        const sampleText = model.lines
            .map((line) => [line.tokens.map((t) => t.text).join(''), line.subtitle ?? ''].join(' '))
            .join('\n');
        void loadLyricsFonts(this.typography, sampleText);
    }

    setPadding(paddingLeft: number, paddingRight: number) {
        if (this.paddingLeft === paddingLeft && this.paddingRight === paddingRight) return;
        this.paddingLeft = paddingLeft;
        this.paddingRight = paddingRight;
        this.relayout();
    }

    setSize(width: number, height: number) {
        const widthChanged = width !== this.width;
        this.width = width;
        this.height = height;
        if (widthChanged) this.relayout();
    }

    setTypography(typography: LyricsTypography) {
        if (
            this.typography.size === typography.size &&
            this.typography.paddingX === typography.paddingX &&
            this.typography.family === typography.family &&
            this.typography.weight === typography.weight
        ) {
            return;
        }
        this.typography = typography;
        this.measure = createTextMeasure(this.ctx);
        this.relayout();
        void loadLyricsFonts(this.typography).then((loaded) => {
            if (!this.disposed && loaded) this.remeasure();
        });
    }

    private readonly onFontsLoadingDone = (event: Event) => {
        const fontfaces = (event as FontFaceSetLoadEvent).fontfaces;
        if (!Array.isArray(fontfaces) || fontfaces.length === 0) {
            return;
        }
        const family = this.typography.family.toLowerCase();
        for (let i = 0; i < fontfaces.length; i += 1) {
            const loadedFamily = fontfaces[i].family.replace(/^['"]|['"]$/g, '').toLowerCase();
            if (loadedFamily && family.includes(loadedFamily)) {
                this.remeasure();
                return;
            }
        }
    };

    private readonly remeasure = () => {
        this.measure = createTextMeasure(this.ctx);
        this.relayout();
        this.onFontsReady();
    };
}

export class LyricsCanvasRenderer {
    private readonly bitmaps = new LineBitmaps();
    private readonly ctx: CanvasRenderingContext2D;
    private dpr = 1;
    private readonly focus = new LineFocusTracker();
    private readonly fog = new EdgeFog();
    private readonly follower = new ScrollFollower();
    private following = true;
    private instantFocus = true;
    private lastFading = false;
    private lastPaintedTimeMs: null | number = null;
    private readonly live: LiveLayer;
    private readonly loop: FrameLoop;
    private readonly motion = new ScrollMotion();
    private pinnedTop = false;
    private readonly scene: LyricsScene;
    private signature = '';

    constructor(
        private readonly canvas: HTMLCanvasElement,
        liveCanvas: HTMLCanvasElement,
        private readonly clock: LyricsClock,
        private readonly onEdges: EdgesListener,
    ) {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('2d canvas is not available');
        // Detached offscreen canvases (line bitmaps, glow sprites) do not inherit global body
        // `tabular-nums`, so keep DOM canvases in `normal` numeric/symbol shaping to prevent
        // asterisks, hyphens, and punctuation from shifting across direct/bitmap paths.
        canvas.style.fontVariantNumeric = 'normal';
        liveCanvas.style.fontVariantNumeric = 'normal';
        this.ctx = ctx;
        this.live = new LiveLayer(liveCanvas);
        this.loop = new FrameLoop(this.tick);
        this.scene = new LyricsScene(ctx, () => this.snap());
    }

    clear() {
        this.signature = '';
        this.lastFading = false;
        this.lastPaintedTimeMs = null;
        this.ctx.setTransform(1, 0, 0, 1, 0, 0);
        this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
        this.live.hide();
    }

    dispose() {
        this.loop.dispose();
        this.scene.dispose();
        this.bitmaps.clear();
    }

    follow() {
        this.following = true;
        this.follower.reset();
        this.loop.poke();
    }

    invalidate() {
        this.loop.poke(true);
    }

    lineStartAt(y: number): null | number {
        if (!this.scene.timed) return null;
        const index = this.scene.lineAt(y, this.motion.position);
        return index === null ? null : this.scene.lines[index].startMs;
    }

    prewarmLyrics(input: FeishinCanvasLyricsInput) {
        this.scene.setLyrics(input);
        this.focus.reset();
        this.instantFocus = true;
        this.motion.jumpTo(0);
        this.snap(true, false);
    }

    resize(width: number, height: number, dpr: number, skipSnap = false) {
        if (this.dpr === dpr && this.scene.width === width && this.scene.height === height) {
            return;
        }
        this.dpr = dpr;
        const pixelWidth = Math.max(1, Math.round(width * dpr));
        const pixelHeight = Math.max(1, Math.round(height * dpr));
        const bufferCleared =
            this.canvas.width !== pixelWidth || this.canvas.height !== pixelHeight;
        if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth;
        if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight;
        this.scene.setSize(width, height);
        if (!skipSnap) {
            this.snap(bufferCleared);
        }
    }

    setAutoFollow(enabled: boolean) {
        this.following = enabled;
        if (enabled) {
            this.follower.reset();
        }
        this.loop.poke();
    }

    setFogEnabled(enabled: boolean) {
        this.fog.enabled = enabled;
        this.signature = '';
        this.loop.poke();
    }

    setLyrics(input: FeishinCanvasLyricsInput, immediate = false) {
        this.scene.setLyrics(input);
        this.focus.reset();
        this.instantFocus = true;
        this.motion.jumpTo(0);
        this.snap(immediate);
    }

    setPadding(paddingLeft: number, paddingRight: number, skipSnap = false) {
        this.scene.setPadding(paddingLeft, paddingRight);
        if (!skipSnap) {
            this.snap();
        }
    }

    setPaused(paused: boolean) {
        if (!paused) {
            const currentTimeMs = this.lyricTimeMs();
            const isStale =
                !this.signature ||
                this.lastPaintedTimeMs === null ||
                Math.abs(currentTimeMs - this.lastPaintedTimeMs) > 1500;
            this.follower.reset();
            if (isStale) {
                // Only hard-snap when empty or resuming after a large time jump; avoid jerking right after the open slide.
                this.instantFocus = true;
                if (this.following) {
                    this.followScroll(null);
                }
            }
        }
        this.loop.setPaused(paused);
    }

    setPinnedTop(pinned: boolean) {
        this.pinnedTop = pinned;
        this.follower.reset();
        this.loop.poke();
    }

    setReducedMotion(reduced: boolean) {
        this.motion.reducedMotion = reduced;
    }

    setTypography(typography: LyricsTypography, skipSnap = false) {
        this.scene.setTypography(typography);
        if (!skipSnap) {
            this.snap();
        }
    }

    syncStaticFrame(immediate = false) {
        this.focus.reset();
        this.instantFocus = true;
        this.snap(immediate);
    }

    wheel(deltaY: number) {
        this.following = false;
        this.motion.wheel(deltaY);
        this.loop.poke();
    }

    private followScroll(now: null | number) {
        if (!this.scene.timed) return;
        const { height, layouts } = this.scene;
        this.follower.apply(this.motion, layouts, this.lyricTimeMs(), height, this.pinnedTop, now);
    }

    private lyricTimeMs(): number {
        return this.clock.timeMs() + this.scene.shiftMs;
    }

    private runFrame(now: number, elapsedMs: number) {
        if (this.following) {
            this.followScroll(now);
        }
        this.motion.step(now, elapsedMs);

        const atTop = !this.following || this.motion.atTop();
        const atBottom = !this.following || this.motion.atBottom();
        if (this.fog.track(atTop, atBottom, now)) {
            this.onEdges(atTop, atBottom);
        }

        const timeMs = this.lyricTimeMs();
        if (
            !this.clock.playing() &&
            this.signature !== '' &&
            this.lastPaintedTimeMs === timeMs &&
            !this.instantFocus &&
            !this.lastFading &&
            !this.motion.isMoving() &&
            !this.fog.isMoving(now) &&
            !this.focus.isMoving()
        ) {
            return { animating: false, fading: false, signature: this.signature };
        }
        const result = drawScene(
            {
                bitmaps: this.bitmaps,
                ctx: this.ctx,
                dpr: this.dpr,
                focus: this.focus,
                fog: this.fog,
                following: this.following,
                instantFocus: this.instantFocus,
                motion: this.motion,
                now,
                scene: this.scene,
                timeMs,
            },
            this.signature,
            this.live,
        );
        this.signature = result.signature;
        this.lastFading = result.fading;
        this.lastPaintedTimeMs = timeMs;
        this.instantFocus = false;
        return result;
    }

    private snap(immediate = false, pokeLoop = true) {
        this.instantFocus = true;
        this.signature = '';
        this.motion.setMax(this.scene.maxScroll());
        this.follower.reset();
        if (this.following) {
            this.followScroll(null);
        }
        if (immediate) {
            this.runFrame(performance.now(), 0);
            if (pokeLoop) {
                this.loop.poke();
            }
            return;
        }
        if (pokeLoop) {
            this.loop.poke(true);
        }
    }

    private readonly tick = (now: number, elapsedMs: number): FrameDemand => {
        const { animating, fading } = this.runFrame(now, elapsedMs);

        if (this.motion.isMoving() || this.fog.isMoving(now) || this.focus.isMoving() || fading)
            return 'animate';
        if (!this.clock.playing()) return 'idle';
        return animating ? 'animate' : 'poll';
    };
}

function canSplitLiveLayer(frame: SceneFrame, lines: VisibleLine[]): boolean {
    if (frame.fog.isMoving(frame.now)) return false;
    for (let i = 0; i < lines.length; i += 1) {
        if (lines[i].moving) return false;
    }
    const { bottom, top } = frame.fog.insets(frame.scene.height, frame.now);
    const limit = frame.scene.height - bottom;
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (!line.live) continue;
        if (line.top - BITMAP_PAD < top || line.top + line.layout.height + BITMAP_PAD > limit) {
            return false;
        }
    }
    return true;
}

// --- Offscreen per-line bitmap cache ---

function collectVisibleLines(frame: SceneFrame): VisibleLine[] {
    const { dpr, focus, instantFocus, motion, now, scene, timeMs } = frame;
    const lines: VisibleLine[] = [];
    const activeIndices = scene.timed ? activeFocusIndices(scene.lines, timeMs) : [];

    scene.layouts.forEach((layout, index) => {
        const offset = motion.offsetFor(index, now);
        const exact = layout.top - motion.position + offset;
        const bottom = exact + layout.height + BITMAP_PAD;
        if (bottom < 0 || exact - BITMAP_PAD > scene.height) return;

        const live = scene.timed && isLineAnimating(layout.line, timeMs, now);
        const moving = offset !== 0 || motion.isWheelMoving();

        const dist =
            scene.timed && frame.following ? lineFocusDistance(index, activeIndices) : null;
        const target = lineFocusStyle(dist, scene.typography.size);
        const { alpha, blurFrom, blurMix, blurTo } = focus.resolve(
            index,
            target.blurPx,
            target.alpha,
            now,
            instantFocus || !scene.timed,
        );

        const settledAlpha = Math.abs(alpha - target.alpha) < 0.005;
        const quantizedAlpha = settledAlpha ? target.alpha : Math.round(alpha * 20) / 20;
        const lit = litState(layout, timeMs, scene.timed);
        const factorAlpha =
            scene.timed && !live && layout.subtitle.length === 0 && (lit === '0' || lit === 'done');
        const quantizedMix = Math.round(blurMix * 20) / 20;
        const blurKey =
            Math.abs(blurFrom - blurTo) < 0.05 || quantizedMix >= 1
                ? blurTo > 0.05
                    ? `|b${blurTo.toFixed(2)}`
                    : ''
                : `|bf${blurFrom.toFixed(2)}bt${blurTo.toFixed(2)}m${quantizedMix.toFixed(2)}`;
        const sharpKey = live
            ? `live:${now}`
            : factorAlpha
              ? `still:${scene.version}:${lit}`
              : `still:${scene.version}:${lit}:a${quantizedAlpha.toFixed(3)}`;
        lines.push({
            baseAlpha: factorAlpha ? 1 : quantizedAlpha,
            blurFrom,
            blurMix,
            blurTo,
            drawAlpha: factorAlpha ? quantizedAlpha : 1,
            fading: live && timeMs >= lineExitMs(layout.line),
            index,
            key: `${sharpKey}${blurKey}${factorAlpha ? `:da${quantizedAlpha.toFixed(3)}` : ''}`,
            layout,
            live,
            moving,
            sharpKey,
            subtitleAlpha: target.subtitleAlpha * (quantizedAlpha / ACTIVE_BASE_ALPHA),
            top: moving ? exact : Math.round(exact * dpr) / dpr,
        });
    });

    return lines;
}

function drawInstrumental(
    ctx: CanvasRenderingContext2D,
    layout: LineLayout,
    top: number,
    timeMs: number,
    type: LyricsTypography,
    frame: { left: number; width: number },
    dpr: number,
    now: number,
    baseAlpha: number,
) {
    const size = type.size;
    const scale = size / NOTE_VIEWBOX;
    const left = noteLeft(layout, size, frame);
    const noteTop = top + type.paddingY;

    ctx.save();
    ctx.translate(left, noteTop);
    ctx.scale(scale, scale);
    ctx.fillStyle = white(baseAlpha);
    ctx.fill(getNotePath());
    ctx.restore();

    const state = instrumentalState(layout.line, timeMs, now);
    if (!state) return;

    const pad = NOTE_GLOW_PAD * NOTE_GLOW_SIGMA * scale;
    const pixels = Math.ceil((size + pad * 2) * dpr);
    const fill = getScratchCanvas(pixels);
    if (!fill || !noteScratch) return;

    fill.save();
    fill.scale(dpr, dpr);
    fill.translate(pad, pad);
    fill.scale(scale, scale);
    fill.clip(waveClip(state));
    fill.fillStyle = white(1);
    fill.fill(getNotePath());
    fill.restore();

    ctx.save();
    ctx.globalAlpha = state.opacity;
    ctx.shadowColor = white(NOTE_GLOW_ALPHA);
    ctx.shadowBlur = NOTE_GLOW_SIGMA * scale * 2 * dpr;
    ctx.drawImage(noteScratch, left - pad, noteTop - pad, size + pad * 2, size + pad * 2);
    ctx.restore();
}

// --- High-FPS overlay canvas layer for active line sweeps ---

function drawLine(
    ctx: CanvasRenderingContext2D,
    layout: LineLayout,
    top: number,
    timeMs: number,
    type: LyricsTypography,
    dpr: number,
    now: number,
    timed: boolean,
    baseAlpha: number,
    subtitleAlpha: number,
) {
    const { line } = layout;
    ctx.direction = line.rtl ? 'rtl' : 'ltr';
    let current = '';

    for (const placed of layout.tokens) {
        const background = placed.token.background;
        const font = background ? backgroundFont(type) : mainFont(type);
        if (font !== current) {
            current = font;
            ctx.font = font;
        }
        drawToken(
            {
                base: background ? baseAlpha * BACKGROUND_ALPHA_RATIO : baseAlpha,
                ctx,
                dpr,
                remPx: REM_PX,
                rtl: line.rtl,
                top,
            },
            placed,
            timed ? tokenHighlight(placed.token, line, timeMs, now) : UNTIMED_HIGHLIGHT,
        );
    }

    if (layout.subtitle.length === 0) return;
    ctx.font = subtitleFont(type);
    ctx.fillStyle = white(subtitleAlpha);
    for (const item of layout.subtitle) {
        const subY = top + Math.round(item.baseline * dpr) / dpr;
        if (item.scale && item.scale < 0.999) {
            ctx.save();
            ctx.translate(item.x, subY);
            ctx.scale(item.scale, item.scale);
            ctx.fillText(item.text, 0, 0);
            ctx.restore();
        } else {
            ctx.fillText(item.text, item.x, subY);
        }
    }
}

function drawLineBitmap(
    ctx: CanvasRenderingContext2D,
    frame: SceneFrame,
    line: LivePiece,
    targetTop: number,
) {
    // Paint unblurred stationary live lines directly to avoid per-frame sharpCanvas churn;
    // moving lines keep the offscreen bitmap path so scroll glides stay subpixel-smooth.
    if (line.live && !line.moving && line.blurFrom <= 0.05 && line.blurTo <= 0.05) {
        ctx.save();
        if (line.alpha < 0.999) {
            ctx.globalAlpha = line.alpha;
        }
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        paintLine(
            frame,
            line.layout,
            line.baseAlpha,
            line.subtitleAlpha,
        )(ctx, targetTop + BITMAP_PAD);
        ctx.restore();
        return;
    }

    const bitmap = frame.bitmaps.getBlended(
        line.index,
        line.sharpKey,
        line.boxLeft,
        line.width,
        line.height,
        frame.dpr,
        line.blurFrom,
        line.blurTo,
        line.blurMix,
        paintLine(frame, line.layout, line.baseAlpha, line.subtitleAlpha),
    );
    if (!bitmap) return;

    if (line.alpha < 0.999) {
        ctx.save();
        ctx.globalAlpha = line.alpha;
        ctx.drawImage(
            bitmap.canvas,
            0,
            0,
            bitmap.width,
            bitmap.height,
            line.boxLeft,
            targetTop,
            bitmap.cssWidth,
            bitmap.cssHeight,
        );
        ctx.restore();
        return;
    }

    ctx.drawImage(
        bitmap.canvas,
        0,
        0,
        bitmap.width,
        bitmap.height,
        line.boxLeft,
        targetTop,
        bitmap.cssWidth,
        bitmap.cssHeight,
    );
}

// --- Scene & layout owner ---

function drawScene(
    frame: SceneFrame,
    previousSignature: string,
    liveLayer: LiveLayer,
): { animating: boolean; fading: boolean; signature: string } {
    frame.focus.beginFrame();
    const lines = collectVisibleLines(frame);
    const animating = lines.some((line) => line.live);
    const fading = lines.some((line) => line.fading);
    const split = canSplitLiveLayer(frame, lines);
    const baseLines = split ? lines.filter((line) => !line.live) : lines;
    const signature =
        (split ? 'split|' : 'full|') +
        baseLines.map((line) => `${line.index}@${line.top.toFixed(2)}#${line.key}`).join('|');

    frame.bitmaps.begin();
    for (let i = 0; i < lines.length; i += 1) {
        frame.bitmaps.keep(lines[i].index);
    }

    if (signature !== previousSignature || frame.fog.isMoving(frame.now)) {
        const { ctx, dpr, fog, now, scene } = frame;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, scene.width, scene.height);
        ctx.imageSmoothingEnabled = true;

        for (let i = 0; i < baseLines.length; i += 1) {
            const line = baseLines[i];
            const box = lineContentBox(line.layout, scene.width, dpr);
            drawLineBitmap(
                ctx,
                frame,
                {
                    alpha: line.drawAlpha,
                    baseAlpha: line.baseAlpha,
                    blurFrom: line.blurFrom,
                    blurMix: line.blurMix,
                    blurTo: line.blurTo,
                    boxLeft: box.left,
                    height: line.layout.height,
                    index: line.index,
                    key: line.key,
                    layout: line.layout,
                    live: line.live,
                    moving: line.moving,
                    sharpKey: line.sharpKey,
                    subtitleAlpha: line.subtitleAlpha,
                    top: line.top,
                    width: box.width,
                },
                line.top - BITMAP_PAD,
            );
        }

        fog.draw(ctx, scene.width, scene.height, now);
    }

    if (split) {
        const pieces: LivePiece[] = [];
        for (let i = 0; i < lines.length; i += 1) {
            const line = lines[i];
            if (!line.live) continue;
            const box = lineContentBox(line.layout, frame.scene.width, frame.dpr);
            pieces.push({
                alpha: line.drawAlpha,
                baseAlpha: line.baseAlpha,
                blurFrom: line.blurFrom,
                blurMix: line.blurMix,
                blurTo: line.blurTo,
                boxLeft: box.left,
                height: line.layout.height,
                index: line.index,
                key: line.key,
                layout: line.layout,
                live: true,
                moving: line.moving,
                sharpKey: line.sharpKey,
                subtitleAlpha: line.subtitleAlpha,
                top: line.top,
                width: box.width,
            });
        }
        liveLayer.draw(frame, pieces, frame.scene.width, frame.dpr);
    } else {
        liveLayer.hide();
    }

    frame.bitmaps.end();
    return { animating, fading, signature };
}

// --- Compositing pipeline ---

function drawToken(paint: TokenPaint, placed: PlacedToken, highlight: null | TokenHighlight) {
    const { ctx } = paint;
    const y = paint.top + Math.round(placed.baseline * paint.dpr) / paint.dpr;
    const scale = placed.scale && placed.scale < 0.999 ? placed.scale : 1;

    if (scale !== 1) {
        const localPlaced: PlacedToken = {
            ...placed,
            baseline: 0,
            width: placed.width / scale,
            x: 0,
        };
        const localPaint: TokenPaint = { ...paint, top: 0 };
        ctx.save();
        ctx.translate(placed.x, y);
        ctx.scale(scale, scale);
        paintTokenGlyphs(localPaint, localPlaced, highlight, 0);
        ctx.restore();
        return;
    }

    paintTokenGlyphs(paint, placed, highlight, y);
}

function getNotePath(): Path2D {
    notePath ??= new Path2D(NOTE_PATH);
    return notePath;
}

function getScratchCanvas(size: number): CanvasRenderingContext2D | null {
    noteScratch ??= document.createElement('canvas');
    if (noteScratch.width !== size || noteScratch.height !== size) {
        noteScratch.width = size;
        noteScratch.height = size;
    }
    const ctx = noteScratch.getContext('2d');
    ctx?.setTransform(1, 0, 0, 1, 0, 0);
    ctx?.clearRect(0, 0, size, size);
    return ctx;
}

function getTokenGlowSprite(
    ctx: CanvasRenderingContext2D,
    text: string,
    remPx: number,
    dpr: number,
    rtl: boolean,
): null | TokenGlowSprite {
    const key = `${ctx.font}|${rtl ? 'r' : 'l'}|${dpr}|${text}`;
    const cached = tokenGlowCache.get(key);
    if (cached) {
        tokenGlowCache.delete(key);
        tokenGlowCache.set(key, cached);
        return cached;
    }

    const metrics = ctx.measureText(text);
    const width = Math.max(
        metrics.width,
        (metrics.actualBoundingBoxRight ?? metrics.width) +
            Math.max(0, metrics.actualBoundingBoxLeft ?? 0),
    );
    if (width <= 0 || width > 600) {
        return null;
    }
    const ascent = metrics.fontBoundingBoxAscent || metrics.actualBoundingBoxAscent || 24;
    const descent = metrics.fontBoundingBoxDescent || metrics.actualBoundingBoxDescent || 8;
    const pad = Math.ceil(GLOW_RADIUS_REM * remPx * 2);
    const cssWidth = Math.ceil(width) + pad * 2;
    const cssHeight = Math.ceil(ascent + descent) + pad * 2;

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(cssWidth * dpr));
    canvas.height = Math.max(1, Math.ceil(cssHeight * dpr));
    const gctx = canvas.getContext('2d');
    if (!gctx) return null;

    gctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    gctx.font = ctx.font;
    gctx.direction = rtl ? 'rtl' : 'ltr';
    gctx.textAlign = 'left';
    gctx.textBaseline = 'alphabetic';
    gctx.fillStyle = white(1);
    gctx.shadowColor = white(1);
    gctx.shadowBlur = GLOW_RADIUS_REM * remPx * dpr;
    gctx.fillText(text, pad, pad + ascent);

    const sprite: TokenGlowSprite = { ascent, canvas, cssHeight, cssWidth, pad };
    if (tokenGlowCache.size >= TOKEN_GLOW_CACHE_MAX) {
        const oldest = tokenGlowCache.keys().next().value;
        if (oldest !== undefined) {
            releaseCanvas(tokenGlowCache.get(oldest)?.canvas ?? null);
            tokenGlowCache.delete(oldest);
        }
    }
    tokenGlowCache.set(key, sprite);
    return sprite;
}

function highlightStyle(
    paint: TokenPaint,
    placed: PlacedToken,
    highlight: TokenHighlight,
): CanvasGradient | string {
    if (highlight.solid >= 1) return white(highlight.opacity);
    const width = Math.max(1, placed.width);
    const start = paint.rtl ? placed.x + width : placed.x;
    const end = paint.rtl ? placed.x : placed.x + width;
    const y = paint.top + placed.baseline;
    const gradient = paint.ctx.createLinearGradient(start, y, end, y);
    const solid = highlight.solid;
    const clear = highlight.clear + 1 / width;
    const alphaAt = (offset: number) =>
        highlight.opacity *
        Math.max(0, Math.min(1, (clear - offset) / Math.max(1e-6, clear - solid)));

    gradient.addColorStop(0, white(alphaAt(0)));
    if (solid > 0 && solid < 1) {
        gradient.addColorStop(solid, white(alphaAt(solid)));
    }
    if (clear > 0 && clear < 1) {
        gradient.addColorStop(clear, white(0));
    }
    gradient.addColorStop(1, white(alphaAt(1)));
    return gradient;
}

function lineContentBox(
    layout: LineLayout,
    sceneWidth: number,
    dpr: number,
): { left: number; width: number } {
    if (
        layout.line.instrumental ||
        layout.subtitle.length > 0 ||
        layout.tokens.length === 0 ||
        sceneWidth <= 1
    ) {
        return { left: 0, width: sceneWidth };
    }
    let minX = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    for (const placed of layout.tokens) {
        if (placed.x < minX) minX = placed.x;
        const right = placed.x + placed.width;
        if (right > maxX) maxX = right;
    }
    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) {
        return { left: 0, width: sceneWidth };
    }
    const left = Math.max(0, Math.floor((minX - LINE_BOX_PAD) * dpr) / dpr);
    const right = Math.min(sceneWidth, Math.ceil((maxX + LINE_BOX_PAD) * dpr) / dpr);
    return { left, width: Math.max(1, right - left) };
}

function litState(layout: LineLayout, timeMs: number, timed: boolean): string {
    if (!timed) return 'static';
    if (timeMs >= lineExitMs(layout.line)) return 'done';
    let count = 0;
    const tokens = layout.tokens;
    for (let i = 0; i < tokens.length; i += 1) {
        if (tokens[i].token.startMs <= timeMs) count += 1;
    }
    return String(count);
}

function noteLeft(
    layout: LineLayout,
    size: number,
    frame: { left: number; width: number },
): number {
    const box = (size * 4) / 3;
    const inset = (box - size) / 2;
    if (layout.line.align === 'end') {
        return frame.left + frame.width + size / 3 - box + inset;
    }
    if (layout.line.align === 'center') {
        return frame.left + (frame.width - box) / 2 + inset;
    }
    return frame.left - size / 3 + inset;
}

function paintLine(
    frame: SceneFrame,
    layout: LineLayout,
    baseAlpha: number,
    subtitleAlpha: number,
) {
    const { dpr, now, scene, timeMs } = frame;
    return (ctx: CanvasRenderingContext2D, top: number) => {
        if (layout.line.instrumental) {
            drawInstrumental(
                ctx,
                layout,
                top,
                timeMs,
                scene.typography,
                scene.frame,
                dpr,
                now,
                baseAlpha,
            );
            return;
        }
        drawLine(
            ctx,
            layout,
            top,
            timeMs,
            scene.typography,
            dpr,
            now,
            scene.timed,
            baseAlpha,
            subtitleAlpha,
        );
    };
}

function paintTokenGlyphs(
    paint: TokenPaint,
    placed: PlacedToken,
    highlight: null | TokenHighlight,
    y: number,
) {
    const { ctx } = paint;
    const text = placed.token.text;

    ctx.fillStyle = white(paint.base);
    ctx.fillText(text, placed.x, y);

    if (!highlight || highlight.opacity <= 0 || highlight.clear <= 0) return;

    if (highlight.glowRem > 0) {
        if (highlight.solid >= 1) {
            const sprite = getTokenGlowSprite(ctx, text, paint.remPx, paint.dpr, paint.rtl);
            if (sprite) {
                ctx.save();
                ctx.globalAlpha =
                    Math.min(1, highlight.glowRem / GLOW_RADIUS_REM) * highlight.opacity;
                ctx.drawImage(
                    sprite.canvas,
                    placed.x - sprite.pad,
                    y - sprite.ascent - sprite.pad,
                    sprite.cssWidth,
                    sprite.cssHeight,
                );
                ctx.restore();
                ctx.fillStyle = white(highlight.opacity);
                ctx.fillText(text, placed.x, y);
                return;
            }
        }
        ctx.fillStyle = highlightStyle(paint, placed, highlight);
        ctx.save();
        ctx.shadowColor = white(1);
        ctx.shadowBlur = highlight.glowRem * paint.remPx * paint.dpr;
        ctx.fillText(text, placed.x, y);
        ctx.restore();
        return;
    }
    ctx.fillStyle = highlightStyle(paint, placed, highlight);
    ctx.fillText(text, placed.x, y);
}

// --- Frame scheduler & public renderer ---

function releaseBitmapEntry(entry: CachedBitmap) {
    releaseCanvas(entry.sharpCanvas);
    entry.sharpCanvas = null;
    entry.sharpCtx = null;
    for (const blurred of entry.blurred.values()) {
        releaseCanvas(blurred);
    }
    entry.blurred.clear();
}

function releaseCanvas(canvas: HTMLCanvasElement | null) {
    if (!canvas) return;
    canvas.width = 0;
    canvas.height = 0;
}

function sampleTween(tween: BlurTween, now: number): number {
    const progress = clamp01((now - tween.startedAt) / Math.max(1, tween.durationMs));
    return tween.from + (tween.to - tween.from) * fogEasing(progress);
}

function waveAmplitude(phaseMs: number): number {
    const cycle = (((phaseMs % OSCILLATION_MS) + OSCILLATION_MS) % OSCILLATION_MS) / OSCILLATION_MS;
    const eased = oscillationEasing(cycle);
    const towardLow = eased < 0.5 ? eased * 2 : 2 - eased * 2;
    return 1 - 2 * towardLow;
}

function waveClip(state: InstrumentalState): Path2D {
    const shift = state.shift * NOTE_VIEWBOX;
    const wave = waveAmplitude(state.phaseMs);
    const y = (value: number) => WAVE_FLOOR + (value - WAVE_FLOOR) * state.height + shift;
    const path = new Path2D();
    path.moveTo(-4, y(WAVE_MID));
    for (const [control, end, direction] of WAVE_POINTS) {
        path.quadraticCurveTo(control, y(WAVE_MID + direction * wave), end, y(WAVE_MID));
    }
    path.lineTo(30, 30 + shift);
    path.lineTo(-4, 30 + shift);
    path.closePath();
    path.rect(-4, 3.9 + shift, 34, 30);
    return path;
}
