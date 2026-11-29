import type { LyricsProvider, NormalizedTrackQuery, ProviderResult } from '../types';

import { fetchJson } from '../http';
import { parseLrcToLyrics } from '../parsers/lrc.parser';
import { parseRichSyncJsonToLyrics } from '../parsers/richsync.parser';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

const SIMPMUSIC_API_BASE = 'https://api-lyrics.simpmusic.org/v1/';

interface SimpMusicApiError {
    code?: string;
    error?: boolean;
    reason?: string;
}

interface SimpMusicApiResponse {
    data?: null | SimpMusicLyricsData[];
    error?: null | SimpMusicApiError;
    success?: boolean;
    type?: string;
}

interface SimpMusicLyricsData {
    artistName?: string;
    duration?: number; // legacy field (seconds)
    durationSeconds?: number; // official LyricsResponse.kt field (seconds)
    plainLyric?: string;
    plainLyrics?: string;
    richSyncLyrics?: string;
    songTitle?: string;
    syncedLyrics?: string;
    vote?: number;
}

function getDurationSeconds(item: SimpMusicLyricsData): number | undefined {
    const raw = item.durationSeconds ?? item.duration;
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : undefined;
}

function pickBestSimpItem(
    items: SimpMusicLyricsData[],
    targetDurationSec?: number,
): null | SimpMusicLyricsData {
    const valid = items.filter(
        (it) => it.richSyncLyrics || it.syncedLyrics || it.plainLyric || it.plainLyrics,
    );
    if (!valid.length) return null;

    return valid.sort((a, b) => {
        const aDur = getDurationSeconds(a);
        const bDur = getDurationSeconds(b);
        if (targetDurationSec && aDur && bDur) {
            const da = Math.abs(aDur - targetDurationSec);
            const db = Math.abs(bDur - targetDurationSec);
            if (da <= 10 !== db <= 10) return da <= 10 ? -1 : 1;
        }
        const rank = (x: SimpMusicLyricsData) => (x.richSyncLyrics ? 3 : x.syncedLyrics ? 2 : 1);
        const rDiff = rank(b) - rank(a);
        if (rDiff !== 0) return rDiff;
        return (b.vote ?? 0) - (a.vote ?? 0);
    })[0];
}

export const SimpMusicProvider: LyricsProvider = {
    capabilities: {
        isFragileScraper: true,
        maxSync: 'word',
        needsDuration: false,
        needsIsrc: false,
        needsVideoId: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const videoId = q.videoId?.trim();
            if (!videoId) return { kind: 'not_found' };

            const url = `${SIMPMUSIC_API_BASE}${encodeURIComponent(videoId)}`;
            const { data } = await fetchJson<SimpMusicApiResponse>(url, {
                headers: {
                    Accept: 'application/json',
                    'User-Agent': 'SimpMusicLyrics/1.0',
                },
                logger: ctx?.logger,
                signal,
                timeoutMs: 4500,
            });

            if (data === null) return { kind: 'not_found' };
            if (typeof data !== 'object' || Array.isArray(data)) {
                return { kind: 'error', reason: 'Malformed SimpMusic response', retryable: true };
            }

            if (data.success === false) {
                const reason = data.error?.reason || 'SimpMusic API error';
                if (data.error?.code === 'NOT_FOUND' || /not found/i.test(reason)) {
                    return { kind: 'not_found' };
                }
                return { kind: 'error', reason, retryable: true };
            }

            if (data.data !== undefined && data.data !== null && !Array.isArray(data.data)) {
                return { kind: 'error', reason: 'Malformed SimpMusic response', retryable: true };
            }

            const items = data.data ?? [];
            if (!items.length) return { kind: 'not_found' };

            const targetSec = q.durationMs ? q.durationMs / 1000 : undefined;
            const best = pickBestSimpItem(items, targetSec);
            if (!best) return { kind: 'not_found' };

            const lyrics = best.richSyncLyrics
                ? parseRichSyncJsonToLyrics(best.richSyncLyrics, this.id)
                : best.syncedLyrics
                  ? parseLrcToLyrics(best.syncedLyrics, { provider: this.id })
                  : parseLrcToLyrics(best.plainLyric || best.plainLyrics || '', {
                        provider: this.id,
                        syncLevelHint: 'plain',
                    });

            if (!lyrics) return { kind: 'not_found' };

            const durSec = getDurationSeconds(best);
            return foundOrNotFound(
                buildRawCandidate({
                    lyrics,
                    matched: {
                        artists: best.artistName ? [best.artistName] : q.artists,
                        durationMs: durSec ? Math.round(durSec * 1000) : undefined,
                        title: best.songTitle || q.title,
                    },
                    provider: this.id,
                    query: q,
                    trust: this.trust,
                }),
            );
        });
    },
    id: 'SimpMusic',
    name: 'SimpMusic',

    trust: 'provisional',
};
