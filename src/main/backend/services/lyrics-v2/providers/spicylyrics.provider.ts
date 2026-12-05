import type {
    LyricsLogger,
    LyricsProvider,
    NormalizedTrackQuery,
    ProviderResult,
    ProviderSearchHit,
} from '../types';

import { fetchJson } from '../http';
import { parseSpicyLyricsToLyrics, type SpicyLyricsPayload } from '../parsers/richsync.parser';
import {
    computeArtistSimilarity,
    computeTitleSimilarity,
    HARD_GATE_MAX_DURATION_DIFF_MS,
    HARD_GATE_MIN_ARTIST_SIM,
    HARD_GATE_MIN_TITLE_SIM,
} from '../scoring';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

const SPICY_API_BASE = 'https://api.spicylyrics.org/v1';
const ISRC_RE = /^[A-Za-z]{2}[A-Za-z0-9]{3}[0-9]{7}$/;
const MAX_LYRICS_CANDIDATES = 3;

type SpicyMatchTier = 'exact' | 'likely' | 'other_artist' | 'related' | 'version';

interface SpicyTrackIds {
    apple_music?: string;
    isrc?: string;
    spotify?: string;
    tidal?: string;
    youtube?: string;
}

interface SpicyTrackResult {
    album?: null | string;
    artists?: string[];
    artwork?: null | string;
    duration?: number; // seconds
    explicit?: boolean;
    id: string;
    ids?: SpicyTrackIds;
    tier?: SpicyMatchTier;
    title?: string;
    variants?: SpicyTrackVariant[];
}

interface SpicyTrackSearchEnvelope {
    Body?: { results?: SpicyTrackResult[] };
    Status?: number;
    Type?: string;
}

interface SpicyTrackVariant {
    album?: null | string;
    duration?: number;
    id: string;
}

interface ValidatedSpicyCandidate {
    artists: string[];
    durationMs?: number;
    isrc?: string;
    score: number;
    spotifyId: string;
    title: string;
}

function authHeaders(apiKey: string): Record<string, string> {
    return { Authorization: `Bearer ${apiKey}` };
}

function buildSpicySearchUrl(q: NormalizedTrackQuery, limit: number): null | URL {
    const title = (q.searchTitle || q.title || '').trim();
    const artist = (q.searchArtist || q.primaryArtist || '').trim();
    if (!title && !artist) return null;

    const url = new URL(`${SPICY_API_BASE}/tracks/search`);
    if (title) {
        url.searchParams.set('title', title);
        if (artist) {
            url.searchParams.set('artist', artist);
        }
    } else {
        url.searchParams.set('q', artist);
    }

    const durSec = q.durationMs ? q.durationMs / 1000 : q.original.durationSec;
    if (durSec && Number.isFinite(durSec) && durSec > 0 && durSec <= 86_400) {
        url.searchParams.set('duration', durSec.toFixed(2));
    }
    url.searchParams.set('limit', String(limit));
    return url;
}

function durationMatches(targetMs: number | undefined, candidateSec: number | undefined): boolean {
    if (!targetMs || !candidateSec || candidateSec <= 0) return true;
    return Math.abs(targetMs - candidateSec * 1000) <= HARD_GATE_MAX_DURATION_DIFF_MS;
}

function durationScore(targetMs: number | undefined, candidateSec: number | undefined): number {
    if (!targetMs || !candidateSec || candidateSec <= 0) return 10;
    const diffMs = Math.abs(targetMs - candidateSec * 1000);
    return Math.max(0, 20 * (1 - diffMs / HARD_GATE_MAX_DURATION_DIFF_MS));
}

async function fetchSpicyLyricsById(
    trackId: string,
    apiKey: string,
    signal: AbortSignal,
    logger?: LyricsLogger,
): Promise<{ authErrorStatus?: number; payload: null | SpicyLyricsPayload }> {
    const url = `${SPICY_API_BASE}/lyrics/${encodeURIComponent(trackId)}`;
    const { data, status } = await fetchJson<SpicyLyricsPayload>(url, {
        headers: authHeaders(apiKey),
        logger,
        signal,
        timeoutMs: 4500,
    });

    if (status === 401 || status === 403) {
        return { authErrorStatus: status, payload: null };
    }
    if (!data || status === 404) {
        return { payload: null };
    }
    return { payload: data };
}

function rankSpicyTrackCandidates(
    results: SpicyTrackResult[],
    q: NormalizedTrackQuery,
): ValidatedSpicyCandidate[] {
    const attempts: ValidatedSpicyCandidate[] = [];
    const seenIds = new Set<string>();
    const qIsrcUpper = q.isrc?.trim().toUpperCase();

    for (const item of results) {
        if (!item?.id || !item.title) continue;

        const itemIsrcUpper = item.ids?.isrc?.trim().toUpperCase();
        const isrcMatch = Boolean(qIsrcUpper && itemIsrcUpper && qIsrcUpper === itemIsrcUpper);

        if (!isrcMatch && (item.tier === 'other_artist' || item.tier === 'related')) {
            continue;
        }

        const titleSim = computeTitleSimilarity(q, item.title);
        const artists = Array.isArray(item.artists) ? item.artists.filter(Boolean) : [];
        const artistSim = artists.length
            ? computeArtistSimilarity(q, artists)
            : q.primaryArtist
              ? 0
              : 1;

        if (
            !isrcMatch &&
            (titleSim < HARD_GATE_MIN_TITLE_SIM || artistSim < HARD_GATE_MIN_ARTIST_SIM)
        ) {
            continue;
        }

        const baseScore =
            (isrcMatch ? 200 : 0) + tierBonus(item.tier) + titleSim * 25 + artistSim * 25;

        const pushIfUnique = (
            spotifyId: string,
            durSec: number | undefined,
            variantPenalty: number,
        ) => {
            if (!spotifyId || seenIds.has(spotifyId)) return;
            seenIds.add(spotifyId);
            attempts.push({
                artists: artists.length ? artists : q.artists,
                durationMs: durSec && durSec > 0 ? Math.round(durSec * 1000) : undefined,
                isrc: item.ids?.isrc,
                score: baseScore + durationScore(q.durationMs, durSec) - variantPenalty,
                spotifyId,
                title: item.title!,
            });
        };

        if (isrcMatch || durationMatches(q.durationMs, item.duration)) {
            pushIfUnique(item.id, item.duration, 0);
        }

        for (const variant of item.variants ?? []) {
            if (isrcMatch || durationMatches(q.durationMs, variant.duration)) {
                pushIfUnique(variant.id, variant.duration, 2);
            }
        }
    }

    return attempts.sort((a, b) => b.score - a.score).slice(0, MAX_LYRICS_CANDIDATES);
}

async function searchSpicyTracks(
    q: NormalizedTrackQuery,
    apiKey: string,
    signal: AbortSignal,
    logger?: LyricsLogger,
    limit = 8,
): Promise<{ authErrorStatus?: number; results: SpicyTrackResult[] }> {
    const searchUrl = buildSpicySearchUrl(q, limit);
    if (!searchUrl) return { results: [] };

    const { data, status } = await fetchJson<SpicyTrackSearchEnvelope>(searchUrl, {
        headers: authHeaders(apiKey),
        logger,
        signal,
        timeoutMs: 4000,
    });

    if (status === 401 || status === 403) {
        return { authErrorStatus: status, results: [] };
    }

    const bodyResults = data?.Body?.results;
    return { results: Array.isArray(bodyResults) ? bodyResults : [] };
}

function tierBonus(tier?: SpicyMatchTier): number {
    if (tier === 'exact') return 60;
    if (tier === 'likely') return 30;
    return 0;
}

function tryBuildSpicyResult(
    payload: SpicyLyricsPayload,
    matchedMeta: {
        artists: string[];
        durationMs?: number;
        isrc?: string;
        title: string;
    },
    q: NormalizedTrackQuery,
    providerId: string,
): ProviderResult {
    const lyrics = parseSpicyLyricsToLyrics(payload, providerId);
    if (!lyrics) return { kind: 'not_found' };

    const bodyObj = (payload.Body ?? payload) as { ids?: SpicyTrackIds };
    return foundOrNotFound(
        buildRawCandidate({
            lyrics,
            matched: {
                artists: matchedMeta.artists,
                durationMs: matchedMeta.durationMs,
                isrc: bodyObj?.ids?.isrc ?? matchedMeta.isrc,
                title: matchedMeta.title,
            },
            provider: providerId,
            query: q,
            trust: 'verified',
        }),
    );
}

export const SpicyLyricsProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'word',
        needsDuration: false,
        needsIsrc: false,
        requiresApiKey: true,
        supportsSearch: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const apiKey = ctx?.spicyLyricsApiKey?.trim();
            if (!apiKey) {
                return { kind: 'not_found' };
            }

            const hasSearchTerms = Boolean(
                (q.searchTitle || q.title || q.searchArtist || q.primaryArtist).trim(),
            );
            if (hasSearchTerms) {
                const { authErrorStatus, results } = await searchSpicyTracks(
                    q,
                    apiKey,
                    signal,
                    ctx?.logger,
                );
                if (authErrorStatus) {
                    return {
                        kind: 'error',
                        reason: `SpicyLyrics unauthorized (HTTP ${authErrorStatus})`,
                        retryable: false,
                    };
                }

                const candidates = rankSpicyTrackCandidates(results, q);
                for (const cand of candidates) {
                    const res = await fetchSpicyLyricsById(
                        cand.spotifyId,
                        apiKey,
                        signal,
                        ctx?.logger,
                    );
                    if (res.authErrorStatus) {
                        return {
                            kind: 'error',
                            reason: `SpicyLyrics unauthorized (HTTP ${res.authErrorStatus})`,
                            retryable: false,
                        };
                    }
                    if (!res.payload) continue;

                    const built = tryBuildSpicyResult(res.payload, cand, q, this.id);
                    if (built.kind === 'found') return built;
                }
            }

            // ISRC fallback when search was skipped or returned no match
            const cleanIsrc = q.isrc?.trim().toUpperCase();
            if (cleanIsrc && ISRC_RE.test(cleanIsrc)) {
                try {
                    const res = await fetchSpicyLyricsById(cleanIsrc, apiKey, signal, ctx?.logger);
                    if (res.authErrorStatus) {
                        return {
                            kind: 'error',
                            reason: `SpicyLyrics unauthorized (HTTP ${res.authErrorStatus})`,
                            retryable: false,
                        };
                    }
                    if (res.payload) {
                        const built = tryBuildSpicyResult(
                            res.payload,
                            {
                                artists: q.artists,
                                durationMs: q.durationMs,
                                isrc: cleanIsrc,
                                title: q.title,
                            },
                            q,
                            this.id,
                        );
                        if (built.kind === 'found') return built;
                    }
                } catch (err) {
                    if (signal.aborted || !hasSearchTerms) throw err;
                }
            }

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
            const apiKey = ctx?.spicyLyricsApiKey?.trim();
            const cleanId = providerId.trim();
            if (!apiKey || !cleanId) return { kind: 'not_found' };

            const res = await fetchSpicyLyricsById(cleanId, apiKey, signal, ctx?.logger);
            if (res.authErrorStatus) {
                return {
                    kind: 'error',
                    reason: `SpicyLyrics unauthorized (HTTP ${res.authErrorStatus})`,
                    retryable: false,
                };
            }
            if (!res.payload) return { kind: 'not_found' };

            return tryBuildSpicyResult(
                res.payload,
                {
                    artists: q.artists,
                    durationMs: q.durationMs,
                    isrc: q.isrc,
                    title: q.title,
                },
                q,
                this.id,
            );
        });
    },
    id: 'SpicyLyrics',
    name: 'SpicyLyrics',

    async search(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderSearchHit[]> {
        const apiKey = ctx?.spicyLyricsApiKey?.trim();
        if (!apiKey) return [];

        try {
            const { results } = await searchSpicyTracks(q, apiKey, signal, ctx?.logger, 10);
            return results
                .filter((item) => item?.id && item.title && item.tier !== 'other_artist')
                .map((item) => ({
                    album: item.album ?? undefined,
                    artists: Array.isArray(item.artists) ? item.artists : [],
                    durationMs:
                        item.duration && item.duration > 0
                            ? Math.round(item.duration * 1000)
                            : undefined,
                    id: item.id,
                    isrc: item.ids?.isrc,
                    provider: this.id,
                    syncLevel: 'syllable',
                    title: item.title!,
                }));
        } catch {
            return [];
        }
    },

    trust: 'verified',
};
