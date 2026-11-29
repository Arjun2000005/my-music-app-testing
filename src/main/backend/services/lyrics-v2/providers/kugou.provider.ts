import type {
    LyricsProvider,
    NormalizedTrackQuery,
    ProviderResult,
    ProviderSearchHit,
} from '../types';

import { fetchJson } from '../http';
import { parseLrcToLyrics } from '../parsers/lrc.parser';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

interface KuGouCandidate {
    accesskey: string;
    duration?: number; // milliseconds
    id: string;
    singer?: string;
    song?: string;
}

interface KuGouDownloadResponse {
    content?: string;
}

interface KuGouLyricsSearchResponse {
    candidates?: KuGouCandidate[];
}

interface KuGouSearchSongResponse {
    data?: {
        info?: KuGouSongItem[];
    };
}

interface KuGouSongItem {
    duration?: number; // mobileservice returns seconds
    hash?: string;
    singername?: string;
    songname?: string;
}

export const KuGouProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'line',
        needsDuration: false,
        needsIsrc: false,
        supportsSearch: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const keyword =
                `${q.searchArtist || q.primaryArtist} - ${q.searchTitle || q.title}`.trim();
            const durMs = q.durationMs ? Math.round(q.durationMs) : undefined;

            // Fast path: direct keyword + duration query to lyrics.kugou.com/search
            const kwUrl = new URL('https://lyrics.kugou.com/search');
            kwUrl.searchParams.set('ver', '1');
            kwUrl.searchParams.set('man', 'yes');
            kwUrl.searchParams.set('client', 'pc');
            kwUrl.searchParams.set('keyword', keyword);
            if (durMs) kwUrl.searchParams.set('duration', String(durMs));

            const kwRes = await fetchJson<KuGouLyricsSearchResponse>(kwUrl, {
                logger: ctx?.logger,
                signal,
                timeoutMs: 3000,
            });
            let candidates: KuGouCandidate[] = kwRes.data?.candidates ?? [];

            // Fallback: resolve track hash on mobileservice -> krcs.kugou.com/search
            if (!candidates.length) {
                const targetSec = durMs ? Math.round(durMs / 1000) : undefined;
                const songUrl = new URL('https://mobileservice.kugou.com/api/v3/search/song');
                songUrl.searchParams.set('format', 'json');
                songUrl.searchParams.set('keyword', keyword);
                songUrl.searchParams.set('page', '1');
                songUrl.searchParams.set('pagesize', '5');
                songUrl.searchParams.set('showtype', '1');

                const songRes = await fetchJson<KuGouSearchSongResponse>(songUrl, {
                    logger: ctx?.logger,
                    signal,
                    timeoutMs: 3000,
                });
                const songs = songRes.data?.data?.info ?? [];
                const matchedSong = targetSec
                    ? (songs.find((s) => !s.duration || Math.abs(s.duration - targetSec) <= 10) ??
                      songs[0])
                    : songs[0];

                if (matchedSong?.hash) {
                    const hashUrl = new URL('https://krcs.kugou.com/search');
                    hashUrl.searchParams.set('ver', '1');
                    hashUrl.searchParams.set('man', 'yes');
                    hashUrl.searchParams.set('client', 'mobi');
                    hashUrl.searchParams.set('hash', matchedSong.hash);
                    if (durMs) hashUrl.searchParams.set('duration', String(durMs));

                    const candRes = await fetchJson<KuGouLyricsSearchResponse>(hashUrl, {
                        logger: ctx?.logger,
                        signal,
                        timeoutMs: 3000,
                    });
                    candidates = candRes.data?.candidates ?? [];
                }
            }

            if (!candidates.length) return { kind: 'not_found' };

            const best = durMs
                ? (candidates.find((c) => !c.duration || Math.abs(c.duration - durMs) <= 10_000) ??
                  candidates[0])
                : candidates[0];

            if (!best?.id || !best?.accesskey) return { kind: 'not_found' };

            const dlUrl = new URL('https://lyrics.kugou.com/download');
            dlUrl.searchParams.set('ver', '1');
            dlUrl.searchParams.set('client', 'pc');
            dlUrl.searchParams.set('id', best.id);
            dlUrl.searchParams.set('accesskey', best.accesskey);
            dlUrl.searchParams.set('fmt', 'lrc');
            dlUrl.searchParams.set('charset', 'utf8');

            const dlRes = await fetchJson<KuGouDownloadResponse>(dlUrl, {
                logger: ctx?.logger,
                signal,
                timeoutMs: 3000,
            });
            const encoded = dlRes.data?.content;
            if (!encoded) return { kind: 'not_found' };

            const rawLrc = Buffer.from(encoded, 'base64').toString('utf8');
            if (!rawLrc.trim()) return { kind: 'not_found' };

            const lyrics = parseLrcToLyrics(rawLrc, { provider: this.id });
            return foundOrNotFound(
                buildRawCandidate({
                    lyrics,
                    matched: {
                        artists: best.singer ? [best.singer] : q.artists,
                        durationMs: best.duration,
                        title: best.song || q.title,
                    },
                    provider: this.id,
                    query: q,
                    trust: this.trust,
                }),
            );
        });
    },
    id: 'KuGou',
    name: 'KuGou',

    async search(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderSearchHit[]> {
        try {
            const keyword =
                `${q.searchArtist || q.primaryArtist} ${q.searchTitle || q.title}`.trim();
            const songUrl = new URL('https://mobileservice.kugou.com/api/v3/search/song');
            songUrl.searchParams.set('format', 'json');
            songUrl.searchParams.set('keyword', keyword);
            songUrl.searchParams.set('page', '1');
            songUrl.searchParams.set('pagesize', '8');
            songUrl.searchParams.set('showtype', '1');
            const { data } = await fetchJson<KuGouSearchSongResponse>(songUrl, {
                logger: ctx?.logger,
                signal,
                timeoutMs: 4500,
            });
            return (data?.data?.info ?? [])
                .filter((s) => s.songname && s.hash)
                .map((s) => ({
                    artists: s.singername ? [s.singername] : [],
                    durationMs: s.duration ? s.duration * 1000 : undefined,
                    id: s.hash!,
                    provider: this.id,
                    syncLevel: 'line',
                    title: s.songname!,
                }));
        } catch {
            return [];
        }
    },

    trust: 'verified',
};
