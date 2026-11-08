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

export function isEnhancedLrc(text: string): boolean {
  if (!text) return false;
  WORD_STAMP.lastIndex = 0;
  if (WORD_STAMP.test(text)) return true;
  return /<[^>]+:\d+(?:\.\d+)?:\d+(?:\.\d+)?[^>]*>/.test(text);
}

export function parseEnhancedLrc(text: string): LyricsLine[] {
  if (!text) return [];
  const lines = text.replace(/\r/g, '').split('\n');
  const result: LyricsLine[] = [];

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i]?.trim();
    if (!rawLine || META_TAG.test(rawLine)) continue;

    // Check if this line is a standalone word-cue line for the previous line: <w:start:end|w2:start:end>
    if (rawLine.startsWith('<') && rawLine.endsWith('>') && rawLine.includes(':') && result.length > 0) {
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
              word: wText,
              timeMs: Math.round(sSec * 1000),
              endMs: !isNaN(eSec) && eSec > sSec ? Math.round(eSec * 1000) : Math.round((sSec + 0.3) * 1000)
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
    let m: RegExpExecArray | null;
    const pieces: { timeMs: number; text: string }[] = [];

    const leading = body.split('<')[0];
    if (leading?.trim()) {
      pieces.push({ timeMs: lineStartMs, text: leading });
    }

    while ((m = re.exec(body)) !== null) {
      pieces.push({
        timeMs: stampToMs(m[1], m[2], m[3]),
        text: m[4] || ''
      });
    }

    const words: LyricsWord[] = [];
    if (pieces.length > 0) {
      pieces.forEach((piece, idx) => {
        const core = piece.text.trim();
        if (!core) return;
        const next = pieces[idx + 1];
        words.push({
          word: piece.text,
          timeMs: piece.timeMs,
          endMs: next ? next.timeMs : piece.timeMs + 400
        });
      });
    }

    let fullText = words.length > 0 ? words.map((w) => w.word).join('').trim() : body.replace(WORD_STAMP, '').trim();
    const voiceMatch = fullText.match(VOICE_PREFIX);
    if (voiceMatch) {
      fullText = fullText.slice(voiceMatch[0].length).trim();
    }

    result.push({
      timeMs: lineStartMs,
      timestamp: formatTimeMs(lineStartMs),
      text: fullText,
      words: words.length > 0 ? words : undefined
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
    let match: RegExpExecArray | null;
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
        timeMs,
        timestamp: formatTimeMs(timeMs),
        text: body
      });
    }
  }

  result.sort((a, b) => a.timeMs - b.timeMs);
  return result;
}

export function parseAnyLrc(text: string): { lines: LyricsLine[]; isEnhanced: boolean } {
  if (isEnhancedLrc(text)) {
    const enhanced = parseEnhancedLrc(text);
    if (enhanced.length > 0) {
      return { lines: enhanced, isEnhanced: true };
    }
  }
  return { lines: parseStandardLrc(text), isEnhanced: false };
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
