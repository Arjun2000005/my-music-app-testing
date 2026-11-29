import { SyncedWordCue } from '/@/shared/types/domain-types';

// eslint-disable-next-line no-irregular-whitespace
const BREAK_CHAR_RE = /[\s​­\p{Dash_Punctuation}]/u;
const TRAILING_WS_RE = /\s+$/;
const SEGMENT_LENGTH_THRESHOLD = 5;
const GRAPHEME_WRAP_RE =
    /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}\p{sc=Thai}\p{sc=Lao}\p{sc=Khmer}\p{sc=Myanmar}]/u;

export type SplitWordCue = SyncedWordCue & {
    isWrapAfter?: boolean;
};

const shouldSplit = (text?: string): boolean => {
    if (typeof text !== 'string' || !text) {
        return false;
    }
    const core = text.replace(TRAILING_WS_RE, '');
    if (core.length <= SEGMENT_LENGTH_THRESHOLD) {
        return false;
    }

    // Only scripts lacking whitespace word boundaries (CJK, Thai, Lao, Khmer, Myanmar)
    // require segmenting long unbroken runs. Space-separated and complex Indic scripts
    // (such as Tamil, Telugu, Hindi) must never have their word cues fractured into characters.
    if (!GRAPHEME_WRAP_RE.test(core)) {
        return false;
    }

    return !BREAK_CHAR_RE.test(core);
};

const createSegmenter = (granularity: 'grapheme' | 'word'): Intl.Segmenter | null => {
    try {
        return new Intl.Segmenter(undefined, { granularity });
    } catch {
        try {
            return new Intl.Segmenter('en', { granularity });
        } catch {
            return null;
        }
    }
};

const segment = (text: string): string[] => {
    try {
        const wordSeg = createSegmenter('word');
        if (wordSeg) {
            const words = Array.from(wordSeg.segment(text), (entry) => entry.segment);
            if (words.length > 1) {
                return words;
            }
        }

        if (!GRAPHEME_WRAP_RE.test(text)) {
            return [text];
        }

        const graphSeg = createSegmenter('grapheme');
        if (graphSeg) {
            return Array.from(graphSeg.segment(text), (entry) => entry.segment);
        }

        return [text];
    } catch {
        return [text];
    }
};

export const splitWordCue = (word: SyncedWordCue): SplitWordCue[] => {
    const text = typeof word?.text === 'string' ? word.text : '';
    const safeWord: SyncedWordCue = {
        endMs: word?.endMs ?? 0,
        startMs: word?.startMs ?? 0,
        text,
    };
    if (!shouldSplit(text)) {
        return [{ ...safeWord, isWrapAfter: false }];
    }

    const segments = segment(text);
    if (segments.length <= 1) {
        return [{ ...safeWord, isWrapAfter: false }];
    }

    const duration = safeWord.endMs - safeWord.startMs;
    const perDuration = duration / segments.length;

    return segments.map((seg, index) => ({
        endMs: safeWord.startMs + (index + 1) * perDuration,
        isWrapAfter: index < segments.length - 1,
        startMs: safeWord.startMs + index * perDuration,
        text: seg,
    }));
};

export const splitWordCues = (words: SyncedWordCue[]): SplitWordCue[] =>
    words.flatMap((word) => splitWordCue(word));
