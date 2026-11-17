import type {
    FullLyricsMetadata,
    InternetProviderLyricResponse,
    InternetProviderLyricSearchResponse,
    LyricGetQuery,
    LyricOverride,
    LyricSearchQuery,
    LyricsResponse,
    Song,
    SynchronizedLyricsArray,
} from '/@/shared/types/domain-types';

import { ipcMain } from 'electron';

import { lyricsService } from '../../../backend/services/lyrics/lyrics.service';
import { store } from '../settings';
import {
    convertFurigana,
    convertFuriganaFragment,
    convertRomaji,
    convertRomajiTokens,
    parseLyricsTextTokens,
} from './furigana';
import { getLyricsBySongId as getGenius, getSearchResults as searchGenius } from './genius';
import { getLyricsBySongId as getLrcLib, getSearchResults as searchLrcLib } from './lrclib';
import { getLyricsBySongId as getNetease, getSearchResults as searchNetease } from './netease';
import { orderSearchResults } from './shared';
import {
    getLyricsBySongId as getSimpMusic,
    getSearchResults as searchSimpMusic,
} from './simpmusic';

import log from '/@/main/logger';
import { LyricSource } from '/@/shared/types/domain-types';

export type {
    FullLyricsMetadata,
    InternetProviderLyricResponse,
    InternetProviderLyricSearchResponse,
    LyricGetQuery,
    LyricOverride,
    LyricSearchQuery,
    LyricsResponse,
    SynchronizedLyricsArray,
};
export { LyricSource };

type CachedLyrics = Partial<Record<LyricSource, InternetProviderLyricResponse>>;
type GetFetcher = (id: string) => Promise<null | string>;
type SearchFetcher = (
    params: LyricSearchQuery,
) => Promise<InternetProviderLyricSearchResponse[] | null>;

const SEARCH_FETCHERS: Record<LyricSource, SearchFetcher> = {
    [LyricSource.BETTER_LYRICS]: async (params) => {
        if (!params.name) return null;
        const res = await lyricsService.queryBetterLyrics(
            params.name,
            params.artist || '',
            params.duration,
        );
        if (!res) return null;
        return [
            {
                artist: params.artist || '',
                id: JSON.stringify({
                    artist: params.artist || '',
                    duration: params.duration,
                    title: params.name,
                }),
                isSync: res.synced,
                name: params.name,
                source: LyricSource.BETTER_LYRICS,
            },
        ];
    },
    [LyricSource.BETTER_LYRICS_QQ]: async (params) => {
        if (!params.name) return null;
        const res = await lyricsService.queryBetterLyricsQQ(
            params.name,
            params.artist || '',
            params.duration,
        );
        if (!res) return null;
        return [
            {
                artist: params.artist || '',
                id: JSON.stringify({
                    artist: params.artist || '',
                    duration: params.duration,
                    title: params.name,
                }),
                isSync: res.synced,
                name: params.name,
                source: LyricSource.BETTER_LYRICS_QQ,
            },
        ];
    },
    [LyricSource.BINILYRICS]: async (params) => {
        if (!params.name) return null;
        const res = await lyricsService.queryBiniLyrics(
            params.name,
            params.artist || '',
            params.duration,
        );
        if (!res) return null;
        return [
            {
                artist: params.artist || '',
                id: JSON.stringify({
                    artist: params.artist || '',
                    duration: params.duration,
                    title: params.name,
                }),
                isSync: res.synced,
                name: params.name,
                source: LyricSource.BINILYRICS,
            },
        ];
    },
    [LyricSource.GENIUS]: searchGenius,
    [LyricSource.KUGOU]: async (params) => {
        if (!params.name) return null;
        try {
            const cleanTitle = params.name.replace(/[(（].*?[)）]/g, '').trim() || params.name;
            const searchUrl = new URL('https://mobileservice.kugou.com/api/v3/search/song');
            searchUrl.searchParams.set('version', '9108');
            searchUrl.searchParams.set('plat', '0');
            searchUrl.searchParams.set('pagesize', '8');
            searchUrl.searchParams.set('showtype', '0');
            searchUrl.searchParams.set('keyword', `${params.artist || ''} ${cleanTitle}`.trim());

            const res = await fetch(searchUrl.toString());
            if (!res.ok) return null;
            const json: any = await res.json();
            const songs: any[] = json?.data?.info || [];
            return songs.map((s) => ({
                artist: s.singername || params.artist || '',
                id: s.hash,
                isSync: true,
                name: s.songname || params.name!,
                source: LyricSource.KUGOU,
            }));
        } catch {
            return null;
        }
    },
    [LyricSource.LRCLIB]: searchLrcLib,
    [LyricSource.LYRICS_OVH]: async (params) => {
        if (!params.name || !params.artist) return null;
        const res = await lyricsService.queryLyricsOvhResult(params.name, params.artist);
        if (!res) return null;
        return [
            {
                artist: params.artist,
                id: JSON.stringify({ artist: params.artist, title: params.name }),
                isSync: false,
                name: params.name,
                source: LyricSource.LYRICS_OVH,
            },
        ];
    },
    [LyricSource.NETEASE]: async (params) => {
        if (!params.name) return null;
        const res = await lyricsService.queryNetease(
            params.name,
            params.artist || '',
            params.duration,
        );
        if (res) {
            return [
                {
                    artist: params.artist || '',
                    id: JSON.stringify({
                        artist: params.artist || '',
                        duration: params.duration,
                        title: params.name,
                    }),
                    isSync: res.synced,
                    name: params.name,
                    source: LyricSource.NETEASE,
                },
            ];
        }
        return searchNetease(params);
    },
    [LyricSource.PAXSENIX]: async (params) => {
        if (!params.name) return null;
        try {
            const url = new URL('https://lyrics.paxsenix.org/apple-music/search');
            url.searchParams.set('q', `${params.name} ${params.artist || ''}`.trim());
            const res = await fetch(url.toString(), { headers: { 'User-Agent': 'echomusic/1.0' } });
            if (!res.ok) return null;
            const items: any[] = await res.json();
            if (!Array.isArray(items)) return null;
            return items.slice(0, 5).map((item) => ({
                artist: item.artistName || params.artist || '',
                id: item.id,
                isSync: true,
                name: item.displayName || item.title || params.name!,
                source: LyricSource.PAXSENIX,
            }));
        } catch {
            return null;
        }
    },
    [LyricSource.QQ_MUSIC]: async (params) => {
        if (!params.name) return null;
        const res = await lyricsService.queryQQMusic(
            params.name,
            params.artist || '',
            params.duration,
        );
        if (!res) return null;
        return [
            {
                artist: params.artist || '',
                id: JSON.stringify({
                    artist: params.artist || '',
                    duration: params.duration,
                    title: params.name,
                }),
                isSync: res.synced,
                name: params.name,
                source: LyricSource.QQ_MUSIC,
            },
        ];
    },
    [LyricSource.SIMPMUSIC]: searchSimpMusic,
    [LyricSource.SPICYLYRICS]: async (params) => {
        if (!params.name) return null;
        const res = await lyricsService.querySpicyLyrics(
            params.name,
            params.artist || '',
            params.duration,
        );
        if (!res) return null;
        return [
            {
                artist: params.artist || '',
                id: JSON.stringify({
                    artist: params.artist || '',
                    duration: params.duration,
                    title: params.name,
                }),
                isSync: res.synced,
                name: params.name,
                source: LyricSource.SPICYLYRICS,
            },
        ];
    },
    [LyricSource.UNISON]: async (params) => {
        if (!params.name) return null;
        const res = await lyricsService.queryUnison(
            params.name,
            params.artist || '',
            params.duration,
        );
        if (!res) return null;
        return [
            {
                artist: params.artist || '',
                id: JSON.stringify({
                    artist: params.artist || '',
                    duration: params.duration,
                    title: params.name,
                }),
                isSync: res.synced,
                name: params.name,
                source: LyricSource.UNISON,
            },
        ];
    },
    [LyricSource.YOULYPLUS]: async (params) => {
        if (!params.name) return null;
        const res = await lyricsService.queryYouLyPlus(
            params.name,
            params.artist || '',
            params.duration,
        );
        if (!res) return null;
        return [
            {
                artist: params.artist || '',
                id: JSON.stringify({
                    artist: params.artist || '',
                    duration: params.duration,
                    title: params.name,
                }),
                isSync: res.synced,
                name: params.name,
                source: LyricSource.YOULYPLUS,
            },
        ];
    },
    [LyricSource.YOUTUBE_MUSIC]: async () => null,
    [LyricSource.YOUTUBE_SUBTITLE]: async () => null,
};

const GET_FETCHERS: Record<LyricSource, GetFetcher> = {
    [LyricSource.BETTER_LYRICS]: async (id) => {
        try {
            const parsed = JSON.parse(id);
            const res = await lyricsService.queryBetterLyrics(
                parsed.title,
                parsed.artist,
                parsed.duration,
            );
            return res?.rawLrc || null;
        } catch {
            return null;
        }
    },
    [LyricSource.BETTER_LYRICS_QQ]: async (id) => {
        try {
            const parsed = JSON.parse(id);
            const res = await lyricsService.queryBetterLyricsQQ(
                parsed.title,
                parsed.artist,
                parsed.duration,
            );
            return res?.rawLrc || null;
        } catch {
            return null;
        }
    },
    [LyricSource.BINILYRICS]: async (id) => {
        try {
            const parsed = JSON.parse(id);
            const res = await lyricsService.queryBiniLyrics(
                parsed.title,
                parsed.artist,
                parsed.duration,
            );
            return res?.rawLrc || null;
        } catch {
            return null;
        }
    },
    [LyricSource.GENIUS]: getGenius,
    [LyricSource.KUGOU]: async (hash) => {
        return lyricsService.queryKuGouByHash(hash);
    },
    [LyricSource.LRCLIB]: getLrcLib,
    [LyricSource.LYRICS_OVH]: async (id) => {
        try {
            const parsed = JSON.parse(id);
            const res = await lyricsService.queryLyricsOvhResult(parsed.title, parsed.artist);
            return res?.rawLrc || null;
        } catch {
            return null;
        }
    },
    [LyricSource.NETEASE]: async (id) => {
        try {
            if (id.startsWith('{')) {
                const parsed = JSON.parse(id);
                const res = await lyricsService.queryNetease(
                    parsed.title,
                    parsed.artist,
                    parsed.duration,
                );
                return res?.rawLrc || null;
            }
        } catch {
            // Fall through
        }
        return getNetease(id);
    },
    [LyricSource.PAXSENIX]: async (id) => {
        const res = await lyricsService.queryPaxsenixById(id);
        return res?.rawLrc || null;
    },
    [LyricSource.QQ_MUSIC]: async (id) => {
        try {
            if (id.startsWith('{')) {
                const parsed = JSON.parse(id);
                const res = await lyricsService.queryQQMusic(
                    parsed.title,
                    parsed.artist,
                    parsed.duration,
                );
                return res?.rawLrc || null;
            }
        } catch {
            // Fall through
        }
        return null;
    },
    [LyricSource.SIMPMUSIC]: getSimpMusic,
    [LyricSource.SPICYLYRICS]: async (id) => {
        try {
            const parsed = JSON.parse(id);
            const res = await lyricsService.querySpicyLyrics(
                parsed.title,
                parsed.artist,
                parsed.duration,
            );
            return res?.rawLrc || null;
        } catch {
            return null;
        }
    },
    [LyricSource.UNISON]: async (id) => {
        try {
            const parsed = JSON.parse(id);
            const res = await lyricsService.queryUnison(
                parsed.title,
                parsed.artist,
                parsed.duration,
            );
            return res?.rawLrc || null;
        } catch {
            return null;
        }
    },
    [LyricSource.YOULYPLUS]: async (id) => {
        try {
            const parsed = JSON.parse(id);
            const res = await lyricsService.queryYouLyPlus(
                parsed.title,
                parsed.artist,
                parsed.duration,
            );
            return res?.rawLrc || null;
        } catch {
            return null;
        }
    },
    [LyricSource.YOUTUBE_MUSIC]: async (videoId) => {
        const res = await lyricsService.queryYouTubeOfficial(videoId);
        return res?.rawLrc || null;
    },
    [LyricSource.YOUTUBE_SUBTITLE]: async (videoId) => {
        const res = await lyricsService.queryYouTubeTranscript(videoId);
        return res?.rawLrc || null;
    },
};

const MAX_CACHED_ITEMS = 10;

const lyricCache = new Map<string, CachedLyrics>();

const DEFAULT_LYRICS_SOURCES: LyricSource[] = [
    // Syllable/word-synced capable providers (highest priority)
    LyricSource.BETTER_LYRICS,
    LyricSource.UNISON,
    LyricSource.YOULYPLUS,
    LyricSource.BINILYRICS,
    LyricSource.SPICYLYRICS,
    LyricSource.PAXSENIX,
    LyricSource.NETEASE,
    LyricSource.QQ_MUSIC,
    LyricSource.SIMPMUSIC,
    // Line-synced capable providers
    LyricSource.LRCLIB,
    LyricSource.YOUTUBE_MUSIC,
    LyricSource.KUGOU,
    LyricSource.BETTER_LYRICS_QQ,
    // Plain text only providers (lowest priority)
    LyricSource.LYRICS_OVH,
    LyricSource.YOUTUBE_SUBTITLE,
    LyricSource.GENIUS,
];

const getStoredSources = (): LyricSource[] => {
    const raw = store.get('lyrics', []) as LyricSource[];
    if (!raw || raw.length === 0) return DEFAULT_LYRICS_SOURCES;
    const set = new Set(raw);
    const missing = DEFAULT_LYRICS_SOURCES.filter((s) => !set.has(s));
    if (missing.length > 0) {
        const merged = [...missing, ...raw];
        store.set('lyrics', merged);
        return merged;
    }
    return raw;
};

const searchAllSources = async (
    params: LyricSearchQuery,
): Promise<InternetProviderLyricSearchResponse[]> => {
    const sources = getStoredSources();

    const searchPromises = sources
        .filter((source) => typeof SEARCH_FETCHERS[source] === 'function')
        .map((source) =>
            SEARCH_FETCHERS[source](params).then((searchResults) => ({ searchResults, source })),
        );

    const settled = await Promise.allSettled(searchPromises);

    const allSearchResults: InternetProviderLyricSearchResponse[] = [];

    for (const result of settled) {
        if (result.status === 'fulfilled' && result.value.searchResults) {
            allSearchResults.push(...result.value.searchResults);
        } else if (result.status === 'rejected') {
            const index = settled.indexOf(result);
            log.error(`Error searching ${sources[index]} for lyrics:`, result.reason);
        }
    }
    return allSearchResults;
};

const getRemoteLyrics = async (song: Song) => {
    const artistName =
        song.artistName ||
        (song.artists?.length ? song.artists.map((a) => a.name).join(', ') : '') ||
        (song as any).artist ||
        '';
    const albumArtistName =
        song.albumArtistName ||
        (song.albumArtists?.length ? song.albumArtists.map((a) => a.name).join(', ') : '') ||
        undefined;
    const durationSec = song.duration
        ? song.duration > 10000
            ? song.duration / 1000.0
            : song.duration
        : undefined;
    const songId = song.id?.toString();
    const sources = getStoredSources();
    const filePath = (song as any).filePath || (song as any).file_path || (song as any).path;
    const isrc = (song as any).isrc;
    const albumName =
        (typeof song.album === 'string' ? song.album : (song as any).album?.name) ||
        (song as any).albumName ||
        undefined;

    try {
        const echoResult = await lyricsService.getLyrics(
            song.name,
            artistName,
            durationSec,
            songId,
            sources?.length ? (sources as string[]) : undefined,
            filePath,
            isrc,
            albumName,
            albumArtistName,
        );
        if (
            echoResult &&
            (echoResult.syncedLyrics?.length || echoResult.plainLyrics || echoResult.rawLrc)
        ) {
            const rawLrc =
                echoResult.rawLrc ||
                (echoResult.syncedLyrics
                    ? echoResult.syncedLyrics
                          .map((l) => {
                              const ts =
                                  l.timestamp?.startsWith('[') && l.timestamp?.endsWith(']')
                                      ? l.timestamp
                                      : `[${l.timestamp}]`;
                              return `${ts} ${l.text}`;
                          })
                          .join('\n')
                    : echoResult.plainLyrics || '');

            return {
                artist: artistName,
                attempts: echoResult.attempts,
                id: songId || 'echo',
                lyrics: rawLrc,
                name: song.name,
                source: (echoResult.source as any) || LyricSource.SIMPMUSIC,
            };
        }
    } catch (error) {
        log.error('Error fetching lyrics from lyricsService in getRemoteLyrics:', error);
    }

    const cached = lyricCache.get(song.id.toString());

    if (cached) {
        for (const source of sources) {
            const data = cached[source];
            if (data) return data;
        }
    }

    const params: LyricSearchQuery = {
        album: song.album || song.name,
        artist: song.artists[0].name,
        duration: song.duration / 1000.0,
        name: song.name,
    };

    const allSearchResults = await searchAllSources(params);

    if (allSearchResults.length === 0) {
        return null;
    }

    const rankedResults = orderSearchResults({
        params,
        results: allSearchResults,
    });

    const bestMatch = rankedResults[0];

    if (!bestMatch) {
        return null;
    }

    // Score is 0-1 where 0 = perfect match, 1 = worst match
    const matchThreshold = 0.55;
    const matchScore = bestMatch.score ?? 1;

    if (matchScore > matchThreshold) {
        return null;
    }

    let lyricsFromSource: InternetProviderLyricResponse | null = null;

    try {
        const lyrics = await GET_FETCHERS[bestMatch.source](bestMatch.id);
        if (lyrics) {
            lyricsFromSource = {
                artist: bestMatch.artist,
                id: bestMatch.id,
                lyrics,
                name: bestMatch.name,
                source: bestMatch.source,
            };
        }
    } catch (error) {
        log.error(`Error fetching lyrics from ${bestMatch.source}:`, error);
    }

    if (lyricsFromSource) {
        const newResult = cached
            ? {
                  ...cached,
                  [lyricsFromSource.source]: lyricsFromSource,
              }
            : ({ [lyricsFromSource.source]: lyricsFromSource } as CachedLyrics);

        if (lyricCache.size === MAX_CACHED_ITEMS && cached === undefined) {
            const toRemove = lyricCache.keys().next().value;
            if (toRemove) {
                lyricCache.delete(toRemove);
            }
        }

        lyricCache.set(song.id.toString(), newResult);
    }

    return lyricsFromSource;
};

const searchRemoteLyrics = async (params: LyricSearchQuery) => {
    const allSearchResults = await searchAllSources(params);

    const results = Object.values(LyricSource).reduce(
        (acc, src) => {
            acc[src] = [];
            return acc;
        },
        {} as Record<LyricSource, InternetProviderLyricSearchResponse[]>,
    );

    for (const item of allSearchResults) {
        if (results[item.source]) {
            results[item.source].push(item);
        }
    }
    return results;
};

const getRemoteLyricsById = async (
    params: LyricGetQuery,
): Promise<InternetProviderLyricResponse | null> => {
    const { remoteSongId, remoteSource, song } = params;
    let parsed: any = null;
    try {
        if (remoteSongId && remoteSongId.startsWith('{')) {
            parsed = JSON.parse(remoteSongId);
        }
    } catch {
        parsed = null;
    }

    if (parsed && (parsed.title || parsed.artist)) {
        try {
            const result = await lyricsService.getLyrics(
                parsed.title,
                parsed.artist,
                parsed.duration,
                parsed.id,
                [remoteSource as string],
                parsed.filePath,
                parsed.isrc,
                parsed.album,
                parsed.albumArtist,
            );
            if (result && (result.rawLrc || result.plainLyrics)) {
                const rawLrc = result.rawLrc || result.plainLyrics || '';
                return {
                    artist: parsed.artist || '',
                    attempts: result.attempts,
                    id: parsed.id || 'echo',
                    lyrics: rawLrc,
                    name: parsed.title || '',
                    source: (result.source as any) || remoteSource,
                };
            }
        } catch (e) {
            log.error(`Error querying ${remoteSource} via lyricsService:`, e);
        }
    }

    const fetcher = GET_FETCHERS[remoteSource];
    if (fetcher) {
        const lyrics = await fetcher(remoteSongId);
        if (lyrics) {
            return {
                artist: song?.artistName || '',
                attempts: {},
                id: remoteSongId,
                lyrics,
                name: song?.name || '',
                source: remoteSource,
            };
        }
    }
    return null;
};

// =============================================
// NEW LYRICS v2 IPC HANDLERS
// =============================================

// Lazy-initialize the orchestrator to avoid top-level await
let orchestrator: any = null;

async function getOrchestrator() {
    if (!orchestrator) {
        const { LyricsOrchestrator } = await import('../../../backend/services/lyrics-v2/orchestrator');
        const { ProviderRegistry } = await import('../../../backend/services/lyrics-v2/registry');
        const {
            LrclibProvider,
            BetterLyricsProvider,
            BetterLyricsQQProvider,
            KuGouProvider,
            UnisonProvider,
            PaxsenixProvider,
            NetEaseProvider,
            QQMusicProvider,
            BiniLyricsProvider,
            SpicyLyricsProvider,
            GeniusProvider,
            LyricsOvhProvider,
            YouLyPlusProvider,
            SimpMusicProvider,
            YouTubeProvider,
            YouTubeSubtitleProvider,
        } = await import('../../../backend/services/lyrics-v2/providers');

        // Initialize the new lyrics orchestrator - Echo-Music compatible order
        const providerInstances = [
            LrclibProvider,
            BetterLyricsProvider,
            BetterLyricsQQProvider,
            KuGouProvider,
            UnisonProvider,
            PaxsenixProvider,
            NetEaseProvider,
            QQMusicProvider,
            BiniLyricsProvider,
            SpicyLyricsProvider,
            GeniusProvider,
            LyricsOvhProvider,
            YouLyPlusProvider,
            SimpMusicProvider,
            YouTubeProvider,
            YouTubeSubtitleProvider,
        ];

        const registry = new ProviderRegistry(providerInstances);
        orchestrator = new LyricsOrchestrator(registry);
    }
    return orchestrator;
}

// New IPC handlers for the new lyrics engine
ipcMain.handle('lyrics-v2:get', async (_event, query: any) => {
    try {
        const orch = await getOrchestrator();
        const result = await orch.getLyrics(query);
        return result;
    } catch (e) {
        log.error('Error in lyrics-v2:get:', e);
        return { lyrics: '', provider: 'none', synced: false, wordSynced: false };
    }
});

ipcMain.handle('lyrics-v2:getAll', async (_event, query: any) => {
    try {
        const orch = await getOrchestrator();
        const results = await orch.getAllLyrics(query);
        return results;
    } catch (e) {
        log.error('Error in lyrics-v2:getAll:', e);
        return [];
    }
});

ipcMain.handle('lyrics-v2:getByProvider', async (_event, query: any) => {
    try {
        const orch = await getOrchestrator();
        const result = await orch.getByProvider(query);
        return result;
    } catch (e) {
        log.error('Error in lyrics-v2:getByProvider:', e);
        return { lyrics: '', provider: 'none', synced: false, wordSynced: false };
    }
});

// =============================================
// EXISTING IPC HANDLERS (Classic engine)
// =============================================

ipcMain.handle('lyric-by-song', async (_event, song: any) => {
    const lyric = await getRemoteLyrics(song);
    return lyric;
});

ipcMain.handle('lyric-search', async (_event, params: LyricSearchQuery) => {
    const lyricResults = await searchRemoteLyrics(params);
    return lyricResults;
});

ipcMain.handle('lyric-by-remote-id', async (_event, params: LyricGetQuery) => {
    const lyricResults = await getRemoteLyricsById(params);
    return lyricResults;
});

ipcMain.handle('lyric-convert-furigana', async (_event, text: string) => {
    return await convertFurigana(text);
});

ipcMain.handle('lyric-convert-furigana-fragment', async (_event, text: string) => {
    return await convertFuriganaFragment(text);
});

ipcMain.handle('lyric-parse-text-tokens', async (_event, text: string) => {
    return await parseLyricsTextTokens(text);
});

ipcMain.handle('lyric-convert-romaji', async (_event, text: string) => {
    return await convertRomaji(text);
});

ipcMain.handle('lyric-convert-romaji-tokens', async (_event, text: string) => {
    return await convertRomajiTokens(text);
});