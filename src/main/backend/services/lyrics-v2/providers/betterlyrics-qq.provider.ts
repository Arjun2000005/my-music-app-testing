import type { LyricsProvider, NormalizedTrackQuery, ProviderResult } from '../types';

import { fetchText } from '../http';
import { parseKaraokeLrcToLyrics, parseLrcToLyrics } from '../parsers/lrc.parser';
import { parseTtmlToLyrics } from '../parsers/ttml.parser';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

const BASE_URL = 'https://lyrics-api.boidu.dev/qq/getLyrics';

function parseQQPortatoBody(rawBody: string, provider: string) {
    const trimmed = rawBody.trim();
    if (!trimmed) return null;

    let payload = trimmed;
    if (trimmed.startsWith('{')) {
        try {
            const json = JSON.parse(trimmed) as {
                lrc?: string;
                lyrics?: string;
                syncedLyrics?: string;
                ttml?: string;
            };
            payload = (json.ttml || json.lyrics || json.syncedLyrics || json.lrc || '').trim();
        } catch {
            return null;
        }
    }
    if (!payload) return null;

    if (/<QrcInfos>/i.test(payload) || /^\[\d+,\d+\]/.test(payload)) {
        const qrc = parseKaraokeLrcToLyrics(payload, provider);
        if (qrc) return qrc;
    }

    if (/<(?:tt|body|p)\b/i.test(payload)) {
        const ttml = parseTtmlToLyrics(payload, provider);
        if (ttml) return ttml;
    }

    return parseLrcToLyrics(payload, { provider });
}

export const BetterLyricsQQProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'word',
        needsDuration: true,
        needsIsrc: false,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            if (!q.durationMs) return { kind: 'not_found' };
            const durSec = Math.round(q.durationMs / 1000);
            const headers: Record<string, string> = {};
            if (ctx?.betterLyricsApiKey) {
                headers['X-API-Key'] = ctx.betterLyricsApiKey;
            }

            const buildUrl = (includeAlbum: boolean): URL => {
                const url = new URL(BASE_URL);
                url.searchParams.set('s', q.searchTitle || q.title);
                url.searchParams.set('a', q.searchArtist || q.primaryArtist);
                url.searchParams.set('d', String(durSec));
                if (includeAlbum && (q.searchAlbum || q.album)) {
                    url.searchParams.set('al', q.searchAlbum || q.album!);
                }
                return url;
            };

            let res = await fetchText(buildUrl(true), { headers, signal, timeoutMs: 4500 });
            if ((res.status === 401 || res.status === 404) && (q.searchAlbum || q.album)) {
                res = await fetchText(buildUrl(false), { headers, signal, timeoutMs: 4500 });
            }

            if (res.status === 404 || res.status === 422 || res.status === 401) {
                return { kind: 'not_found' };
            }
            if (res.status === 429) {
                return {
                    kind: 'error',
                    reason: 'Rate limited (429)',
                    retryable: true,
                    retryAfterMs: res.retryAfterMs ?? 30_000,
                };
            }
            if (res.status >= 500) {
                return { kind: 'error', reason: `HTTP ${res.status}`, retryable: true };
            }

            const lyrics = parseQQPortatoBody(res.body, this.id);
            if (!lyrics) return { kind: 'not_found' };

            return foundOrNotFound(
                buildRawCandidate({
                    lyrics,
                    matched: {
                        artists: q.artists,
                        durationMs: durSec * 1000,
                        title: q.title,
                    },
                    provider: this.id,
                    query: q,
                    trust: this.trust,
                }),
            );
        });
    },
    id: 'BetterLyricsQQ',
    name: 'BetterLyrics QQ (Portato)',

    trust: 'verified',
};
