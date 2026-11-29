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
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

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

function pickBestBiniResult(
    items: BiniSearchItem[],
    q: NormalizedTrackQuery,
): BiniSearchItem | null {
    if (!items.length) return null;
    if (q.isrc) {
        const isrcMatch = items.find(
            (r) => r.isrc && r.isrc.trim().toUpperCase() === q.isrc!.trim().toUpperCase(),
        );
        if (isrcMatch?.lyricsUrl) return isrcMatch;
    }

    const qTitle = normalizeCompareString(q.searchTitle || q.title);
    const qArtist = normalizeCompareString(q.searchArtist || q.primaryArtist);
    const targetSec = q.durationMs ? q.durationMs / 1000 : undefined;

    let best: BiniSearchItem | null = null;
    let bestScore = -1;

    for (const item of items) {
        if (!item.lyricsUrl) continue;
        let score = 0;
        const titleNorm = normalizeCompareString(item.track_name || '');
        const artistNorm = normalizeCompareString(item.artist_name || '');

        if (titleNorm && qTitle && titleNorm === qTitle) score += 50;
        else if (titleNorm && qTitle && (titleNorm.includes(qTitle) || qTitle.includes(titleNorm)))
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
            else if (diff <= 10) score += 2;
            else continue;
        }

        if ((item.timing_type || '').toLowerCase() === 'word') score += 5;

        if (score > bestScore) {
            bestScore = score;
            best = item;
        }
    }

    return best ?? items.find((i) => Boolean(i.lyricsUrl)) ?? null;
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

            let hit: BiniSearchItem | null = null;
            for (const u of urls) {
                const { data } = await fetchJson<BiniSearchResponse>(u, {
                    logger: ctx?.logger,
                    signal,
                    timeoutMs: 4500,
                });
                const results = data?.results ?? [];
                hit = pickBestBiniResult(results, q);
                if (hit?.lyricsUrl) break;
            }

            if (!hit?.lyricsUrl) return { kind: 'not_found' };

            const rawRes = await fetchText(hit.lyricsUrl, {
                headers: { Accept: 'application/ttml+xml, text/xml, text/plain, */*' },
                signal,
                timeoutMs: 4500,
            });

            if (rawRes.status === 404 || rawRes.status === 403 || rawRes.status === 401) {
                return { kind: 'not_found' };
            }
            if (rawRes.status >= 500) {
                return { kind: 'error', reason: `HTTP ${rawRes.status}`, retryable: true };
            }

            const body = rawRes.body.trim();
            if (!body) return { kind: 'not_found' };

            const lyrics = /<(?:tt|body)\b/i.test(body)
                ? parseTtmlToLyrics(body, this.id)
                : parseLrcToLyrics(body, { provider: this.id });

            if (!lyrics) return { kind: 'not_found' };

            return foundOrNotFound(
                buildRawCandidate({
                    lyrics,
                    matched: {
                        artists: hit.artist_name ? [hit.artist_name] : q.artists,
                        durationMs: hit.duration ? Math.round(hit.duration * 1000) : undefined,
                        isrc: hit.isrc,
                        title: hit.track_name || q.title,
                    },
                    provider: this.id,
                    query: q,
                    trust: this.trust,
                }),
            );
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
