import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import type {
    Line,
    Lyrics,
    LyricsProvider,
    NormalizedTrackQuery,
    ProviderResult,
    Word,
} from '../types';

import { formatTimeMs, parseLrcToLyrics } from '../parsers/lrc.parser';
import { buildLyricsModel, isFlatTimestamps } from '../parsers/model-utils';
import { parseTtmlToLyrics } from '../parsers/ttml.parser';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

const LYRIC_TAG_IDS = new Set(['©lyr', 'LYRICS', 'Lyrics', 'ULT', 'UNSYNCEDLYRICS', 'USLT']);
const CP1252_HIGH = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•\u2013\u2014˜™š›œ\u009DžŸ';
const CP1252_BYTE = new Map([...CP1252_HIGH].map((ch, i) => [ch, 0x80 + i]));
const LRC_STAMP_RE = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/;

function fixMojibake(text: string): string {
    if (!text || !/[\u0080-\u00ff]/.test(text)) return text;
    const bytes = new Uint8Array(text.length);
    for (let i = 0; i < text.length; i++) {
        const code = text.charCodeAt(i);
        if (code <= 0xff) bytes[i] = code;
        else {
            const mapped = CP1252_BYTE.get(text[i]);
            if (mapped === undefined) return text;
            bytes[i] = mapped;
        }
    }
    try {
        const utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
        if (utf8 !== text && [...utf8].some((ch) => (ch.codePointAt(0) ?? 0) > 0x7f)) return utf8;
    } catch {
        // not UTF-8 encoded bytes read as Latin-1
    }
    const highCount = (text.match(/[\u00c0-\u00ff]/g) || []).length;
    const letterCount = (text.match(/\p{L}/gu) || []).length;
    if (highCount >= 3 && highCount / Math.max(1, letterCount) > 0.5) {
        try {
            const cp1251 = new TextDecoder('windows-1251').decode(bytes);
            if ((cp1251.match(/[\u0400-\u04ff]/g) || []).length >= highCount * 0.8) return cp1251;
        } catch {
            // ignore unsupported decoder environment
        }
    }
    return text;
}

function parseLokalPrivateTag(jsonText: string, provider: string): Lyrics | null {
    try {
        const parsed = JSON.parse(jsonText) as {
            lines?: Array<{
                a?: string;
                b?: string;
                bw?: Array<[string, number, null | number, number?]>;
                d?: 'e';
                e?: null | number;
                t: number;
                tb?: string;
                tr?: string;
                w?: Array<[string, number, null | number, number?]>;
                x: string;
            }>;
            lokal?: number;
            sync?: string;
        };
        if (!parsed?.lokal || !Array.isArray(parsed.lines) || !parsed.lines.length) return null;

        const lines: Line[] = parsed.lines.map((entry) => {
            const mapWords = (
                arr?: Array<[string, number, null | number, number?]>,
            ): undefined | Word[] => {
                if (!arr?.length) return undefined;
                return arr.map(([word, startS, endS, space]) => ({
                    endMs: Math.round((endS ?? startS + 0.25) * 1000),
                    startMs: Math.round(startS * 1000),
                    text: `${word}${space ? ' ' : ''}`,
                }));
            };
            return {
                agent: entry.a,
                bgText: entry.b,
                bgWords: mapWords(entry.bw),
                endMs: entry.e != null ? Math.round(entry.e * 1000) : 0,
                romanization: undefined,
                side: entry.d === 'e' ? 'end' : undefined,
                startMs: Math.round(entry.t * 1000),
                text: entry.x || '',
                translation: entry.tr,
                words: mapWords(entry.w),
            };
        });

        const hasWords = lines.some((l) => (l.words?.length ?? 0) > 0);
        return buildLyricsModel({
            lines,
            provider,
            stripLeadingCredits: false,
            syncLevelHint: hasWords ? (parsed.sync === 'syllable' ? 'syllable' : 'word') : 'line',
        });
    } catch {
        return null;
    }
}

async function readEmbeddedLyrics(
    audioPath: string,
    provider: string,
): Promise<{ isrc?: string; lyrics: Lyrics | null }> {
    const mm = await import('music-metadata');
    const meta = await mm.parseFile(audioPath, { duration: true, skipCovers: true });
    const isrc = meta.common?.isrc?.[0];

    const nativeFlat = Object.values(meta.native || {}).flat();

    // Check rich private LOKAL_LYRICS tag first if present
    for (const tag of nativeFlat) {
        if (!tag) continue;
        const val = tag.value as string | undefined | { description?: string; text?: string };
        const isPrivate =
            tag.id === 'LOKAL_LYRICS' ||
            tag.id === 'TXXX:LOKAL_LYRICS' ||
            (tag.id === 'TXXX' && typeof val === 'object' && val?.description === 'LOKAL_LYRICS');
        if (isPrivate) {
            const raw = typeof val === 'string' ? val : val?.text;
            if (raw) {
                const parsed = parseLokalPrivateTag(raw, provider);
                if (parsed) return { isrc, lyrics: parsed };
            }
        }
    }

    const texts: string[] = [];
    const sylts: Array<{
        syncText?: Array<{ text?: string; timestamp?: number }>;
        timeStampFormat?: number;
    }> = [];

    const commonLyrics: unknown = meta.common?.lyrics;
    const entries: unknown[] = Array.isArray(commonLyrics)
        ? commonLyrics
        : commonLyrics
          ? [commonLyrics]
          : [];
    for (const entry of entries) {
        if (typeof entry === 'string' && entry.trim()) {
            texts.push(entry);
        } else if (entry && typeof entry === 'object') {
            if (
                typeof (entry as { text?: string }).text === 'string' &&
                (entry as { text: string }).text.trim()
            ) {
                texts.push((entry as { text: string }).text);
            }
            if (Array.isArray((entry as { syncText?: unknown[] }).syncText)) {
                sylts.push(
                    entry as {
                        syncText?: Array<{ text?: string; timestamp?: number }>;
                        timeStampFormat?: number;
                    },
                );
            }
        }
    }

    for (const tag of nativeFlat) {
        if (!tag) continue;
        if (LYRIC_TAG_IDS.has(tag.id)) {
            const v = tag.value as string | undefined | { text?: string };
            const txt = typeof v === 'string' ? v : typeof v?.text === 'string' ? v.text : '';
            if (txt.trim()) texts.push(txt);
        }
        if (tag.id === 'SYLT' && tag.value && !sylts.includes(tag.value as never)) {
            sylts.push(tag.value as never);
        }
    }

    const cleaned = texts.map((t) => fixMojibake(t).replace(/\r\n?/g, '\n').trim()).filter(Boolean);
    const synced = cleaned.filter((t) => LRC_STAMP_RE.test(t));
    if (synced.length > 0) {
        // Prefer richer tag containing [bg:] or word timestamps
        const best = synced.reduce((a, b) => {
            const score = (s: string) =>
                (/<\d{1,3}:\d{2}/.test(s) ? 10 : 0) + (s.match(/^\s*\[bg\s*:/gim) || []).length;
            return score(b) > score(a) ? b : a;
        });
        return { isrc, lyrics: parseLrcToLyrics(best, { provider }) };
    }

    for (const sylt of sylts) {
        const lrc = syltToLrc(sylt);
        if (lrc) {
            return { isrc, lyrics: parseLrcToLyrics(lrc, { provider }) };
        }
    }

    if (cleaned[0]) {
        return {
            isrc,
            lyrics: parseLrcToLyrics(cleaned[0], { provider, syncLevelHint: 'plain' }),
        };
    }

    return { isrc, lyrics: null };
}

async function readSidecarLyrics(audioPath: string, provider: string): Promise<Lyrics | null> {
    const parsedPath = path.parse(audioPath);
    const exts = ['.ttml', '.elrc', '.lrc', '.txt'] as const;

    for (const ext of exts) {
        const candidatePath = path.join(parsedPath.dir, `${parsedPath.name}${ext}`);
        if (!existsSync(candidatePath)) continue;
        try {
            const content = await readFile(candidatePath, 'utf-8');
            if (!content.trim()) continue;
            if (ext === '.ttml') {
                const parsed = parseTtmlToLyrics(content, provider);
                if (parsed && parsed.lines.length > 0) return parsed;
            } else {
                const parsed = parseLrcToLyrics(content, {
                    provider,
                    syncLevelHint: ext === '.txt' ? 'plain' : undefined,
                });
                if (parsed.lines.length > 0 && !isFlatTimestamps(parsed.lines)) {
                    return parsed;
                }
                if (parsed.lines.length > 0) return parsed;
            }
        } catch {
            // Try next sidecar extension
        }
    }
    return null;
}

function syltToLrc(tag: {
    syncText?: Array<{ text?: string; timestamp?: number }>;
    timeStampFormat?: number;
}): null | string {
    if (!tag || !Array.isArray(tag.syncText) || !tag.syncText.length) return null;
    if (tag.timeStampFormat !== 2) return null;
    const rows = tag.syncText
        .filter((l) => l && typeof l.timestamp === 'number')
        .map(
            (l) =>
                `${formatTimeMs(l.timestamp!)}${fixMojibake(String(l.text || ''))
                    .replace(/[\r\n]+/g, ' ')
                    .trim()}`,
        );
    return rows.length ? rows.join('\n') : null;
}

export const LocalFileProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'word',
        needsDuration: false,
        needsIsrc: false,
        needsLocalFile: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            if (signal.aborted) return { kind: 'error', reason: 'Aborted', retryable: true };
            const filePath = q.filePath;
            if (!filePath || /^https?:\/\//i.test(filePath) || !existsSync(filePath)) {
                return { kind: 'not_found' };
            }

            const sidecar = await readSidecarLyrics(filePath, this.id);
            if (signal.aborted) return { kind: 'error', reason: 'Aborted', retryable: true };
            if (sidecar) {
                return foundOrNotFound(
                    buildRawCandidate({
                        lyrics: sidecar,
                        provider: this.id,
                        query: q,
                        topPriority: true,
                        trust: this.trust,
                    }),
                );
            }

            const embedded = await readEmbeddedLyrics(filePath, this.id);
            if (!embedded.lyrics) return { kind: 'not_found' };

            return foundOrNotFound(
                buildRawCandidate({
                    lyrics: embedded.lyrics,
                    matched: {
                        artists: q.artists,
                        durationMs: q.durationMs,
                        isrc: embedded.isrc ?? q.isrc,
                        title: q.title,
                    },
                    provider: this.id,
                    query: q,
                    topPriority: true,
                    trust: this.trust,
                }),
            );
        });
    },
    id: 'LocalFile',
    name: 'Local File (Sidecar / Embedded)',

    trust: 'verified',
};
