import {
    LyricsKind,
    StructuredLyric,
    SyncedCueLine,
    SyncedWordCue,
    SynchronizedLyricLine,
    SynchronizedLyrics,
    SynchronizedLyricsLineTuple,
} from '/@/shared/types/domain-types';

export const isLyricsLineTuple = (
    line: SynchronizedLyricLine | SynchronizedLyricsLineTuple,
): line is SynchronizedLyricsLineTuple => Array.isArray(line);

export const normalizeLyricsLine = (
    line: SynchronizedLyricLine | SynchronizedLyricsLineTuple,
): SynchronizedLyricLine => {
    if (isLyricsLineTuple(line)) {
        return { startMs: line[0], text: line[1] ?? '' };
    }

    return {
        ...line,
        text: line.text ?? '',
    };
};

export const normalizeLyrics = (
    lyrics: SynchronizedLyrics | SynchronizedLyricsLineTuple[],
): SynchronizedLyrics => lyrics.map(normalizeLyricsLine);

export const getLyricLineStartMs = (
    line: SynchronizedLyricLine | SynchronizedLyricsLineTuple,
): number => normalizeLyricsLine(line).startMs;

export const getLyricLineText = (
    line: SynchronizedLyricLine | SynchronizedLyricsLineTuple,
): string => normalizeLyricsLine(line).text ?? '';

export const getCurrentLyricIndex = (lyrics: SynchronizedLyrics, timeInMs: number): number => {
    if (!lyrics.length) {
        return -1;
    }

    let index = -1;
    for (let idx = 0; idx < lyrics.length; idx += 1) {
        if (timeInMs < getLyricLineStartMs(lyrics[idx])) {
            break;
        }
        index = idx;
    }

    return index;
};

export const getCurrentWordIndex = (cueLine: SyncedCueLine, timeInMs: number): number => {
    if (!cueLine.words.length) {
        return -1;
    }

    for (let wordIndex = 0; wordIndex < cueLine.words.length; wordIndex += 1) {
        const word = cueLine.words[wordIndex];
        if (timeInMs >= word.startMs && timeInMs < word.endMs) {
            return wordIndex;
        }
    }

    return -1;
};

export const getWordProgress = (word: SyncedWordCue, timeInMs: number): number => {
    const duration = word.endMs - word.startMs;

    if (duration <= 0) {
        return timeInMs >= word.endMs ? 100 : 0;
    }

    const elapsed = Math.max(0, Math.min(duration, timeInMs - word.startMs));
    return (elapsed / duration) * 100;
};

export const getLineEndMs = (line: SynchronizedLyricLine): number => {
    if (!line.cueLines?.length) {
        return line.startMs;
    }

    let endMs = line.startMs;

    for (const cueLine of line.cueLines) {
        endMs = Math.max(endMs, cueLine.endMs);

        for (const word of cueLine.words) {
            endMs = Math.max(endMs, word.endMs);
        }
    }

    return endMs;
};

// eslint-disable-next-line no-control-regex
const UNPRINTABLE_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g;
const REPLACEMENT_CHAR_REGEX = /\uFFFD/g;
const PUA_CHAR_REGEX = /[\uE000-\uF8FF]/g;

export const cleanLyricsString = (text: string): string => {
    if (!text) return '';
    return text
        .replace(UNPRINTABLE_CHAR_REGEX, '')
        .replace(REPLACEMENT_CHAR_REGEX, '')
        .replace(PUA_CHAR_REGEX, '');
};

const NON_SINGABLE_LINE_RE =
    /^(?:[\u266A\u266B\u266C\u2669\u{1D11E}\u{1F3B5}\u{1F3B6}\s.\u2022\u00B7\-_*~]+|[[(]?\s*(?:music|instrumental|inst\.?|applause|cheering|laughter)\s*[\])]?)$/iu;

/**
 * Returns true when synced lyrics contain at least one vocal/singable line
 * rather than only gaps, empty timestamps, music-note glyphs, or [Instrumental] markers.
 */
export const hasSingableLyrics = (
    lyrics: Array<(SynchronizedLyricLine & { isGap?: boolean }) | SynchronizedLyricsLineTuple>,
): boolean =>
    lyrics.some((rawLine) => {
        const line = normalizeLyricsLine(rawLine);
        if ('isGap' in line && line.isGap) return false;
        const cueText = line.cueLines
            ?.map((c) => c.words.map((w) => w.text).join('') || c.value)
            .join(' ');
        const text = cleanLyricsString(line.text || cueText || '')
            .replace(/<[^>]+>/g, '')
            .trim();
        return text.length > 0 && !NON_SINGABLE_LINE_RE.test(text);
    });

export const lyricsHasWordCues = (lyrics: SynchronizedLyrics): boolean =>
    lyrics.some((line) => line.cueLines?.some((cueLine) => cueLine.words.length > 0));

export const synthesizeWordCuesForSyncedLyrics = (
    lyrics: SynchronizedLyrics,
): SynchronizedLyrics => {
    if (!Array.isArray(lyrics) || lyrics.length === 0) {
        return lyrics;
    }

    if (lyricsHasWordCues(lyrics)) {
        return lyrics;
    }

    return lyrics.map((line, index) => {
        if (line.cueLines && line.cueLines.some((c) => c.words.length > 0)) {
            return line;
        }

        const rawText = cleanLyricsString(line.text?.trim() || '');
        if (!rawText) {
            return line;
        }

        const startMs = line.startMs;
        const nextLine = lyrics[index + 1];
        const nextStartMs = nextLine ? nextLine.startMs : null;

        // Calculate a realistic vocal duration for the sentence
        let lineDurationMs: number;
        if (nextStartMs !== null && nextStartMs > startMs) {
            const rawGap = nextStartMs - startMs;
            const estimatedByLength = Math.max(1600, rawText.length * 140);
            lineDurationMs = Math.min(rawGap * 0.88, Math.max(estimatedByLength, 2000), 7500);
        } else {
            lineDurationMs = Math.max(2000, Math.min(6000, rawText.length * 150));
        }

        // Split line text into words while keeping whitespace with the token
        const wordTokens = rawText.match(/\S+\s*/g) || [rawText];
        const totalWeight = wordTokens.reduce((sum, token) => {
            const clean = token.trim();
            return sum + Math.max(1, clean.length);
        }, 0);

        let currentOffset = 0;
        const words: SyncedWordCue[] = wordTokens.map((token, wordIdx) => {
            const clean = token.trim();
            const weight = Math.max(1, clean.length);
            const proportion = weight / totalWeight;
            const wordDuration = Math.max(100, Math.round(proportion * lineDurationMs));

            const wordStart = startMs + currentOffset;
            const wordEnd =
                wordIdx === wordTokens.length - 1
                    ? startMs + lineDurationMs
                    : wordStart + wordDuration;

            currentOffset += wordDuration;

            return {
                endMs: wordEnd,
                startMs: wordStart,
                text: token,
            };
        });

        const cueLine: SyncedCueLine = {
            endMs: startMs + lineDurationMs,
            index: 0,
            startMs,
            value: rawText,
            words,
        };

        return {
            ...line,
            cueLines: [cueLine],
            text: rawText,
        };
    });
};

export const findOverlayLineMatchByTime = (
    overlayLyrics: null | SynchronizedLyrics | undefined,
    startMs: number,
    lineIndex?: number,
): SynchronizedLyricLine | undefined => {
    if (!overlayLyrics?.length) {
        return undefined;
    }

    if (lineIndex !== undefined && lineIndex >= 0 && lineIndex < overlayLyrics.length) {
        const indexedLine = normalizeLyricsLine(overlayLyrics[lineIndex]);
        if (indexedLine.startMs <= startMs) {
            return indexedLine;
        }
    }

    let match: SynchronizedLyricLine | undefined;

    for (const rawLine of overlayLyrics) {
        const line = normalizeLyricsLine(rawLine);
        if (line.startMs <= startMs) {
            match = line;
            continue;
        }

        break;
    }

    return match;
};

export const findOverlayLineByTime = (
    overlayLyrics: null | SynchronizedLyrics | undefined,
    startMs: number,
    lineIndex?: number,
): string | undefined => findOverlayLineMatchByTime(overlayLyrics, startMs, lineIndex)?.text;

export const overlayLineHasWordCues = (line: SynchronizedLyricLine | undefined): boolean =>
    !!line?.cueLines?.some((cueLine) => cueLine.words.length > 0);

export const getOverlayCueLinesForLine = (
    overlayLyrics: null | SynchronizedLyrics | undefined,
    mainLineStartMs: number,
    lineIndex?: number,
): null | SyncedCueLine[] => {
    const match = findOverlayLineMatchByTime(overlayLyrics, mainLineStartMs, lineIndex);

    if (!match?.cueLines?.length || !overlayLineHasWordCues(match)) {
        return null;
    }

    return match.cueLines;
};

export type LyricsLayers = {
    main: StructuredLyric[];
    others: StructuredLyric[];
    overlayLayers: StructuredLyric[];
    pronunciation: null | StructuredLyric;
    translation: null | StructuredLyric;
};

const getStructuredKind = (lyric: StructuredLyric): LyricsKind => {
    if (!lyric.synced) {
        return 'main';
    }

    return lyric.kind ?? 'main';
};

export const getLyricsLayers = (local: StructuredLyric[]): LyricsLayers => {
    const main: StructuredLyric[] = [];
    const others: StructuredLyric[] = [];
    const overlayLayers: StructuredLyric[] = [];
    let pronunciation: null | StructuredLyric = null;
    let translation: null | StructuredLyric = null;

    for (const lyric of local) {
        const kind = getStructuredKind(lyric);

        if (kind === 'main') {
            main.push(lyric);
        } else {
            others.push(lyric);

            if (lyric.synced) {
                overlayLayers.push(lyric);
            }
        }

        if (kind === 'translation' && !translation) {
            translation = lyric;
        }

        if (kind === 'pronunciation' && !pronunciation) {
            pronunciation = lyric;
        }
    }

    return { main, others, overlayLayers, pronunciation, translation };
};

export const getDefaultStructuredIndex = (local: StructuredLyric[]): number => {
    const mainIndex = local.findIndex(
        (lyric) => lyric.synced && getStructuredKind(lyric) === 'main',
    );

    return mainIndex >= 0 ? mainIndex : 0;
};

export const getOverlayLayerKey = (lyric: StructuredLyric): string => {
    const kind = getStructuredKind(lyric);
    return `${kind}:${lyric.lang}`;
};

export const formatStructuredLyricLabel = (lyric: StructuredLyric): string => {
    const kind = getStructuredKind(lyric);
    return kind === 'main' ? lyric.lang : `${lyric.lang} (${kind})`;
};

const lrcTimeExp = /\[(\d{2,}):(\d{2})(?:\.(\d{2,3}))?]([^\n]+)(\n|$)/g;
const lrcWordExp = /<(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?>([^<]*)/g;
const lrcAlternateTimeExp = /\[(\d*),(\d*)]([^\n]+)(\n|$)/g;

export const parseLrcToSynchronizedLyrics = (lyrics: string): string | SynchronizedLyrics => {
    const rawLines = cleanLyricsString(lyrics).replace(/\r/g, '').split('\n');
    const formattedLyrics: SynchronizedLyrics = [];

    for (let i = 0; i < rawLines.length; i += 1) {
        const rawLine = rawLines[i]?.trim();
        if (!rawLine) continue;

        // Check if this line is an Echo-Music standalone word-cue line for the previous line: <w:start:end|w2:start:end>
        if (
            rawLine.startsWith('<') &&
            rawLine.endsWith('>') &&
            rawLine.includes(':') &&
            formattedLyrics.length > 0
        ) {
            const inner = rawLine.slice(1, -1);
            const tokens = inner.split('|');
            const words: SyncedWordCue[] = [];
            for (const tok of tokens) {
                const parts = tok.split(':');
                if (parts.length >= 3) {
                    const wText = parts[0] || '';
                    const sSec = parseFloat(parts[1] || '0');
                    const eSec = parseFloat(parts[2] || '0');
                    if (!Number.isNaN(sSec)) {
                        words.push({
                            endMs:
                                !Number.isNaN(eSec) && eSec > sSec
                                    ? Math.round(eSec * 1000)
                                    : Math.round((sSec + 0.3) * 1000),
                            startMs: Math.round(sSec * 1000),
                            text: wText,
                        });
                    }
                }
            }
            if (words.length > 0) {
                const prevLine = formattedLyrics[formattedLyrics.length - 1];
                prevLine.cueLines = [
                    {
                        endMs: words[words.length - 1].endMs,
                        index: formattedLyrics.length - 1,
                        startMs: prevLine.startMs,
                        value: prevLine.text,
                        words,
                    },
                ];
                continue;
            }
        }

        const match = lrcTimeExp.exec(rawLine);
        lrcTimeExp.lastIndex = 0;
        if (!match) continue;

        const [, minute, sec, ms, text] = match;
        const minutes = parseInt(minute, 10);
        const seconds = parseInt(sec, 10);
        let milis = 0;
        if (ms) {
            milis = ms.length === 3 ? parseInt(ms, 10) : parseInt(ms, 10) * 10;
        }

        const timeInMilis = (minutes * 60 + seconds) * 1000 + milis;
        let lineText = text.trim();
        let cueLines: SyncedCueLine[] | undefined;

        if (/<(\d{1,3}):(\d{1,2})/.test(lineText)) {
            const pieces: { text: string; timeMs: number }[] = [];
            const leading = lineText.split('<')[0];
            if (leading?.trim()) {
                pieces.push({ text: leading, timeMs: timeInMilis });
            }

            lrcWordExp.lastIndex = 0;
            let wm: null | RegExpExecArray;
            while ((wm = lrcWordExp.exec(lineText)) !== null) {
                const wMin = parseInt(wm[1], 10);
                const wSec = parseInt(wm[2], 10);
                let wMs = 0;
                if (wm[3]) {
                    wMs =
                        wm[3].length === 1
                            ? parseInt(wm[3], 10) * 100
                            : wm[3].length === 2
                              ? parseInt(wm[3], 10) * 10
                              : parseInt(wm[3].slice(0, 3), 10);
                }
                pieces.push({
                    text: wm[4] || '',
                    timeMs: wMin * 60000 + wSec * 1000 + wMs,
                });
            }

            const words: SyncedWordCue[] = [];
            if (pieces.length > 0) {
                pieces.forEach((piece, idx) => {
                    if (!piece.text.trim()) return;
                    const next = pieces[idx + 1];
                    words.push({
                        endMs: next ? next.timeMs : piece.timeMs + 400,
                        startMs: piece.timeMs,
                        text: piece.text,
                    });
                });
            }

            if (words.length > 0) {
                lineText = words
                    .map((w) => w.text)
                    .join('')
                    .trim();
                cueLines = [
                    {
                        endMs: words[words.length - 1].endMs,
                        index: formattedLyrics.length,
                        startMs: timeInMilis,
                        value: lineText,
                        words,
                    },
                ];
            } else {
                lineText = lineText.replace(/<[^>]+>/g, '').trim();
            }
        }

        formattedLyrics.push({ cueLines, startMs: timeInMilis, text: lineText });
    }

    if (formattedLyrics.length > 0) return formattedLyrics;

    const alternateSynchronizedLines = lyrics.matchAll(lrcAlternateTimeExp);
    for (const line of alternateSynchronizedLines) {
        const [, timeInMilis, , text] = line;
        const cleanText = text
            .replaceAll(/\(\d+,\d+\)/g, '')
            .replaceAll(/\s,/g, ',')
            .replaceAll(/\s\./g, '.');
        formattedLyrics.push({ startMs: Number(timeInMilis), text: cleanText });
    }

    if (formattedLyrics.length > 0) return formattedLyrics;

    return lyrics;
};
