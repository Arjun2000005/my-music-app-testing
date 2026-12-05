import type {
    LyricsProvider,
    NormalizedTrackQuery,
    ProviderResult,
    ProviderSearchHit,
} from '../types';

import { fetchJson } from '../http';
import { normalizeCompareString } from '../normalize';
import { parseLrcToLyrics } from '../parsers/lrc.parser';
import {
    buildRawCandidate,
    foundOrNotFound,
    foundValidOrNotFound,
    safeProviderCall,
} from './candidate-helper';

const BASE_URL = 'https://lrclib.net/api/';
const LRCLIB_HEADERS = {
    'Lrclib-Client': 'Feishin/1.0 (https://github.com/jeffvli/feishin)',
};

interface LrcLibTrack {
    albumName?: string;
    artistName?: string;
    duration?: number;
    id: number;
    instrumental?: boolean;
    plainLyrics?: null | string;
    syncedLyrics?: null | string;
    trackName?: string;
}

function hasUsableContent(t: LrcLibTrack): boolean {
    return Boolean(t.instrumental || t.syncedLyrics?.trim() || t.plainLyrics?.trim());
}

function scoreTrack(t: LrcLibTrack, q: NormalizedTrackQuery): number {
    let score = 0;
    const targetSec = q.durationMs ? q.durationMs / 1000 : undefined;
    if (targetSec && t.duration) {
        const diff = Math.abs(t.duration - targetSec);
        if (diff > 15) return -1;
        score += Math.max(0, 30 - diff * 2);
    }
    const qTitle = normalizeCompareString(q.searchTitle || q.title);
    const tTitle = normalizeCompareString(t.trackName || '');
    if (qTitle && tTitle && qTitle === tTitle) score += 40;
    else if (qTitle && tTitle && (tTitle.includes(qTitle) || qTitle.includes(tTitle))) score += 20;

    const qArtist = normalizeCompareString(q.searchArtist || q.primaryArtist);
    const tArtist = normalizeCompareString(t.artistName || '');
    if (qArtist && tArtist && qArtist === tArtist) score += 30;
    else if (qArtist && tArtist && (tArtist.includes(qArtist) || qArtist.includes(tArtist)))
        score += 15;

    if (t.syncedLyrics?.trim()) score += 25;
    else if (t.plainLyrics?.trim()) score += 5;
    return score;
}

function toCandidateResult(
    track: LrcLibTrack,
    q: NormalizedTrackQuery,
    bypassGates = false,
): ProviderResult {
    const matchedMeta = {
        artists: track.artistName ? [track.artistName] : q.artists,
        durationMs: track.duration ? Math.round(track.duration * 1000) : undefined,
        title: track.trackName || q.title,
    };

    const buildAndCheck = (lyrics: ReturnType<typeof parseLrcToLyrics>) => {
        const candidate = buildRawCandidate({
            lyrics,
            matched: matchedMeta,
            provider: 'lrclib.net',
            query: q,
            trust: 'verified',
        });
        return bypassGates
            ? foundOrNotFound(candidate)
            : foundValidOrNotFound(q, candidate, 'verified');
    };

    if (track.instrumental) {
        return buildAndCheck(
            parseLrcToLyrics('', {
                isInstrumental: true,
                provider: 'lrclib.net',
            }),
        );
    }

    const raw = track.syncedLyrics?.trim() || track.plainLyrics?.trim() || '';
    if (!raw) return { kind: 'not_found' };

    return buildAndCheck(
        parseLrcToLyrics(raw, {
            provider: 'lrclib.net',
            syncLevelHint: track.syncedLyrics?.trim() ? undefined : 'plain',
        }),
    );
}

export const LrcLibProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'line',
        needsDuration: false,
        needsIsrc: false,
        supportsSearch: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const targetSec = q.durationMs ? Math.round(q.durationMs / 1000) : undefined;

            // 1. Exact /api/get when duration known
            if (targetSec && q.primaryArtist) {
                const exactUrl = new URL(`${BASE_URL}get`);
                exactUrl.searchParams.set('track_name', q.searchTitle || q.title);
                exactUrl.searchParams.set('artist_name', q.searchArtist || q.primaryArtist);
                if (q.searchAlbum || q.album) {
                    exactUrl.searchParams.set('album_name', q.searchAlbum || q.album!);
                }
                exactUrl.searchParams.set('duration', String(targetSec));

                const exact = await fetchJson<LrcLibTrack>(exactUrl, {
                    headers: LRCLIB_HEADERS,
                    logger: ctx?.logger,
                    signal,
                    timeoutMs: 4500,
                });
                if (exact.data && hasUsableContent(exact.data)) {
                    const res = toCandidateResult(exact.data, q);
                    if (res.kind === 'found') return res;
                }
            }

            // 2. Structured + progressive /api/search fallback
            const searchUrls: URL[] = [];
            const structured = new URL(`${BASE_URL}search`);
            structured.searchParams.set('track_name', q.searchTitle || q.title);
            if (q.searchArtist || q.primaryArtist) {
                structured.searchParams.set('artist_name', q.searchArtist || q.primaryArtist);
            }
            searchUrls.push(structured);

            if (q.searchTitle !== q.title || q.searchArtist) {
                const qSearch = new URL(`${BASE_URL}search`);
                qSearch.searchParams.set(
                    'q',
                    `${q.searchTitle || q.title} ${q.searchArtist || q.primaryArtist}`.trim(),
                );
                searchUrls.push(qSearch);
            }

            if ((q.searchTitle || q.title).length >= 3) {
                const titleOnly = new URL(`${BASE_URL}search`);
                titleOnly.searchParams.set('track_name', q.searchTitle || q.title);
                searchUrls.push(titleOnly);
            }

            for (const url of searchUrls) {
                const { data } = await fetchJson<LrcLibTrack[]>(url, {
                    headers: LRCLIB_HEADERS,
                    logger: ctx?.logger,
                    signal,
                    timeoutMs: 4500,
                });
                const usable = (data ?? []).filter(hasUsableContent);
                if (!usable.length) continue;

                const ranked = usable
                    .map((item) => ({ item, score: scoreTrack(item, q) }))
                    .filter((x) => x.score >= 0)
                    .sort((a, b) => b.score - a.score);

                for (const rankedItem of ranked.slice(0, 3)) {
                    const res = toCandidateResult(rankedItem.item, q);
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
        ctx,
    ): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const cleanId = providerId.trim();
            if (!cleanId) return { kind: 'not_found' };
            const { data } = await fetchJson<LrcLibTrack>(
                `${BASE_URL}get/${encodeURIComponent(cleanId)}`,
                {
                    headers: LRCLIB_HEADERS,
                    logger: ctx?.logger,
                    signal,
                    timeoutMs: 4500,
                },
            );
            if (!data || !hasUsableContent(data)) return { kind: 'not_found' };
            return toCandidateResult(data, q, true);
        });
    },
    id: 'lrclib.net',
    name: 'LRCLIB',

    async search(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderSearchHit[]> {
        try {
            const url = new URL(`${BASE_URL}search`);
            url.searchParams.set(
                'q',
                `${q.searchTitle || q.title} ${q.searchArtist || q.primaryArtist}`.trim(),
            );
            const { data } = await fetchJson<LrcLibTrack[]>(url, {
                headers: LRCLIB_HEADERS,
                logger: ctx?.logger,
                signal,
                timeoutMs: 4500,
            });
            return (data ?? [])
                .filter(hasUsableContent)
                .slice(0, 10)
                .map((t) => ({
                    album: t.albumName,
                    artists: t.artistName ? [t.artistName] : [],
                    durationMs: t.duration ? Math.round(t.duration * 1000) : undefined,
                    id: String(t.id),
                    preview: (t.syncedLyrics || t.plainLyrics || '').slice(0, 200),
                    provider: this.id,
                    syncLevel: t.syncedLyrics ? 'line' : 'plain',
                    title: t.trackName || q.title,
                }));
        } catch {
            return [];
        }
    },

    trust: 'verified',
};
