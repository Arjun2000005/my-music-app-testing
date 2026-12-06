import type {
    LyricsProvider,
    NormalizedTrackQuery,
    ProviderResult,
    ProviderSearchHit,
    SyncLevel,
} from '../types';

import { fetchJson } from '../http';
import { parseLrcToLyrics } from '../parsers/lrc.parser';
import { parseTtmlToLyrics } from '../parsers/ttml.parser';
import {
    computeArtistSimilarity,
    computeTitleSimilarity,
    HARD_GATE_MAX_DURATION_DIFF_MS,
    HARD_GATE_MIN_ARTIST_SIM,
    HARD_GATE_MIN_TITLE_SIM,
} from '../scoring';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

const BASE_ENDPOINTS = ['https://unison.boidu.dev', 'https://unison.betterlyrics.org'];

interface UnisonEntry {
    album?: string;
    artist?: string;
    confidence?: number | string;
    duration?: number; // seconds
    effectiveScore?: number;
    format?: string;
    id?: number | string;
    lyrics?: string;
    matchScore?: number;
    score?: number;
    song?: string;
    syncType?: string;
    videoId?: string;
}

interface UnisonGetResponse {
    data?: UnisonEntry;
    success?: boolean;
}

interface UnisonSearchResponse {
    data?: UnisonEntry[];
    success?: boolean;
}

function entryToProviderResult(
    entry: UnisonEntry,
    q: NormalizedTrackQuery,
    providerId: string,
): ProviderResult {
    const raw = entry.lyrics?.trim();
    if (!raw) return { kind: 'not_found' };

    const lyrics = /<(?:tt|body|p)\b/i.test(raw)
        ? parseTtmlToLyrics(raw, providerId)
        : parseLrcToLyrics(raw, { provider: providerId });

    if (!lyrics) return { kind: 'not_found' };

    return foundOrNotFound(
        buildRawCandidate({
            lyrics,
            matched: {
                artists: entry.artist ? [entry.artist] : q.artists,
                durationMs:
                    entry.duration && entry.duration > 0
                        ? Math.round(entry.duration * 1000)
                        : undefined,
                title: entry.song || q.title,
            },
            provider: providerId,
            query: q,
            trust: 'provisional',
        }),
    );
}

function mapUnisonSyncLevel(entry: UnisonEntry): null | SyncLevel {
    const st = (entry.syncType || '').toLowerCase();
    const fmt = (entry.format || '').toLowerCase();
    if (st === 'richsync' || st === 'word' || st === 'syllable' || fmt === 'ttml') {
        return st === 'syllable' ? 'syllable' : 'word';
    }
    if (st === 'line' || st === 'synced' || fmt === 'lrc' || fmt === 'elrc') {
        return 'line';
    }
    return null;
}

function scoreValidatedSearchHit(hit: UnisonEntry, q: NormalizedTrackQuery): number {
    if (!hit.song) return -1;
    const sync = mapUnisonSyncLevel(hit);
    if (!sync) return -1;
    const titleSim = computeTitleSimilarity(q, hit.song);
    if (titleSim < HARD_GATE_MIN_TITLE_SIM) return -1;

    const artistSim = hit.artist
        ? computeArtistSimilarity(q, [hit.artist])
        : q.primaryArtist
          ? 0
          : 1;
    if (artistSim < HARD_GATE_MIN_ARTIST_SIM) return -1;

    let durScore = 0;
    if (q.durationMs && hit.duration && hit.duration > 0) {
        const diffMs = Math.abs(q.durationMs - hit.duration * 1000);
        if (diffMs > HARD_GATE_MAX_DURATION_DIFF_MS) return -1;
        durScore = Math.max(0, 20 * (1 - diffMs / HARD_GATE_MAX_DURATION_DIFF_MS));
    }

    const syncBonus = sync === 'word' || sync === 'syllable' ? 30 : 15;
    const conf =
        typeof hit.effectiveScore === 'number' ? Math.min(10, Math.max(0, hit.effectiveScore)) : 0;

    return titleSim * 25 + artistSim * 25 + durScore + syncBonus + conf;
}

export const UnisonProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'word',
        needsDuration: false,
        needsIsrc: false,
        supportsSearch: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            let sawError = false;
            let sawCleanResponse = false;

            // Step 1: Direct lookup (`v={videoId}` then `song` + `artist`)
            for (const base of BASE_ENDPOINTS) {
                const directUrls: URL[] = [];
                if (q.videoId) {
                    const u = new URL(`${base}/lyrics`);
                    u.searchParams.set('v', q.videoId);
                    directUrls.push(u);
                }
                const songTitle = q.searchTitle || q.title;
                const songArtist = q.searchArtist || q.primaryArtist;
                if (songTitle && songArtist) {
                    const u = new URL(`${base}/lyrics`);
                    u.searchParams.set('song', songTitle);
                    u.searchParams.set('artist', songArtist);
                    if (q.searchAlbum || q.album) {
                        u.searchParams.set('album', q.searchAlbum || q.album!);
                    }
                    if (q.durationMs) {
                        u.searchParams.set('duration', String(Math.round(q.durationMs / 1000)));
                    }
                    directUrls.push(u);
                }

                for (const url of directUrls) {
                    try {
                        const { data } = await fetchJson<UnisonGetResponse>(url, {
                            logger: ctx?.logger,
                            signal,
                            timeoutMs: 3500,
                        });
                        sawCleanResponse = true;
                        if (data?.success && data.data?.lyrics) {
                            const res = entryToProviderResult(data.data, q, this.id);
                            if (res.kind === 'found') return res;
                        }
                    } catch (err) {
                        if (signal.aborted) throw err;
                        sawError = true;
                    }
                }
            }

            // Step 2: Search fallback on `/lyrics/search` when direct lookup missed
            const searchQuery =
                `${q.searchTitle || q.title} ${q.searchArtist || q.primaryArtist}`.trim();
            if (!searchQuery) {
                return sawError && !sawCleanResponse
                    ? { kind: 'error', reason: 'Unison upstream failed', retryable: true }
                    : { kind: 'not_found' };
            }

            for (const base of BASE_ENDPOINTS) {
                try {
                    const searchUrl = new URL(`${base}/lyrics/search`);
                    searchUrl.searchParams.set('q', searchQuery);

                    const { data: searchData } = await fetchJson<UnisonSearchResponse>(searchUrl, {
                        logger: ctx?.logger,
                        signal,
                        timeoutMs: 3500,
                    });

                    sawCleanResponse = true;
                    const items = Array.isArray(searchData?.data) ? searchData.data : [];
                    if (!items.length) continue;

                    const validHits = items
                        .map((item) => ({ item, score: scoreValidatedSearchHit(item, q) }))
                        .filter((x) => x.score >= 0)
                        .sort((a, b) => b.score - a.score)
                        .slice(0, 3);

                    for (const { item: hit } of validHits) {
                        if (hit.lyrics?.trim()) {
                            const res = entryToProviderResult(hit, q, this.id);
                            if (res.kind === 'found') return res;
                        }

                        const fetchUrl = new URL(`${base}/lyrics`);
                        if (hit.videoId) {
                            fetchUrl.searchParams.set('v', hit.videoId);
                        } else if (hit.song && hit.artist) {
                            fetchUrl.searchParams.set('song', hit.song);
                            fetchUrl.searchParams.set('artist', hit.artist);
                        } else {
                            continue;
                        }

                        const { data: entryRes } = await fetchJson<UnisonGetResponse>(fetchUrl, {
                            logger: ctx?.logger,
                            signal,
                            timeoutMs: 3500,
                        });

                        if (entryRes?.success && entryRes.data?.lyrics) {
                            const mergedEntry: UnisonEntry = {
                                ...hit,
                                ...entryRes.data,
                                duration: entryRes.data.duration ?? hit.duration,
                            };
                            const res = entryToProviderResult(mergedEntry, q, this.id);
                            if (res.kind === 'found') return res;
                        }
                    }

                    // Searched cleanly with zero valid candidates; try next mirror only if needed
                    break;
                } catch (err) {
                    if (signal.aborted) throw err;
                    sawError = true;
                }
            }

            if (sawError && !sawCleanResponse) {
                return { kind: 'error', reason: 'Unison upstream failed', retryable: true };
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
        const cleanId = providerId.trim();
        if (/^[A-Za-z0-9_-]{11}$/.test(cleanId)) {
            const direct = await safeProviderCall(async () => {
                for (const base of BASE_ENDPOINTS) {
                    try {
                        const fetchUrl = new URL(`${base}/lyrics`);
                        fetchUrl.searchParams.set('v', cleanId);
                        const { data } = await fetchJson<UnisonGetResponse>(fetchUrl, {
                            logger: ctx?.logger,
                            signal,
                            timeoutMs: 3500,
                        });
                        if (data?.success && data.data?.lyrics) {
                            const res = entryToProviderResult(data.data, q, this.id);
                            if (res.kind === 'found') return res;
                        }
                    } catch (err) {
                        if (signal.aborted) throw err;
                    }
                }
                return { kind: 'not_found' };
            });
            if (direct.kind !== 'not_found') return direct;
        }
        return this.fetch(q, signal, ctx);
    },
    id: 'Unison',
    name: 'Unison',

    async search(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderSearchHit[]> {
        const searchQuery =
            `${q.searchTitle || q.title} ${q.searchArtist || q.primaryArtist}`.trim();
        if (!searchQuery) return [];

        for (const base of BASE_ENDPOINTS) {
            try {
                const searchUrl = new URL(`${base}/lyrics/search`);
                searchUrl.searchParams.set('q', searchQuery);
                const { data } = await fetchJson<UnisonSearchResponse>(searchUrl, {
                    logger: ctx?.logger,
                    signal,
                    timeoutMs: 3500,
                });
                const items = Array.isArray(data?.data) ? data.data : [];
                if (!items.length) continue;

                return items
                    .filter((item) => Boolean(item.song && mapUnisonSyncLevel(item)))
                    .slice(0, 15)
                    .map((item) => ({
                        album: item.album,
                        artists: item.artist ? [item.artist] : [],
                        durationMs:
                            item.duration && item.duration > 0
                                ? Math.round(item.duration * 1000)
                                : undefined,
                        id: item.videoId || String(item.id || `${item.song}-${item.artist}`),
                        provider: this.id,
                        syncLevel: mapUnisonSyncLevel(item) ?? undefined,
                        title: item.song!,
                    }));
            } catch {
                // Try alternate mirror
            }
        }
        return [];
    },

    trust: 'provisional',
};
