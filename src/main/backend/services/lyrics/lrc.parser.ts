import type { LyricsLine, LyricsWord } from '../../types/music.types';

import { formatTimeMs } from './ttml.parser';

const LINE_STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_STAMP = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const META_TAG = /^\[(ar|ti|al|au|by|re|ve|length|offset|id|hash|sign|qq|total|#)\s*:.*\]$/i;
const CREDIT_WORDS =
    /^(作词|作曲|编曲|制作|监制|混音|录音|词|曲|演唱|歌手|原唱|出品|发行|Lyrics|Composer|Arranger|Producer)\b/i;
const VOICE_PREFIX = /^\s*v(\d{1,4})\s*[:：]\s*/i;
const AGENT_PREFIX = /^\{agent:[^}]+\}/i;
const BG_PREFIX = /^\{bg\}/i;

export function isEnhancedLrc(text: string): boolean {
    if (!text) return false;
    WORD_STAMP.lastIndex = 0;
    if (WORD_STAMP.test(text)) return true;
    return /<[^>]+:\d+(?:\.\d+)?:\d+(?:\.\d+)?[^>]*>/.test(text);
}

export function linesToEnhancedLrc(lines: LyricsLine[]): string {
    return lines
        .map((l) => {
            if (l.words && l.words.length > 0) {
                const wordsStr = l.words
                    .map((w) => {
                        const m = Math.floor(w.timeMs / 60000);
                        const s = Math.floor((w.timeMs % 60000) / 1000);
                        const ms = Math.floor((w.timeMs % 1000) / 10);
                        const stamp = `<${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(2, '0')}>`;
                        return `${stamp}${w.word}`;
                    })
                    .join('');
                return `${l.timestamp}${wordsStr}`;
            }
            return `${l.timestamp}${l.text}`;
        })
        .join('\n');
}

export function parseAnyLrc(text: string): { isEnhanced: boolean; lines: LyricsLine[] } {
    if (isEnhancedLrc(text)) {
        const enhanced = parseEnhancedLrc(text);
        if (enhanced.length > 0) {
            return { isEnhanced: true, lines: enhanced };
        }
    }
    return { isEnhanced: false, lines: parseStandardLrc(text) };
}

export function parseEnhancedLrc(text: string): LyricsLine[] {
    if (!text) return [];
    const lines = text.replace(/\r/g, '').split('\n');
    const result: LyricsLine[] = [];

    for (let i = 0; i < lines.length; i++) {
        const rawLine = lines[i]?.trim();
        if (!rawLine || META_TAG.test(rawLine)) continue;

        // Check if this line is a standalone word-cue line for the previous line: <w:start:end|w2:start:end>
        if (
            rawLine.startsWith('<') &&
            rawLine.endsWith('>') &&
            rawLine.includes(':') &&
            result.length > 0
        ) {
            const inner = rawLine.slice(1, -1);
            const tokens = inner.split('|');
            const words: LyricsWord[] = [];
            for (const tok of tokens) {
                const parts = tok.split(':');
                if (parts.length >= 3) {
                    const wText = parts[0] || '';
                    const sSec = parseFloat(parts[1] || '0');
                    const eSec = parseFloat(parts[2] || '0');
                    if (!isNaN(sSec)) {
                        words.push({
                            endMs:
                                !isNaN(eSec) && eSec > sSec
                                    ? Math.round(eSec * 1000)
                                    : Math.round((sSec + 0.3) * 1000),
                            timeMs: Math.round(sSec * 1000),
                            word: wText,
                        });
                    }
                }
            }
            if (words.length > 0) {
                result[result.length - 1].words = words;
                continue;
            }
        }

        LINE_STAMP.lastIndex = 0;
        const lm = LINE_STAMP.exec(rawLine);
        if (!lm || lm.index !== 0) continue;

        const lineStartMs = stampToMs(lm[1], lm[2], lm[3]);
        let body = rawLine.slice(LINE_STAMP.lastIndex).trim();

        // Clean agent and background markers from body
        body = body.replace(AGENT_PREFIX, '').replace(BG_PREFIX, '').trim();

        const re = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>([^<]*)/g;
        let m: null | RegExpExecArray;
        const pieces: { text: string; timeMs: number }[] = [];

        const leading = body.split('<')[0];
        if (leading?.trim()) {
            pieces.push({ text: leading, timeMs: lineStartMs });
        }

        while ((m = re.exec(body)) !== null) {
            pieces.push({
                text: m[4] || '',
                timeMs: stampToMs(m[1], m[2], m[3]),
            });
        }

        const words: LyricsWord[] = [];
        if (pieces.length > 0) {
            pieces.forEach((piece, idx) => {
                const core = piece.text.trim();
                if (!core) return;
                const next = pieces[idx + 1];
                words.push({
                    endMs: next ? next.timeMs : piece.timeMs + 400,
                    timeMs: piece.timeMs,
                    word: piece.text,
                });
            });
        }

        let fullText =
            words.length > 0
                ? words
                      .map((w) => w.word)
                      .join('')
                      .trim()
                : body.replace(WORD_STAMP, '').trim();
        const voiceMatch = fullText.match(VOICE_PREFIX);
        if (voiceMatch) {
            fullText = fullText.slice(voiceMatch[0].length).trim();
        }

        result.push({
            text: fullText,
            timeMs: lineStartMs,
            timestamp: formatTimeMs(lineStartMs),
            words: words.length > 0 ? words : undefined,
        });
    }

    result.sort((a, b) => a.timeMs - b.timeMs);
    return result;
}

export function parseStandardLrc(text: string): LyricsLine[] {
    if (!text) return [];
    const lines = text.replace(/\r/g, '').split('\n');
    const result: LyricsLine[] = [];

    for (let idx = 0; idx < lines.length; idx++) {
        const rawLine = lines[idx].trim();
        if (!rawLine || META_TAG.test(rawLine)) continue;

        LINE_STAMP.lastIndex = 0;
        const stamps: number[] = [];
        let match: null | RegExpExecArray;
        let lastIndex = 0;

        while ((match = LINE_STAMP.exec(rawLine)) !== null) {
            if (match.index !== lastIndex) break;
            stamps.push(stampToMs(match[1], match[2], match[3]));
            lastIndex = LINE_STAMP.lastIndex;
        }

        if (stamps.length === 0) continue;

        let body = rawLine.slice(lastIndex).replace(WORD_STAMP, '').trim();
        if (!body) continue;

        // Drop credit headers on first 20 lines
        if (idx < 20 && (CREDIT_WORDS.test(body) || /^[^\s[\]]{1,8}\s*[:：]/.test(body))) {
            continue;
        }

        const voiceMatch = body.match(VOICE_PREFIX);
        if (voiceMatch) {
            body = body.slice(voiceMatch[0].length).trim();
        }

        for (const timeMs of stamps) {
            result.push({
                text: body,
                timeMs,
                timestamp: formatTimeMs(timeMs),
            });
        }
    }

    result.sort((a, b) => a.timeMs - b.timeMs);
    return result;
}

function stampToMs(minStr: string, secStr: string, fracStr?: string): number {
    const min = parseInt(minStr, 10);
    const sec = parseInt(secStr, 10);
    let ms = 0;
    if (fracStr) {
        ms =
            fracStr.length === 1
                ? parseInt(fracStr, 10) * 100
                : fracStr.length === 2
                  ? parseInt(fracStr, 10) * 10
                  : parseInt(fracStr.slice(0, 3), 10);
    }
    return min * 60000 + sec * 1000 + ms;
}

export const MATCH_TOLERANCE_SECS = 5.0;

/**
 * Pick search hit closest in length to the playing cut within MATCH_TOLERANCE_SECS (5.0s),
 * matching Limusic's best_by_duration. Prevents remixes, radio edits, and live versions
 * from being matched over original cuts.
 */
export function bestByDuration<T>(
    ours: number | undefined,
    cands: T[],
    getSecs: (c: T) => number | undefined,
): T | undefined {
    if (!cands || cands.length === 0) return undefined;
    if (ours === undefined || ours <= 0) return cands[0];
    let best: undefined | { cand: T; dist: number };
    for (const c of cands) {
        const s = getSecs(c);
        const dist = s !== undefined && s > 0 ? Math.abs(s - ours) : Infinity;
        if (dist <= MATCH_TOLERANCE_SECS || !Number.isFinite(dist)) {
            if (!best || dist < best.dist) {
                best = { cand: c, dist };
            }
        }
    }
    return best?.cand;
}

/**
 * Detects lyrics whose cues all share one timestamp (e.g. all lines at 00:00.00),
 * matching Limusic's is_flat.
 */
export function isFlat(lines: LyricsLine[]): boolean {
    if (!lines || lines.length <= 1) return false;
    let firstCue: null | number = null;
    for (const line of lines) {
        if (line.words && line.words.length > 0) {
            for (const w of line.words) {
                if (firstCue === null) firstCue = w.timeMs;
                else if (w.timeMs !== firstCue) return false;
            }
        } else if (line.timeMs !== undefined) {
            if (firstCue === null) firstCue = line.timeMs;
            else if (line.timeMs !== firstCue) return false;
        }
    }
    return firstCue !== null;
}

/**
 * LRCMux multiplexer matching Limusic's lrc_mux:
 * Merges primary line lyrics with word timing or translations within an 800ms window.
 */
export function lrcMux(primary: LyricsLine[], wordSource: LyricsLine[]): LyricsLine[] {
    if (!wordSource || wordSource.length === 0) return primary;
    return primary.map((p) => {
        if (p.timeMs === undefined) return p;
        const match = wordSource.find(
            (ws) => ws.timeMs !== undefined && Math.abs(p.timeMs - ws.timeMs) <= 800,
        );
        if (match) {
            return {
                ...p,
                romanized: p.romanized || match.romanized,
                romanizedWords: p.romanizedWords || match.romanizedWords,
                translation: p.translation || match.translation,
                words: p.words || match.words,
            };
        }
        return p;
    });
}

/**
 * Title sanitization matching Limusic's search_title:
 * Drops asides after '|' and removes bracketed metadata '()', '[]', '【】', '（）'.
 */
export function searchTitle(title: string): string {
    const base = (title || '').split('|')[0] || '';
    let depth = 0;
    let out = '';
    for (const char of base) {
        if (char === '(' || char === '[' || char === '【' || char === '（') {
            depth += 1;
        } else if (char === ')' || char === ']' || char === '】' || char === '）') {
            depth = Math.max(0, depth - 1);
        } else if (depth === 0) {
            out += char;
        }
    }
    return out.replace(/\s+/g, ' ').trim();
}

/**
 * Converts flat lyrics into plain text, matching Limusic's unsync_flat.
 */
export function unsyncFlat<
    T extends {
        plainLyrics?: null | string;
        synced: boolean;
        syncedLyrics?: LyricsLine[] | null;
        wordSynced?: boolean;
    },
>(res: T): T {
    if (res.synced && res.syncedLyrics && isFlat(res.syncedLyrics)) {
        return {
            ...res,
            plainLyrics: res.plainLyrics || res.syncedLyrics.map((l) => l.text).join('\n'),
            synced: false,
            syncedLyrics: res.syncedLyrics.map((l) => ({
                ...l,
                timeMs: 0,
                timestamp: '',
                words: undefined,
            })),
            wordSynced: false,
        };
    }
    return res;
}
