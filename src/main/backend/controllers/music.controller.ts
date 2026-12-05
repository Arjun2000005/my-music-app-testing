import type { Request, Response } from 'express';

import type { SongDetailsResult } from '../types/music.types';

import { cache } from '../services/cache/cache.service';
import { CLIENTS } from '../services/innertube/clients';
import { innertubeService } from '../services/innertube/innertube.service';
import {
    parseAlbumPage,
    parseAlbumSongsFromPlaylist,
    parseArtistItemsPage,
    parseArtistPage,
    parseChartsPage,
    parseExplorePage,
    parseHomePage,
    parsePlaylistPage,
} from '../services/innertube/parsers/browse.parser';
import { parseNextResult } from '../services/innertube/parsers/next.parser';
import { parsePlayerResponse } from '../services/innertube/parsers/player.parser';
import {
    parseSearchResult,
    parseSearchSuggestions,
    parseSearchSummary,
} from '../services/innertube/parsers/search.parser';
import {
    fetchArtistPortrait,
    getCachedArtistPortrait,
    warmSpotifyIdForChannel,
} from '../services/metadata/artist-portrait.service';
import { fetchSongCredits } from '../services/metadata/credits.service';
import { resolveStreamDetails } from './stream.controller';

const SEARCH_FILTERS: Record<string, string> = {
    album: 'EgWKAQIYAWoKEAkQChAFEAMQBA==',
    albums: 'EgWKAQIYAWoKEAkQChAFEAMQBA==',
    artist: 'EgWKAQIgAWoKEAkQChAFEAMQBA==',
    artists: 'EgWKAQIgAWoKEAkQChAFEAMQBA==',
    community_playlist: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
    community_playlists: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
    'community playlist': 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
    'community playlists': 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
    featured_playlist: 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ=',
    featured_playlists: 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ=',
    'featured playlist': 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ=',
    'featured playlists': 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ=',
    playlist: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
    playlists: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
    song: 'EgWKAQIIAWoKEAkQBRAKEAMQBA==',
    songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA==',
    video: 'EgWKAQIQAWoKEAkQChAFEAMQBA==',
    videos: 'EgWKAQIQAWoKEAkQChAFEAMQBA==',
};

export class MusicController {
    // GET /api/album/:id
    static async getAlbum(req: Request, res: Response): Promise<void> {
        try {
            const id = typeof req.params.id === 'string' ? req.params.id : req.params.id?.[0] || '';
            if (!id) {
                res.status(400).json({ error: 'Album ID is required' });
                return;
            }

            const isPlaylistLikeId =
                id.startsWith('OLAK5uy_') ||
                id.startsWith('VL') ||
                id.startsWith('RD') ||
                id.startsWith('PL');
            const isSongFallbackId =
                id.startsWith('album_') ||
                (!isPlaylistLikeId && !id.startsWith('MPREb_') && id.length === 11);

            let browseId = id;
            if (isSongFallbackId) {
                const videoId = id.replace(/^album_/, '');
                browseId = await MusicController.resolveAlbumIdForSong(videoId);
            } else if (!isPlaylistLikeId && !id.startsWith('MPREb_')) {
                browseId = `MPREb_${id}`;
            }

            const cacheKey = `album:${browseId}`;

            const result = await cache.getOrFetch(
                cacheKey,
                3600,
                async () => {
                    const browseAlbumByMpreId = async (
                        targetBrowseId: string,
                        fallbackPlaylistId = '',
                        prefetchedVlRaw?: any,
                    ) => {
                        let raw = await innertubeService.browse(targetBrowseId);
                        let albumData = parseAlbumPage(raw, targetBrowseId);

                        // Retry once with refreshed visitorData if InnerTube returned an empty skeleton page.
                        if (albumData.songs.length === 0 && albumData.album.title === 'Album') {
                            await innertubeService.refreshVisitorData();
                            raw = await innertubeService.browse(targetBrowseId);
                            albumData = parseAlbumPage(raw, targetBrowseId);
                        }

                        const rawUrl =
                            raw?.microformat?.microformatDataRenderer?.urlCanonical || '';
                        const urlPlaylistId = rawUrl.includes('=')
                            ? rawUrl.split('=').pop() || ''
                            : '';
                        const playlistId =
                            albumData.album.playlistId || urlPlaylistId || fallbackPlaylistId;

                        if (playlistId) {
                            try {
                                const vlBrowseId = playlistId.startsWith('VL')
                                    ? playlistId
                                    : `VL${playlistId}`;
                                const vlRaw =
                                    prefetchedVlRaw && playlistId === fallbackPlaylistId
                                        ? prefetchedVlRaw
                                        : await innertubeService.browse(vlBrowseId);
                                const vlSongs = parseAlbumSongsFromPlaylist(vlRaw, albumData.album);
                                if (vlSongs.length > 0) {
                                    albumData.songs = vlSongs;
                                }
                            } catch (vlErr) {
                                console.error(
                                    'Failed to fetch VL album songs, using fallback songs',
                                    vlErr,
                                );
                            }
                        }

                        return albumData;
                    };

                    const browseAsPlaylist = async (plId: string) => {
                        const cleanId = plId.replace(/^VL/, '');
                        const vlBrowseId = `VL${cleanId}`;
                        const vlRaw = await innertubeService.browse(vlBrowseId);
                        const plData = parsePlaylistPage(vlRaw);

                        // Only album-release playlists (OLAK5uy_) map 1-to-1 to an MPREb_ album page.
                        if (cleanId.startsWith('OLAK5uy_')) {
                            const resolvedMpreId = plData.songs.find((s) =>
                                s.album?.id?.startsWith('MPREb_'),
                            )?.album?.id;
                            if (resolvedMpreId) {
                                const mpreResult = await browseAlbumByMpreId(
                                    resolvedMpreId,
                                    cleanId,
                                    vlRaw,
                                );
                                if (mpreResult.songs.length > 0) {
                                    return mpreResult;
                                }
                            }
                        }

                        return {
                            album: {
                                artists: plData.playlist.author ? [plData.playlist.author] : [],
                                browseId: cleanId,
                                explicit: false,
                                id: cleanId,
                                playlistId: cleanId,
                                shareLink:
                                    plData.playlist.shareLink ||
                                    `https://music.youtube.com/playlist?list=${cleanId}`,
                                thumbnail: plData.playlist.thumbnail || null,
                                title: plData.playlist.title || 'Album',
                                type: 'album' as const,
                                year: null,
                            },
                            description: null,
                            otherVersions: [],
                            releasesForYou: [],
                            songs: plData.songs,
                        };
                    };

                    return isPlaylistLikeId ||
                        browseId.startsWith('OLAK5uy_') ||
                        browseId.startsWith('VL')
                        ? browseAsPlaylist(browseId)
                        : browseAlbumByMpreId(browseId);
                },
                (data) => data.songs.length > 0,
            );

            if (isSongFallbackId && id !== browseId && result.songs.length > 0) {
                cache.set(`album:${id}`, result, 3600);
            }

            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({ error: 'Failed to retrieve album', message: err.message });
        }
    }

    // GET /api/artist/:id
    static async getArtist(req: Request, res: Response): Promise<void> {
        try {
            const id = typeof req.params.id === 'string' ? req.params.id : req.params.id?.[0] || '';
            if (!id) {
                res.status(400).json({ error: 'Artist ID is required' });
                return;
            }

            let channelId = id;
            if (!channelId.startsWith('UC')) {
                const cleanName = id.replace(/^artist_/, '').replace(/_/g, ' ');
                try {
                    const filterParam = SEARCH_FILTERS['artists'];
                    const searchRaw = await innertubeService.search(cleanName, filterParam);
                    const searchParsed = parseSearchResult(searchRaw);
                    const match = searchParsed.items?.find(
                        (item: any) =>
                            item.type === 'artist' || (item.id && item.id.startsWith('UC')),
                    );
                    if (match?.id && match.id.startsWith('UC')) {
                        channelId = match.id;
                    }
                } catch {
                    // continue with id
                }
            }

            if (channelId.startsWith('UC')) {
                // Start P2397 -> Spotify oEmbed chain while InnerTube browse resolves the artist page
                warmSpotifyIdForChannel(channelId);
            } else {
                const cleanName = id.replace(/^artist_/, '').replace(/_/g, ' ');
                if (cleanName) {
                    void fetchArtistPortrait(cleanName);
                }
            }

            const cacheKey = `artist:${channelId}`;
            const result = await cache.getOrFetch(cacheKey, 3600, async () => {
                try {
                    const raw = await innertubeService.browse(channelId);
                    return parseArtistPage(raw, channelId);
                } catch (err: any) {
                    if (!channelId.startsWith('UC')) {
                        const cleanName = id.replace(/^artist_/, '').replace(/_/g, ' ');
                        const filterParam = SEARCH_FILTERS['artists'];
                        const searchRaw = await innertubeService.search(cleanName, filterParam);
                        const searchParsed = parseSearchResult(searchRaw);
                        const match = searchParsed.items?.find(
                            (item: any) =>
                                item.type === 'artist' || (item.id && item.id.startsWith('UC')),
                        );
                        if (match?.id && match.id.startsWith('UC')) {
                            const raw = await innertubeService.browse(match.id);
                            return parseArtistPage(raw, match.id);
                        }
                    }
                    throw err;
                }
            });

            const resolvedChannelId = result.artist.id || channelId;
            const trackHints = MusicController.extractArtistTrackHints(result);
            let portrait = getCachedArtistPortrait(result.artist.title, resolvedChannelId);

            if (!portrait) {
                const portraitPromise = fetchArtistPortrait(
                    result.artist.title,
                    resolvedChannelId,
                    trackHints,
                );
                if (trackHints.length > 0) {
                    portrait = await Promise.race([
                        portraitPromise,
                        new Promise<null>((resolve) => setTimeout(() => resolve(null), 650)),
                    ]);
                }
            }

            const enrichedSections = Array.isArray(result.sections)
                ? result.sections.map((section: any) => ({
                      ...section,
                      items: MusicController.attachCachedPortraitsToList(section.items),
                  }))
                : result.sections;

            const responseBody = {
                ...result,
                artist: portrait
                    ? {
                          ...result.artist,
                          kawarpThumbnail: portrait.kawarpUrl,
                          portraitThumbnail: portrait.portraitUrl,
                      }
                    : result.artist,
                sections: enrichedSections,
            };

            res.status(200).json(responseBody);
        } catch (err: any) {
            res.status(500).json({ error: 'Failed to retrieve artist', message: err.message });
        }
    }

    // GET /api/artist/items (or /api/artist-items)
    static async getArtistItems(req: Request, res: Response): Promise<void> {
        try {
            const browseId = typeof req.query.browseId === 'string' ? req.query.browseId : '';
            const params = typeof req.query.params === 'string' ? req.query.params : undefined;
            const continuation =
                typeof req.query.continuation === 'string' ? req.query.continuation : undefined;

            if (!browseId && !continuation) {
                res.status(400).json({ error: 'browseId or continuation is required' });
                return;
            }

            const cacheKey = continuation
                ? `artistItems:cont:${continuation.slice(0, 40)}`
                : `artistItems:${browseId}:${params || ''}`;

            const result = await cache.getOrFetch(cacheKey, 1800, async () => {
                const raw = await innertubeService.browse(
                    browseId || undefined,
                    params,
                    continuation,
                );
                return parseArtistItemsPage(raw);
            });

            const enrichedItems = MusicController.attachCachedPortraitsToList(result.items);
            res.status(200).json({ ...result, items: enrichedItems });
        } catch (err: any) {
            res.status(500).json({
                error: 'Failed to retrieve artist items',
                message: err.message,
            });
        }
    }

    // GET /api/artist/portrait?name=...&channelId=...&track=...
    static async getArtistPortrait(req: Request, res: Response): Promise<void> {
        try {
            const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
            const channelId =
                typeof req.query.channelId === 'string' ? req.query.channelId.trim() : '';
            const queryTrack = typeof req.query.track === 'string' ? req.query.track.trim() : '';

            if (!name && !channelId) {
                res.status(400).json({ error: 'Artist name or channelId is required' });
                return;
            }

            const cached = getCachedArtistPortrait(name || channelId, channelId || undefined);
            if (cached?.portraitUrl) {
                res.status(200).json({
                    kawarpThumbnail: cached.kawarpUrl,
                    portraitThumbnail: cached.portraitUrl,
                });
                return;
            }

            let trackHints = queryTrack ? [queryTrack] : [];
            let resolvedName = name;
            if (channelId.startsWith('UC')) {
                const cachedPage = cache.get<any>(`artist:${channelId}`);
                const page =
                    cachedPage ||
                    (trackHints.length === 0
                        ? await MusicController.warmArtistPageCache(channelId)
                        : null);
                if (page) {
                    if (!resolvedName && page.artist?.title) {
                        resolvedName = page.artist.title;
                    }
                    const pageHints = MusicController.extractArtistTrackHints(page);
                    trackHints = [...new Set([...pageHints, ...trackHints])].slice(0, 4);
                }
            }

            const portrait = await fetchArtistPortrait(
                resolvedName || channelId,
                channelId || undefined,
                trackHints,
            );
            res.status(200).json({
                kawarpThumbnail: portrait.kawarpUrl,
                portraitThumbnail: portrait.portraitUrl,
            });
        } catch (err: any) {
            res.status(500).json({
                error: 'Failed to retrieve artist portrait',
                message: err.message,
            });
        }
    }

    // GET /api/charts
    static async getCharts(_req: Request, res: Response): Promise<void> {
        try {
            const cacheKey = 'charts:main';
            const result = await cache.getOrFetch(cacheKey, 1800, async () => {
                const raw = await innertubeService.browse('FEmusic_charts', 'ggMGCgQIgAQ%3D');
                return parseChartsPage(raw);
            });

            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({ error: 'Charts failed', message: err.message });
        }
    }

    // GET /api/explore
    static async getExplore(_req: Request, res: Response): Promise<void> {
        try {
            const cacheKey = 'explore:main';
            const result = await cache.getOrFetch(cacheKey, 1800, async () => {
                const raw = await innertubeService.browse('FEmusic_explore');
                return parseExplorePage(raw);
            });

            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({ error: 'Explore failed', message: err.message });
        }
    }

    // GET /api/home?continuation=...&params=...
    static async getHome(req: Request, res: Response): Promise<void> {
        try {
            const continuation = req.query.continuation as string | undefined;
            const params = req.query.params as string | undefined;
            const cacheKey = `home:${continuation || 'first'}:${params || 'default'}`;

            const result = await cache.getOrFetch(cacheKey, 600, async () => {
                const raw = await innertubeService.browse('FEmusic_home', params, continuation);
                return parseHomePage(raw);
            });

            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({ error: 'Home feed failed', message: err.message });
        }
    }

    // GET /api/next?videoId=...&playlistId=...&continuation=...
    static async getNext(req: Request, res: Response): Promise<void> {
        try {
            const videoId = req.query.videoId as string | undefined;
            const playlistId = req.query.playlistId as string | undefined;
            const continuation = req.query.continuation as string | undefined;

            if (!videoId && !playlistId && !continuation) {
                res.status(400).json({ error: 'videoId, playlistId, or continuation is required' });
                return;
            }

            const cacheKey = `next:${videoId || ''}:${playlistId || ''}:${continuation || ''}`;
            const result = await cache.getOrFetch(cacheKey, 600, async () => {
                const raw = await innertubeService.next(videoId, playlistId, continuation);
                return parseNextResult(raw);
            });

            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({ error: 'Failed to retrieve next tracks', message: err.message });
        }
    }

    // GET /api/playlist/:id
    static async getPlaylist(req: Request, res: Response): Promise<void> {
        try {
            const id = typeof req.params.id === 'string' ? req.params.id : req.params.id?.[0] || '';
            if (!id) {
                res.status(400).json({ error: 'Playlist ID is required' });
                return;
            }

            const browseId = id.startsWith('VL') ? id : `VL${id}`;
            const cacheKey = `playlist:${browseId}`;

            const result = await cache.getOrFetch(cacheKey, 1800, async () => {
                const raw = await innertubeService.browse(browseId);
                return parsePlaylistPage(raw);
            });

            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({ error: 'Failed to retrieve playlist', message: err.message });
        }
    }

    // GET /api/song/:id
    static async getSong(req: Request, res: Response): Promise<void> {
        try {
            const id = typeof req.params.id === 'string' ? req.params.id : req.params.id?.[0] || '';
            if (!id) {
                res.status(400).json({ error: 'Song ID is required' });
                return;
            }

            const cacheKey = `song:${id}`;
            const result = await cache.getOrFetch(cacheKey, 1800, async () => {
                // Reuse coalesced/cached player resolution from StreamController instead of
                // firing duplicate InnerTube player calls during playback startup.
                const resolved = await resolveStreamDetails(id);
                const parsed: SongDetailsResult = {
                    ...resolved,
                    artists: [...resolved.artists],
                    formats: [...resolved.formats],
                };

                // Attach album and enriched artist details from watch next if available
                if (!parsed.album) {
                    try {
                        const nextRaw = await innertubeService.next(id);
                        const nextParsed = parseNextResult(nextRaw);
                        const track = nextParsed.items?.[0];
                        if (track?.album) {
                            parsed.album = track.album;
                        }
                        if (track?.artists && track.artists.length > 0) {
                            parsed.artists = track.artists;
                        }
                    } catch {
                        // Keep parsed details
                    }
                }

                parsed.streamUrl = `/api/stream/${id}`;
                return parsed;
            });

            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({ error: 'Failed to retrieve song', message: err.message });
        }
    }

    // GET /api/credits?id=...&title=...&artist=... or GET /api/song/:id/credits
    static async getSongCredits(req: Request, res: Response): Promise<void> {
        try {
            const paramId =
                typeof req.params.id === 'string' ? req.params.id : req.params.id?.[0] || '';
            const queryId = typeof req.query.id === 'string' ? req.query.id : '';
            const id = (paramId || queryId).trim();
            const title = typeof req.query.title === 'string' ? req.query.title.trim() : '';
            const artist = typeof req.query.artist === 'string' ? req.query.artist.trim() : '';

            if (!id && !title) {
                res.status(400).json({ error: 'Song id or title is required' });
                return;
            }

            const result = await fetchSongCredits({ artist, id, title });
            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({
                error: 'Failed to retrieve song credits',
                message: err?.message || String(err),
            });
        }
    }

    // GET /api/search?q=...&filter=...&continuation=...
    static async search(req: Request, res: Response): Promise<void> {
        try {
            const q = (req.query.q as string) || '';
            const filter = (req.query.filter as string)?.toLowerCase();
            const continuation = req.query.continuation as string | undefined;

            if (!q && !continuation) {
                res.status(400).json({ error: 'Query parameter q or continuation is required' });
                return;
            }

            const filterParam = filter ? SEARCH_FILTERS[filter] : undefined;
            const cacheKey = `search:${q}:${filter || 'all'}:${continuation || 'first'}`;

            const result = await cache.getOrFetch(cacheKey, 300, async () => {
                const raw = await innertubeService.search(q, filterParam, continuation);
                return parseSearchResult(raw);
            });

            // Warm-start top artist browse page + track-anchored portrait in background while user views search results
            const enrichedItems = MusicController.attachCachedPortraitsToList(result.items);
            const topArtists = (enrichedItems || [])
                .filter((item: any) => item?.type === 'artist' && item?.title)
                .slice(0, 1);
            topArtists.forEach((artist: any) => MusicController.warmArtistHint(artist));

            res.status(200).json({ ...result, items: enrichedItems });
        } catch (err: any) {
            res.status(500).json({ error: 'Search failed', message: err.message });
        }
    }

    // GET /api/search/suggestions?q=...
    static async searchSuggestions(req: Request, res: Response): Promise<void> {
        try {
            const q = (req.query.q as string) || '';
            if (!q.trim()) {
                res.status(200).json({ queries: [], recommendedItems: [] });
                return;
            }

            const cacheKey = `suggestions:${q.trim().toLowerCase()}`;
            const result = await cache.getOrFetch(cacheKey, 600, async () => {
                const raw = await innertubeService.getSearchSuggestions(q);
                return parseSearchSuggestions(raw);
            });

            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({ error: 'Suggestions failed', message: err.message });
        }
    }

    // GET /api/search/summary?q=...
    static async searchSummary(req: Request, res: Response): Promise<void> {
        try {
            const q = (req.query.q as string) || '';
            if (!q.trim()) {
                res.status(400).json({ error: 'Query parameter q is required' });
                return;
            }

            const cacheKey = `summary:${q.trim().toLowerCase()}`;
            const result = await cache.getOrFetch(cacheKey, 300, async () => {
                const raw = await innertubeService.search(q);
                return parseSearchSummary(raw);
            });

            // Warm-start top artist browse page + track-anchored portrait in background while user picks from search summary
            const enrichedTopResult = result.topResult
                ? MusicController.attachCachedArtistPortrait(result.topResult)
                : result.topResult;
            const enrichedSummaries = Array.isArray(result.summaries)
                ? result.summaries.map((summary) => ({
                      ...summary,
                      items: MusicController.attachCachedPortraitsToList(summary.items),
                  }))
                : result.summaries;

            const summaryArtists = [
                ...(enrichedTopResult?.type === 'artist' ? [enrichedTopResult] : []),
                ...(enrichedSummaries?.flatMap((summary) => summary.items || []) || []).filter(
                    (item: any) => item?.type === 'artist' && item?.title,
                ),
            ].slice(0, 1);
            summaryArtists.forEach((artist: any) => MusicController.warmArtistHint(artist));

            res.status(200).json({
                ...result,
                summaries: enrichedSummaries,
                topResult: enrichedTopResult,
            });
        } catch (err: any) {
            res.status(500).json({ error: 'Search summary failed', message: err.message });
        }
    }

    private static attachCachedArtistPortrait<T extends Record<string, any>>(item: T): T {
        if (!item || (item.type !== 'artist' && !item.id?.startsWith('UC')) || !item.title) {
            return item;
        }
        const cached = getCachedArtistPortrait(item.title, item.id);
        if (!cached?.portraitUrl) {
            return item;
        }
        return {
            ...item,
            kawarpThumbnail: cached.kawarpUrl,
            portraitThumbnail: cached.portraitUrl,
        };
    }

    private static attachCachedPortraitsToList<T extends Record<string, any>>(
        items?: T[],
    ): T[] | undefined {
        if (!Array.isArray(items)) return items;
        return items.map((item) => MusicController.attachCachedArtistPortrait(item));
    }

    private static extractArtistTrackHints(page: any): string[] {
        const sections = Array.isArray(page?.sections) ? page.sections : [];
        const prioritized = [
            ...sections.filter(
                (s: any) =>
                    s?.type === 'top_songs' || /songs|tracks|top/i.test(String(s?.title || '')),
            ),
            ...sections.filter(
                (s: any) => s?.type === 'singles' || /single|ep/i.test(String(s?.title || '')),
            ),
            ...sections.filter(
                (s: any) => s?.type === 'albums' || /album/i.test(String(s?.title || '')),
            ),
        ];
        const hints: string[] = [];
        const seen = new Set<string>();
        for (const sec of prioritized) {
            for (const item of sec?.items || []) {
                const rawTitle = typeof item?.title === 'string' ? item.title.trim() : '';
                if (!rawTitle || item?.type === 'artist') continue;
                const key = rawTitle.toLowerCase();
                if (seen.has(key)) continue;
                seen.add(key);
                hints.push(rawTitle);
                if (hints.length >= 4) return hints;
            }
        }
        return hints;
    }

    // Resolve an album ID for a song or video (Echo Music AlbumPage / YouTube.kt pattern)
    private static async resolveAlbumIdForSong(videoId: string): Promise<string> {
        try {
            const nextRaw = await innertubeService.next(videoId);
            const str = JSON.stringify(nextRaw);
            const mpreMatch = str.match(/MPREb_[a-zA-Z0-9_-]+/);
            if (mpreMatch?.[0]) {
                return mpreMatch[0];
            }
            const panel =
                nextRaw?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
                    ?.watchNextTabbedResultsRenderer?.tabs?.[0]?.tabRenderer?.content
                    ?.musicQueueRenderer?.content?.playlistPanelRenderer;
            const currentItem = panel?.contents?.[0]?.playlistPanelVideoRenderer;
            const menuItems = currentItem?.menu?.menuRenderer?.items;
            const albumMenuItem = menuItems?.find(
                (m: any) => m.menuNavigationItemRenderer?.icon?.iconType === 'ALBUM',
            );
            const albumBrowseId =
                albumMenuItem?.menuNavigationItemRenderer?.navigationEndpoint?.browseEndpoint
                    ?.browseId;
            if (
                albumBrowseId &&
                (albumBrowseId.startsWith('MPREb_') || albumBrowseId.startsWith('OLAK5uy_'))
            ) {
                return albumBrowseId;
            }
        } catch {
            // Continue to search fallback
        }

        try {
            const playerRaw = await innertubeService.player(videoId, CLIENTS.VISIONOS);
            const playerDetails = parsePlayerResponse(playerRaw, videoId);
            const title = playerDetails?.title || '';
            const author = playerDetails?.artists?.[0]?.name || '';

            if (title) {
                const query = `${title} ${author}`.trim();
                const searchRaw = await innertubeService.search(query);
                const str = JSON.stringify(searchRaw);
                const mpreMatch = str.match(/MPREb_[a-zA-Z0-9_-]+/);
                if (mpreMatch?.[0]) {
                    return mpreMatch[0];
                }
                const searchParsed = parseSearchResult(searchRaw);
                const match = searchParsed.items?.find(
                    (item: any) =>
                        item.type === 'album' &&
                        item.id &&
                        (item.id.startsWith('MPREb_') || item.id.startsWith('OLAK5uy_')),
                );
                if (match?.id) {
                    return match.id;
                }
            }
        } catch {
            // Fallback
        }

        return `MPREb_${videoId}`;
    }

    private static warmArtistHint(artist?: { id?: string; title?: string }): void {
        if (!artist?.title || !artist.id?.startsWith('UC')) return;
        void MusicController.warmArtistPageCache(artist.id).then((page) => {
            const hints = page ? MusicController.extractArtistTrackHints(page) : [];
            void fetchArtistPortrait(artist.title!, artist.id, hints);
        });
    }

    private static warmArtistPageCache(channelId: string): Promise<any> {
        if (!channelId || !channelId.startsWith('UC')) return Promise.resolve(null);
        return cache
            .getOrFetch(`artist:${channelId}`, 3600, async () => {
                const raw = await innertubeService.browse(channelId);
                return parseArtistPage(raw, channelId);
            })
            .catch(() => null);
    }
}
