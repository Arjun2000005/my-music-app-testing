import type { Lyrics, LyricsProvider, NormalizedTrackQuery, ProviderResult } from '../types';

import { fetchJson } from '../http';
import { parseLrcToLyrics } from '../parsers/lrc.parser';
import { hasUsableLyrics } from '../parsers/model-utils';
import { type KpoeResponse, parseKpoeToLyrics } from '../parsers/richsync.parser';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

const HEALTHY_SERVERS = ['https://lyricsplus.binimum.org', 'https://lyricsplus.prjktla.my.id'];

let lastWorkingServer: null | string = null;

async function fetchMirrorOnce(
    server: string,
    q: NormalizedTrackQuery,
    signal: AbortSignal,
    includeStrictMeta: boolean,
): Promise<null | {
    durationMs?: number;
    lyrics: Lyrics;
    matchedArtist?: string;
    matchedTitle?: string;
}> {
    const url = new URL(`${server.replace(/\/+$/, '')}/v2/lyrics/get`);
    url.searchParams.set('title', q.searchTitle || q.title);
    if (q.searchArtist || q.primaryArtist) {
        url.searchParams.set('artist', q.searchArtist || q.primaryArtist);
    }
    if (includeStrictMeta && (q.searchAlbum || q.album)) {
        url.searchParams.set('album', q.searchAlbum || q.album!);
    }
    if (q.durationMs) {
        url.searchParams.set('duration', String(Math.round(q.durationMs / 1000)));
    }
    if (includeStrictMeta && q.isrc) {
        url.searchParams.set('isrc', q.isrc);
    }

    const { data } = await fetchJson<KpoeResponse>(url, { signal, timeoutMs: 4500 });
    if (!data) return null;

    const totalDurMs = parseDurationMs(data.metadata?.totalDuration);
    if (q.durationMs && totalDurMs && Math.abs(q.durationMs - totalDurMs) > 15_000) {
        return null;
    }

    let lyrics = parseKpoeToLyrics(data, 'YouLyPlus');
    if (!lyrics) {
        const fallbackRaw =
            typeof data.lyrics === 'string'
                ? data.lyrics
                : data.syncedLyrics || data.plainLyrics || '';
        if (fallbackRaw) {
            lyrics = parseLrcToLyrics(fallbackRaw, {
                attribution: data.metadata?.source,
                language: data.metadata?.language,
                provider: 'YouLyPlus',
            });
        }
    }

    if (!lyrics || !hasUsableLyrics(lyrics.lines, lyrics.plainText, lyrics.isInstrumental)) {
        return null;
    }

    return {
        durationMs: totalDurMs,
        lyrics,
        matchedArtist: data.metadata?.artist,
        matchedTitle: data.metadata?.title,
    };
}

function parseDurationMs(totalDuration: number | string | undefined): number | undefined {
    const num = Number(totalDuration);
    if (!Number.isFinite(num) || num <= 0) return undefined;
    // KPOE APIs occasionally return ms (> 1000) or seconds (< 1000)
    return num > 1800 ? Math.round(num) : Math.round(num * 1000);
}

async function queryMirror(
    server: string,
    q: NormalizedTrackQuery,
    signal: AbortSignal,
): Promise<null | {
    durationMs?: number;
    lyrics: Lyrics;
    matchedArtist?: string;
    matchedTitle?: string;
}> {
    const strictHit = await fetchMirrorOnce(server, q, signal, true);
    if (strictHit) return strictHit;
    if (!q.album && !q.isrc) return null;
    return fetchMirrorOnce(server, q, signal, false);
}

export const YouLyPlusProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'word',
        needsDuration: false,
        needsIsrc: false,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const mirrors = [...HEALTHY_SERVERS];
            if (ctx?.customYouLyPlusUrl?.trim()) {
                mirrors.unshift(ctx.customYouLyPlusUrl.trim());
            }
            if (lastWorkingServer && mirrors.includes(lastWorkingServer)) {
                mirrors.sort((a, b) =>
                    a === lastWorkingServer ? -1 : b === lastWorkingServer ? 1 : 0,
                );
            }

            const raceCtrl = new AbortController();
            const onAbort = () => raceCtrl.abort();
            signal.addEventListener('abort', onAbort, { once: true });

            try {
                const tasks = mirrors.map(async (server) => {
                    const hit = await queryMirror(server, q, raceCtrl.signal);
                    if (!hit) throw new Error('miss');
                    lastWorkingServer = server;
                    return hit;
                });

                try {
                    const winner = await Promise.any(tasks);
                    raceCtrl.abort();
                    return foundOrNotFound(
                        buildRawCandidate({
                            lyrics: winner.lyrics,
                            matched: {
                                artists: winner.matchedArtist ? [winner.matchedArtist] : q.artists,
                                durationMs: winner.durationMs,
                                title: winner.matchedTitle || q.title,
                            },
                            provider: this.id,
                            query: q,
                            trust: this.trust,
                        }),
                    );
                } catch (aggErr) {
                    if (signal.aborted) {
                        return { kind: 'error', reason: 'Aborted', retryable: true };
                    }
                    const errors = aggErr instanceof AggregateError ? aggErr.errors : [aggErr];
                    const allCleanMisses = errors.every(
                        (e) => e instanceof Error && e.message === 'miss',
                    );
                    if (allCleanMisses) return { kind: 'not_found' };
                    return {
                        kind: 'error',
                        reason: 'YouLyPlus mirrors failed',
                        retryable: true,
                    };
                }
            } finally {
                signal.removeEventListener('abort', onAbort);
            }
        });
    },
    id: 'YouLyPlus',
    name: 'YouLyPlus (KPOE)',

    trust: 'verified',
};
