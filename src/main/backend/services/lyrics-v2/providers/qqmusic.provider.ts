import type {
    LyricsProvider,
    NormalizedTrackQuery,
    ProviderResult,
    ProviderSearchHit,
} from '../types';

import { fetchJson } from '../http';
import { normalizeCompareString } from '../normalize';
import { parseLrcToLyrics } from '../parsers/lrc.parser';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

const QQ_HEADERS = {
    Referer: 'https://y.qq.com/',
};

interface QQLyricResponse {
    lyric?: string;
    trans?: string;
}

interface QQSmartboxItem {
    id?: string;
    mid?: string;
    name?: string;
    singer?: string;
}

interface QQSmartboxResponse {
    data?: {
        song?: {
            itemlist?: QQSmartboxItem[];
        };
    };
}

interface QQSongInfoResponse {
    data?: Array<{
        interval?: number; // seconds
        mid?: string;
        name?: string;
        singer?: Array<{ name?: string }>;
    }>;
}

function maybeDecodeBase64(value?: string): string | undefined {
    if (!value) return undefined;
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    if (trimmed.includes('[') || trimmed.includes('\n')) return trimmed;
    try {
        const decoded = Buffer.from(trimmed, 'base64').toString('utf8');
        if (decoded.includes('[') || /\p{L}/u.test(decoded)) return decoded;
    } catch {
        // leave literal text
    }
    return trimmed;
}

export const QQMusicProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'line',
        needsDuration: false,
        needsIsrc: false,
        supportsSearch: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const key = `${q.searchTitle || q.title} ${q.searchArtist || q.primaryArtist}`.trim();
            const searchUrl = new URL('https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg');
            searchUrl.searchParams.set('key', key);
            searchUrl.searchParams.set('g_tk', '5381');
            searchUrl.searchParams.set('format', 'json');
            searchUrl.searchParams.set('inCharset', 'utf-8');
            searchUrl.searchParams.set('outCharset', 'utf-8');

            const searchRes = await fetchJson<QQSmartboxResponse>(searchUrl, {
                headers: QQ_HEADERS,
                logger: ctx?.logger,
                signal,
                timeoutMs: 4500,
            });
            const items = (searchRes.data?.data?.song?.itemlist ?? []).filter((i) =>
                Boolean(i.mid),
            );
            if (!items.length) return { kind: 'not_found' };

            // Fetch durations via fcg_play_single_song.fcg for candidate accuracy (per limusic)
            const durationsByMid = new Map<string, number>();
            try {
                const mids = items
                    .slice(0, 5)
                    .map((i) => i.mid!)
                    .join(',');
                const infoUrl = `https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?format=json&songmid=${encodeURIComponent(mids)}`;
                const infoRes = await fetchJson<QQSongInfoResponse>(infoUrl, {
                    headers: QQ_HEADERS,
                    logger: ctx?.logger,
                    signal,
                    timeoutMs: 3000,
                });
                for (const d of infoRes.data?.data ?? []) {
                    if (d.mid && d.interval && d.interval > 0) {
                        durationsByMid.set(d.mid, d.interval * 1000);
                    }
                }
            } catch {
                // Non-fatal; fallback to metadata matching
            }

            const qTitle = normalizeCompareString(q.searchTitle || q.title);
            const qArtist = normalizeCompareString(q.searchArtist || q.primaryArtist);

            let bestItem = items[0];
            let bestScore = -1;
            for (const item of items) {
                const durMs = item.mid ? durationsByMid.get(item.mid) : undefined;
                if (q.durationMs && durMs && Math.abs(q.durationMs - durMs) > 10_000) continue;
                let s = 0;
                if (item.name && normalizeCompareString(item.name) === qTitle) s += 40;
                if (item.singer && normalizeCompareString(item.singer).includes(qArtist)) s += 30;
                if (q.durationMs && durMs)
                    s += Math.max(0, 20 - Math.abs(q.durationMs - durMs) / 500);
                if (s > bestScore) {
                    bestScore = s;
                    bestItem = item;
                }
            }

            if (!bestItem?.mid) return { kind: 'not_found' };

            const lyricUrl = new URL('https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg');
            lyricUrl.searchParams.set('songmid', bestItem.mid);
            lyricUrl.searchParams.set('g_tk', '5381');
            lyricUrl.searchParams.set('format', 'json');
            lyricUrl.searchParams.set('inCharset', 'utf-8');
            lyricUrl.searchParams.set('outCharset', 'utf-8');
            lyricUrl.searchParams.set('nobase64', '1');

            const lyricRes = await fetchJson<QQLyricResponse>(lyricUrl, {
                headers: QQ_HEADERS,
                logger: ctx?.logger,
                signal,
                timeoutMs: 4500,
            });
            const rawLyric = maybeDecodeBase64(lyricRes.data?.lyric);
            if (!rawLyric) return { kind: 'not_found' };

            const transLrc =
                ctx?.enableTranslation !== false
                    ? maybeDecodeBase64(lyricRes.data?.trans)
                    : undefined;

            const lyrics = parseLrcToLyrics(rawLyric, {
                provider: this.id,
                translationLrc: transLrc,
            });

            return foundOrNotFound(
                buildRawCandidate({
                    lyrics,
                    matched: {
                        artists: bestItem.singer ? [bestItem.singer] : q.artists,
                        durationMs: durationsByMid.get(bestItem.mid),
                        title: bestItem.name || q.title,
                    },
                    provider: this.id,
                    query: q,
                    trust: this.trust,
                }),
            );
        });
    },
    id: 'QQMusic',
    name: 'QQ Music',

    async search(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderSearchHit[]> {
        try {
            const key = `${q.searchTitle || q.title} ${q.searchArtist || q.primaryArtist}`.trim();
            const searchUrl = new URL('https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg');
            searchUrl.searchParams.set('key', key);
            searchUrl.searchParams.set('g_tk', '5381');
            searchUrl.searchParams.set('format', 'json');
            searchUrl.searchParams.set('inCharset', 'utf-8');
            searchUrl.searchParams.set('outCharset', 'utf-8');
            const { data } = await fetchJson<QQSmartboxResponse>(searchUrl, {
                headers: QQ_HEADERS,
                logger: ctx?.logger,
                signal,
                timeoutMs: 4500,
            });
            return (data?.data?.song?.itemlist ?? [])
                .filter((i) => i.mid && i.name)
                .map((i) => ({
                    artists: i.singer ? [i.singer] : [],
                    id: i.mid!,
                    provider: this.id,
                    syncLevel: 'line',
                    title: i.name!,
                }));
        } catch {
            return [];
        }
    },

    trust: 'verified',
};
