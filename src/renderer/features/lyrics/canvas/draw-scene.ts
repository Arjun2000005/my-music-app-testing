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
    canvas: HTMLCanvasElement;
    ctx: CanvasRenderingContext2D;
    key: string;
    sharpCanvas: HTMLCanvasElement | null;
    sharpCtx: CanvasRenderingContext2D | null;
    sharpKey: string;
}

type FrameDemand = 'animate' | 'idle' | 'poll';

interface LineFocusEntry {
    alpha: BlurTween;
    blur: BlurTween;
}

interface LivePiece {
    bitmap: HTMLCanvasElement;
    height: number;
    left: number;
    top: number;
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
    blurPx: number;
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
        document.removeEventListener('visibilitychange', this.onVisibilityChange);
    }

    poke() {
        if (this.paused) return;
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
        if (this.paused || document.visibilityState === 'hidden') return;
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
        if (!this.paused && document.visibilityState === 'visible') {
            this.poke();
        }
    };
}

class LineBitmaps {
    private readonly bitmaps = new Map<number, CachedBitmap>();
    private seen = new Set<number>();

    begin() {
        this.seen = new Set();
    }

    clear() {
        this.bitmaps.clear();
    }

    end() {
        for (const index of this.bitmaps.keys()) {
            if (!this.seen.has(index)) {
                this.bitmaps.delete(index);
            }
        }
    }

    get(
        index: number,
        key: string,
        sharpKey: string,
        boxLeft: number,
        width: number,
        height: number,
        dpr: number,
        blurPx: number,
        paint: (ctx: CanvasRenderingContext2D, top: number) => void,
    ): HTMLCanvasElement | null {
        this.seen.add(index);
        const cssHeight = height + BITMAP_PAD * 2;
        const pixelWidth = Math.max(1, Math.ceil(width * dpr));
        const pixelHeight = Math.max(1, Math.ceil(cssHeight * dpr));

        let entry = this.bitmaps.get(index);
        if (!entry) {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            if (!ctx) return null;
            entry = {
                canvas,
                ctx,
                key: '',
                sharpCanvas: null,
                sharpCtx: null,
                sharpKey: '',
            };
            this.bitmaps.set(index, entry);
        }

        const sized = entry.canvas.width === pixelWidth && entry.canvas.height === pixelHeight;
        if (sized && entry.key === key) {
            return entry.canvas;
        }
        if (!sized) {
            entry.canvas.width = pixelWidth;
            entry.canvas.height = pixelHeight;
        }

        const { ctx } = entry;
        const canFilter = blurPx > 0.05 && 'filter' in ctx;
        if (canFilter) {
            const sharp = this.ensureSharpBuffer(entry, pixelWidth, pixelHeight);
            if (sharp && entry.sharpCanvas) {
                if (entry.sharpKey !== sharpKey) {
                    sharp.setTransform(1, 0, 0, 1, 0, 0);
                    sharp.clearRect(0, 0, pixelWidth, pixelHeight);
                    sharp.setTransform(dpr, 0, 0, dpr, -boxLeft * dpr, 0);
                    sharp.textAlign = 'left';
                    sharp.textBaseline = 'alphabetic';
                    paint(sharp, BITMAP_PAD);
                    entry.sharpKey = sharpKey;
                }

                ctx.save();
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.clearRect(0, 0, pixelWidth, pixelHeight);
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                ctx.filter = `blur(${blurPx.toFixed(2)}px)`;
                ctx.drawImage(
                    entry.sharpCanvas,
                    0,
                    0,
                    pixelWidth,
                    pixelHeight,
                    0,
                    0,
                    pixelWidth / dpr,
                    pixelHeight / dpr,
                );
                ctx.restore();
                entry.key = key;
                return entry.canvas;
            }
        }

        entry.sharpCanvas = null;
        entry.sharpCtx = null;
        entry.sharpKey = '';
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        if ('filter' in ctx) {
            ctx.filter = 'none';
        }
        ctx.clearRect(0, 0, pixelWidth, pixelHeight);
        ctx.setTransform(dpr, 0, 0, dpr, -boxLeft * dpr, 0);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        paint(ctx, BITMAP_PAD);
        entry.key = key;
        return entry.canvas;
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
    ): { alpha: number; blurPx: number } {
        let entry = this.entries.get(index);
        if (!entry || instant) {
            entry = {
                alpha: { durationMs: 0, from: targetAlpha, startedAt: now, to: targetAlpha },
                blur: { durationMs: 0, from: targetBlur, startedAt: now, to: targetBlur },
            };
            this.entries.set(index, entry);
            return { alpha: targetAlpha, blurPx: targetBlur };
        }

        if (entry.blur.to !== targetBlur) {
            const current = sampleTween(entry.blur, now);
            entry.blur = {
                durationMs: targetBlur < current ? BLUR_IN_MS : BLUR_OUT_MS,
                from: current,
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

        if (
            now - entry.blur.startedAt < entry.blur.durationMs ||
            now - entry.alpha.startedAt < entry.alpha.durationMs
        ) {
            this.moving = true;
        }

        return {
            alpha: sampleTween(entry.alpha, now),
            blurPx: sampleTween(entry.blur, now),
        };
    }
}

class LiveLayer {
    private readonly ctx: CanvasRenderingContext2D | null;
    private shown = false;

    constructor(private readonly canvas: HTMLCanvasElement) {
        this.ctx = canvas.getContext('2d');
        canvas.style.visibility = 'hidden';
    }

    draw(pieces: LivePiece[], width: number, dpr: number) {
        const ctx = this.ctx;
        if (!ctx || pieces.length === 0) {
            this.hide();
            return;
        }

        const snap = (value: number, round: (v: number) => number) => round(value * dpr) / dpr;
        const top = snap(Math.min(...pieces.map((p) => p.top - BITMAP_PAD)), Math.floor);
        const bottom = snap(
            Math.max(...pieces.map((p) => p.top + p.height + BITMAP_PAD)),
            Math.ceil,
        );
        const pixelWidth = Math.max(1, Math.round(width * dpr));
        const pixelHeight = Math.max(1, Math.round((bottom - top) * dpr));

        if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth;
        if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight;

        const { style } = this.canvas;
        const cssHeight = `${bottom - top}px`;
        const transform = `translateY(${top}px)`;
        if (style.height !== cssHeight) style.height = cssHeight;
        if (style.transform !== transform) style.transform = transform;

        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, bottom - top);

        for (const piece of pieces) {
            ctx.drawImage(
                piece.bitmap,
                piece.left,
                piece.top - top - BITMAP_PAD,
                piece.bitmap.width / dpr,
                piece.bitmap.height / dpr,
            );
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

    constructor(
        private readonly ctx: CanvasRenderingContext2D,
        private readonly onFontsReady: () => void,
    ) {
        this.measure = createTextMeasure(ctx);
        document.fonts?.addEventListener('loadingdone', this.remeasure);
        void loadLyricsFonts(this.typography).then(this.remeasure);
    }

    dispose() {
        document.fonts?.removeEventListener('loadingdone', this.remeasure);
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
        void loadLyricsFonts(this.typography).then(this.remeasure);
    }

    private readonly remeasure = () => {
        this.measure = createTextMeasure(this.ctx);
        this.relayout();
        this.onFontsReady();
    };
}

// --- Offscreen per-line bitmap cache ---

export class LyricsCanvasRenderer {
    private readonly bitmaps = new LineBitmaps();
    private readonly ctx: CanvasRenderingContext2D;
    private dpr = 1;
    private readonly focus = new LineFocusTracker();
    private readonly fog = new EdgeFog();
    private readonly follower = new ScrollFollower();
    private following = true;
    private instantFocus = true;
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
        this.ctx = ctx;
        this.live = new LiveLayer(liveCanvas);
        this.loop = new FrameLoop(this.tick);
        this.scene = new LyricsScene(ctx, () => this.snap());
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
        this.loop.poke();
    }

    lineStartAt(y: number): null | number {
        if (!this.scene.timed) return null;
        const index = this.scene.lineAt(y, this.motion.position);
        return index === null ? null : this.scene.lines[index].startMs;
    }

    resize(width: number, height: number, dpr: number) {
        this.dpr = dpr;
        const pixelWidth = Math.max(1, Math.round(width * dpr));
        const pixelHeight = Math.max(1, Math.round(height * dpr));
        if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth;
        if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight;
        this.scene.setSize(width, height);
        this.snap();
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

    setLyrics(input: FeishinCanvasLyricsInput) {
        this.scene.setLyrics(input);
        this.focus.reset();
        this.instantFocus = true;
        this.motion.jumpTo(0);
        this.snap();
    }

    setPadding(paddingLeft: number, paddingRight: number) {
        this.scene.setPadding(paddingLeft, paddingRight);
        this.snap();
    }

    setPaused(paused: boolean) {
        if (!paused) {
            this.instantFocus = true;
            this.follower.reset();
            if (this.following) {
                this.followScroll(null);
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

    setTypography(typography: LyricsTypography) {
        this.scene.setTypography(typography);
        this.snap();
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

    private snap() {
        this.signature = '';
        this.motion.setMax(this.scene.maxScroll());
        this.follower.reset();
        if (this.following) {
            this.followScroll(null);
        }
        this.loop.poke();
    }

    private readonly tick = (now: number, elapsedMs: number): FrameDemand => {
        if (this.following) {
            this.followScroll(now);
        }
        this.motion.step(now, elapsedMs);

        const atTop = !this.following || this.motion.atTop();
        const atBottom = !this.following || this.motion.atBottom();
        if (this.fog.track(atTop, atBottom, now)) {
            this.onEdges(atTop, atBottom);
        }

        const { animating, fading, signature } = drawScene(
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
                timeMs: this.lyricTimeMs(),
            },
            this.signature,
            this.live,
        );
        this.signature = signature;
        this.instantFocus = false;

        if (this.motion.isMoving() || this.fog.isMoving(now) || this.focus.isMoving() || fading)
            return 'animate';
        if (!this.clock.playing()) return 'idle';
        return animating ? 'animate' : 'poll';
    };
}

function canSplitLiveLayer(frame: SceneFrame, lines: VisibleLine[]): boolean {
    if (frame.fog.isMoving(frame.now)) return false;
    if (lines.some((line) => line.moving)) return false;
    const { bottom, top } = frame.fog.insets(frame.scene.height, frame.now);
    const limit = frame.scene.height - bottom;
    return lines
        .filter((line) => line.live)
        .every(
            (line) =>
                line.top - BITMAP_PAD >= top && line.top + line.layout.height + BITMAP_PAD <= limit,
        );
}

// --- High-FPS overlay canvas layer for active line sweeps ---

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
        const { alpha, blurPx } = focus.resolve(
            index,
            target.blurPx,
            target.alpha,
            now,
            instantFocus || !scene.timed,
        );

        const settledBlur = Math.abs(blurPx - target.blurPx) < 0.02;
        const settledAlpha = Math.abs(alpha - target.alpha) < 0.005;
        const quantizedBlur = settledBlur ? target.blurPx : Math.round(blurPx * 2.5) / 2.5;
        const quantizedAlpha = settledAlpha ? target.alpha : Math.round(alpha * 20) / 20;
        const blurKey = quantizedBlur > 0.05 ? `|b${quantizedBlur.toFixed(2)}` : '';
        const sharpKey = live
            ? `live:${now}`
            : `still:${scene.version}:${litState(layout, timeMs, scene.timed)}:a${quantizedAlpha.toFixed(3)}`;
        lines.push({
            baseAlpha: quantizedAlpha,
            blurPx: quantizedBlur,
            fading: live && timeMs >= lineExitMs(layout.line),
            index,
            key: `${sharpKey}${blurKey}`,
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

// --- Scene & layout owner ---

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
        const subY = Math.round((top + item.baseline) * dpr) / dpr;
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

// --- Compositing pipeline ---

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
    for (const line of lines) {
        frame.bitmaps.keep(line.index);
    }

    if (signature !== previousSignature || frame.fog.isMoving(frame.now)) {
        const { ctx, dpr, fog, now, scene } = frame;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, scene.width, scene.height);
        ctx.imageSmoothingEnabled = true;

        for (const line of baseLines) {
            const box = lineContentBox(line.layout, scene.width);
            const bitmap = lineBitmap(frame, line, box);
            if (!bitmap) continue;
            ctx.drawImage(
                bitmap,
                box.left,
                line.top - BITMAP_PAD,
                bitmap.width / dpr,
                bitmap.height / dpr,
            );
        }

        fog.draw(ctx, scene.width, scene.height, now);
    }

    if (split) {
        const pieces: LivePiece[] = [];
        for (const line of lines.filter((entry) => entry.live)) {
            const box = lineContentBox(line.layout, frame.scene.width);
            const bitmap = lineBitmap(frame, line, box);
            if (bitmap) {
                pieces.push({
                    bitmap,
                    height: line.layout.height,
                    left: box.left,
                    top: line.top,
                });
            }
        }
        liveLayer.draw(pieces, frame.scene.width, frame.dpr);
    } else {
        liveLayer.hide();
    }

    frame.bitmaps.end();
    return { animating, fading, signature };
}

function drawToken(paint: TokenPaint, placed: PlacedToken, highlight: null | TokenHighlight) {
    const { ctx } = paint;
    const y = Math.round((paint.top + placed.baseline) * paint.dpr) / paint.dpr;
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

function lineBitmap(frame: SceneFrame, line: VisibleLine, box: { left: number; width: number }) {
    return frame.bitmaps.get(
        line.index,
        line.key,
        line.sharpKey,
        box.left,
        box.width,
        line.layout.height,
        frame.dpr,
        line.blurPx,
        paintLine(frame, line.layout, line.baseAlpha, line.subtitleAlpha),
    );
}

function lineContentBox(layout: LineLayout, sceneWidth: number): { left: number; width: number } {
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
    const left = Math.max(0, Math.floor(minX - LINE_BOX_PAD));
    const right = Math.min(sceneWidth, Math.ceil(maxX + LINE_BOX_PAD));
    return { left, width: Math.max(1, right - left) };
}

function litState(layout: LineLayout, timeMs: number, timed: boolean): string {
    if (!timed) return 'static';
    if (timeMs >= lineExitMs(layout.line)) return 'done';
    return String(layout.tokens.filter((placed) => placed.token.startMs <= timeMs).length);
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

// --- Frame scheduler & public renderer ---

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

    ctx.fillStyle = highlightStyle(paint, placed, highlight);
    if (highlight.glowRem > 0) {
        ctx.save();
        ctx.shadowColor = white(1);
        ctx.shadowBlur = highlight.glowRem * paint.remPx * paint.dpr;
        ctx.fillText(text, placed.x, y);
        ctx.restore();
        return;
    }
    ctx.fillText(text, placed.x, y);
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
