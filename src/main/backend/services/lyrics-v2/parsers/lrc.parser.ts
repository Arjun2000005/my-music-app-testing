/**
 * LRC Parser - Parses standard LRC and Enhanced LRC formats
 *
 * Adapted from src/main/backend/services/lyrics/lrc.parser.ts
 * Compatible with Echo-Music's LyricsUtils parsing patterns.
 */

import type { LyricsEntry, WordTimestamp } from '../types';

const LINE_STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
const WORD_STAMP = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>/g;
const META_TAG = /^\[(ar|ti|al|au|by|re|ve|length|offset|id|hash|sign|qq|total|#)\s*:.*\]$/i;
const CREDIT_WORDS =
    /^(作词|作曲|编曲|制作|监制|混音|录音|词|曲|演唱|歌手|原唱|出品|发行|Lyrics|Composer|Arranger|Producer)\b/i;
const VOICE_PREFIX = /^\s*v(\d{1,4})\s*[:：]\s*/i;
const AGENT_PREFIX = /^{agent:[^}]+}/i;
const BG_PREFIX = /^{bg}/i;

/**
 * Find the current line index for a given playback position
 * Returns the last line whose start time is <= position + 300ms
 */
export function findCurrentLineIndex(lines: LyricsEntry[], positionMs: number): number {
    for (let index = 0; index < lines.length; index++) {
        if (lines[index].timeMs >= positionMs + 300) {
            return index - 1;
        }
    }
    return lines.length - 1;
}

/**
 * Convert milliseconds to LRC timestamp format: [mm:ss.cc]
 */
export function formatTimeMs(timeMs: number): string {
    const totalSec = Math.floor(timeMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const ms = Math.floor((timeMs % 1000) / 10);
    return `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}]`;
}

/**
 * Check if lyrics have synced timing information
 */
export function hasSyncedLyrics(lyrics: LyricsEntry[]): boolean {
    return lyrics.some((l) => l.timeMs > 0);
}

/**
 * Check if text contains enhanced LRC word timing
 */
export function isEnhancedLrc(text: string): boolean {
    if (!text) return false;
    WORD_STAMP.lastIndex = 0;
    if (WORD_STAMP.test(text)) return true;
    return /<[^>]+:\d+(?:\.\d+)?:\d+(?:\.\d+)?[^>]*>/.test(text);
}

/**
 * Convert LyricsEntry array to LRC string format
 */
export function linesToLrc(lines: LyricsEntry[]): string {
    return lines
        .map((l) => {
            const timestamp = formatTimeMs(l.timeMs);
            if (l.words && l.words.length > 0) {
                const wordsStr = l.words
                    .map((w) => {
                        const m = Math.floor(w.start / 60);
                        const s = Math.floor(w.start % 60);
                        const ms = Math.floor((w.start % 1) * 100);
                        const stamp = `<${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(2, '0')}>`;
                        return `${stamp}${w.text}`;
                    })
                    .join('');
                return `${timestamp}${wordsStr}`;
            }
            return `${timestamp}${l.text}`;
        })
        .join('\n');
}

/**
 * Parse any LRC format (standard or enhanced)
 */
export function parseAnyLrc(text: string): { isEnhanced: boolean; lines: LyricsEntry[] } {
    if (isEnhancedLrc(text)) {
        const enhanced = parseEnhancedLrc(text);
        if (enhanced.length > 0) {
            return { isEnhanced: true, lines: enhanced };
        }
    }
    return { isEnhanced: false, lines: parseStandardLrc(text) };
}

/**
 * Parse enhanced LRC format with word-level timing
 * Format: [mm:ss.cc]line text<mm:ss.cc>word1<mm:ss.cc>word2
 */
export function parseEnhancedLrc(text: string): LyricsEntry[] {
    if (!text) return [];
    const lines = text.replace(/\r/g, '').split('\n');
    const result: LyricsEntry[] = [];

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
            const words: WordTimestamp[] = [];
            for (const tok of tokens) {
                const parts = tok.split(':');
                if (parts.length >= 3) {
                    const wText = parts[0] || '';
                    const sSec = parseFloat(parts[1] || '0');
                    const eSec = parseFloat(parts[2] || '0');
                    if (!isNaN(sSec)) {
                        words.push({
                            end: !isNaN(eSec) && eSec > sSec ? eSec : sSec + 0.3,
                            start: sSec,
                            text: wText,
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

        const words: WordTimestamp[] = [];

        while ((m = re.exec(body)) !== null) {
            const wordTimeMs = stampToMs(m[1], m[2], m[3]);
            const wordText = m[4] || '';
            if (wordText.trim()) {
                words.push({
                    end: 0, // will be updated below
                    start: wordTimeMs / 1000,
                    text: wordText,
                });
            }
        }

        // Update end times
        for (let i = 0; i < words.length; i++) {
            if (i < words.length - 1) {
                words[i].end = words[i + 1].start;
            } else {
                words[i].end = words[i].start + 0.4;
            }
        }

        let fullText =
            words.length > 0
                ? words
                      .map((w) => w.text)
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
            words: words.length > 0 ? words : undefined,
        });
    }

    result.sort((a, b) => a.timeMs - b.timeMs);
    return result;
}

/**
 * Parse standard LRC format with multiple timestamps per line
 * Format: [mm:ss.cc][mm:ss.cc]line text
 */
export function parseStandardLrc(text: string): LyricsEntry[] {
    if (!text) return [];
    const lines = text.replace(/\r/g, '').split('\n');
    const result: LyricsEntry[] = [];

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
        if (idx < 20 && (CREDIT_WORDS.test(body) || /^[^\s[\[\]]{1,8}\s*[:：]/.test(body))) {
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
            });
        }
    }

    result.sort((a, b) => a.timeMs - b.timeMs);
    return result;
}

/**
 * Convert LRC timestamp string to milliseconds
 */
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

/**
 * LRCMux multiplexer matching Limusic's lrc_mux:
 * Merges primary line lyrics with word timing or translations within an 800ms window.
 */
export function lrcMux(primary: LyricsEntry[], wordSource: LyricsEntry[]): LyricsEntry[] {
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
                translation: p.translation || match.translation,
                words: p.words || match.words,
            };
        }
        return p;
    });
}
