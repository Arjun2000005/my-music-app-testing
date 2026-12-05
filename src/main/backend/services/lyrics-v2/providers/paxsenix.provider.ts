import type {
    Line,
    Lyrics,
    LyricsLogger,
    LyricsProvider,
    NormalizedTrackQuery,
    ProviderResult,
    ProviderSearchHit,
    Word,
} from '../types';

import { fetchJson } from '../http';
import { parseLrcToLyrics } from '../parsers/lrc.parser';
import { buildLyricsModel } from '../parsers/model-utils';
import { parseTtmlToLyrics } from '../parsers/ttml.parser';
import { computeArtistSimilarity, computeTitleSimilarity } from '../scoring';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

const BASE_URL = 'https://api.paxsenix.org';

interface PaxsenixContentItem {
    background?: boolean;
    backgroundText?: PaxsenixWordToken[];
    endtime?: number;
    oppositeTurn?: boolean;
    text?: PaxsenixWordToken[] | string;
    timestamp?: number;
}

interface PaxsenixGeniusResponse {
    artist?: string;
    lyrics?: string;
    ok?: boolean;
    title?: string;
}

interface PaxsenixLrcGetResponse {
    lyrics?: string[];
    ok?: boolean;
}

interface PaxsenixLyricsResponse {
    content?: PaxsenixContentItem[];
    elrc?: string;
    elrcMultiPerson?: string;
    error?: string;
    lrc?: string;
    message?: string;
    ok?: boolean;
    plain?: string;
    ttml?: string;
    ttmlContent?: string;
    type?: string;
}

interface PaxsenixSearchResult {
    album?: string;
    albumName?: string;
    artist?: string;
    artistName?: string;
    artists?: Array<{ name?: string }> | string | string[];
    artwork?: string;
    duration?: number;
    durationInMillis?: number;
    durationMs?: number;
    hasLyrics?: boolean;
    id?: number | string;
    isrc?: string;
    name?: string;
    playParams?: { id?: string; kind?: string };
    songName?: string;
    title?: string;
    trackName?: string;
    url?: string;
}

interface PaxsenixWordToken {
    endtime?: number;
    part?: boolean;
    text?: string;
    timestamp?: number;
}

export function parsePaxsenixPayloadToLyrics(
    payload: PaxsenixLyricsResponse,
    providerId: string,
): Lyrics | null {
    if (Array.isArray(payload.content) && payload.content.length > 0) {
        const hasTurns = payload.content.some((item) => item?.oppositeTurn === true);
        const lines: Line[] = [];
        let hasWords = false;

        for (const item of payload.content) {
            if (!item || typeof item !== 'object') continue;
            const startMs =
                typeof item.timestamp === 'number' && Number.isFinite(item.timestamp)
                    ? Math.max(0, Math.round(item.timestamp))
                    : 0;
            const endMs =
                typeof item.endtime === 'number' && Number.isFinite(item.endtime)
                    ? Math.max(startMs, Math.round(item.endtime))
                    : startMs;
            const side: Line['side'] = hasTurns ? (item.oppositeTurn ? 'end' : 'start') : undefined;

            const bgParsed = Array.isArray(item.backgroundText)
                ? parseWordTokens(item.backgroundText, startMs, endMs, true)
                : { text: '', words: [] as Word[] };

            if (Array.isArray(item.text)) {
                const mainParsed = parseWordTokens(
                    item.text,
                    startMs,
                    endMs,
                    Boolean(item.background),
                );
                if (!mainParsed.text) continue;
                hasWords = hasWords || mainParsed.words.length > 0;
                lines.push({
                    background: item.background || undefined,
                    bgText: bgParsed.text || undefined,
                    bgWords: bgParsed.words.length ? bgParsed.words : undefined,
                    endMs,
                    side,
                    startMs,
                    text: mainParsed.text,
                    words: mainParsed.words.length ? mainParsed.words : undefined,
                });
            } else if (typeof item.text === 'string' && item.text.trim()) {
                lines.push({
                    background: item.background || undefined,
                    bgText: bgParsed.text || undefined,
                    bgWords: bgParsed.words.length ? bgParsed.words : undefined,
                    endMs,
                    side,
                    startMs,
                    text: item.text.trim(),
                });
            }
        }

        if (lines.length > 0) {
            const typeLower = (payload.type || '').toLowerCase();
            return buildLyricsModel({
                lines,
                provider: providerId,
                syncLevelHint: hasWords
                    ? typeLower.includes('word')
                        ? 'word'
                        : 'syllable'
                    : 'line',
            });
        }
    }

    const ttml = payload.ttmlContent || payload.ttml;
    if (ttml) return parseTtmlToLyrics(ttml, providerId);
    if (payload.elrcMultiPerson)
        return parseLrcToLyrics(payload.elrcMultiPerson, { provider: providerId });
    if (payload.elrc) return parseLrcToLyrics(payload.elrc, { provider: providerId });
    if (payload.lrc) return parseLrcToLyrics(payload.lrc, { provider: providerId });
    if (payload.plain) {
        return parseLrcToLyrics(payload.plain, {
            provider: providerId,
            syncLevelHint: 'plain',
        });
    }

    return null;
}

function buildAuthHeaders(apiKey: string): Record<string, string> {
    return {
        Accept: 'application/json',
        Authorization: `Bearer ${apiKey}`,
    };
}

function extractHitArtists(hit: PaxsenixSearchResult): string[] {
    if (typeof hit.artistName === 'string' && hit.artistName.trim()) {
        return [hit.artistName.trim()];
    }
    if (typeof hit.artist === 'string' && hit.artist.trim()) {
        return [hit.artist.trim()];
    }
    if (typeof hit.artists === 'string' && hit.artists.trim()) {
        return [hit.artists.trim()];
    }
    if (Array.isArray(hit.artists)) {
        return hit.artists
            .map((a) => (typeof a === 'string' ? a : a?.name || ''))
            .map((s) => s.trim())
            .filter(Boolean);
    }
    return [];
}

function extractHitId(hit: PaxsenixSearchResult): string {
    const direct = hit.id ?? hit.playParams?.id;
    if (direct !== undefined && direct !== null) {
        const s = String(direct).trim();
        if (s) return s;
    }
    if (typeof hit.url === 'string' && hit.url) {
        const match = hit.url.match(/[?&]i=(\d+)/);
        if (match?.[1]) return match[1];
    }
    return '';
}

function extractHitTitle(hit: PaxsenixSearchResult): string {
    return (hit.trackName || hit.songName || hit.name || hit.title || '').trim();
}

function extractSearchResults(
    raw: unknown,
):
    | { hits: PaxsenixSearchResult[]; kind: 'ok' }
    | { kind: 'empty' }
    | { kind: 'error'; reason: string; retryable: boolean }
    | { kind: 'malformed' } {
    if (raw === null || raw === undefined) return { kind: 'empty' };
    if (Array.isArray(raw)) return { hits: raw as PaxsenixSearchResult[], kind: 'ok' };
    if (typeof raw !== 'object') return { kind: 'malformed' };

    const obj = raw as Record<string, unknown>;
    if (obj.ok === false) {
        const error = typeof obj.error === 'string' ? obj.error : undefined;
        const message = typeof obj.message === 'string' ? obj.message : undefined;
        return {
            kind: 'error',
            reason: message || error || 'Paxsenix API error',
            retryable: !isAuthErrorCode(error, message),
        };
    }

    const list = Array.isArray(obj.results)
        ? obj.results
        : Array.isArray(obj.data)
          ? obj.data
          : Array.isArray(obj.songs)
            ? obj.songs
            : null;

    if (!list) return { kind: 'malformed' };
    return { hits: list as PaxsenixSearchResult[], kind: 'ok' };
}

async function fetchGeniusFallback(
    q: NormalizedTrackQuery,
    searchQuery: string,
    headers: Record<string, string>,
    signal: AbortSignal,
    ctx: undefined | { logger?: LyricsLogger },
): Promise<null | ProviderResult> {
    const url = `${BASE_URL}/lyrics/genius?q=${encodeURIComponent(searchQuery)}`;
    const res = await fetchJson<PaxsenixGeniusResponse>(url, {
        headers,
        logger: ctx?.logger,
        signal,
        timeoutMs: 4500,
    });
    const payload = res.data;
    if (!payload || payload.ok === false || typeof payload.lyrics !== 'string') return null;

    const titleSim = payload.title ? computeTitleSimilarity(q, payload.title) : 1;
    const artistSim =
        payload.artist && q.artists.length ? computeArtistSimilarity(q, [payload.artist]) : 1;
    if (titleSim < 0.6 || artistSim < 0.5) return null;

    const parsed = parseLrcToLyrics(payload.lyrics, {
        attribution: 'Genius (via Paxsenix)',
        provider: 'Paxsenix',
        syncLevelHint: 'plain',
    });
    if (!parsed) return null;

    const found = foundOrNotFound(
        buildRawCandidate({
            lyrics: parsed,
            matched: {
                artists: payload.artist ? [payload.artist] : q.artists,
                title: payload.title || q.title,
            },
            provider: 'Paxsenix',
            query: q,
            trust: 'provisional',
        }),
    );
    return found.kind === 'found' ? found : null;
}

async function fetchLrcGetFallback(
    q: NormalizedTrackQuery,
    searchQuery: string,
    headers: Record<string, string>,
    signal: AbortSignal,
    ctx: undefined | { logger?: LyricsLogger },
    topMeta?: { artists: string[]; durationMs?: number; title: string },
): Promise<null | ProviderResult> {
    const lrcUrl = `${BASE_URL}/lyrics/lrcget?q=${encodeURIComponent(searchQuery)}`;
    const lrcRes = await fetchJson<PaxsenixLrcGetResponse>(lrcUrl, {
        headers,
        logger: ctx?.logger,
        signal,
        timeoutMs: 4500,
    });
    const list = lrcRes.data?.lyrics;
    if (!Array.isArray(list) || !list.length) return null;

    let bestLyrics: Lyrics | null = null;
    for (const rawEntry of list.slice(0, 8)) {
        if (typeof rawEntry !== 'string' || !rawEntry.trim()) continue;
        const taggedTitle = lrcTagValue(rawEntry, 'ti');
        const taggedArtist = lrcTagValue(rawEntry, 'ar');
        if (taggedTitle && computeTitleSimilarity(q, taggedTitle) < 0.45) continue;
        if (taggedArtist && q.artists.length && computeArtistSimilarity(q, [taggedArtist]) < 0.35) {
            continue;
        }
        const parsed = parseLrcToLyrics(rawEntry, { provider: 'Paxsenix' });
        if (!parsed) continue;
        if (parsed.syncLevel === 'line') {
            bestLyrics = parsed;
            break;
        }
        if (!bestLyrics) bestLyrics = parsed;
    }

    if (!bestLyrics) return null;
    const res = foundOrNotFound(
        buildRawCandidate({
            lyrics: bestLyrics,
            matched: {
                artists: topMeta?.artists?.length ? topMeta.artists : q.artists,
                durationMs: topMeta?.durationMs,
                title: topMeta?.title || q.title,
            },
            provider: 'Paxsenix',
            query: q,
            trust: 'provisional',
        }),
    );
    return res.kind === 'found' ? res : null;
}

async function fetchPaxsenixAppleMusicById(
    trackId: string,
    matchedMeta: {
        artists: string[];
        durationMs?: number;
        isrc?: string;
        title: string;
    },
    q: NormalizedTrackQuery,
    headers: Record<string, string>,
    signal: AbortSignal,
    ctx?: Parameters<LyricsProvider['fetch']>[2],
): Promise<null | ProviderResult> {
    const lyrUrl = `${BASE_URL}/lyrics/applemusic?id=${encodeURIComponent(trackId)}`;
    const lyrRes = await fetchJson<PaxsenixLyricsResponse>(lyrUrl, {
        headers,
        logger: ctx?.logger,
        signal,
        timeoutMs: 4500,
    });
    const payload = lyrRes.data;
    if (payload === null || payload === undefined) return null;
    if (typeof payload !== 'object' || Array.isArray(payload)) {
        return {
            kind: 'error',
            reason: 'Malformed Paxsenix lyrics response',
            retryable: true,
        };
    }
    if (payload.ok === false) {
        if (isAuthErrorCode(payload.error, payload.message)) {
            return {
                kind: 'error',
                reason: payload.message || payload.error || 'Paxsenix unauthorized',
                retryable: false,
            };
        }
        return null;
    }

    const lyrics = parsePaxsenixPayloadToLyrics(payload, 'Paxsenix');
    if (!lyrics) return null;

    return foundOrNotFound(
        buildRawCandidate({
            lyrics,
            matched: matchedMeta,
            provider: 'Paxsenix',
            query: q,
            trust: 'verified',
        }),
    );
}

function isAuthErrorCode(error?: string, message?: string): boolean {
    const combined = `${error || ''} ${message || ''}`;
    return /key_required|invalid_key|api key|unauthori|forbidden/i.test(combined);
}

function lrcTagValue(raw: string, tag: string): string | undefined {
    const m = raw.match(new RegExp(`\\[${tag}:([^\\]]+)\\]`, 'i'));
    return m?.[1]?.trim() || undefined;
}

function normalizeDurationMs(rawDuration: unknown): number | undefined {
    if (typeof rawDuration !== 'number' || !Number.isFinite(rawDuration) || rawDuration <= 0) {
        return undefined;
    }
    return rawDuration > 10_000 ? Math.round(rawDuration) : Math.round(rawDuration * 1000);
}

function parseWordTokens(
    tokens: PaxsenixWordToken[] | undefined,
    fallbackStartMs: number,
    fallbackEndMs: number,
    isBg: boolean,
): { text: string; words: Word[] } {
    if (!Array.isArray(tokens) || !tokens.length) {
        return { text: '', words: [] };
    }

    const words: Word[] = [];
    for (let i = 0; i < tokens.length; i++) {
        const tok = tokens[i];
        if (!tok || typeof tok.text !== 'string') continue;
        let text = tok.text;
        if (!text) continue;

        const nextText = tokens[i + 1]?.text ?? '';
        if (
            tok.part !== true &&
            i < tokens.length - 1 &&
            !/\s$/.test(text) &&
            !/^\s/.test(nextText)
        ) {
            text += ' ';
        }

        const startMs =
            typeof tok.timestamp === 'number' && Number.isFinite(tok.timestamp)
                ? Math.max(0, Math.round(tok.timestamp))
                : fallbackStartMs;
        const endMs =
            typeof tok.endtime === 'number' && Number.isFinite(tok.endtime)
                ? Math.max(startMs, Math.round(tok.endtime))
                : fallbackEndMs > startMs
                  ? fallbackEndMs
                  : startMs;

        words.push({
            endMs,
            isBg: isBg || undefined,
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

function rankSearchHits(
    hits: PaxsenixSearchResult[],
    q: NormalizedTrackQuery,
): Array<{
    artists: string[];
    durationMs?: number;
    hit: PaxsenixSearchResult;
    id: string;
    title: string;
}> {
    return hits
        .map((hit) => {
            const id = extractHitId(hit);
            const title = extractHitTitle(hit);
            const artists = extractHitArtists(hit);
            const durationMs = normalizeDurationMs(
                hit.durationMs ?? hit.durationInMillis ?? hit.duration,
            );
            const titleSim = title ? computeTitleSimilarity(q, title) : 0;
            const artistSim =
                artists.length && q.artists.length ? computeArtistSimilarity(q, artists) : 0.5;
            const durPenalty =
                q.durationMs && durationMs && Math.abs(durationMs - q.durationMs) > 10_000
                    ? -0.35
                    : 0;
            const noLyricsPenalty = hit.hasLyrics === false ? -0.25 : 0;
            return {
                artists,
                durationMs,
                hit,
                id,
                score: titleSim * 0.65 + artistSim * 0.35 + durPenalty + noLyricsPenalty,
                title,
                titleSim,
            };
        })
        .filter((entry) => Boolean(entry.id) && entry.titleSim >= 0.4)
        .sort((a, b) => b.score - a.score);
}

export const PaxsenixProvider: LyricsProvider = {
    capabilities: {
        isFragileScraper: false,
        maxSync: 'word',
        needsDuration: false,
        needsIsrc: false,
        requiresApiKey: true,
        supportsSearch: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const apiKey = ctx?.paxsenixApiKey?.trim();
            if (!apiKey) return { kind: 'not_found' };

            const searchQuery =
                `${q.searchTitle || q.title} ${q.searchArtist || q.primaryArtist}`.trim();
            if (!searchQuery) return { kind: 'not_found' };

            const headers = buildAuthHeaders(apiKey);
            const searchUrl = `${BASE_URL}/apple-music/search?q=${encodeURIComponent(searchQuery)}`;

            const searchRes = await fetchJson<unknown>(searchUrl, {
                headers,
                logger: ctx?.logger,
                signal,
                timeoutMs: 4500,
            });

            const parsedSearch = extractSearchResults(searchRes.data);
            if (parsedSearch.kind === 'malformed') {
                return {
                    kind: 'error',
                    reason: 'Malformed Paxsenix search response',
                    retryable: true,
                };
            }
            if (parsedSearch.kind === 'error') {
                return {
                    kind: 'error',
                    reason: parsedSearch.reason,
                    retryable: parsedSearch.retryable,
                };
            }

            const hits = parsedSearch.kind === 'ok' ? parsedSearch.hits : [];
            const ranked = rankSearchHits(hits, q);
            const amCandidates = ranked.filter((r) => r.hit.hasLyrics !== false).slice(0, 2);

            for (const entry of amCandidates) {
                const res = await fetchPaxsenixAppleMusicById(
                    entry.id,
                    {
                        artists: entry.artists.length ? entry.artists : q.artists,
                        durationMs: entry.durationMs,
                        isrc: entry.hit.isrc,
                        title: entry.title || q.title,
                    },
                    q,
                    headers,
                    signal,
                    ctx,
                );
                if (!res) continue;
                if (res.kind === 'error' || res.kind === 'found') return res;
            }

            // Fallback within official api.paxsenix.org when /lyrics/applemusic has no entry
            const lrcRes = await fetchLrcGetFallback(
                q,
                searchQuery,
                headers,
                signal,
                ctx,
                ranked[0],
            );
            if (lrcRes) return lrcRes;

            const geniusRes = await fetchGeniusFallback(q, searchQuery, headers, signal, ctx);
            if (geniusRes) return geniusRes;

            return { kind: 'not_found' };
        });
    },
    async fetchById(
        providerId: string,
        q: NormalizedTrackQuery,
        signal: AbortSignal,
        ctx,
    ): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const apiKey = ctx?.paxsenixApiKey?.trim();
            const cleanId = providerId.trim();
            if (!apiKey || !cleanId) return { kind: 'not_found' };

            const res = await fetchPaxsenixAppleMusicById(
                cleanId,
                {
                    artists: q.artists,
                    durationMs: q.durationMs,
                    isrc: q.isrc,
                    title: q.title,
                },
                q,
                buildAuthHeaders(apiKey),
                signal,
                ctx,
            );
            return res ?? { kind: 'not_found' };
        });
    },
    id: 'Paxsenix',
    name: 'Paxsenix',

    async search(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderSearchHit[]> {
        const apiKey = ctx?.paxsenixApiKey?.trim();
        if (!apiKey) return [];

        const searchQuery =
            `${q.searchTitle || q.title} ${q.searchArtist || q.primaryArtist}`.trim();
        if (!searchQuery) return [];

        const searchUrl = `${BASE_URL}/apple-music/search?q=${encodeURIComponent(searchQuery)}`;
        const searchRes = await fetchJson<unknown>(searchUrl, {
            headers: buildAuthHeaders(apiKey),
            logger: ctx?.logger,
            signal,
            timeoutMs: 4500,
        });

        const parsed = extractSearchResults(searchRes.data);
        if (parsed.kind !== 'ok') return [];

        return parsed.hits
            .map((hit): null | ProviderSearchHit => {
                const id = extractHitId(hit);
                const title = extractHitTitle(hit);
                if (!id || !title) return null;
                return {
                    album: hit.albumName || hit.album,
                    artists: extractHitArtists(hit),
                    durationMs: normalizeDurationMs(
                        hit.durationMs ?? hit.durationInMillis ?? hit.duration,
                    ),
                    id,
                    isrc: hit.isrc,
                    provider: this.id,
                    syncLevel: 'word',
                    title,
                };
            })
            .filter((item): item is ProviderSearchHit => Boolean(item));
    },

    trust: 'verified',
};
