import type { Line, Lyrics, LyricsEntry, LyricsResult, SyncLevel, Word, WordUnit } from '../types';

import {
    buildLyricsModel,
    extractVoiceAndBgFromText,
    lyricsEntriesToInternalLines,
} from './model-utils';

const LRC_TAG_REGEX = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const LRC_LEADING_TAGS_REGEX = /^((?:\[\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?\])+)\s*(.*)$/;
const ENHANCED_WORD_TAG_REGEX = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const WORD_PACK_REGEX = /^<word:(.+)>$/i;
const OFFSET_TAG_REGEX = /^\[offset:\s*([+-]?\d+)\s*\]$/i;
const META_TAG_REGEX = /^\[([a-z]{2,12}):\s*([^\]]*)\]$/i;
const QRC_LINE_REGEX = /^\[(\d+),(\d+)\](.*)$/;
const QRC_WORD_REGEX = /([\s\S]*?)\((\d+),(\d+)(?:,\d+)?\)/g;
const YRC_WORD_REGEX = /\((\d+),(\d+),\d+\)([^(]*)/g;

/**
 * Extract QRC LyricContent XML attribute or return raw input when plain QRC/YRC text.
 */
export function extractQrcLyricContent(raw: string): string {
    const attrMatch = raw.match(/LyricContent="([\s\S]*?)"(?=\s*(?:\/?>|\w+=))/i);
    if (attrMatch) {
        return decodeXmlEntities(attrMatch[1]);
    }
    return raw;
}

export function findCurrentLineIndex(lines: LyricsEntry[], positionMs: number): number {
    if (!lines.length) return -1;
    let lo = 0;
    let hi = lines.length - 1;
    let ans = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (lines[mid].timeMs <= positionMs) {
            ans = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }
    return ans;
}

export function formatEnhancedTagMs(ms: number): string {
    const safeMs = Math.max(0, Math.round(ms));
    const totalSeconds = Math.floor(safeMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const centiseconds = Math.floor((safeMs % 1000) / 10);
    return `<${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}>`;
}

export function formatTimeMs(ms: number): string {
    const safeMs = Math.max(0, Math.round(ms));
    const totalSeconds = Math.floor(safeMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    const centiseconds = Math.floor((safeMs % 1000) / 10);
    return `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}]`;
}

export function hasSyncedLyrics(lines: LyricsEntry[]): boolean {
    if (!lines || lines.length === 0) return false;
    return lines.some((l) => l.timeMs > 0);
}

export function linesToLrc(lines: LyricsEntry[]): string {
    const out: string[] = [];
    for (const line of lines) {
        if (line.isGap) continue;
        const stamp = formatTimeMs(line.timeMs);
        if (line.words?.length) {
            const enhancedBody = line.words
                .map((w) => `${formatEnhancedTagMs(Math.round(w.start * 1000))}${w.text}`)
                .join('');
            out.push(`${stamp}${enhancedBody}`);
        } else {
            out.push(`${stamp}${line.text}`);
        }
    }
    return out.join('\n');
}

export function parseAnyLrc(input: string): LyricsResult {
    if (!input || !input.trim()) {
        return { isEnhanced: false, lines: [] };
    }

    const hasEnhanced = ENHANCED_WORD_TAG_REGEX.test(input) || WORD_PACK_REGEX.test(input);
    ENHANCED_WORD_TAG_REGEX.lastIndex = 0;

    if (hasEnhanced) {
        const lines = parseEnhancedLrc(input);
        const anyWords = lines.some((l) => (l.words?.length ?? 0) > 0);
        return {
            isEnhanced: anyWords,
            lines,
            raw: input,
            type: anyWords ? 'word' : hasSyncedLyrics(lines) ? 'line' : 'plain',
        };
    }

    const lines = parseStandardLrc(input);
    if (lines.length > 0) {
        return {
            isEnhanced: false,
            lines,
            raw: input,
            type: hasSyncedLyrics(lines) ? 'line' : 'plain',
        };
    }

    // Fallback plain-text lines
    const plainLines: LyricsEntry[] = input
        .replace(/\r\n?/g, '\n')
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => Boolean(line) && !META_TAG_REGEX.test(line))
        .map((text) => ({ text, timeMs: 0 }));

    return {
        isEnhanced: false,
        lines: plainLines,
        raw: input,
        type: 'plain',
    };
}

export function parseEnhancedLrc(lrc: string): LyricsEntry[] {
    if (!lrc || typeof lrc !== 'string') return [];

    let offsetMs = 0;
    const rawLines = lrc.replace(/\r\n?/g, '\n').split('\n');
    const entries: LyricsEntry[] = [];

    for (let idx = 0; idx < rawLines.length; idx++) {
        const trimmed = rawLines[idx].trim();
        if (!trimmed) continue;

        const offsetMatch = trimmed.match(OFFSET_TAG_REGEX);
        if (offsetMatch) {
            offsetMs = Number(offsetMatch[1]) || 0;
            continue;
        }

        if (WORD_PACK_REGEX.test(trimmed)) {
            const prev = entries[entries.length - 1];
            if (prev && !prev.words?.length) {
                const packed = parsePackedWordsLine(trimmed);
                if (packed.length) prev.words = packed;
            }
            continue;
        }

        const leading = trimmed.match(LRC_LEADING_TAGS_REGEX);
        if (!leading) {
            // Handle enhanced word-timing line placed immediately after a standard [mm:ss.xx] line
            ENHANCED_WORD_TAG_REGEX.lastIndex = 0;
            if (ENHANCED_WORD_TAG_REGEX.test(trimmed)) {
                const prev = entries[entries.length - 1];
                if (prev && !prev.words?.length) {
                    const { cleanText, words } = parseEnhancedLineWords(trimmed);
                    if (words.length) {
                        prev.words = words;
                        if (cleanText && !prev.text) prev.text = cleanText;
                    }
                }
            }
            continue;
        }

        const tagsStr = leading[1];
        const bodyRaw = leading[2];
        const { isBackground, text: bodyNoDirectives } = stripBgDirectives(bodyRaw);

        const timestamps: number[] = [];
        LRC_TAG_REGEX.lastIndex = 0;
        let tm: null | RegExpExecArray;
        while ((tm = LRC_TAG_REGEX.exec(tagsStr)) !== null) {
            timestamps.push(Math.max(0, timestampToMs(tm[1], tm[2], tm[3]) - offsetMs));
        }
        if (!timestamps.length) continue;

        const { cleanText, words } = parseEnhancedLineWords(bodyNoDirectives);
        for (const timeMs of timestamps) {
            const lineDeltaSec = (timeMs - (timestamps[0] ?? timeMs)) / 1000;
            const shiftedWords = words.map((w) => ({
                ...w,
                end: Math.max(0, w.end + lineDeltaSec),
                start: Math.max(0, w.start + lineDeltaSec),
            }));
            const text = cleanText || bodyNoDirectives.trim();
            if (!text) continue;
            entries.push({
                isBackground: isBackground || undefined,
                text,
                timeMs,
                words: shiftedWords.length ? shiftedWords : undefined,
            });
        }
    }

    return entries.sort((a, b) => a.timeMs - b.timeMs);
}

export function parseFractionMs(frac: string | undefined): number {
    if (!frac) return 0;
    if (frac.length === 1) return Number(frac) * 100;
    if (frac.length === 2) return Number(frac) * 10;
    return Number(frac.slice(0, 3));
}

/**
 * Parse QQ QRC ([startMs,durMs]word(wordStartMs,wordDurMs)) and NetEase YRC
 * ([startMs,durMs](wordStartMs,wordDurMs,0)word) karaoke formats into internal Lyrics.
 */
export function parseKaraokeLrcToLyrics(raw: string, provider: string): Lyrics | null {
    const content = extractQrcLyricContent(raw);
    const rawLines = content.replace(/\r\n?/g, '\n').split('\n');
    const lines: Line[] = [];

    for (const rawLine of rawLines) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;

        const m = trimmed.match(QRC_LINE_REGEX);
        if (!m) continue;

        const startMs = Number(m[1]);
        const durMs = Number(m[2]);
        const endMs = startMs + Math.max(0, durMs);
        const body = m[3];

        const words: Word[] = [];
        let lineText = '';

        // Detect YRC format: (startMs,durMs,0)word vs QRC: word(startMs,durMs)
        if (/^\(\d+,\d+,\d+\)/.test(body)) {
            YRC_WORD_REGEX.lastIndex = 0;
            let wm: null | RegExpExecArray;
            while ((wm = YRC_WORD_REGEX.exec(body)) !== null) {
                const wStart = Number(wm[1]);
                const wDur = Number(wm[2]);
                const wText = wm[3];
                if (!wText) continue;
                words.push({
                    endMs: wStart + Math.max(0, wDur),
                    startMs: wStart,
                    text: wText,
                });
                lineText += wText;
            }
        } else {
            QRC_WORD_REGEX.lastIndex = 0;
            let wm: null | RegExpExecArray;
            while ((wm = QRC_WORD_REGEX.exec(body)) !== null) {
                const wText = wm[1];
                const wStart = Number(wm[2]);
                const wDur = Number(wm[3]);
                if (!wText) continue;
                words.push({
                    endMs: wStart + Math.max(0, wDur),
                    startMs: wStart,
                    text: wText,
                });
                lineText += wText;
            }
        }

        const voiceInfo = extractVoiceAndBgFromText(lineText || body);
        if (!voiceInfo.text) continue;

        lines.push({
            agent: voiceInfo.agent,
            bgText: voiceInfo.bgText,
            endMs,
            startMs,
            text: voiceInfo.text,
            words: words.length ? words : undefined,
        });
    }

    if (!lines.length) return null;

    const hasWords = lines.some((l) => (l.words?.length ?? 0) > 0);
    return buildLyricsModel({
        lines,
        provider,
        syncLevelHint: hasWords ? 'word' : 'line',
    });
}

/**
 * Full pipeline parser for LRC / Enhanced LRC / Plain Text -> normalized internal Lyrics model.
 */
export function parseLrcToLyrics(
    raw: string,
    opts: {
        attribution?: string;
        isInstrumental?: boolean;
        language?: string;
        provider: string;
        romanizationLrc?: string;
        syncLevelHint?: SyncLevel;
        translationLrc?: string;
    },
): Lyrics {
    if (opts.isInstrumental) {
        return buildLyricsModel({
            attribution: opts.attribution,
            isInstrumental: true,
            language: opts.language,
            lines: [],
            provider: opts.provider,
        });
    }

    // Check QRC / YRC karaoke format first
    if (QRC_LINE_REGEX.test(raw) || /<QrcInfos>/i.test(raw)) {
        const karaoke = parseKaraokeLrcToLyrics(raw, opts.provider);
        if (karaoke && karaoke.lines.length > 0) {
            if (opts.translationLrc)
                attachTrackAuxLines(karaoke.lines, opts.translationLrc, 'translation');
            if (opts.romanizationLrc)
                attachTrackAuxLines(karaoke.lines, opts.romanizationLrc, 'romanization');
            karaoke.attribution = opts.attribution;
            karaoke.language = opts.language;
            return karaoke;
        }
    }

    const result = parseAnyLrc(raw);
    const lines = lyricsEntriesToInternalLines(result.lines).map((line) => {
        const extracted = extractVoiceAndBgFromText(line.text);
        return {
            ...line,
            agent: line.agent || extracted.agent,
            bgText: line.bgText || extracted.bgText,
            text: extracted.text,
        };
    });

    // Handle LRC files that interleave untimestamped translation lines directly beneath timed lines
    if (result.type === 'line' && !opts.translationLrc) {
        const rawLines = raw.replace(/\r\n?/g, '\n').split('\n');
        let lastTimedMs: null | number = null;
        const inlineTranslations = new Map<number, string>();
        for (const rLine of rawLines) {
            const t = rLine.trim();
            if (!t) continue;
            if (LRC_LEADING_TAGS_REGEX.test(t)) {
                LRC_TAG_REGEX.lastIndex = 0;
                const tm = LRC_TAG_REGEX.exec(t);
                lastTimedMs = tm ? timestampToMs(tm[1], tm[2], tm[3]) : null;
            } else if (
                lastTimedMs !== null &&
                !META_TAG_REGEX.test(t) &&
                !WORD_PACK_REGEX.test(t)
            ) {
                inlineTranslations.set(lastTimedMs, t);
                lastTimedMs = null;
            }
        }
        if (inlineTranslations.size >= Math.max(2, lines.length * 0.4)) {
            for (const line of lines) {
                const tr = inlineTranslations.get(line.startMs);
                if (tr) line.translation = tr;
            }
        }
    }

    const syncHint: SyncLevel =
        opts.syncLevelHint ??
        (result.type === 'word' ? 'word' : result.type === 'line' ? 'line' : 'plain');

    const model = buildLyricsModel({
        attribution: opts.attribution,
        isInstrumental: false,
        language: opts.language,
        lines,
        plainText: syncHint === 'plain' ? raw : undefined,
        provider: opts.provider,
        syncLevelHint: syncHint,
    });

    if (opts.translationLrc) {
        attachTrackAuxLines(model.lines, opts.translationLrc, 'translation');
    }
    if (opts.romanizationLrc) {
        attachTrackAuxLines(model.lines, opts.romanizationLrc, 'romanization');
    }

    return model;
}

export function parseStandardLrc(lrc: string): LyricsEntry[] {
    if (!lrc || typeof lrc !== 'string') return [];

    let offsetMs = 0;
    const rawLines = lrc.replace(/\r\n?/g, '\n').split('\n');
    const entries: LyricsEntry[] = [];

    for (const rawLine of rawLines) {
        const trimmed = rawLine.trim();
        if (!trimmed) continue;

        const offsetMatch = trimmed.match(OFFSET_TAG_REGEX);
        if (offsetMatch) {
            offsetMs = Number(offsetMatch[1]) || 0;
            continue;
        }

        const leading = trimmed.match(LRC_LEADING_TAGS_REGEX);
        if (!leading) {
            if (META_TAG_REGEX.test(trimmed)) continue;
            continue;
        }

        const tagsStr = leading[1];
        let text = leading[2].replace(ENHANCED_WORD_TAG_REGEX, '').trim();
        const { isBackground, text: cleanText } = stripBgDirectives(text);
        text = cleanText;

        LRC_TAG_REGEX.lastIndex = 0;
        let tagMatch: null | RegExpExecArray;
        while ((tagMatch = LRC_TAG_REGEX.exec(tagsStr)) !== null) {
            const rawMs = timestampToMs(tagMatch[1], tagMatch[2], tagMatch[3]);
            const adjustedMs = Math.max(0, rawMs - offsetMs);
            if (!text) continue;
            entries.push({
                isBackground: isBackground || undefined,
                text,
                timeMs: adjustedMs,
            });
        }
    }

    return entries.sort((a, b) => a.timeMs - b.timeMs);
}

export function timestampToMs(minStr: string, secStr: string, fracStr?: string): number {
    const minutes = Number(minStr);
    const seconds = Number(secStr);
    const ms = parseFractionMs(fracStr);
    return Math.max(0, minutes * 60_000 + seconds * 1000 + ms);
}

function attachTrackAuxLines(
    lines: Line[],
    auxRaw: string | undefined,
    target: 'romanization' | 'translation',
): void {
    if (!auxRaw || !lines.length) return;
    const parsedAux = parseStandardLrc(auxRaw);
    if (!parsedAux.length) return;

    const byTime = new Map<number, string>();
    for (const a of parsedAux) {
        if (!a.text.trim()) continue;
        byTime.set(a.timeMs, a.text.trim());
    }

    for (const line of lines) {
        if (line.isGap) continue;
        const exact = byTime.get(line.startMs);
        if (exact) {
            line[target] = exact;
            continue;
        }
        // Fallback nearest timestamp within 250ms
        let bestDelta = 251;
        let bestText: string | undefined;
        for (const [ts, txt] of byTime.entries()) {
            const delta = Math.abs(ts - line.startMs);
            if (delta < bestDelta) {
                bestDelta = delta;
                bestText = txt;
            }
        }
        if (bestText) line[target] = bestText;
    }
}

function decodeXmlEntities(value: string): string {
    return value
        .replace(/&quot;/g, '"')
        .replace(/&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>')
        .replace(/&amp;/g, '&')
        .replace(/&#x([0-9a-f]+);/gi, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)))
        .replace(/&#(\d+);/g, (_m, dec: string) => String.fromCodePoint(parseInt(dec, 10)));
}

function parseEnhancedLineWords(
    lineContent: string,
    lineEndSec?: number,
): {
    cleanText: string;
    words: WordUnit[];
} {
    const matches: { endIdx: number; startIdx: number; startSec: number }[] = [];
    ENHANCED_WORD_TAG_REGEX.lastIndex = 0;
    let m: null | RegExpExecArray;
    while ((m = ENHANCED_WORD_TAG_REGEX.exec(lineContent)) !== null) {
        matches.push({
            endIdx: m.index + m[0].length,
            startIdx: m.index,
            startSec: timestampToMs(m[1], m[2], m[3]) / 1000,
        });
    }

    if (matches.length === 0) {
        return { cleanText: lineContent.trim(), words: [] };
    }

    const words: WordUnit[] = [];
    let cleanText = '';

    for (let i = 0; i < matches.length; i++) {
        const cur = matches[i];
        const next = matches[i + 1];
        const sliceEnd = next ? next.startIdx : lineContent.length;
        const wordText = lineContent.slice(cur.endIdx, sliceEnd);
        if (!wordText) continue;

        const endSec = next
            ? Math.max(cur.startSec, next.startSec)
            : Math.max(cur.startSec + 0.35, lineEndSec ?? cur.startSec + 0.35);
        words.push({
            end: endSec,
            start: cur.startSec,
            text: wordText,
        });
        cleanText += wordText;
    }

    return { cleanText: cleanText.trim(), words };
}

function parsePackedWordsLine(raw: string): WordUnit[] {
    const m = raw.trim().match(WORD_PACK_REGEX);
    if (!m) return [];
    const parts = m[1].split('|');
    const words: WordUnit[] = [];
    for (const part of parts) {
        const lastColon = part.lastIndexOf(':');
        if (lastColon <= 0) continue;
        const secondLastColon = part.lastIndexOf(':', lastColon - 1);
        if (secondLastColon <= 0) continue;
        const text = part.slice(0, secondLastColon);
        const startMs = Number(part.slice(secondLastColon + 1, lastColon));
        const endMs = Number(part.slice(lastColon + 1));
        if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || !text) continue;
        words.push({
            end: Math.max(startMs, endMs) / 1000,
            start: Math.max(0, startMs) / 1000,
            text,
        });
    }
    return words;
}

function stripBgDirectives(text: string): { isBackground: boolean; text: string } {
    let isBackground = false;
    let out = text;
    if (/\{bg\}/i.test(out)) {
        isBackground = true;
        out = out.replace(/\{bg\}/gi, '');
    }
    const agentMatch = out.match(/\{agent:([^}]+)\}/i);
    if (agentMatch) {
        out = out.replace(/\{agent:[^}]+\}/gi, '');
    }
    return { isBackground, text: out.trim() };
}
