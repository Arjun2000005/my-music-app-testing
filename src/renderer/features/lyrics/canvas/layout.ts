import type {
    LineAlign,
    LineLayout,
    LyricLineModel,
    LyricsTypography,
    LyricToken,
    PlacedText,
    PlacedToken,
} from './types';

import { groupTokens, isGroup } from './build-lines';
import {
    backgroundFont,
    mainFont,
    SUBTITLE_GAP,
    SUBTITLE_SCALE,
    subtitleFont,
} from './math-and-timing';

export interface BlockFrame {
    left: number;
    width: number;
}

export interface LayoutFrame extends BlockFrame {
    top: number;
}

// --- Line wrapping & alignment ---

export interface PlacedRun {
    index: number;
    row: number;
    x: number;
}

export interface Run {
    breakAfter: boolean;
    inkWidth: number;
    width: number;
}

export interface TextMeasure {
    ascent: (font: string) => number;
    descent: (font: string) => number;
    inkWidth?: (font: string, text: string) => number;
    width: (font: string, text: string) => number;
}

interface BlockRun extends Run {
    tokens: LyricToken[];
}

const MIN_ROW_FIT_SCALE = 0.56;
const EXTREME_OVERFLOW_RATIO = 1.48;
const UNSPACED_WRAP_RE =
    /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const VIRAMA_OR_JOINER_RE =
    /[\u094D\u09CD\u0A4D\u0ACD\u0B4D\u0BCD\u0C4D\u0CCD\u0D4D\u0DCA\u1039\u17D2\u200D]$/u;

type IntlSegmenterCtor = new (
    locales?: string | string[],
    options?: { granularity: 'grapheme' | 'word' },
) => {
    segment: (input: string) => Iterable<{ segment: string }>;
};

let cachedGraphemeSegmenter: InstanceType<IntlSegmenterCtor> | null | undefined;
let cachedWordSegmenter: InstanceType<IntlSegmenterCtor> | null | undefined;

const getSegmenterCtor = (): IntlSegmenterCtor | null => {
    const ctor = (Intl as { Segmenter?: IntlSegmenterCtor }).Segmenter;
    return typeof ctor === 'function' ? ctor : null;
};

const getCachedSegmenter = (
    granularity: 'grapheme' | 'word',
): InstanceType<IntlSegmenterCtor> | null => {
    const existing = granularity === 'word' ? cachedWordSegmenter : cachedGraphemeSegmenter;
    if (existing !== undefined) return existing;
    const Segmenter = getSegmenterCtor();
    let created: InstanceType<IntlSegmenterCtor> | null = null;
    if (Segmenter) {
        try {
            created = new Segmenter(undefined, { granularity });
        } catch {
            created = null;
        }
    }
    if (granularity === 'word') cachedWordSegmenter = created;
    else cachedGraphemeSegmenter = created;
    return created;
};

export function alignOffset(align: LineAlign, rowWidth: number, maxWidth: number): number {
    if (align === 'start') return 0;
    if (rowWidth > maxWidth) return (maxWidth - rowWidth) / 2;
    if (align === 'end') return maxWidth - rowWidth;
    return (maxWidth - rowWidth) / 2;
}

export function createTextMeasure(ctx: CanvasRenderingContext2D): TextMeasure {
    const widths = new Map<string, Map<string, number>>();
    const inkWidths = new Map<string, Map<string, number>>();
    const ascents = new Map<string, number>();
    const descents = new Map<string, number>();

    const setFont = (font: string) => {
        // Assigning canvas.width resets ctx.font to '10px sans-serif', so set explicitly on misses.
        ctx.font = font;
    };

    const ensureFontMetrics = (font: string) => {
        if (ascents.has(font)) return;
        setFont(font);
        const metrics = ctx.measureText('Hg');
        ascents.set(font, metrics.fontBoundingBoxAscent || metrics.actualBoundingBoxAscent || 14);
        descents.set(font, metrics.fontBoundingBoxDescent || metrics.actualBoundingBoxDescent || 4);
    };

    return {
        ascent: (font) => {
            ensureFontMetrics(font);
            return ascents.get(font) ?? 14;
        },
        descent: (font) => {
            ensureFontMetrics(font);
            return descents.get(font) ?? 4;
        },
        inkWidth: (font, text) => {
            let fontCache = inkWidths.get(font);
            if (!fontCache) {
                fontCache = new Map();
                inkWidths.set(font, fontCache);
            }
            const cached = fontCache.get(text);
            if (cached !== undefined) return cached;
            setFont(font);
            const metrics = ctx.measureText(text);
            const right =
                typeof metrics.actualBoundingBoxRight === 'number'
                    ? metrics.actualBoundingBoxRight
                    : metrics.width;
            const left =
                typeof metrics.actualBoundingBoxLeft === 'number'
                    ? Math.max(0, metrics.actualBoundingBoxLeft)
                    : 0;
            const extent = Math.max(metrics.width, right + left);
            fontCache.set(text, extent);
            return extent;
        },
        width: (font, text) => {
            let fontCache = widths.get(font);
            if (!fontCache) {
                fontCache = new Map();
                widths.set(font, fontCache);
            }
            const cached = fontCache.get(text);
            if (cached !== undefined) return cached;
            setFont(font);
            const w = ctx.measureText(text).width;
            fontCache.set(text, w);
            return w;
        },
    };
}

export function layoutLines(
    lines: LyricLineModel[],
    measure: TextMeasure,
    type: LyricsTypography,
    frame: LayoutFrame,
): LineLayout[] {
    let top = frame.top;
    return lines.map((line): LineLayout => {
        const layout: LineLayout = line.instrumental
            ? {
                  height: type.paddingY * 2 + type.size,
                  line,
                  subtitle: [],
                  tokens: [],
                  top,
              }
            : layoutSung(line, measure, type, frame, top);
        top += layout.height;
        return layout;
    });
}

export function rowExtents(runs: Run[], placed: PlacedRun[]): number[] {
    const extents: number[] = [];
    for (const item of placed) {
        const right = item.x + runs[item.index].inkWidth;
        extents[item.row] = Math.max(extents[item.row] ?? 0, right);
    }
    return extents;
}

export function wrapRuns(runs: Run[], maxWidth: number): PlacedRun[] {
    const placed: PlacedRun[] = [];
    let row = 0;
    let x = 0;
    for (const chunk of chunkRuns(runs)) {
        if (x > 0 && x + chunkInk(runs, chunk) > maxWidth) {
            row += 1;
            x = 0;
        }
        for (const index of chunk) {
            const run = runs[index];
            if (run.inkWidth <= 0) {
                // Keep separating spaces out of row starts so wrapped lines never gain a leading indent.
                if (x > 0 && x + run.width <= maxWidth) {
                    placed.push({ index, row, x });
                    x += run.width;
                }
                continue;
            }
            if (x > 0 && x + run.inkWidth > maxWidth) {
                row += 1;
                x = 0;
            }
            placed.push({ index, row, x });
            x += run.width;
        }
    }
    return placed;
}

function appendSplitTokenRuns(
    runs: BlockRun[],
    token: LyricToken,
    font: string,
    measure: TextMeasure,
    maxWidth: number,
    isRtl: boolean,
): void {
    const pieces = segmentOverflowText(token.text, font, measure, maxWidth, isRtl);
    if (pieces.length <= 1) {
        runs.push({
            breakAfter: false,
            inkWidth: measureInkWidth(measure, font, token.text),
            tokens: [token],
            width: measure.width(font, token.text),
        });
        return;
    }

    const totalLen = Math.max(
        1,
        pieces.reduce((sum, piece) => sum + piece.length, 0),
    );
    let charOffset = 0;
    for (let idx = 0; idx < pieces.length; idx += 1) {
        const piece = pieces[idx];
        const ratioStart = charOffset / totalLen;
        charOffset += piece.length;
        const ratioEnd = charOffset / totalLen;
        const subToken: LyricToken = {
            background: token.background,
            durationMs: Math.round(token.durationMs * (ratioEnd - ratioStart)),
            space: false,
            startMs: token.startMs + Math.round(token.durationMs * ratioStart),
            text: piece,
        };
        const width = measure.width(font, piece);
        runs.push({
            breakAfter: idx < pieces.length - 1,
            inkWidth: measureInkWidth(measure, font, piece),
            tokens: [subToken],
            width,
        });
    }
}

function blockRuns(
    tokens: LyricToken[],
    font: string,
    measure: TextMeasure,
    maxWidth: number,
    isRtl: boolean,
): BlockRun[] {
    const runs: BlockRun[] = [];
    let pendingSpace = '';

    for (const item of groupTokens(tokens)) {
        if (!isGroup(item)) {
            pendingSpace += item.text;
            continue;
        }
        if (runs.length > 0 && pendingSpace) {
            const width = measure.width(font, ' ');
            runs.push({ breakAfter: true, inkWidth: 0, tokens: [], width });
        }
        pendingSpace = '';

        const { inkWidth, width } = measureTokensWidth(item.tokens, font, measure);
        if (maxWidth > 0 && inkWidth > maxWidth) {
            const groupText = item.tokens.map((t) => t.text).join('');
            const isUnspaced = UNSPACED_WRAP_RE.test(groupText);
            const shouldSplitExtreme = !isRtl && inkWidth > maxWidth * EXTREME_OVERFLOW_RATIO;

            if (isUnspaced || shouldSplitExtreme) {
                if (item.tokens.length === 1) {
                    appendSplitTokenRuns(runs, item.tokens[0], font, measure, maxWidth, isRtl);
                    continue;
                }
                if (shouldSplitExtreme || isUnspaced) {
                    for (let idx = 0; idx < item.tokens.length; idx += 1) {
                        const subToken = item.tokens[idx];
                        const subInk = measureInkWidth(measure, font, subToken.text);
                        if (subInk > maxWidth && (UNSPACED_WRAP_RE.test(subToken.text) || !isRtl)) {
                            appendSplitTokenRuns(runs, subToken, font, measure, maxWidth, isRtl);
                            if (runs.length > 0 && idx < item.tokens.length - 1) {
                                runs[runs.length - 1].breakAfter = true;
                            }
                        } else {
                            runs.push({
                                breakAfter: idx < item.tokens.length - 1,
                                inkWidth: subInk,
                                tokens: [subToken],
                                width: measure.width(font, subToken.text),
                            });
                        }
                    }
                    continue;
                }
            }
        }

        runs.push({
            breakAfter: false,
            inkWidth,
            tokens: item.tokens,
            width,
        });
    }

    return runs;
}

function buildSubtitleChunks(
    subtitleText: string,
    font: string,
    measure: TextMeasure,
    maxWidth: number,
    isRtl: boolean,
): string[] {
    const rawChunks = subtitleText.match(/\S+\s*/g) ?? [];
    if (maxWidth <= 0) return rawChunks;

    const result: string[] = [];
    for (const chunk of rawChunks) {
        const core = chunk.trimEnd();
        const trailing = chunk.slice(core.length);
        const coreInk = measureInkWidth(measure, font, core);
        const isUnspaced = UNSPACED_WRAP_RE.test(core);
        const shouldSplit =
            coreInk > maxWidth &&
            (isUnspaced || (!isRtl && coreInk > maxWidth * EXTREME_OVERFLOW_RATIO));

        if (!shouldSplit) {
            result.push(chunk);
            continue;
        }

        const pieces = segmentOverflowText(core, font, measure, maxWidth, isRtl);
        if (pieces.length <= 1) {
            result.push(chunk);
            continue;
        }
        pieces.forEach((piece, idx) => {
            result.push(idx === pieces.length - 1 ? piece + trailing : piece);
        });
    }
    return result;
}

function chunkInk(runs: Run[], chunk: number[]): number {
    let width = 0;
    chunk.forEach((index, position) => {
        width += position === chunk.length - 1 ? runs[index].inkWidth : runs[index].width;
    });
    return width;
}

function chunkRuns(runs: Run[]): number[][] {
    const chunks: number[][] = [];
    let current: number[] = [];
    runs.forEach((run, index) => {
        current.push(index);
        if (run.breakAfter) {
            chunks.push(current);
            current = [];
        }
    });
    if (current.length > 0) chunks.push(current);
    return chunks;
}

function computeRowScale(rowWidth: number, maxWidth: number): number {
    if (maxWidth <= 0 || rowWidth <= maxWidth) return 1;
    return Math.max(MIN_ROW_FIT_SCALE, maxWidth / rowWidth);
}

function layoutBlock(
    line: LyricLineModel,
    tokens: LyricToken[],
    font: string,
    measure: TextMeasure,
    frame: BlockFrame,
    baselineAt: (row: number) => number,
): { rows: number; tokens: PlacedToken[] } {
    if (tokens.length === 0) {
        return { rows: 0, tokens: [] };
    }
    const runs = blockRuns(tokens, font, measure, frame.width, line.rtl);
    const placed = wrapRuns(runs, frame.width);
    const extents = rowExtents(runs, placed);
    const align = line.rtl && line.align === 'start' ? 'end' : line.align;
    const result: PlacedToken[] = [];

    for (const item of placed) {
        const run = runs[item.index];
        if (run.tokens.length === 0) continue;
        const rowWidth = extents[item.row] ?? 0;
        const scale = computeRowScale(rowWidth, frame.width);
        const scaledRowWidth = rowWidth * scale;
        const shift = frame.left + alignOffset(align, scaledRowWidth, frame.width);
        let cursor = item.x * scale;

        for (const token of run.tokens) {
            const width = measure.width(font, token.text) * scale;
            const logical = line.rtl ? scaledRowWidth - cursor - width : cursor;
            result.push({
                baseline: baselineAt(item.row),
                ...(scale < 0.999 ? { scale } : {}),
                token,
                width,
                x: shift + logical,
            });
            cursor += width;
        }
    }

    return { rows: extents.length, tokens: result };
}

function layoutSubtitle(
    line: LyricLineModel,
    measure: TextMeasure,
    type: LyricsTypography,
    frame: LayoutFrame,
    top: number,
): { items: PlacedText[]; rows: number } {
    if (!line.subtitle) return { items: [], rows: 0 };

    const font = subtitleFont(type);
    const chunks = buildSubtitleChunks(line.subtitle, font, measure, frame.width, line.rtl);
    const runs: Run[] = chunks.map((chunk) => ({
        breakAfter: true,
        inkWidth: measureInkWidth(measure, font, chunk.trimEnd()),
        width: measure.width(font, chunk),
    }));
    const placed = wrapRuns(runs, frame.width);
    const extents = rowExtents(runs, placed);
    const align = line.rtl && line.align === 'start' ? 'end' : line.align;
    const rowHeight = type.size * SUBTITLE_SCALE * 1.3;

    const items = placed
        .filter((item) => runs[item.index].inkWidth > 0)
        .map((item): PlacedText => {
            const ink = runs[item.index].inkWidth;
            const rowWidth = extents[item.row] ?? 0;
            const scale = computeRowScale(rowWidth, frame.width);
            const scaledRowWidth = rowWidth * scale;
            const logical = line.rtl
                ? scaledRowWidth - item.x * scale - ink * scale
                : item.x * scale;
            return {
                baseline: top + item.row * rowHeight + rowHeight * 0.78,
                ...(scale < 0.999 ? { scale } : {}),
                text: chunks[item.index].trimEnd(),
                x: frame.left + alignOffset(align, scaledRowWidth, frame.width) + logical,
            };
        });

    return { items, rows: extents.length };
}

function layoutSung(
    line: LyricLineModel,
    measure: TextMeasure,
    type: LyricsTypography,
    frame: LayoutFrame,
    top: number,
): LineLayout {
    const font = mainFont(type);
    const ascent = Math.round(measure.ascent(font));
    const descent = Math.round(measure.descent(font));
    const baselineInRow = Math.floor((type.lineHeight - ascent - descent) / 2) + ascent;
    const rowBaseline = (row: number) => type.paddingY + row * type.lineHeight + baselineInRow;

    const main = layoutBlock(
        line,
        line.tokens.filter((token) => token.space || !token.background),
        font,
        measure,
        frame,
        rowBaseline,
    );
    const background = layoutBlock(
        line,
        line.tokens.filter((token) => token.space || token.background),
        backgroundFont(type),
        measure,
        frame,
        (row) => rowBaseline(main.rows + row),
    );

    const rows = main.rows + background.rows;
    const textBottom = type.paddingY + rows * type.lineHeight;
    const subtitle = layoutSubtitle(line, measure, type, frame, textBottom + SUBTITLE_GAP);
    const subtitleHeight =
        subtitle.rows > 0 ? SUBTITLE_GAP + subtitle.rows * type.size * SUBTITLE_SCALE * 1.3 : 0;

    return {
        height: textBottom + subtitleHeight + type.paddingY,
        line,
        subtitle: subtitle.items,
        tokens: [...main.tokens, ...background.tokens],
        top,
    };
}

function measureInkWidth(measure: TextMeasure, font: string, text: string): number {
    return measure.inkWidth ? measure.inkWidth(font, text) : measure.width(font, text);
}

function measureTokensWidth(
    tokens: LyricToken[],
    font: string,
    measure: TextMeasure,
): { inkWidth: number; width: number } {
    if (tokens.length === 0) return { inkWidth: 0, width: 0 };
    let width = 0;
    let inkWidth = 0;
    for (let idx = 0; idx < tokens.length; idx += 1) {
        const text = tokens[idx].text;
        const adv = measure.width(font, text);
        if (idx === tokens.length - 1) {
            inkWidth = width + measureInkWidth(measure, font, text);
        }
        width += adv;
    }
    return { inkWidth, width };
}

function segmentGraphemesSafe(text: string): string[] {
    const segmenter = getCachedSegmenter('grapheme');
    if (segmenter) {
        return Array.from(segmenter.segment(text), (s) => s.segment);
    }
    return Array.from(text);
}

function segmentOrthographicClusters(text: string): string[] {
    const graphemes = segmentGraphemesSafe(text);
    const clusters: string[] = [];
    for (const grapheme of graphemes) {
        const lastIdx = clusters.length - 1;
        // Keep Indic virama conjuncts and ZWJ-ligated clusters together so shaping never breaks mid-conjunct.
        if (lastIdx >= 0 && VIRAMA_OR_JOINER_RE.test(clusters[lastIdx])) {
            clusters[lastIdx] += grapheme;
        } else {
            clusters.push(grapheme);
        }
    }
    return clusters;
}

function segmentOverflowText(
    text: string,
    font: string,
    measure: TextMeasure,
    maxWidth: number,
    isRtl: boolean,
): string[] {
    if (!text) return [];
    if (UNSPACED_WRAP_RE.test(text)) {
        const wordSegmenter = getCachedSegmenter('word');
        let pieces: null | string[] = null;
        if (wordSegmenter) {
            const words = Array.from(wordSegmenter.segment(text), (s) => s.segment);
            if (words.length > 1) {
                pieces = words;
            }
        }
        const initial = pieces ?? segmentGraphemesSafe(text);
        const result: string[] = [];
        for (const seg of initial) {
            if (measureInkWidth(measure, font, seg) > maxWidth && seg.length > 1) {
                result.push(...segmentGraphemesSafe(seg));
            } else {
                result.push(seg);
            }
        }
        return result.length > 1 ? result : [text];
    }

    // Never fracture cursive RTL scripts (Arabic/Urdu/Syriac); row scaling handles overflow cleanly.
    if (isRtl) {
        return [text];
    }

    const clusters = segmentOrthographicClusters(text);
    if (clusters.length <= 2) {
        return [text];
    }

    // Group clusters into comfortable multi-glyph chunks (~35% of maxWidth) so broken rows remain readable.
    const chunkBudget = Math.max(maxWidth * 0.4, measure.width(font, 'M') * 2);
    const grouped: string[] = [];
    let current = '';
    for (const cluster of clusters) {
        const next = current + cluster;
        if (current && measureInkWidth(measure, font, next) > chunkBudget) {
            grouped.push(current);
            current = cluster;
        } else {
            current = next;
        }
    }
    if (current) grouped.push(current);
    return grouped.length > 1 ? grouped : [text];
}
