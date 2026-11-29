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
    width: (font: string, text: string) => number;
}

interface BlockRun extends Run {
    tokens: LyricToken[];
}

export function alignOffset(align: LineAlign, rowWidth: number, maxWidth: number): number {
    if (align === 'start') return 0;
    if (rowWidth > maxWidth) return (maxWidth - rowWidth) / 2;
    if (align === 'end') return maxWidth - rowWidth;
    return (maxWidth - rowWidth) / 2;
}

export function createTextMeasure(ctx: CanvasRenderingContext2D): TextMeasure {
    const widths = new Map<string, Map<string, number>>();
    const ascents = new Map<string, number>();
    const descents = new Map<string, number>();
    let currentFont = '';

    const setFont = (font: string) => {
        if (font === currentFont) return;
        currentFont = font;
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
            if (x > 0 && x + runs[index].inkWidth > maxWidth) {
                row += 1;
                x = 0;
            }
            placed.push({ index, row, x });
            x += runs[index].width;
        }
    }
    return placed;
}

function blockRuns(tokens: LyricToken[], font: string, measure: TextMeasure): BlockRun[] {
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
        const width = item.tokens.reduce((total, t) => total + measure.width(font, t.text), 0);
        runs.push({
            breakAfter: false,
            inkWidth: width,
            tokens: item.tokens,
            width,
        });
    }

    return runs;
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
    const runs = blockRuns(tokens, font, measure);
    const placed = wrapRuns(runs, frame.width);
    const extents = rowExtents(runs, placed);
    const align = line.rtl && line.align === 'start' ? 'end' : line.align;
    const result: PlacedToken[] = [];

    for (const item of placed) {
        const run = runs[item.index];
        const rowWidth = extents[item.row] ?? 0;
        const shift = frame.left + alignOffset(align, rowWidth, frame.width);
        let cursor = item.x;

        for (const token of run.tokens) {
            const width = measure.width(font, token.text);
            const logical = line.rtl ? rowWidth - cursor - width : cursor;
            result.push({
                baseline: baselineAt(item.row),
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
    const chunks = line.subtitle.match(/\S+\s*/g) ?? [];
    const runs: Run[] = chunks.map((chunk) => ({
        breakAfter: true,
        inkWidth: measure.width(font, chunk.trimEnd()),
        width: measure.width(font, chunk),
    }));
    const placed = wrapRuns(runs, frame.width);
    const extents = rowExtents(runs, placed);
    const align = line.rtl && line.align === 'start' ? 'end' : line.align;
    const rowHeight = type.size * SUBTITLE_SCALE * 1.3;

    const items = placed.map((item): PlacedText => {
        const ink = runs[item.index].inkWidth;
        const rowWidth = extents[item.row] ?? 0;
        const logical = line.rtl ? rowWidth - item.x - ink : item.x;
        return {
            baseline: top + item.row * rowHeight + rowHeight * 0.78,
            text: chunks[item.index].trimEnd(),
            x: frame.left + alignOffset(align, rowWidth, frame.width) + logical,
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
