import type { Line, Lyrics, LyricsEntry, SyncLevel, Word, WordUnit } from '../types';

import { cleanSearchTitle, normalizeCompareString, splitArtists } from '../normalize';

export const DEFAULT_GAP_THRESHOLD_MS = 5000;
const FLAT_TOLERANCE_MS = 20;

const PLACEHOLDER_PATTERNS: RegExp[] = [
    /^lyrics?\s+(?:not|un)\s*available\.?$/i,
    /^no\s+lyrics?\s+(?:found|available)\.?$/i,
    /^we\s+are\s+not\s+authorized\s+to\s+show\s+these\s+lyrics\.?$/i,
    /^these\s+lyrics\s+are\s+waiting\s+for\s+review\.?$/i,
    /^this\s+is\s+an?\s+instrumental\.?$/i,
    /^instrumental\s+track(?:\s+without\s+lyrics)?\.?$/i,
    /^暂无歌词$/,
    /纯音乐[，,]?\s*请(?:您)?欣赏/,
    /^невозможно\s+нагуглить\s+слова\s+этого\s+трека\.?$/i,
];

const INSTRUMENTAL_PATTERNS: RegExp[] = [
    /^instrumental\b/i,
    /^\[?instrumental\]?$/i,
    /纯音乐[，,]?\s*请(?:您)?欣赏/,
    /^this\s+song\s+is\s+an\s+instrumental\.?$/i,
];

const CREDIT_LINE_PATTERNS: RegExp[] = [
    /^(?:作词|作詞|作曲|编曲|編曲|制作人|製作人|制作|製作|混音|录音|錄音|母带|吉他|贝斯|鼓|弦乐|和声|出品|发行|监制|统筹|演唱)\s*[:：]/,
    /^(?:词|曲|词曲)\s*[:：]/,
    /^(?:lyrics|lyricist|words|music|composed|composer|arranged|arranger|produced|producer|written|mixed|mastered|engineered|recorded|vocals|performed)\s+by\s*[:：]/i,
    /^ti\s*:\s*/i,
    /^ar\s*:\s*/i,
    /^al\s*:\s*/i,
    /^by\s*:\s*/i,
    /^op\s*\/\s*sp\s*[:：]/i,
];

const CORRUPT_OR_NOISE_LINE_PATTERNS: RegExp[] = [
    /<\/?(?:div|span|p|br|font|script|style|html|body)\b/i,
    /\uFFFD/,
    /^https?:\/\/\S+$/i,
    /^[[(]\s*(?:music|applause|laughter|cheering|singing|instrumental|subtitles?|captions?)\s*[\])]$/i,
];

const HAS_DASH_SEPARATOR_RE = /\s+[-–—]\s+/;
const BANNER_NOISE_RE =
    /\b(?:explicit|clean|bonus\s+track|extended\s+mix|remix|remastered?|version)\b\)?/gi;

export interface TrackHeaderMeta {
    artists?: string[];
    title?: string;
}

const DUET_PREFIX_RE = /^v(\d+)\s*:\s*/i;
const BG_INLINE_RE = /\[bg\s*:\s*([^\]]+)\]/gi;
const TRAILING_PARENS_BG_RE = /^(.+?)\s*\(([^()]{2,80})\)\s*$/;

export function buildLyricsModel(params: {
    attribution?: string;
    gapThresholdMs?: number;
    insertGaps?: boolean;
    isInstrumental?: boolean;
    language?: string;
    lines: Line[];
    plainText?: string;
    provider: string;
    stripLeadingCredits?: boolean;
    syncLevelHint?: SyncLevel;
}): Lyrics {
    if (params.isInstrumental) {
        return {
            attribution: params.attribution,
            fetchedAt: Date.now(),
            isInstrumental: true,
            language: params.language,
            lines: [],
            plainText: '',
            provider: params.provider,
            syncLevel: 'line',
        };
    }

    const { lines, syncLevel } = normalizeLines(params.lines, {
        gapThresholdMs: params.gapThresholdMs,
        insertGaps: params.insertGaps,
        stripLeadingCredits: params.stripLeadingCredits,
        syncLevelHint: params.syncLevelHint,
    });

    const plainText =
        params.plainText?.trim() ||
        lines
            .filter((l) => !l.isGap && l.text.trim())
            .map((l) => l.text.trim())
            .join('\n');

    return {
        attribution: params.attribution,
        fetchedAt: Date.now(),
        isInstrumental: false,
        language: params.language,
        lines,
        plainText,
        provider: params.provider,
        syncLevel,
    };
}

export function calibrateLyricsSyncLevel(lyrics: Lyrics): Lyrics {
    if (lyrics.isInstrumental) return lyrics;
    if (lyrics.syncLevel !== 'word' && lyrics.syncLevel !== 'syllable') {
        return lyrics;
    }

    const sungLines = lyrics.lines.filter((l) => !l.isGap && l.text.trim().length > 0);
    if (!sungLines.length) return lyrics;

    const linesWithWordCues = sungLines.filter((l) => {
        if (!l.words || l.words.length === 0) return false;
        if (l.words.length === 1) {
            const wordTokens = l.text.trim().split(/\s+/).length;
            if (sungLines.length >= 4 && wordTokens > 1) return false;
            return l.words[0].startMs > 0 || l.words[0].endMs > 0;
        }
        const minStart = l.words[0].startMs;
        return l.words.some((w) => w.startMs > minStart || w.endMs > minStart);
    });

    const ratio = linesWithWordCues.length / sungLines.length;
    if (linesWithWordCues.length === 0 || (sungLines.length >= 4 && ratio < 0.35)) {
        return {
            ...lyrics,
            syncLevel: 'line',
        };
    }

    return lyrics;
}

export function extractVoiceAndBgFromText(rawText: string): {
    agent?: string;
    bgText?: string;
    text: string;
} {
    let text = rawText.replace(/\r/g, '').trim();
    let agent: string | undefined;

    const duetMatch = text.match(DUET_PREFIX_RE);
    if (duetMatch) {
        agent = `v${duetMatch[1]}`;
        text = text.slice(duetMatch[0].length).trim();
    }

    const bgParts: string[] = [];
    text = text
        .replace(BG_INLINE_RE, (_m, inner: string) => {
            const cleaned = inner.trim();
            if (cleaned) bgParts.push(cleaned);
            return '';
        })
        .replace(/\s{2,}/g, ' ')
        .trim();

    if (!bgParts.length) {
        const trailingMatch = text.match(TRAILING_PARENS_BG_RE);
        if (trailingMatch) {
            const main = trailingMatch[1].trim();
            const paren = trailingMatch[2].trim();
            // Treat trailing parentheticals as backing vocal hints unless clearly repeat notation
            if (main.length >= 3 && !/^(?:x?\d+|repeat|chorus|verse)$/i.test(paren)) {
                text = main;
                bgParts.push(paren);
            }
        }
    }

    return {
        agent,
        bgText: bgParts.length ? bgParts.join(' ') : undefined,
        text,
    };
}

export function hasUsableLyrics(
    lines: (Partial<Pick<Line, 'startMs' | 'words'>> & Pick<Line, 'isGap' | 'text'>)[],
    _plainText?: string,
    isInstrumental?: boolean,
): boolean {
    if (isInstrumental) return true;
    const contentLines = lines.filter((l) => !l.isGap && l.text.trim().length > 0);
    if (contentLines.length === 0) {
        return false;
    }

    const hasTimedSync = contentLines.some(
        (l) => (l.startMs ?? 0) > 0 || (l.words?.length ?? 0) > 0,
    );
    if (!hasTimedSync) {
        return false;
    }

    const nonMetadata = contentLines.filter((l) => !isMetadataCreditLine(l.text));
    if (nonMetadata.length === 0) return false;

    const nonPlaceholder = nonMetadata.filter((l) => !isPlaceholderText(l.text));
    if (nonPlaceholder.length === 0) return false;

    const cleanLines = nonPlaceholder.filter((l) => !isNoiseOrCorruptLine(l.text));
    if (cleanLines.length === 0) return false;
    if (cleanLines.length / nonPlaceholder.length < 0.6) return false;

    const totalChars = cleanLines.reduce((sum, l) => sum + l.text.trim().length, 0);
    return totalChars >= 2;
}

export function internalLyricsToEntries(lyrics: Lyrics): LyricsEntry[] {
    return lyrics.lines
        .filter((l) => !l.isGap)
        .map((l) => ({
            agent: l.agent,
            bgText: l.bgText,
            bgWords: l.bgWords?.map(wordToWordUnit),
            endTimeMs: l.endMs,
            isBackground: l.background,
            isGap: l.isGap,
            romanization: l.romanization,
            side: l.side,
            text: l.text,
            timeMs: l.startMs,
            translation: l.translation,
            words: l.words?.map(wordToWordUnit),
        }));
}

export function isFlatTimestamps(lines: Pick<Line, 'isGap' | 'startMs' | 'text'>[]): boolean {
    const nonEmpty = lines.filter((l) => !l.isGap && l.text.trim().length > 0);
    if (nonEmpty.length < 3) return false;
    const min = Math.min(...nonEmpty.map((l) => l.startMs));
    const max = Math.max(...nonEmpty.map((l) => l.startMs));
    return max - min <= FLAT_TOLERANCE_MS;
}

export function isMetadataCreditLine(text: string): boolean {
    const clean = text.trim();
    if (!clean) return true;
    return CREDIT_LINE_PATTERNS.some((re) => re.test(clean));
}

export function isNoiseOrCorruptLine(text: string): boolean {
    const clean = text.trim();
    if (!clean) return true;
    return CORRUPT_OR_NOISE_LINE_PATTERNS.some((re) => re.test(clean));
}

export function isPlaceholderText(text: string): boolean {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return false;
    return PLACEHOLDER_PATTERNS.some((re) => re.test(clean));
}

export function looksInstrumentalText(text: string): boolean {
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean) return false;
    return INSTRUMENTAL_PATTERNS.some((re) => re.test(clean));
}

export function lyricsEntriesToInternalLines(entries: LyricsEntry[]): Line[] {
    return entries.map((e) => ({
        agent: e.agent,
        background: e.isBackground,
        bgText: e.bgText,
        bgWords: e.bgWords?.map(wordUnitToWord),
        endMs: e.endTimeMs ?? 0,
        isGap: e.isGap,
        romanization: e.romanization,
        side: e.side,
        startMs: e.timeMs,
        text: e.text,
        translation: e.translation,
        words: e.words?.map(wordUnitToWord),
    }));
}

export function normalizeLines(
    rawLines: Line[],
    opts: {
        gapThresholdMs?: number;
        headerMeta?: TrackHeaderMeta;
        insertGaps?: boolean;
        stripLeadingCredits?: boolean;
        syncLevelHint?: SyncLevel;
    } = {},
): { lines: Line[]; syncLevel: SyncLevel } {
    const gapThresholdMs = opts.gapThresholdMs ?? DEFAULT_GAP_THRESHOLD_MS;
    const stripCredits = opts.stripLeadingCredits ?? true;

    const prepared: Line[] = [];
    for (const item of rawLines) {
        if (!item || item.isGap) {
            continue;
        }

        const cleanText = (item.text || '').replace(/\s+/g, ' ').trim();
        if (!cleanText && !item.bgText?.trim()) {
            continue;
        }

        prepared.push({
            ...item,
            endMs: Number.isFinite(item.endMs) ? Math.max(0, Math.round(item.endMs)) : 0,
            startMs: Number.isFinite(item.startMs) ? Math.max(0, Math.round(item.startMs)) : 0,
            text: cleanText,
        });
    }

    if (stripCredits) {
        // Strip leading title-artist banners, credit headers, and trailing credits
        let start = 0;
        let sawHeaderStrip = false;
        while (start < prepared.length) {
            const cur = prepared[start];
            if (isMetadataCreditLine(cur.text)) {
                start++;
                continue;
            }
            const next = prepared[start + 1];
            if (
                !sawHeaderStrip &&
                next &&
                isLeadingHeaderBanner(cur.text, next.text, opts.headerMeta)
            ) {
                sawHeaderStrip = true;
                start++;
                continue;
            }
            break;
        }
        let end = prepared.length;
        while (end > start && isMetadataCreditLine(prepared[end - 1].text)) {
            end--;
        }
        prepared.splice(end);
        prepared.splice(0, start);
    }

    if (!prepared.length) {
        return { lines: [], syncLevel: opts.syncLevelHint ?? 'line' };
    }

    const sorted = prepared.sort((a, b) => a.startMs - b.startMs);

    // Deduplicate identical consecutive lines at identical timestamps (preserving distinct translations)
    const deduped: Line[] = [];
    for (const line of sorted) {
        const prev = deduped[deduped.length - 1];
        if (
            prev &&
            !prev.isGap &&
            !line.isGap &&
            prev.startMs === line.startMs &&
            prev.text === line.text &&
            !line.background
        ) {
            if (line.translation && !prev.translation) prev.translation = line.translation;
            if (line.romanization && !prev.romanization) prev.romanization = line.romanization;
            if (line.words?.length && !prev.words?.length) prev.words = line.words;
            continue;
        }
        deduped.push(line);
    }

    const hasWordLevel = deduped.some((l) => (l.words?.length ?? 0) > 0);
    const hasAnyNonZeroSync = hasWordLevel || deduped.some((l) => !l.isGap && l.startMs > 0);
    if (!hasAnyNonZeroSync || isFlatTimestamps(deduped)) {
        // Untimed or flat timestamps are plain text; only line/word synced lyrics are supported.
        return { lines: [], syncLevel: 'line' };
    }

    const resolvedSync: SyncLevel = opts.syncLevelHint ?? (hasWordLevel ? 'word' : 'line');

    // Fill endMs monotonically and normalize word spans
    for (let i = 0; i < deduped.length; i++) {
        const line = deduped[i];
        const next = deduped[i + 1];
        if (i > 0 && line.startMs < deduped[i - 1].startMs) {
            line.startMs = deduped[i - 1].startMs;
        }
        if (line.endMs <= line.startMs) {
            const wordLastEnd = line.words?.length ? line.words[line.words.length - 1].endMs : 0;
            if (wordLastEnd > line.startMs) {
                line.endMs = wordLastEnd;
            } else if (next && next.startMs > line.startMs) {
                line.endMs = next.startMs;
            } else {
                line.endMs = line.startMs + 3000;
            }
        }
        line.words = normalizeWords(line.words, line.startMs, line.endMs);
        line.bgWords = normalizeWords(line.bgWords, line.startMs, line.endMs);
    }

    // Duet side assignment when multiple distinct agents appear
    const agents = Array.from(new Set(deduped.map((l) => l.agent).filter(Boolean)));
    if (agents.length > 1) {
        const firstAgent = agents[0];
        for (const line of deduped) {
            if (!line.side && line.agent) {
                line.side = line.agent === firstAgent ? 'start' : 'end';
            }
        }
    }

    if (opts.insertGaps === false) {
        return { lines: deduped.filter((l) => !l.isGap), syncLevel: resolvedSync };
    }

    // Insert gap markers for long instrumental breaks (>= gapThresholdMs)
    const withGaps: Line[] = [];
    for (let i = 0; i < deduped.length; i++) {
        const cur = deduped[i];
        if (cur.isGap) continue;
        if (i === 0 && cur.startMs >= gapThresholdMs) {
            withGaps.push({
                endMs: cur.startMs,
                isGap: true,
                startMs: 0,
                text: '',
            });
        }
        withGaps.push(cur);
        const next = deduped[i + 1];
        if (next && !next.isGap) {
            const gapStart = Math.max(cur.endMs, cur.startMs);
            const gapLen = next.startMs - gapStart;
            if (gapLen >= gapThresholdMs) {
                withGaps.push({
                    endMs: next.startMs,
                    isGap: true,
                    startMs: gapStart,
                    text: '',
                });
            }
        }
    }

    return { lines: withGaps, syncLevel: resolvedSync };
}

export function stripCandidateLeadingMetadata(
    lyrics: Lyrics,
    meta?: TrackHeaderMeta,
    provider?: string,
): Lyrics {
    if (lyrics.isInstrumental || provider === 'LocalFile' || !lyrics.lines.length) {
        return lyrics;
    }

    let first: Line | undefined;
    let second: Line | undefined;
    for (const line of lyrics.lines) {
        if (line.isGap || !line.text?.trim()) {
            continue;
        }
        if (!first) {
            first = line;
        } else {
            second = line;
            break;
        }
    }

    if (!first) {
        return lyrics;
    }

    const hasLeadingHeader =
        isMetadataCreditLine(first.text) ||
        (second !== undefined && isLeadingHeaderBanner(first.text, second.text, meta));
    if (!hasLeadingHeader) {
        return lyrics;
    }

    const { lines, syncLevel } = normalizeLines(lyrics.lines, {
        headerMeta: meta,
        insertGaps: true,
        stripLeadingCredits: true,
        syncLevelHint: lyrics.syncLevel,
    });

    const plainText = lines
        .filter((l) => !l.isGap && l.text.trim())
        .map((l) => l.text.trim())
        .join('\n');

    return {
        ...lyrics,
        lines,
        plainText,
        syncLevel,
    };
}

export function wordToWordUnit(w: Word): WordUnit {
    return {
        end: w.endMs / 1000,
        isBg: w.isBg,
        start: w.startMs / 1000,
        text: w.text,
    };
}

export function wordUnitToWord(w: WordUnit): Word {
    return {
        endMs: Math.round(w.end * 1000),
        isBg: w.isBg,
        startMs: Math.round(w.start * 1000),
        text: w.text,
    };
}

function isLeadingHeaderBanner(
    firstText: string,
    nextText: string,
    meta?: TrackHeaderMeta,
): boolean {
    if (HAS_DASH_SEPARATOR_RE.test(firstText) && isMetadataCreditLine(nextText)) {
        return true;
    }
    return matchesTrackTitleArtist(firstText, meta);
}

function matchesTrackTitleArtist(text: string, meta?: TrackHeaderMeta): boolean {
    if (!meta?.title || !meta.artists?.length) {
        return false;
    }
    const metaTitleNorm = normalizeBannerTitle(meta.title);
    if (!metaTitleNorm) {
        return false;
    }

    const metaArtists = splitArtists(meta.artists)
        .map((a) => normalizeCompareString(a))
        .filter((a) => a.length >= 2);
    if (!metaArtists.length) {
        return false;
    }

    const separatorRe = new RegExp(HAS_DASH_SEPARATOR_RE.source, 'g');
    for (const match of text.matchAll(separatorRe)) {
        const idx = match.index;
        if (idx === undefined) {
            continue;
        }
        const left = text.slice(0, idx).trim();
        const right = text.slice(idx + match[0].length).trim();
        if (!left || !right) {
            continue;
        }

        const leftNorm = normalizeBannerTitle(left);
        const titleMatch =
            leftNorm === metaTitleNorm ||
            (metaTitleNorm.length >= 3 &&
                leftNorm.length >= 3 &&
                (leftNorm.startsWith(metaTitleNorm) || metaTitleNorm.startsWith(leftNorm)));
        if (!titleMatch) {
            continue;
        }

        const rightNorm = normalizeCompareString(right);
        if (!rightNorm) {
            continue;
        }
        if (metaArtists.some((a) => rightNorm.includes(a) || a.includes(rightNorm))) {
            return true;
        }
    }

    return false;
}

function normalizeBannerTitle(raw: string): string {
    return normalizeCompareString(cleanSearchTitle(raw).replace(BANNER_NOISE_RE, ' '));
}

function normalizeWords(
    words: undefined | Word[],
    lineStartMs: number,
    lineEndMs: number,
): undefined | Word[] {
    if (!words?.length) return undefined;
    const cleaned = words
        .filter((w) => w && typeof w.text === 'string' && w.text.length > 0)
        .map((w) => ({
            ...w,
            endMs: Number.isFinite(w.endMs) ? Math.max(0, Math.round(w.endMs)) : 0,
            startMs: Number.isFinite(w.startMs) ? Math.max(0, Math.round(w.startMs)) : lineStartMs,
        }))
        .sort((a, b) => a.startMs - b.startMs);

    if (!cleaned.length) return undefined;

    for (let i = 0; i < cleaned.length; i++) {
        const cur = cleaned[i];
        const next = cleaned[i + 1];
        if (i > 0 && cur.startMs < cleaned[i - 1].startMs) {
            cur.startMs = cleaned[i - 1].startMs;
        }
        if (cur.endMs <= cur.startMs) {
            cur.endMs = next
                ? Math.max(cur.startMs + 80, next.startMs)
                : Math.max(cur.startMs + 250, lineEndMs);
        }
        if (cur.endMs < cur.startMs) cur.endMs = cur.startMs;
    }

    return cleaned;
}
