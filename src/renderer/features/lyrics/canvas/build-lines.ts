import type {
    LyricAgent,
    SyncedCueLine,
    SynchronizedLyricLine,
    SynchronizedLyrics,
} from '/@/shared/types/domain-types';

import type { SyncedRomajiLyrics } from '../hooks/use-furigana-lyrics';
import type { LineAlign, LyricLineModel, LyricPart, LyricsModel, LyricToken } from './types';

import { cleanLyricsString, findOverlayLineByTime, normalizeLyrics } from '../api/lyrics-utils';

const RICHSYNC_SHIFT_MS = 150;
const LINE_SYNC_SHIFT_MS = 115;
const LINE_SYNCED_DELAY_MS = 50;
const INSTRUMENTAL_GAP_MIN_MS = 2000;
const DEFAULT_TAIL_LINE_DURATION_MS = 5000;

const SPACE_RE = /^\s+$/u;
const RTL_RE =
    /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}\p{Script=Mandaic}\p{Script=Hanifi_Rohingya}\p{Script=Samaritan}\p{Script=Yezidi}\p{Script=Mende_Kikakui}\p{Script=Old_Hungarian}]/u;
const LTR_RE =
    /[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{Script=Armenian}\p{Script=Georgian}\p{Script=Tamil}\p{Script=Devanagari}\p{Script=Malayalam}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Oriya}\p{Script=Sinhala}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}\p{Script=Ethiopic}\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}]/u;

export interface FeishinCanvasLyricsInput {
    agents?: LyricAgent[];
    alignment?: 'center' | 'left' | 'right';
    disableAgentAlignment?: boolean;
    disableBackground?: boolean;
    extraOverlayLyrics?: SynchronizedLyrics[];
    isRealWordSynced: boolean;
    lyrics: (RuntimeLyricLine | SynchronizedLyricLine)[];
    pronunciationLyrics?: null | SynchronizedLyrics;
    romajiLyrics?: null | SynchronizedLyrics;
    syncedRomajiLyrics?: null | SyncedRomajiLyrics;
    translatedLyrics?: null | string;
    translationLyrics?: null | SynchronizedLyrics;
}

export type LineItem = LyricToken | WordGroup;

export type RuntimeLyricLine = SynchronizedLyricLine & {
    agent?: string;
    background?: boolean;
    cueLines?: RuntimeCueLine[];
    endMs?: number;
    isBackground?: boolean;
    isGap?: boolean;
};

export interface WordGroup {
    background: boolean;
    tokens: LyricToken[];
}

type RuntimeCueLine = SyncedCueLine & { isBg?: boolean };

export function buildFeishinLines(input: FeishinCanvasLyricsInput): LyricsModel {
    const normalized = normalizeLyrics(input.lyrics) as RuntimeLyricLine[];
    const defaultAlign = settingAlignToLineAlign(input.alignment);
    const resolveLineAlign = (agentId: string | undefined): LineAlign =>
        input.disableAgentAlignment ? defaultAlign : alignForLine(agentId, defaultAlign);
    const translatedSplit = input.translatedLyrics ? input.translatedLyrics.split('\n') : null;
    const bgAgentIds = new Set(
        (input.agents ?? []).filter((a) => a.role === 'bg').map((a) => a.id),
    );

    let anyTimedParts = false;
    const models: LyricLineModel[] = [];

    for (let index = 0; index < normalized.length; index += 1) {
        const line = normalized[index];
        const nextLine = normalized[index + 1];
        const nextStartMs = nextLine ? nextLine.startMs : Number.POSITIVE_INFINITY;
        const cleanedText = stripHtmlTags(line.text ?? '');
        const trimmed = cleanedText.trim();
        const lineAgentId = line.cueLines?.[0]?.agentId ?? line.agent;

        const isGapCandidate = Boolean(line.isGap) || trimmed.length === 0;
        if (isGapCandidate) {
            const gapMs = Number.isFinite(nextStartMs)
                ? Math.max(0, nextStartMs - line.startMs)
                : typeof line.endMs === 'number' && line.endMs > line.startMs
                  ? line.endMs - line.startMs
                  : 0;

            // Drop trailing empty EOF markers or micro-blanks without explicit isGap flag
            if (!line.isGap && gapMs < INSTRUMENTAL_GAP_MIN_MS) {
                continue;
            }

            models.push({
                align: resolveLineAlign(lineAgentId),
                durationMs: gapMs,
                endMs: line.startMs + gapMs,
                instrumental: true,
                nextStartMs,
                rtl: false,
                startMs: line.startMs,
                subtitle: null,
                tokens: [],
            });
            continue;
        }

        const { hasTimed, parts, rawText } = partsFromCueLines(
            line,
            trimmed,
            input.isRealWordSynced,
            bgAgentIds,
            Boolean(input.disableBackground),
        );
        if (hasTimed) {
            anyTimedParts = true;
        }

        const endMs = resolveEndMs(line, nextStartMs, input.isRealWordSynced);
        const tokens = tokenize(parts);
        const subtitle = buildSubtitle(input, rawText, line.startMs, index, translatedSplit);

        models.push({
            align: resolveLineAlign(lineAgentId),
            durationMs: Math.max(0, endMs - line.startMs),
            endMs,
            instrumental: false,
            nextStartMs,
            rtl: isRtl(rawText),
            startMs: line.startMs,
            subtitle,
            tokens,
        });
    }

    // Recompute nextStartMs accurately after any skipped trailing empty markers
    for (let i = 0; i < models.length; i += 1) {
        models[i].nextStartMs = models[i + 1]?.startMs ?? Number.POSITIVE_INFINITY;
    }

    const timed = models.some((l) => l.startMs !== 0 || l.durationMs !== 0);

    return {
        lines: models,
        shiftMs: anyTimedParts ? RICHSYNC_SHIFT_MS : LINE_SYNC_SHIFT_MS,
        timed,
    };
}

export function groupTokens(tokens: LyricToken[]): LineItem[] {
    const items: LineItem[] = [];
    let current: null | WordGroup = null;

    for (const token of tokens) {
        if (token.space) {
            current = null;
            items.push(token);
            continue;
        }
        if (!current || current.background !== token.background) {
            current = { background: token.background, tokens: [] };
            items.push(current);
        }
        current.tokens.push(token);
    }

    return items;
}

export function isGroup(item: LineItem): item is WordGroup {
    return 'tokens' in item;
}

export function lineSyncedParts(text: string, startMs: number, isBackground = false): LyricPart[] {
    let wordIndex = 0;
    return (text.match(/\s+|\S+/gu) ?? []).map((chunk): LyricPart => {
        const part: LyricPart = {
            durationMs: 0,
            isBackground,
            startTimeMs: startMs + wordIndex * LINE_SYNCED_DELAY_MS,
            words: chunk,
        };
        if (!SPACE_RE.test(chunk)) {
            wordIndex += 1;
        }
        return part;
    });
}

export function stripHtmlTags(text: string): string {
    if (!text) return '';
    return cleanLyricsString(
        text
            .replace(/<rp>.*?<\/rp>/gi, '')
            .replace(/<rt>.*?<\/rt>/gi, '')
            .replace(/<[^>]+>/g, ''),
    );
}

export function tokenize(parts: LyricPart[]): LyricToken[] {
    return parts.flatMap(splitPart);
}

function alignForLine(agentId: string | undefined, defaultAlign: LineAlign): LineAlign {
    if (agentId === 'v2' || agentId === 'v3') return 'end';
    if (agentId === 'v1000') return 'center';
    return defaultAlign;
}

function buildSubtitle(
    input: FeishinCanvasLyricsInput,
    mainText: string,
    startMs: number,
    lineIndex: number,
    translatedSplit: null | string[],
): null | string {
    const pieces: string[] = [];

    const syncedRomajiCues =
        input.syncedRomajiLyrics != null ? input.syncedRomajiLyrics[lineIndex] : undefined;
    const syncedRomaji = syncedRomajiCues
        ?.map((cue) => cue?.value)
        .filter(Boolean)
        .join(' ');
    const lineRomaji =
        input.syncedRomajiLyrics == null && input.romajiLyrics?.[lineIndex]
            ? input.romajiLyrics[lineIndex].text
            : undefined;

    const pronunciation = input.pronunciationLyrics
        ? findOverlayLineByTime(input.pronunciationLyrics, startMs, lineIndex)
        : (syncedRomaji ?? lineRomaji);

    const cleanPronunciation = pronunciation ? stripHtmlTags(pronunciation).trim() : '';
    if (cleanPronunciation && cleanPronunciation !== mainText.trim()) {
        pieces.push(cleanPronunciation);
    }

    const translation = input.translationLyrics
        ? findOverlayLineByTime(input.translationLyrics, startMs, lineIndex)
        : translatedSplit?.[lineIndex];

    const cleanTranslation = translation ? stripHtmlTags(translation).trim() : '';
    if (cleanTranslation && cleanTranslation !== mainText.trim()) {
        pieces.push(cleanTranslation);
    }

    if (input.extraOverlayLyrics?.length) {
        for (const overlay of input.extraOverlayLyrics) {
            const extra = findOverlayLineByTime(overlay, startMs, lineIndex);
            const cleanExtra = extra ? stripHtmlTags(extra).trim() : '';
            if (cleanExtra && !pieces.includes(cleanExtra) && cleanExtra !== mainText.trim()) {
                pieces.push(cleanExtra);
            }
        }
    }

    return pieces.length > 0 ? pieces.join(' · ') : null;
}

function isRtl(text: string): boolean {
    for (const char of text) {
        if (RTL_RE.test(char)) return true;
        if (LTR_RE.test(char)) return false;
    }
    return false;
}

function partsFromCueLines(
    line: RuntimeLyricLine,
    fallbackText: string,
    isRealWordSynced: boolean,
    bgAgentIds: Set<string>,
    disableBackground = false,
): { hasTimed: boolean; parts: LyricPart[]; rawText: string } {
    const lineBg = !disableBackground && Boolean(line.background || line.isBackground);
    if (!isRealWordSynced || !line.cueLines?.length) {
        return {
            hasTimed: false,
            parts: lineSyncedParts(fallbackText, line.startMs, lineBg),
            rawText: fallbackText,
        };
    }

    const parts: LyricPart[] = [];
    let hasTimed = false;

    for (const cueLine of line.cueLines) {
        const isBg =
            !disableBackground &&
            Boolean(cueLine.isBg || lineBg || (cueLine.agentId && bgAgentIds.has(cueLine.agentId)));
        if (cueLine.words.length > 0) {
            const rawCueValue = cueLine.value || fallbackText;
            let searchOffset = 0;

            for (let wIdx = 0; wIdx < cueLine.words.length; wIdx += 1) {
                const word = cueLine.words[wIdx];
                let wordText = stripHtmlTags(word.text ?? '');
                if (!wordText) continue;
                const durationMs = Math.max(0, word.endMs - word.startMs);
                if (durationMs > 0) {
                    hasTimed = true;
                }
                const nextWord = cueLine.words[wIdx + 1];
                const trimmedWord = wordText.trim();
                const matchAt =
                    rawCueValue && trimmedWord
                        ? rawCueValue.indexOf(trimmedWord, searchOffset)
                        : -1;
                if (matchAt >= 0) {
                    searchOffset = matchAt + trimmedWord.length;
                }
                if (nextWord && !/\s$/.test(wordText) && !/^\s/.test(nextWord.text ?? '')) {
                    if (
                        matchAt >= 0 &&
                        searchOffset < rawCueValue.length &&
                        /\s/.test(rawCueValue[searchOffset])
                    ) {
                        wordText += ' ';
                        searchOffset += 1;
                    }
                }
                parts.push({
                    durationMs,
                    isBackground: isBg,
                    startTimeMs: word.startMs,
                    words: wordText,
                });
            }
        } else if (cueLine.value) {
            const cleaned = stripHtmlTags(cueLine.value);
            if (cleaned) {
                parts.push(...lineSyncedParts(cleaned, cueLine.startMs || line.startMs, isBg));
            }
        }
    }

    if (parts.length === 0 && fallbackText) {
        return {
            hasTimed: false,
            parts: lineSyncedParts(fallbackText, line.startMs, lineBg),
            rawText: fallbackText,
        };
    }

    const rawText = parts.map((p) => p.words).join('') || fallbackText;
    return { hasTimed, parts, rawText };
}

function resolveEndMs(
    line: RuntimeLyricLine,
    nextStartMs: number,
    isRealWordSynced: boolean,
): number {
    let endMs = typeof line.endMs === 'number' && line.endMs > line.startMs ? line.endMs : 0;

    if (isRealWordSynced && line.cueLines?.length) {
        for (const cueLine of line.cueLines) {
            if (cueLine.endMs > endMs) {
                endMs = cueLine.endMs;
            }
            for (const word of cueLine.words) {
                if (word.endMs > endMs) {
                    endMs = word.endMs;
                }
            }
        }
    }

    if (endMs > line.startMs) {
        return endMs;
    }

    if (Number.isFinite(nextStartMs) && nextStartMs > line.startMs) {
        return nextStartMs;
    }

    return line.startMs + DEFAULT_TAIL_LINE_DURATION_MS;
}

function settingAlignToLineAlign(alignment?: 'center' | 'left' | 'right'): LineAlign {
    if (alignment === 'center') return 'center';
    if (alignment === 'right') return 'end';
    return 'start';
}

function splitPart(part: LyricPart): LyricToken[] {
    const chunks = part.words.match(/\s+|\S+/gu) ?? [];
    const letters = Math.max(
        1,
        chunks.filter((chunk) => !SPACE_RE.test(chunk)).reduce((total, c) => total + c.length, 0),
    );
    let cursor = 0;

    return chunks.map((chunk): LyricToken => {
        const background = part.isBackground === true;
        if (SPACE_RE.test(chunk)) {
            return {
                background,
                durationMs: 0,
                space: true,
                startMs: 0,
                text: chunk,
            };
        }
        const at = (offset: number) =>
            part.startTimeMs + Math.round((part.durationMs * offset) / letters);
        const startMs = at(cursor);
        cursor += chunk.length;
        return {
            background,
            durationMs: Math.max(0, at(cursor) - startMs),
            space: false,
            startMs,
            text: chunk,
        };
    });
}
