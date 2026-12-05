import type {
    LyricsProvider,
    NormalizedTrackQuery,
    ProviderResult,
    ProviderSearchHit,
} from '../types';

import { fetchJson } from '../http';
import { normalizeCompareString } from '../normalize';
import { parseKaraokeLrcToLyrics, parseLrcToLyrics } from '../parsers/lrc.parser';
import {
    buildRawCandidate,
    foundOrNotFound,
    foundValidOrNotFound,
    safeProviderCall,
} from './candidate-helper';

const NETEASE_HEADERS = {
    Referer: 'https://music.163.com/',
};

interface NetEaseLyricResponse {
    klyric?: { lyric?: string };
    lrc?: { lyric?: string };
    romalrc?: { lyric?: string };
    tlyric?: { lyric?: string };
    yrc?: { lyric?: string };
}

interface NetEaseSearchResponse {
    result?: {
        songs?: NetEaseSong[];
    };
}

interface NetEaseSong {
    album?: { name?: string };
    artists?: Array<{ name?: string }>;
    duration?: number; // milliseconds
    id: number;
    name: string;
}

async function fetchNeteaseCandidate(
    songId: number | string,
    matchedMeta: { artists: string[]; durationMs?: number; title: string },
    q: NormalizedTrackQuery,
    signal: AbortSignal,
    ctx?: Parameters<LyricsProvider['fetch']>[2],
    bypassGates = false,
): Promise<ProviderResult> {
    const lyricUrl = `https://music.163.com/api/song/lyric?id=${encodeURIComponent(String(songId))}&lv=1&kv=1&tv=-1&rv=-1&yv=-1`;
    const lyricRes = await fetchJson<NetEaseLyricResponse>(lyricUrl, {
        headers: NETEASE_HEADERS,
        logger: ctx?.logger,
        signal,
        timeoutMs: 4000,
    });
    const data = lyricRes.data;
    if (!data) return { kind: 'not_found' };

    const translationLrc = ctx?.enableTranslation !== false ? data.tlyric?.lyric : undefined;
    const romanizationLrc = data.romalrc?.lyric;

    let lyrics = data.yrc?.lyric ? parseKaraokeLrcToLyrics(data.yrc.lyric, 'NetEase') : null;
    if (lyrics) {
        const enriched = parseLrcToLyrics(data.yrc!.lyric!, {
            provider: 'NetEase',
            romanizationLrc,
            translationLrc,
        });
        lyrics = enriched.lines.length ? enriched : lyrics;
    } else {
        const baseRaw = data.lrc?.lyric || data.klyric?.lyric || '';
        if (!baseRaw.trim()) return { kind: 'not_found' };
        lyrics = parseLrcToLyrics(baseRaw, {
            provider: 'NetEase',
            romanizationLrc,
            translationLrc,
        });
    }

    const candidate = buildRawCandidate({
        lyrics,
        matched: matchedMeta,
        provider: 'NetEase',
        query: q,
        trust: 'verified',
    });

    return bypassGates
        ? foundOrNotFound(candidate)
        : foundValidOrNotFound(q, candidate, 'verified');
}

function rankSongs(songs: NetEaseSong[], q: NormalizedTrackQuery): NetEaseSong[] {
    if (!songs.length) return [];
    const qTitle = normalizeCompareString(q.searchTitle || q.title);
    const qArtist = normalizeCompareString(q.searchArtist || q.primaryArtist);

    const scored = songs
        .filter(
            (song) =>
                !q.durationMs || !song.duration || Math.abs(q.durationMs - song.duration) <= 10_000,
        )
        .map((song) => {
            let score = 0;
            const sTitle = normalizeCompareString(song.name || '');
            const sArtist = normalizeCompareString(
                (song.artists ?? []).map((a) => a.name).join(' '),
            );
            if (qTitle && sTitle === qTitle) score += 50;
            else if (qTitle && sTitle.includes(qTitle)) score += 25;
            if (qArtist && sArtist.includes(qArtist)) score += 40;
            if (q.durationMs && song.duration) {
                score += Math.max(0, 20 - Math.abs(q.durationMs - song.duration) / 500);
            }
            return { score, song };
        })
        .sort((a, b) => b.score - a.score)
        .map((x) => x.song);

    return scored.length ? scored : songs;
}

export const NetEaseProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'word',
        needsDuration: false,
        needsIsrc: false,
        supportsSearch: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const keyword =
                `${q.searchTitle || q.title} ${q.searchArtist || q.primaryArtist}`.trim();
            const searchRes = await fetchJson<NetEaseSearchResponse>(
                'https://music.163.com/api/search/get',
                {
                    body: new URLSearchParams({
                        limit: '6',
                        offset: '0',
                        s: keyword,
                        type: '1',
                    }).toString(),
                    headers: {
                        ...NETEASE_HEADERS,
                        'Content-Type': 'application/x-www-form-urlencoded',
                    },
                    logger: ctx?.logger,
                    method: 'POST',
                    signal,
                    timeoutMs: 4500,
                },
            );

            const songs = searchRes.data?.result?.songs ?? [];
            const candidates = rankSongs(songs, q).slice(0, 3);
            if (!candidates.length) return { kind: 'not_found' };

            for (const candidateSong of candidates) {
                if (!candidateSong?.id) continue;
                const res = await fetchNeteaseCandidate(
                    candidateSong.id,
                    {
                        artists: (candidateSong.artists ?? [])
                            .map((a) => a.name)
                            .filter((x): x is string => Boolean(x)),
                        durationMs: candidateSong.duration,
                        title: candidateSong.name,
                    },
                    q,
                    signal,
                    ctx,
                );
                if (res.kind === 'found') return res;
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
            return fetchNeteaseCandidate(
                cleanId,
                {
                    artists: q.artists,
                    durationMs: q.durationMs,
                    title: q.title,
                },
                q,
                signal,
                ctx,
                true,
            );
        });
    },
    id: 'NetEase',
    name: 'NetEase Cloud Music',

    async search(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderSearchHit[]> {
        try {
            const searchRes = await fetchJson<NetEaseSearchResponse>(
                'https://music.163.com/api/search/get',
                {
                    body: new URLSearchParams({
                        limit: '8',
                        offset: '0',
                        s: `${q.searchTitle || q.title} ${q.searchArtist || q.primaryArtist}`.trim(),
                        type: '1',
                    }).toString(),
                    headers: {
                        ...NETEASE_HEADERS,
                        'Content-Type': 'application/x-www-form-urlencoded',
                    },
                    logger: ctx?.logger,
                    method: 'POST',
                    signal,
                    timeoutMs: 4500,
                },
            );
            return (searchRes.data?.result?.songs ?? []).map((s) => ({
                album: s.album?.name,
                artists: (s.artists ?? [])
                    .map((a) => a.name)
                    .filter((x): x is string => Boolean(x)),
                durationMs: s.duration,
                id: String(s.id),
                provider: this.id,
                syncLevel: 'line',
                title: s.name,
            }));
        } catch {
            return [];
        }
    },

    trust: 'verified',
};
