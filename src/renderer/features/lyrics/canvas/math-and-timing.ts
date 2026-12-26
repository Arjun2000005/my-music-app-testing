import type { LyricLineModel, LyricsTypography, LyricToken } from './types';

import { DEFAULT_FALLBACK_FONTS } from '../../../types/fonts';

export const INTER_FONT_FAMILY = `"Inter", ${DEFAULT_FALLBACK_FONTS}`;

export const BACKGROUND_SCALE = 0.75;
export const SUBTITLE_SCALE = 0.8;
export const SUBTITLE_GAP = 8;

const DEFAULT_FONT_SIZE = 32;
const DEFAULT_PADDING_X = 8;
const DEFAULT_WEIGHT = 600;
const LINE_HEIGHT_RATIO = 1.4;
const PADDING_Y_RATIO = 0.625;

export const LYRICS_PREVIEW_FONT_SIZE = 20;
export const COMPACT_SIDEBAR_DEFAULT_FONT_SIZE = 27;
export const LINUX_COMPACT_SIDEBAR_DEFAULT_FONT_SIZE = 27;
export const WINDOWS_COMPACT_SIDEBAR_DEFAULT_FONT_SIZE = 27;
export const SIDEBAR_DEFAULT_FONT_SIZE = 32;
export const WINDOWS_SIDEBAR_DEFAULT_FONT_SIZE = 32;
export const FULLSCREEN_DEFAULT_FONT_SIZE = 44;
export const WINDOWS_FULLSCREEN_DEFAULT_FONT_SIZE = 44;
export const FULLSCREEN_FONT_REF_WIDTH = 995;
export const FULLSCREEN_FONT_REF_HEIGHT = 1000;
export const FULLSCREEN_MIN_FONT_SIZE = 28;
export const FULLSCREEN_MAX_FONT_SIZE = 60;
export const FEISHIN_FACTORY_DEFAULT_FONT_SIZE = 24;

export function createLyricsTypography(
    size = DEFAULT_FONT_SIZE,
    paddingX = DEFAULT_PADDING_X,
    family = INTER_FONT_FAMILY,
): LyricsTypography {
    const safeSize = Math.max(8, size);
    return {
        family,
        lineHeight: Math.round(safeSize * LINE_HEIGHT_RATIO * 10) / 10,
        paddingX,
        paddingY: Math.round(safeSize * PADDING_Y_RATIO),
        size: safeSize,
        weight: DEFAULT_WEIGHT,
    };
}

export function resolveCanvasLyricsFontSize({
    compact = false,
    configuredFontSize,
    containerHeight,
    containerWidth,
    isLinux = false,
    isWindows = false,
    preview = false,
    settingsKey = 'default',
}: {
    compact?: boolean;
    configuredFontSize?: number;
    containerHeight?: number;
    containerWidth?: number;
    isLinux?: boolean;
    isWindows?: boolean;
    preview?: boolean;
    settingsKey?: string;
}): number {
    if (preview) return LYRICS_PREVIEW_FONT_SIZE;

    const hasCustomSize =
        typeof configuredFontSize === 'number' &&
        configuredFontSize !== FEISHIN_FACTORY_DEFAULT_FONT_SIZE;

    if (compact || settingsKey === 'compact') {
        if (hasCustomSize) {
            return Math.max(15, configuredFontSize);
        }
        if (isWindows) return WINDOWS_COMPACT_SIDEBAR_DEFAULT_FONT_SIZE;
        if (isLinux) return LINUX_COMPACT_SIDEBAR_DEFAULT_FONT_SIZE;
        return COMPACT_SIDEBAR_DEFAULT_FONT_SIZE;
    }

    if (settingsKey === 'sidebar') {
        if (hasCustomSize) {
            return configuredFontSize;
        }
        return isWindows ? WINDOWS_SIDEBAR_DEFAULT_FONT_SIZE : SIDEBAR_DEFAULT_FONT_SIZE;
    }

    if (hasCustomSize) {
        return configuredFontSize;
    }

    const baseSize = isWindows
        ? WINDOWS_FULLSCREEN_DEFAULT_FONT_SIZE
        : FULLSCREEN_DEFAULT_FONT_SIZE;
    if (
        typeof containerWidth === 'number' &&
        typeof containerHeight === 'number' &&
        containerWidth > 0 &&
        containerHeight > 0
    ) {
        // Use geometric mean of width and height ratios so taller screens (e.g. 16:10 laptops)
        // scale proportionally with the full lyrics stage instead of capping purely on width.
        const scale = Math.sqrt(
            (containerWidth / FULLSCREEN_FONT_REF_WIDTH) *
                (containerHeight / FULLSCREEN_FONT_REF_HEIGHT),
        );
        return Math.min(
            FULLSCREEN_MAX_FONT_SIZE,
            Math.max(FULLSCREEN_MIN_FONT_SIZE, Math.round(baseSize * scale)),
        );
    }

    return baseSize;
}

export const LYRICS_TYPOGRAPHY: LyricsTypography = createLyricsTypography();

export function backgroundFont(type: LyricsTypography): string {
    return `500 ${type.size * BACKGROUND_SCALE}px ${type.family}`;
}

export function clamp01(value: number): number {
    return Math.max(0, Math.min(1, value));
}

export function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
    return (x: number): number => {
        if (x <= 0) return 0;
        if (x >= 1) return 1;
        return sampleBezier(solveBezierT(x, x1, x2), y1, y2);
    };
}

export async function loadLyricsFonts(type: LyricsTypography, text?: string): Promise<boolean> {
    if (typeof document === 'undefined' || !document.fonts?.load) {
        return false;
    }

    const fonts = [mainFont(type), backgroundFont(type), subtitleFont(type)];
    const sample = text ? Array.from(new Set(text)).join('') : undefined;

    if (
        typeof document.fonts.check === 'function' &&
        fonts.every((font) =>
            sample ? document.fonts.check(font, sample) : document.fonts.check(font),
        )
    ) {
        return false;
    }

    const results = await Promise.allSettled(
        fonts.map((font) =>
            sample ? document.fonts.load(font, sample) : document.fonts.load(font),
        ),
    );
    return results.some((result) => result.status === 'fulfilled' && result.value.length > 0);
}

// --- Easing curves ---

export function mainFont(type: LyricsTypography): string {
    return `${type.weight} ${type.size}px ${type.family}`;
}

export function subtitleFont(type: LyricsTypography): string {
    return `${type.weight} ${type.size * SUBTITLE_SCALE}px ${type.family}`;
}

function bezierSlope(t: number, a: number, b: number): number {
    const inv = 1 - t;
    return 3 * inv * inv * a + 6 * inv * t * (b - a) + 3 * t * t * (1 - b);
}

function sampleBezier(t: number, a: number, b: number): number {
    const inv = 1 - t;
    return 3 * inv * inv * t * a + 3 * inv * t * t * b + t * t * t;
}

function solveBezierT(x: number, x1: number, x2: number): number {
    let t = x;
    for (let i = 0; i < 8; i += 1) {
        const err = sampleBezier(t, x1, x2) - x;
        if (Math.abs(err) < 1e-6) {
            return t;
        }
        const slope = bezierSlope(t, x1, x2);
        if (Math.abs(slope) < 1e-6) {
            break;
        }
        t -= err / slope;
    }
    return t;
}

export const scrollEasing = cubicBezier(0.86, 0, 0.2, 1);
export const fogEasing = cubicBezier(0.22, 1, 0.36, 1);
export const cssEase = cubicBezier(0.25, 0.1, 0.25, 1);
export const waveFlattenEasing = cubicBezier(0.42, 0, 1, 1);
export const oscillationEasing = cubicBezier(0.42, 0, 0.58, 1);

// --- Exit fade tracking ---

const FADE_OUT_MS = 500;
const LINE_END_PAD_MS = 50;
const REWIND_MS = 200;
const seenAt = new WeakMap<LyricLineModel, number>();

export function exitElapsedMs(line: LyricLineModel, timeMs: number, now: number): null | number {
    const exit = lineExitMs(line);
    if (timeMs < exit) {
        if (timeMs < exit - REWIND_MS) {
            seenAt.delete(line);
        }
        return null;
    }
    const mediaElapsed = timeMs - exit;
    const seen = seenAt.get(line) ?? now - mediaElapsed;
    seenAt.set(line, seen);
    return Math.max(mediaElapsed, now - seen);
}

export function exitFade(line: LyricLineModel, timeMs: number, now: number): number {
    const elapsed = exitElapsedMs(line, timeMs, now);
    if (elapsed === null) return 1;
    return 1 - cssEase(clamp01(elapsed / FADE_OUT_MS));
}

export function isExiting(line: LyricLineModel, timeMs: number, now: number): boolean {
    const elapsed = exitElapsedMs(line, timeMs, now);
    return elapsed !== null && elapsed < FADE_OUT_MS + 50;
}

export function lineExitMs(line: LyricLineModel): number {
    return Math.max(line.nextStartMs, line.endMs + LINE_END_PAD_MS);
}

// --- Token swipe & sustained glow timing ---

const SWIPE_LEAD_RATIO = 0.1;
const SWIPE_DURATION_RATIO = 1.6;
const SWIPE_START_FROM = -0.2;
const SWIPE_START_TO = 1.4;
const SWIPE_WIDTH = 0.1;
const FADE_IN_MS = 330;
const SETUP_EARLY_MS = 2000;
const LONG_WORD_MS = 1500;
const GLOW_RATIO = 1.2;
const GLOW_MIN_MS = 1200;
const GLOW_RADIUS_REM = 0.8;

// Progressive depth-of-field blur & dimming around active line(s)
const LINE_BLUR_LEVELS = [0, 0.6, 1.15, 1.7, 2.2, 2.6] as const;
const LINE_ALPHA_LEVELS = [0.42, 0.4, 0.32, 0.25, 0.19, 0.15] as const;
export const ACTIVE_BASE_ALPHA = LINE_ALPHA_LEVELS[0];
export const BACKGROUND_ALPHA_RATIO = 0.78;

export interface LineFocusStyle {
    alpha: number;
    blurPx: number;
    subtitleAlpha: number;
}

export interface TokenHighlight {
    clear: number;
    glowRem: number;
    opacity: number;
    solid: number;
}

export function activeFocusIndices(lines: readonly LyricLineModel[], timeMs: number): number[] {
    if (lines.length === 0) return [];
    const active: number[] = [];
    for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        if (line.startMs <= timeMs && (timeMs < line.nextStartMs || timeMs < line.endMs)) {
            active.push(i);
        }
    }
    if (active.length > 0) return active;
    if (timeMs < lines[0].startMs) return [0];

    for (let i = lines.length - 1; i >= 0; i -= 1) {
        if (lines[i].startMs <= timeMs) return [i];
    }
    return [0];
}

export function isLineAnimating(line: LyricLineModel, timeMs: number, now: number): boolean {
    const exiting = isExiting(line, timeMs, now);
    if (timeMs >= lineExitMs(line)) return exiting;
    if (!isLineSelected(line, timeMs)) return false;
    if (line.instrumental) return true;
    return line.tokens.some(
        (token) =>
            !token.space &&
            timeMs >= token.startMs - 50 &&
            timeMs <= token.startMs + tokenSettleMs(token) + 50,
    );
}

export function isLineSelected(line: LyricLineModel, timeMs: number): boolean {
    return timeMs + SETUP_EARLY_MS >= line.startMs && timeMs < lineExitMs(line);
}

export function lineFocusDistance(index: number, activeIndices: readonly number[]): number {
    if (activeIndices.length === 0) return 0;
    let minDistance = Number.POSITIVE_INFINITY;
    for (const active of activeIndices) {
        const dist = Math.abs(index - active);
        if (dist < minDistance) {
            minDistance = dist;
        }
    }
    return Number.isFinite(minDistance) ? minDistance : 0;
}

export function lineFocusStyle(distance: null | number, fontSize: number): LineFocusStyle {
    if (distance === null) {
        return {
            alpha: ACTIVE_BASE_ALPHA,
            blurPx: 0,
            subtitleAlpha: 0.6,
        };
    }

    const level = Math.min(LINE_BLUR_LEVELS.length - 1, Math.max(0, Math.round(distance)));
    const scale = Math.max(0.6, Math.min(1.4, fontSize / DEFAULT_FONT_SIZE));
    const alpha = LINE_ALPHA_LEVELS[level];

    return {
        alpha,
        blurPx: LINE_BLUR_LEVELS[level] * scale,
        subtitleAlpha: level === 0 ? 0.65 : Math.min(0.45, alpha * 1.1),
    };
}

export function tokenHighlight(
    token: LyricToken,
    line: LyricLineModel,
    timeMs: number,
    now: number,
): null | TokenHighlight {
    const exit = lineExitMs(line);
    if (timeMs < token.startMs || token.startMs > exit) return null;
    const elapsed = timeMs - token.startMs;

    if (timeMs >= exit) {
        const opacity = exitFade(line, timeMs, now);
        if (opacity <= 0) return null;
        return {
            clear: SWIPE_START_TO,
            glowRem: 0,
            opacity,
            solid: SWIPE_START_TO,
        };
    }

    if (token.durationMs <= 0) {
        return {
            clear: SWIPE_START_TO,
            glowRem: 0,
            opacity: cssEase(clamp01(elapsed / FADE_IN_MS)),
            solid: SWIPE_START_TO,
        };
    }

    const solid = sweepAt(token, elapsed);
    return {
        clear: solid + SWIPE_WIDTH,
        glowRem: glowAt(token, elapsed),
        opacity: 1,
        solid,
    };
}

function glowAt(token: LyricToken, elapsedMs: number): number {
    if (token.durationMs <= LONG_WORD_MS) return 0;
    const glowMs = Math.max(token.durationMs * GLOW_RATIO, GLOW_MIN_MS);
    if (elapsedMs >= glowMs) return 0;
    return GLOW_RADIUS_REM * (1 - cssEase(elapsedMs / glowMs));
}

function sweepAt(token: LyricToken, elapsedMs: number): number {
    const swipeMs = token.durationMs * SWIPE_DURATION_RATIO;
    const swipeTime = Math.min(elapsedMs + token.durationMs * SWIPE_LEAD_RATIO, swipeMs);
    return SWIPE_START_FROM + ((SWIPE_START_TO - SWIPE_START_FROM) * swipeTime) / swipeMs;
}

function tokenSettleMs(token: LyricToken): number {
    if (token.durationMs <= 0) return FADE_IN_MS;
    const sweep = token.durationMs * SWIPE_DURATION_RATIO;
    if (token.durationMs <= LONG_WORD_MS) return sweep;
    return Math.max(sweep, token.durationMs * GLOW_RATIO, GLOW_MIN_MS);
}

// --- Instrumental note oscillation ---

const FILL_FADE_MS = 150;
const FILL_FROM = 0.78;
const FILL_TO = -0.04;
const REST_SHIFT = 0;
const WAVE_FROM = 1.2;
const WAVE_TO = 0.0001;

export interface InstrumentalState {
    height: number;
    opacity: number;
    phaseMs: number;
    shift: number;
}

export function instrumentalState(
    line: LyricLineModel,
    timeMs: number,
    now: number,
): InstrumentalState | null {
    const elapsed = timeMs - line.startMs;
    const durationMs = Math.max(line.durationMs, 1);

    if (timeMs >= lineExitMs(line)) {
        const opacity = exitFade(line, timeMs, now);
        if (opacity <= 0) return null;
        return { height: WAVE_FROM, opacity, phaseMs: 0, shift: REST_SHIFT };
    }

    if (!isLineSelected(line, timeMs)) return null;

    const progress = clamp01(elapsed / durationMs);
    return {
        height: WAVE_FROM + (WAVE_TO - WAVE_FROM) * waveFlattenEasing(progress),
        opacity: elapsed < 0 ? 1 : cssEase(clamp01(elapsed / FILL_FADE_MS)),
        phaseMs: elapsed,
        shift: FILL_FROM + (FILL_TO - FILL_FROM) * progress,
    };
}
