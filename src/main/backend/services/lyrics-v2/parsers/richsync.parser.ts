import type { Line, Lyrics, Word } from '../types';

import { buildLyricsModel, extractVoiceAndBgFromText } from './model-utils';

export interface KpoeResponse {
    KpoeTools?: string;
    lyrics?: KpoeLine[] | string;
    metadata?: {
        agents?: Record<string, { type?: string }>;
        album?: string;
        artist?: string;
        language?: string;
        source?: string;
        title?: string;
        totalDuration?: number | string;
    };
    plainLyrics?: string;
    syncedLyrics?: string;
    type?: string;
}

export interface SpicyLyricsBody {
    Content?: Array<SpicyLine | string>;
    Lines?: Array<SpicyStaticLineObj | string>;
    source?: string;
    Type?: string;
    UploadAttribution?:
        | string
        | {
              Maker?: { url?: string; username?: string };
              Uploader?: { url?: string; username?: string };
          };
}

export interface SpicyLyricsPayload extends SpicyLyricsBody {
    Body?: SpicyLyricsBody;
}

interface KpoeLine {
    duration?: number;
    element?: { singer?: string };
    syllabus?: KpoeSyllable[];
    text?: string;
    time?: number;
    transliteration?: {
        syllabus?: KpoeSyllable[];
        text?: string;
    };
}

interface KpoeSyllable {
    duration?: number;
    isBackground?: boolean;
    text?: string;
    time?: number;
}

interface MxmRichLine {
    l?: MxmRichWord[];
    te?: number;
    ts?: number;
    x?: string;
}

interface MxmRichWord {
    c?: string;
    o?: number;
}

interface SpicyLine {
    Background?: SpicyVocalGroup[];
    Content?: SpicySyllable[];
    EndTime?: number;
    Lead?: SpicyVocalGroup;
    Lines?: Array<SpicyStaticLineObj | string>;
    OppositeAligned?: boolean;
    StartTime?: number;
    Syllables?: SpicySyllable[];
    Text?: string;
    TranslatedText?: string;
    TransliteratedText?: string;
}

interface SpicyStaticLineObj {
    Text?: string;
    TranslatedText?: string;
    TransliteratedText?: string;
}

interface SpicySyllable {
    Background?: boolean;
    EndTime?: number;
    IsPartOfWord?: boolean;
    StartTime?: number;
    Text?: string;
    TranslatedText?: string;
    TransliteratedIsPartOfWord?: boolean;
    TransliteratedText?: string;
    Vocals?: SpicySyllable[];
}

interface SpicyVocalGroup {
    EndTime?: number;
    StartTime?: number;
    Syllables?: SpicySyllable[];
    TranslatedText?: string;
    TransliteratedText?: string;
}

/**
 * Parse YouLyPlus / KPOE v2 JSON response into normalized internal Lyrics.
 */
export function parseKpoeToLyrics(data: KpoeResponse, provider: string): Lyrics | null {
    if (!data) return null;

    if (Array.isArray(data.lyrics) && data.lyrics.length > 0) {
        const lines: Line[] = [];
        for (const item of data.lyrics) {
            const lineStartMs = Math.round(Number(item.time) || 0);
            const lineDurMs = Math.round(Number(item.duration) || 0);
            const lineEndMs = lineStartMs + Math.max(0, lineDurMs);

            const syllabus = Array.isArray(item.syllabus) ? item.syllabus : [];
            const mainWords: Word[] = [];
            const bgWords: Word[] = [];
            let mainText = '';
            let bgText = '';

            for (const syl of syllabus) {
                const txt = typeof syl.text === 'string' ? syl.text : '';
                if (!txt) continue;
                const wStart = Math.round(Number(syl.time) || lineStartMs);
                const wDur = Math.round(Number(syl.duration) || 0);
                const word: Word = {
                    endMs: wStart + Math.max(0, wDur),
                    isBg: syl.isBackground || undefined,
                    startMs: wStart,
                    text: txt,
                };
                if (syl.isBackground) {
                    bgWords.push(word);
                    bgText += txt;
                } else {
                    mainWords.push(word);
                    mainText += txt;
                }
            }

            const rawText =
                mainText.trim() || (typeof item.text === 'string' ? item.text.trim() : '');
            const cleanBg = bgText.trim() || undefined;
            if (!rawText && !cleanBg) continue;

            const isBgOnly = !rawText && Boolean(cleanBg);
            const finalText = isBgOnly ? cleanBg! : rawText;

            const romanText =
                item.transliteration?.text?.trim() ||
                item.transliteration?.syllabus
                    ?.map((s) => s.text || '')
                    .join('')
                    .trim() ||
                undefined;

            lines.push({
                agent: item.element?.singer || undefined,
                background: isBgOnly || undefined,
                bgText: isBgOnly ? undefined : cleanBg,
                bgWords: isBgOnly ? undefined : bgWords.length ? bgWords : undefined,
                endMs: lineEndMs,
                romanization: romanText,
                startMs: lineStartMs,
                text: finalText,
                words: isBgOnly
                    ? bgWords.length
                        ? bgWords
                        : undefined
                    : mainWords.length
                      ? mainWords
                      : undefined,
            });
        }

        if (lines.length > 0) {
            const typeLower = (data.type || '').toLowerCase();
            const hasWords = lines.some((l) => (l.words?.length ?? 0) > 0);
            return buildLyricsModel({
                attribution: data.metadata?.source,
                language: data.metadata?.language,
                lines,
                provider,
                stripLeadingCredits: false,
                syncLevelHint: hasWords
                    ? typeLower.includes('syllable')
                        ? 'syllable'
                        : 'word'
                    : typeLower === 'plain'
                      ? 'plain'
                      : 'line',
            });
        }
    }

    return null;
}

/**
 * Parse SimpMusic / Musixmatch richSyncLyrics JSON array into internal Lyrics.
 */
export function parseRichSyncJsonToLyrics(rawJson: string, provider: string): Lyrics | null {
    let parsed: MxmRichLine[];
    try {
        parsed = JSON.parse(rawJson);
    } catch {
        return null;
    }
    if (!Array.isArray(parsed) || parsed.length === 0) return null;

    // Detect whether word offset `o` is relative to line start `ts` or absolute seconds
    const hasAbsoluteOffsets = parsed.some(
        (line) =>
            typeof line.ts === 'number' &&
            line.ts > 5 &&
            Array.isArray(line.l) &&
            line.l.some((w) => typeof w.o === 'number' && w.o >= line.ts! - 0.1),
    );

    const lines: Line[] = [];
    for (const line of parsed) {
        const tsSec = Number(line.ts);
        if (!Number.isFinite(tsSec)) continue;
        const startMs = Math.round(tsSec * 1000);
        const endMs = Number.isFinite(line.te) ? Math.round(Number(line.te) * 1000) : startMs;

        const words: Word[] = [];
        let builtText = '';
        for (const w of line.l ?? []) {
            const c = typeof w.c === 'string' ? w.c : '';
            if (!c) continue;
            if (/^\s+$/.test(c) && words.length > 0) {
                words[words.length - 1].text += c;
                builtText += c;
                continue;
            }
            const oSec = Number(w.o ?? 0);
            const absSec = hasAbsoluteOffsets ? oSec : tsSec + oSec;
            const wStartMs = Math.max(0, Math.round(absSec * 1000));
            words.push({
                endMs: 0,
                startMs: wStartMs,
                text: c,
            });
            builtText += c;
        }

        const voice = extractVoiceAndBgFromText(builtText || line.x || '');
        if (!voice.text) continue;

        lines.push({
            agent: voice.agent,
            bgText: voice.bgText,
            endMs,
            startMs,
            text: voice.text,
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
 * Parse SpicyLyrics API payload supporting both `{ Body: { ... } }` envelope and unwrapped
 * bodies, `Lead.Syllables`, `Background` groups, `IsPartOfWord` spacing, and flat formats.
 */
export function parseSpicyLyricsToLyrics(
    payload: SpicyLyricsPayload,
    provider: string,
): Lyrics | null {
    const body: SpicyLyricsBody | undefined = payload?.Body ?? payload;
    if (!body) return null;

    const kindLower = (body.Type || '').toLowerCase();
    const rawItems: Array<SpicyLine | SpicyStaticLineObj | string> = Array.isArray(body.Content)
        ? body.Content
        : Array.isArray(body.Lines)
          ? body.Lines
          : [];

    if (!rawItems.length) return null;

    if (kindLower === 'static') {
        const plainLines: Line[] = [];
        for (const item of rawItems) {
            if (typeof item === 'string') {
                const text = item.trim();
                if (text) plainLines.push({ endMs: 0, startMs: 0, text });
                continue;
            }
            const obj = item as SpicyStaticLineObj | undefined;
            const text = String(obj?.Text ?? '').trim();
            if (!text) continue;
            plainLines.push({
                endMs: 0,
                romanization: obj?.TransliteratedText?.trim() || undefined,
                startMs: 0,
                text,
                translation: obj?.TranslatedText?.trim() || undefined,
            });
        }

        if (!plainLines.length) return null;
        return buildLyricsModel({
            attribution: formatSpicyAttribution(body),
            lines: plainLines,
            provider,
            stripLeadingCredits: false,
            syncLevelHint: 'plain',
        });
    }

    const scaleMs = detectSpicyTimeScaleMs(rawItems as Array<SpicyLine | string>);
    const lines: Line[] = [];

    for (const rawItem of rawItems) {
        if (!rawItem || typeof rawItem === 'string') continue;
        const item = rawItem as SpicyLine;

        // Lead vocal group (real SpicyLyrics API v1) OR flat Syllable/Content fields (legacy)
        const leadGroup = item.Lead;
        const rawLeadStart = leadGroup?.StartTime ?? item.StartTime ?? 0;
        const rawLeadEnd = leadGroup?.EndTime ?? item.EndTime ?? rawLeadStart;
        const leadStartMs = Math.max(0, Math.round(Number(rawLeadStart) * scaleMs));
        const leadEndMs = Math.max(leadStartMs, Math.round(Number(rawLeadEnd) * scaleMs));

        const leadSyls = leadGroup?.Syllables ?? item.Syllables ?? item.Content;
        const leadBuilt = buildSpicyWords(leadSyls, scaleMs, leadStartMs, leadEndMs, false);

        // Inline Background array on Syllable objects OR separate Background groups
        const bgGroupSyls = Array.isArray(item.Background)
            ? item.Background.flatMap((g) => g?.Syllables ?? [])
            : [];
        const inlineBgWords = leadBuilt.words.filter((w) => w.isBg);
        const leadMainWords = leadBuilt.words.filter((w) => !w.isBg);

        const bgFromGroups = buildSpicyWords(bgGroupSyls, scaleMs, leadStartMs, leadEndMs, true);
        const bgWords = bgFromGroups.words.length
            ? bgFromGroups.words
            : inlineBgWords.length
              ? inlineBgWords
              : undefined;
        const bgText =
            bgFromGroups.text ||
            (inlineBgWords.length
                ? inlineBgWords
                      .map((w) => w.text)
                      .join('')
                      .replace(/\s+/g, ' ')
                      .trim()
                : undefined);

        const mainText = (
            leadMainWords.length
                ? leadMainWords
                      .map((w) => w.text)
                      .join('')
                      .replace(/\s+/g, ' ')
                      .trim()
                : leadBuilt.text || item.Text || ''
        ).trim();

        const isBgOnly = !mainText && Boolean(bgText);
        const finalText = isBgOnly ? bgText! : mainText;
        if (!finalText) continue;

        const romanization =
            (leadGroup?.TransliteratedText || item.TransliteratedText)?.trim() ||
            buildSpicyTransliteration(leadSyls);
        const translation = (leadGroup?.TranslatedText || item.TranslatedText)?.trim() || undefined;

        lines.push({
            agent: item.OppositeAligned ? 'v2' : undefined,
            background: isBgOnly || undefined,
            bgText: isBgOnly ? undefined : bgText,
            bgWords: isBgOnly ? undefined : bgWords,
            endMs: leadEndMs,
            romanization,
            side: item.OppositeAligned ? 'end' : undefined,
            startMs: leadStartMs,
            text: finalText,
            translation,
            words: isBgOnly
                ? bgWords
                : leadMainWords.length
                  ? leadMainWords
                  : leadBuilt.words.length
                    ? leadBuilt.words
                    : undefined,
        });
    }

    if (!lines.length) return null;
    const hasWords = lines.some((l) => (l.words?.length ?? 0) > 0);
    return buildLyricsModel({
        attribution: formatSpicyAttribution(body),
        lines,
        provider,
        stripLeadingCredits: false,
        syncLevelHint: hasWords ? 'syllable' : 'line',
    });
}

function buildSpicyTransliteration(syllables: SpicySyllable[] | undefined): string | undefined {
    if (!Array.isArray(syllables) || !syllables.length) return undefined;
    const parts: string[] = [];
    for (let i = 0; i < syllables.length; i++) {
        const s = syllables[i];
        const raw = typeof s?.TransliteratedText === 'string' ? s.TransliteratedText : '';
        if (!raw) continue;
        let part = raw;
        const nextRaw = syllables[i + 1]?.TransliteratedText ?? '';
        const isPartOfWord = s.TransliteratedIsPartOfWord ?? s.IsPartOfWord;
        if (
            isPartOfWord === false &&
            i < syllables.length - 1 &&
            !/\s$/.test(part) &&
            !/^\s/.test(nextRaw)
        ) {
            part += ' ';
        }
        parts.push(part);
    }
    const joined = parts.join('').replace(/\s+/g, ' ').trim();
    return joined || undefined;
}

function buildSpicyWords(
    syllables: SpicySyllable[] | undefined,
    scaleMs: number,
    fallbackStartMs: number,
    fallbackEndMs: number,
    isBg: boolean,
): { text: string; words: Word[] } {
    if (!Array.isArray(syllables) || !syllables.length) {
        return { text: '', words: [] };
    }

    const words: Word[] = [];
    for (let i = 0; i < syllables.length; i++) {
        const s = syllables[i];
        if (!s || typeof s.Text !== 'string') continue;
        let text = s.Text;
        if (!text) continue;

        const nextText = syllables[i + 1]?.Text ?? '';
        // When IsPartOfWord is explicitly false, preserve a word boundary space if not already spaced
        if (
            s.IsPartOfWord === false &&
            i < syllables.length - 1 &&
            !/\s$/.test(text) &&
            !/^\s/.test(nextText)
        ) {
            text += ' ';
        }

        const startMs =
            typeof s.StartTime === 'number' && Number.isFinite(s.StartTime)
                ? Math.max(0, Math.round(s.StartTime * scaleMs))
                : fallbackStartMs;
        const endMs =
            typeof s.EndTime === 'number' && Number.isFinite(s.EndTime)
                ? Math.max(startMs, Math.round(s.EndTime * scaleMs))
                : fallbackEndMs > startMs
                  ? fallbackEndMs
                  : startMs;

        words.push({
            endMs,
            isBg: isBg || s.Background || undefined,
            startMs,
            text,
        });
    }

    const joined = words
        .map((w) => w.text)
        .join('')
        .replace(/\s+/g, ' ')
        .trim();
    return { text: joined, words };
}

function collectSpicyTimestamps(items: Array<SpicyLine | string>): number[] {
    const nums: number[] = [];
    const pushIfFinite = (v: unknown) => {
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0) nums.push(v);
    };
    for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        pushIfFinite(item.StartTime);
        pushIfFinite(item.EndTime);
        pushIfFinite(item.Lead?.StartTime);
        pushIfFinite(item.Lead?.EndTime);
        for (const s of item.Lead?.Syllables ?? item.Syllables ?? item.Content ?? []) {
            pushIfFinite(s?.StartTime);
            pushIfFinite(s?.EndTime);
        }
        for (const bg of item.Background ?? []) {
            pushIfFinite(bg?.StartTime);
            pushIfFinite(bg?.EndTime);
            for (const s of bg?.Syllables ?? []) {
                pushIfFinite(s?.StartTime);
                pushIfFinite(s?.EndTime);
            }
        }
    }
    return nums;
}

/**
 * Determine whether SpicyLyrics numeric timestamps are seconds or milliseconds.
 * Fractional numbers always indicate seconds; integers >= 1000 indicate milliseconds.
 */
function detectSpicyTimeScaleMs(items: Array<SpicyLine | string>): number {
    const nums = collectSpicyTimestamps(items);
    if (!nums.length) return 1000;
    if (nums.some((n) => !Number.isInteger(n))) {
        return 1000;
    }
    const maxVal = Math.max(...nums);
    return maxVal >= 1000 ? 1 : 1000;
}

function formatSpicyAttribution(body: SpicyLyricsBody): string | undefined {
    if (typeof body.UploadAttribution === 'string') return body.UploadAttribution;
    const uploader = body.UploadAttribution?.Uploader?.username;
    const maker = body.UploadAttribution?.Maker?.username;
    if (uploader && maker) return `SpicyLyrics (${maker} / ${uploader})`;
    if (maker || uploader) return `SpicyLyrics (${maker || uploader})`;
    return body.source;
}
