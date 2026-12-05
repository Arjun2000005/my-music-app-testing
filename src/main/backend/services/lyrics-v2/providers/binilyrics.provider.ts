import type {
    LyricsProvider,
    NormalizedTrackQuery,
    ProviderResult,
    ProviderSearchHit,
} from '../types';

import { fetchJson, fetchText } from '../http';
import { normalizeCompareString } from '../normalize';
import { parseLrcToLyrics } from '../parsers/lrc.parser';
import { parseTtmlToLyrics } from '../parsers/ttml.parser';
import {
    buildRawCandidate,
    foundOrNotFound,
    foundValidOrNotFound,
    safeProviderCall,
} from './candidate-helper';

const BASE_URL = 'https://lyrics-api.binimum.org/';

interface BiniSearchItem {
    album_name?: string;
    artist_name?: string;
    duration?: number;
    id?: string;
    isrc?: string;
    lyricsUrl?: string;
    timing_type?: string;
    track_name?: string;
}

interface BiniSearchResponse {
    results?: BiniSearchItem[];
}

async function fetchBiniCandidate(
    hit: {
        artist_name?: string;
        duration?: number;
        isrc?: string;
        lyricsUrl?: string;
        track_name?: string;
    },
    q: NormalizedTrackQuery,
    signal: AbortSignal,
    bypassGates = false,
): Promise<ProviderResult | { status: number }> {
    if (!hit.lyricsUrl) return { kind: 'not_found' };

    const rawRes = await fetchText(hit.lyricsUrl, {
        headers: { Accept: 'application/ttml+xml, text/xml, text/plain, */*' },
        signal,
        timeoutMs: 4500,
    });

    if (rawRes.status === 404 || rawRes.status === 403 || rawRes.status === 401) {
        return { kind: 'not_found' };
    }
    if (rawRes.status >= 500) {
        return { status: rawRes.status };
    }

    const body = rawRes.body.trim();
    if (!body) return { kind: 'not_found' };

    const lyrics = /<(?:tt|body)\b/i.test(body)
        ? parseTtmlToLyrics(body, 'BiniLyrics')
        : parseLrcToLyrics(body, { provider: 'BiniLyrics' });

    if (!lyrics) return { kind: 'not_found' };

    const candidate = buildRawCandidate({
        lyrics,
        matched: {
            artists: hit.artist_name ? [hit.artist_name] : q.artists,
            durationMs: hit.duration ? Math.round(hit.duration * 1000) : undefined,
            isrc: hit.isrc,
            title: hit.track_name || q.title,
        },
        provider: 'BiniLyrics',
        query: q,
        trust: 'verified',
    });

    return bypassGates
        ? foundOrNotFound(candidate)
        : foundValidOrNotFound(q, candidate, 'verified');
}

function rankBiniResults(items: BiniSearchItem[], q: NormalizedTrackQuery): BiniSearchItem[] {
    if (!items.length) return [];
    const usable = items.filter((item) => Boolean(item.lyricsUrl));
    if (!usable.length) return [];

    const qIsrcUpper = q.isrc?.trim().toUpperCase();
    const qTitle = normalizeCompareString(q.searchTitle || q.title);
    const qArtist = normalizeCompareString(q.searchArtist || q.primaryArtist);
    const targetSec = q.durationMs ? q.durationMs / 1000 : undefined;

    return usable
        .map((item) => {
            if (qIsrcUpper && item.isrc?.trim().toUpperCase() === qIsrcUpper) {
                return { item, score: 1000 };
            }
            let score = 0;
            const titleNorm = normalizeCompareString(item.track_name || '');
            const artistNorm = normalizeCompareString(item.artist_name || '');

            if (titleNorm && qTitle && titleNorm === qTitle) score += 50;
            else if (
                titleNorm &&
                qTitle &&
                (titleNorm.includes(qTitle) || qTitle.includes(titleNorm))
            )
                score += 25;

            if (artistNorm && qArtist && artistNorm === qArtist) score += 40;
            else if (
                artistNorm &&
                qArtist &&
                (artistNorm.includes(qArtist) || qArtist.includes(artistNorm))
            )
                score += 20;

            if (targetSec && item.duration) {
                const diff = Math.abs(item.duration - targetSec);
                if (diff <= 2) score += 20;
                else if (diff <= 5) score += 10;
                else if (diff <= 15) score += 2;
                else return { item, score: -1 };
            }

            if ((item.timing_type || '').toLowerCase() === 'word') score += 5;
            return { item, score };
        })
        .filter((entry) => entry.score >= 0)
        .sort((a, b) => b.score - a.score)
        .map((entry) => entry.item);
}

export const BiniLyricsProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'word',
        needsDuration: false,
        needsIsrc: false,
        supportsSearch: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const urls: URL[] = [];
            if (q.isrc) {
                const u = new URL(BASE_URL);
                u.searchParams.set('isrc', q.isrc);
                urls.push(u);
            }
            const metaUrl = new URL(BASE_URL);
            metaUrl.searchParams.set('track', q.searchTitle || q.title);
            if (q.searchArtist || q.primaryArtist) {
                metaUrl.searchParams.set('artist', q.searchArtist || q.primaryArtist);
            }
            if (q.durationMs) {
                metaUrl.searchParams.set('duration', String(Math.round(q.durationMs / 1000)));
            }
            urls.push(metaUrl);

            const seenUrls = new Set<string>();
            for (const u of urls) {
                const { data } = await fetchJson<BiniSearchResponse>(u, {
                    logger: ctx?.logger,
                    signal,
                    timeoutMs: 4500,
                });
                const ranked = rankBiniResults(data?.results ?? [], q);
                for (const hit of ranked.slice(0, 3)) {
                    if (!hit.lyricsUrl || seenUrls.has(hit.lyricsUrl)) continue;
                    seenUrls.add(hit.lyricsUrl);

                    const res = await fetchBiniCandidate(hit, q, signal);
                    if ('status' in res) {
                        return { kind: 'error', reason: `HTTP ${res.status}`, retryable: true };
                    }
                    if (res.kind === 'found') return res;
                }
            }

            return { kind: 'not_found' };
        });
    },
    async fetchById(
        providerId: string,
        q: NormalizedTrackQuery,
        signal: AbortSignal,
    ): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            let parsed: URL;
            try {
                parsed = new URL(providerId);
            } catch {
                return { kind: 'not_found' };
            }
            if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
                return { kind: 'not_found' };
            }

            const res = await fetchBiniCandidate(
                {
                    artist_name: q.artists?.[0] || q.primaryArtist,
                    duration: q.durationMs ? q.durationMs / 1000 : undefined,
                    lyricsUrl: parsed.toString(),
                    track_name: q.title,
                },
                q,
                signal,
                true,
            );
            if ('status' in res) {
                return { kind: 'error', reason: `HTTP ${res.status}`, retryable: true };
            }
            return res;
        });
    },
    id: 'BiniLyrics',
    name: 'BiniLyrics (Apple Music)',

    async search(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderSearchHit[]> {
        try {
            const url = new URL(BASE_URL);
            url.searchParams.set('track', q.searchTitle || q.title);
            if (q.searchArtist || q.primaryArtist) {
                url.searchParams.set('artist', q.searchArtist || q.primaryArtist);
            }
            if (q.durationMs) {
                url.searchParams.set('duration', String(Math.round(q.durationMs / 1000)));
            }
            const { data } = await fetchJson<BiniSearchResponse>(url, {
                logger: ctx?.logger,
                signal,
                timeoutMs: 4500,
            });
            return (data?.results ?? [])
                .filter((r) => r.lyricsUrl && r.track_name)
                .map((r) => ({
                    album: r.album_name,
                    artists: r.artist_name ? [r.artist_name] : [],
                    durationMs: r.duration ? Math.round(r.duration * 1000) : undefined,
                    id: r.lyricsUrl!,
                    isrc: r.isrc,
                    provider: this.id,
                    syncLevel: r.timing_type === 'word' ? 'word' : 'line',
                    title: r.track_name!,
                }));
        } catch {
            return [];
        }
    },

    trust: 'verified',
};
