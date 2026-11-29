import * as cheerio from 'cheerio';

import type { LyricsProvider, NormalizedTrackQuery, ProviderResult } from '../types';

import { fetchJson, fetchText } from '../http';
import { normalizeCompareString } from '../normalize';
import { parseLrcToLyrics } from '../parsers/lrc.parser';
import { computeArtistSimilarity, computeTitleSimilarity } from '../scoring';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

interface GeniusHit {
    result?: {
        artist_names?: string;
        primary_artist?: { name?: string };
        title?: string;
        url?: string;
    };
}

interface GeniusSearchResponse {
    response?: {
        sections?: Array<{
            hits?: GeniusHit[];
        }>;
    };
}

export const GeniusProvider: LyricsProvider = {
    capabilities: {
        isFragileScraper: true,
        maxSync: 'plain',
        needsDuration: false,
        needsIsrc: false,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const searchQuery =
                `${q.searchArtist || q.primaryArtist} ${q.searchTitle || q.title}`.trim();
            const searchUrl = `https://genius.com/api/search/song?q=${encodeURIComponent(searchQuery)}&per_page=5`;
            const searchRes = await fetchJson<GeniusSearchResponse>(searchUrl, {
                logger: ctx?.logger,
                signal,
                timeoutMs: 4500,
            });
            if (searchRes.data === null) return { kind: 'not_found' };
            if (typeof searchRes.data !== 'object' || Array.isArray(searchRes.data)) {
                return {
                    kind: 'error',
                    reason: 'Malformed Genius search response',
                    retryable: true,
                };
            }

            const hits = searchRes.data.response?.sections?.flatMap((s) => s.hits ?? []) ?? [];
            if (!hits.length) return { kind: 'not_found' };

            const qTitle = normalizeCompareString(q.searchTitle || q.title);
            const rankedHits = hits
                .filter((h) => Boolean(h.result?.url))
                .map((h) => {
                    const hitTitle = h.result?.title || '';
                    const hitArtist =
                        h.result?.primary_artist?.name || h.result?.artist_names || '';
                    const titleSim = computeTitleSimilarity(q, hitTitle);
                    const titleMatches =
                        titleSim >= 0.45 ||
                        (Boolean(qTitle) && normalizeCompareString(hitTitle).includes(qTitle));
                    const artistSim =
                        hitArtist && q.artists.length
                            ? computeArtistSimilarity(q, [hitArtist])
                            : 0.5;
                    return {
                        artistSim,
                        hit: h,
                        score: titleSim * 0.65 + artistSim * 0.35,
                        titleMatches,
                    };
                })
                .filter((entry) => entry.titleMatches && entry.artistSim >= 0.3)
                .sort((a, b) => b.score - a.score);

            const hit = rankedHits[0]?.hit;
            const songUrl = hit?.result?.url;
            if (!songUrl) return { kind: 'not_found' };

            const htmlRes = await fetchText(songUrl, {
                headers: { Accept: 'text/html' },
                signal,
                timeoutMs: 4500,
            });
            if (htmlRes.status === 404) return { kind: 'not_found' };
            if (htmlRes.status === 401 || htmlRes.status === 403) {
                return {
                    kind: 'error',
                    reason: `Access denied (HTTP ${htmlRes.status})`,
                    retryable: false,
                };
            }
            if (htmlRes.status === 429) {
                return {
                    kind: 'error',
                    reason: 'Rate limited (429)',
                    retryable: true,
                    retryAfterMs: htmlRes.retryAfterMs ?? 30_000,
                };
            }
            if (htmlRes.status >= 400) {
                return {
                    kind: 'error',
                    reason: `HTTP ${htmlRes.status}`,
                    retryable: htmlRes.status >= 500,
                };
            }

            const $ = cheerio.load(htmlRes.body);
            let containers = $('[data-lyrics-container="true"]');
            if (containers.length === 0) {
                containers = $('.Lyrics__Container-sc-1ynbvzw-1, .lyrics');
            }
            if (containers.length === 0) return { kind: 'not_found' };

            containers.find('[data-exclude-from-selection="true"]').remove();
            containers.find('br').replaceWith('\n');
            const extracted = containers
                .map((_i, el) => $(el).text())
                .get()
                .join('\n')
                .replace(/\r/g, '')
                .replace(/\n{3,}/g, '\n\n')
                .trim();

            if (!extracted) return { kind: 'not_found' };

            const lyrics = parseLrcToLyrics(extracted, {
                attribution: 'Genius',
                provider: this.id,
                syncLevelHint: 'plain',
            });

            return foundOrNotFound(
                buildRawCandidate({
                    lyrics,
                    matched: {
                        artists: hit.result?.primary_artist?.name
                            ? [hit.result.primary_artist.name]
                            : q.artists,
                        title: hit.result?.title || q.title,
                    },
                    provider: this.id,
                    query: q,
                    trust: this.trust,
                }),
            );
        });
    },
    id: 'Genius',
    name: 'Genius',

    trust: 'provisional',
};
