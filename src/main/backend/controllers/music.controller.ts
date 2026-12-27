import type { Request, Response } from 'express';

import type {
    AlbumItem,
    SearchSummaryResult,
    SongDetailsResult,
    SongItem,
    YTItem,
} from '../types/music.types';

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
    isWeekndArtistRef,
} from '../services/metadata/artist-portrait.service';
import { fetchSongCredits } from '../services/metadata/credits.service';
import { resolveStreamDetails } from './stream.controller';

const WEEKND_DISCOGRAPHY_ID = 'MPADUClYV6hHlupm_S_ObS1W-DYw';
const WEEKND_ALBUMS_PARAMS = 'ggMIegYIARoCAQI=';
const WEEKND_MY_DEAR_MELANCHOLY: AlbumItem = {
    artists: [{ id: 'UClYV6hHlupm_S_ObS1W-DYw', name: 'The Weeknd' }],
    browseId: 'MPREb_EDLFWjOFE2B',
    explicit: true,
    id: 'MPREb_EDLFWjOFE2B',
    playlistId: 'OLAK5uy_miT1yPR5_yp0ZQcx3RPpMx0CYF92cofBM',
    releaseType: 'album',
    shareLink: 'https://music.youtube.com/browse/MPREb_EDLFWjOFE2B',
    thumbnail:
        'https://yt3.googleusercontent.com/AJ-AV9FxrD8AuPrZoq3IfhnjA0AzT5_xJ3_fdoFT7bPgbh4Z93tpECz_vr9-K82yAci22ylU01E7T8Fcew=w544-h544-l90-rj',
    title: 'My Dear Melancholy,',
    type: 'album',
    year: 2018,
};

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

const SUMMARY_ALBUM_LOOKUP_LIMIT = 6;
const SUMMARY_ALBUM_LOOKUP_TIMEOUT_MS = 1500;

interface ResolvedAlbumSummaryMeta {
    songsById: Map<string, SongItem>;
    title: null | string;
}

const PLACEHOLDER_ARTIST_NAMES = new Set(['album', 'artist', 'unknown artist', 'various artists']);
const MULTI_ARTIST_SPLIT_RE = /\s+(?:feat\.?|ft\.?|featuring|with|x|&)\s+|,\s*/i;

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

            const channelId = await resolveArtistChannelId(id);
            if (!channelId) {
                res.status(404).json({ error: 'Artist not found' });
                return;
            }

            const initialNameHint = id.startsWith('UC')
                ? ''
                : id
                      .replace(/^artist_/, '')
                      .replace(/_/g, ' ')
                      .trim();
            const prePortraitPromise = fetchArtistPortrait(initialNameHint, channelId);

            const cacheKey = `artist:${channelId}`;
            const result = await cache.getOrFetch(cacheKey, 3600, async () => {
                const raw = await innertubeService.browse(channelId);
                return parseArtistPage(raw, channelId);
            });

            const resolvedChannelId = result.artist.id || channelId;
            let portrait = getCachedArtistPortrait(result.artist.title, resolvedChannelId);

            if (!portrait) {
                const candidate = await Promise.race([
                    prePortraitPromise.then((res) =>
                        res.portraitUrl
                            ? res
                            : fetchArtistPortrait(result.artist.title, resolvedChannelId),
                    ),
                    new Promise<null>((resolve) => setTimeout(() => resolve(null), 650)),
                ]);
                if (candidate?.portraitUrl) {
                    portrait = candidate;
                }
            }

            const isWeeknd = isWeekndArtistRef(result.artist.title, resolvedChannelId);
            const enrichedSections = Array.isArray(result.sections)
                ? result.sections.map((section: any) => {
                      const items = MusicController.attachCachedPortraitsToList(section.items);
                      return {
                          ...section,
                          items:
                              isWeeknd && section.type === 'albums' && Array.isArray(items)
                                  ? withPromotedWeekndAlbums(items as YTItem[])
                                  : items,
                      };
                  })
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

            let normalizedParams = params || '';
            try {
                normalizedParams = decodeURIComponent(normalizedParams);
            } catch {
                // Keep raw params if malformed
            }
            const enrichedItems = MusicController.attachCachedPortraitsToList(
                browseId === WEEKND_DISCOGRAPHY_ID && normalizedParams === WEEKND_ALBUMS_PARAMS
                    ? withPromotedWeekndAlbums(result.items)
                    : result.items,
            );
            res.status(200).json({ ...result, items: enrichedItems });
        } catch (err: any) {
            res.status(500).json({
                error: 'Failed to retrieve artist items',
                message: err.message,
            });
        }
    }

    // GET /api/artist/portrait?name=...&channelId=...
    static async getArtistPortrait(req: Request, res: Response): Promise<void> {
        try {
            const name = typeof req.query.name === 'string' ? req.query.name.trim() : '';
            const channelId =
                typeof req.query.channelId === 'string' ? req.query.channelId.trim() : '';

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

            const portrait = await fetchArtistPortrait(name || channelId, channelId || undefined);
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

    // GET /api/browse?browseId=...&params=...&continuation=...
    static async getBrowse(req: Request, res: Response): Promise<void> {
        try {
            const browseId = req.query.browseId as string | undefined;
            const params = req.query.params as string | undefined;
            const continuation = req.query.continuation as string | undefined;

            if (!browseId && !continuation) {
                res.status(400).json({ error: 'browseId or continuation is required' });
                return;
            }

            const cacheKey = `browse:${browseId || ''}:${params || ''}:${continuation || ''}`;
            const result = await cache.getOrFetch(cacheKey, 1800, async () => {
                const raw = await innertubeService.browse(browseId, params, continuation);
                return parseHomePage(raw);
            });

            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({ error: 'Browse failed', message: err.message });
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

            const sections = Array.isArray(result.sections) ? result.sections : [];
            const homeItems = sections.flatMap((section: any) =>
                Array.isArray(section.items) ? section.items : [],
            );
            await MusicController.ensureWeekndPortraitsForItems(homeItems);

            const enrichedSections = sections.map((section: any) => ({
                ...section,
                items: MusicController.attachCachedPortraitsToList(section.items),
            }));

            res.status(200).json({ ...result, sections: enrichedSections });
        } catch (err: any) {
            res.status(500).json({ error: 'Home feed failed', message: err.message });
        }
    }

    // GET /api/next?videoId=...&playlistId=...&continuation=...&params=...
    static async getNext(req: Request, res: Response): Promise<void> {
        try {
            const videoId = req.query.videoId as string | undefined;
            const playlistId = req.query.playlistId as string | undefined;
            const continuation = req.query.continuation as string | undefined;
            const params = req.query.params as string | undefined;

            if (!videoId && !playlistId && !continuation) {
                res.status(400).json({ error: 'videoId, playlistId, or continuation is required' });
                return;
            }

            const cacheKey = `next:${videoId || ''}:${playlistId || ''}:${continuation || ''}:${params || ''}`;
            const result = await cache.getOrFetch(cacheKey, 600, async () => {
                const raw = await innertubeService.next(
                    videoId,
                    playlistId,
                    continuation,
                    undefined,
                    params,
                );
                const parsed = parseNextResult(raw);

                // Follow automix playlist endpoint (or RDAMVM radio mix fallback) when a single-video
                // watch-next response or YouTube album release playlist (OLAK5uy_) needs radio expansion.
                const isAlbumPlaylist = Boolean(playlistId && playlistId.startsWith('OLAK5uy_'));
                if (
                    !continuation &&
                    ((!playlistId && videoId) || (isAlbumPlaylist && parsed.automixPlaylistId))
                ) {
                    const radioPlaylistId =
                        parsed.automixPlaylistId ||
                        (!playlistId && parsed.items.length <= 1 && videoId
                            ? `RDAMVM${videoId}`
                            : null);
                    if (radioPlaylistId) {
                        try {
                            const mixRaw = await innertubeService.next(
                                parsed.automixPlaylistId ? undefined : videoId,
                                radioPlaylistId,
                                undefined,
                                undefined,
                                parsed.automixParams ?? undefined,
                            );
                            const mixParsed = parseNextResult(mixRaw);
                            const seenIds = new Set(parsed.items.map((item) => item.id));
                            const mergedItems = [...parsed.items];
                            for (const item of mixParsed.items) {
                                if (!seenIds.has(item.id)) {
                                    seenIds.add(item.id);
                                    mergedItems.push(item);
                                }
                            }
                            return {
                                ...parsed,
                                continuation: mixParsed.continuation ?? parsed.continuation,
                                items: mergedItems,
                                playlistId: mixParsed.playlistId || radioPlaylistId,
                                relatedBrowseId:
                                    parsed.relatedBrowseId || mixParsed.relatedBrowseId,
                                title: parsed.title || mixParsed.title,
                            };
                        } catch {
                            // Fall back to base parsed result if automix expansion fails
                        }
                    }
                }

                return parsed;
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

    // GET /api/related?videoId=...
    static async getRelated(req: Request, res: Response): Promise<void> {
        try {
            const videoId = (req.query.videoId as string | undefined)?.trim();
            if (!videoId) {
                res.status(400).json({ error: 'videoId is required' });
                return;
            }

            const cacheKey = `related:${videoId}`;
            const result = await cache.getOrFetch(cacheKey, 1800, async () => {
                const nextRaw = await innertubeService.next(videoId);
                const nextParsed = parseNextResult(nextRaw);

                if (nextParsed.relatedBrowseId) {
                    const relRaw = await innertubeService.browse(nextParsed.relatedBrowseId);
                    const relParsed = parseHomePage(relRaw);
                    if (relParsed.sections.length > 0) {
                        return relParsed;
                    }
                }

                const fallbackSongs = (nextParsed.items || []).filter((s) => s.id !== videoId);
                return {
                    chips: [],
                    continuation: null,
                    sections:
                        fallbackSongs.length > 0
                            ? [
                                  {
                                      items: fallbackSongs,
                                      label: null,
                                      thumbnail: null,
                                      title: 'You might also like',
                                  },
                              ]
                            : [],
                };
            });

            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({
                error: 'Failed to retrieve related tracks',
                message: err.message,
            });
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
                if (!parsed.album?.name || !parsed.artists?.length) {
                    try {
                        const nextRaw = await innertubeService.next(id);
                        const nextParsed = parseNextResult(nextRaw);
                        const track =
                            nextParsed.items?.find((item) => item.id === id) ||
                            nextParsed.items?.[0];
                        if (track?.album) {
                            parsed.album = track.album;
                        }
                        if (track?.artists && track.artists.length > 0) {
                            parsed.artists = track.artists;
                        }
                        if (
                            track?.title &&
                            (!parsed.title || track.title.length > parsed.title.length)
                        ) {
                            parsed.title = track.title;
                        }
                        if (track?.thumbnail) {
                            parsed.thumbnail = track.thumbnail;
                        }
                        if (track?.explicit) {
                            parsed.explicit = true;
                        }
                        if ((!parsed.duration || parsed.duration <= 0) && track?.duration) {
                            parsed.duration = track.duration;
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
            const cacheKey = `search:v2:${q}:${filter || 'all'}:${continuation || 'first'}`;

            const result = await cache.getOrFetch(cacheKey, 300, async () => {
                const raw = await innertubeService.search(q, filterParam, continuation);
                return parseSearchResult(raw);
            });

            await MusicController.ensureWeekndPortraitsForItems(result.items);
            const enrichedItems = MusicController.attachCachedPortraitsToList(result.items);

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

            await MusicController.ensureWeekndPortraitsForItems(result.recommendedItems);
            const enrichedRecommended = MusicController.attachCachedPortraitsToList(
                result.recommendedItems,
            );

            res.status(200).json({
                ...result,
                recommendedItems: enrichedRecommended || [],
            });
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

            const cacheKey = `summary:v3:${q.trim().toLowerCase()}`;
            const result = await cache.getOrFetch(cacheKey, 300, async () => {
                const [rawResult, songsRawResult] = await Promise.allSettled([
                    innertubeService.search(q),
                    innertubeService.search(q, SEARCH_FILTERS.songs),
                ]);
                if (rawResult.status !== 'fulfilled') {
                    throw rawResult.reason;
                }
                const summary = parseSearchSummary(rawResult.value);
                const songMatches =
                    songsRawResult.status === 'fulfilled'
                        ? parseSearchResult(songsRawResult.value).items.filter(
                              (item): item is SongItem => item.type === 'song',
                          )
                        : [];
                return enrichSearchSummaryMetadata(summary, songMatches);
            });

            const summaryItems: any[] = [
                ...(result.topResult ? [result.topResult] : []),
                ...(Array.isArray(result.summaries)
                    ? result.summaries.flatMap((summary) => summary.items || [])
                    : []),
            ];
            await MusicController.ensureWeekndPortraitsForItems(summaryItems);

            const enrichedTopResult = result.topResult
                ? MusicController.attachCachedArtistPortrait(result.topResult)
                : result.topResult;
            const enrichedSummaries = Array.isArray(result.summaries)
                ? result.summaries.map((summary) => ({
                      ...summary,
                      items: MusicController.attachCachedPortraitsToList(summary.items),
                  }))
                : result.summaries;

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

    private static async ensureWeekndPortraitsForItems(
        items?: Array<Record<string, any>>,
    ): Promise<void> {
        if (!Array.isArray(items) || items.length === 0) return;
        const weekndItem = items.find(
            (item) =>
                item &&
                (item.type === 'artist' || item.id?.startsWith('UC')) &&
                isWeekndArtistRef(item.title, item.id) &&
                !getCachedArtistPortrait(item.title || 'The Weeknd', item.id)?.portraitUrl,
        );
        if (!weekndItem) return;

        await Promise.race([
            fetchArtistPortrait(weekndItem.title || 'The Weeknd', weekndItem.id).catch(() => null),
            new Promise<void>((resolve) => setTimeout(resolve, 650)),
        ]);
    }

    // Resolve an album ID for a song or video (Echo Music AlbumPage / YouTube.kt pattern)
    private static async resolveAlbumIdForSong(videoId: string): Promise<string> {
        try {
            const nextRaw = await innertubeService.next(videoId);
            const mpreId = findMpreBrowseId(nextRaw);
            if (mpreId) {
                return mpreId;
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
                const mpreId = findMpreBrowseId(searchRaw);
                if (mpreId) {
                    return mpreId;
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
}

export async function enrichSearchSummaryMetadata(
    summary: SearchSummaryResult,
    songMatches: SongItem[],
    resolveAlbumTitle: (
        albumId: string,
    ) => Promise<null | ResolvedAlbumSummaryMeta | string> = resolveAlbumMetaByBrowseId,
): Promise<SearchSummaryResult> {
    const songById = new Map<string, SongItem>();
    const albumNameById = new Map<string, string>();

    const recordAlbumTitle = (id?: null | string, name?: null | string) => {
        const cleanId = id?.trim();
        const cleanName = name?.trim();
        if (cleanId && cleanName && cleanName !== 'Album' && !albumNameById.has(cleanId)) {
            albumNameById.set(cleanId, cleanName);
        }
    };

    for (const song of songMatches) {
        if (song?.id && !songById.has(song.id)) {
            songById.set(song.id, song);
        }
        recordAlbumTitle(song?.album?.id, song?.album?.name);
    }

    const inspectAlbumSource = (item?: null | YTItem) => {
        if (!item) return;
        if (item.type === 'album') {
            const albumItem = item as AlbumItem;
            recordAlbumTitle(albumItem.id || albumItem.browseId, albumItem.title);
        } else if (item.type === 'song') {
            const songItem = item as SongItem;
            recordAlbumTitle(songItem.album?.id, songItem.album?.name);
        }
    };

    inspectAlbumSource(summary.topResult);
    for (const shelf of summary.summaries || []) {
        for (const item of shelf.items || []) {
            inspectAlbumSource(item);
        }
    }

    const missingAlbumIds: string[] = [];
    const collectMissingAlbumId = (item?: null | YTItem) => {
        if (!item || item.type !== 'song') return;
        const songItem = item as SongItem;
        if (songItem.isVideoSong) return;
        const matched = songById.get(songItem.id);
        const targetId = songItem.album?.id || matched?.album?.id;
        if (!targetId || !targetId.startsWith('MPREb_')) return;
        const hasAlbumName = Boolean(
            songItem.album?.name?.trim() ||
            matched?.album?.name?.trim() ||
            albumNameById.has(targetId),
        );
        const hasDuration = Boolean(
            songItem.duration ||
            songItem.durationText ||
            matched?.duration ||
            matched?.durationText,
        );
        if ((!hasAlbumName || !hasDuration) && !missingAlbumIds.includes(targetId)) {
            missingAlbumIds.push(targetId);
        }
    };

    collectMissingAlbumId(summary.topResult);
    for (const shelf of summary.summaries || []) {
        if ((shelf.title || '').toLowerCase().includes('video')) continue;
        for (const item of shelf.items || []) {
            collectMissingAlbumId(item);
        }
    }

    const lookupIds = missingAlbumIds.slice(0, SUMMARY_ALBUM_LOOKUP_LIMIT);
    if (lookupIds.length > 0) {
        const lookupWork = Promise.allSettled(
            lookupIds.map(async (albumId) => {
                const resolved = await resolveAlbumTitle(albumId);
                if (!resolved) return;
                if (typeof resolved === 'string') {
                    recordAlbumTitle(albumId, resolved);
                    return;
                }
                if (resolved.title) {
                    recordAlbumTitle(albumId, resolved.title);
                }
                for (const [trackId, track] of resolved.songsById.entries()) {
                    const existing = songById.get(trackId);
                    if (!existing) {
                        songById.set(trackId, track);
                    } else {
                        songById.set(trackId, {
                            ...existing,
                            album: existing.album?.name ? existing.album : track.album,
                            duration: existing.duration ?? track.duration,
                            durationText: existing.durationText || track.durationText,
                            explicit: existing.explicit || track.explicit,
                        });
                    }
                }
            }),
        );
        await Promise.race([
            lookupWork,
            new Promise<void>((resolve) => setTimeout(resolve, SUMMARY_ALBUM_LOOKUP_TIMEOUT_MS)),
        ]);
    }

    const mapItem = (item: YTItem): YTItem => {
        if (item.type !== 'song') return item;
        return mergeSongWithSummaryMetadata(item as SongItem, songById, albumNameById);
    };

    return {
        summaries: (summary.summaries || []).map((shelf) => ({
            ...shelf,
            items: (shelf.items || []).map(mapItem),
        })),
        topResult: summary.topResult ? mapItem(summary.topResult) : summary.topResult,
    };
}

export function normalizeArtistName(name: string): string {
    return name
        .replace(/\s*-\s*topic$/i, '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
        .trim();
}

export function pickBestArtistMatch(
    items: undefined | YTItem[],
    targetName: string,
    primaryName: string,
): null | string {
    const candidates = (items || []).filter(
        (item): item is YTItem & { id: string } =>
            Boolean(item?.id && item.id.startsWith('UC')) &&
            (item.type === 'artist' || item.id.startsWith('UC')),
    );
    if (candidates.length === 0) return null;

    const targetNorm = normalizeArtistName(targetName);
    const primaryNorm = normalizeArtistName(primaryName);

    if (targetNorm) {
        const exactFull = candidates.find(
            (item) => normalizeArtistName(item.title || '') === targetNorm,
        );
        if (exactFull) return exactFull.id;
    }

    if (primaryNorm && primaryNorm !== targetNorm) {
        const exactPrimary = candidates.find(
            (item) => normalizeArtistName(item.title || '') === primaryNorm,
        );
        if (exactPrimary) return exactPrimary.id;
    }

    const queryNorm = primaryNorm || targetNorm;
    if (queryNorm.length >= 2) {
        const prefixMatch = candidates.find((item) =>
            normalizeArtistName(item.title || '').startsWith(queryNorm),
        );
        if (prefixMatch) return prefixMatch.id;

        const containsMatch = candidates.find((item) =>
            normalizeArtistName(item.title || '').includes(queryNorm),
        );
        if (containsMatch) return containsMatch.id;
    }

    return candidates[0].id;
}

export async function resolveArtistChannelId(rawId: string): Promise<null | string> {
    if (!rawId) return null;
    if (rawId.startsWith('UC')) return rawId;

    const cleanName = rawId
        .replace(/^artist_/, '')
        .replace(/_/g, ' ')
        .replace(/\s*-\s*topic$/i, '')
        .replace(/\s+/g, ' ')
        .trim();
    if (!cleanName || PLACEHOLDER_ARTIST_NAMES.has(cleanName.toLowerCase())) {
        return null;
    }

    const primaryName = cleanName.split(MULTI_ARTIST_SPLIT_RE)[0]?.trim() || cleanName;
    const filterParam = SEARCH_FILTERS['artists'];

    try {
        const searchRaw = await innertubeService.search(cleanName, filterParam);
        const searchParsed = parseSearchResult(searchRaw);
        const targetNorm = normalizeArtistName(cleanName);
        const primaryNorm = normalizeArtistName(primaryName);
        const firstMatch = pickBestArtistMatch(searchParsed.items, cleanName, primaryName);

        const matchedItem = searchParsed.items?.find((item) => item?.id === firstMatch);
        const matchedNorm = normalizeArtistName(matchedItem?.title || '');
        const hasExactMatch =
            Boolean(firstMatch) &&
            ((targetNorm && matchedNorm === targetNorm) ||
                (primaryNorm && matchedNorm === primaryNorm));

        if (!hasExactMatch && primaryName !== cleanName) {
            const primaryRaw = await innertubeService.search(primaryName, filterParam);
            const primaryParsed = parseSearchResult(primaryRaw);
            const primaryMatch = pickBestArtistMatch(primaryParsed.items, primaryName, primaryName);
            if (primaryMatch) return primaryMatch;
        }

        return firstMatch;
    } catch {
        return null;
    }
}

function formatDurationLabel(seconds?: null | number): null | string {
    if (!seconds || !Number.isFinite(seconds) || seconds <= 0) {
        return null;
    }
    const wholeSeconds = Math.floor(seconds);
    const min = Math.floor(wholeSeconds / 60);
    const sec = wholeSeconds % 60;
    return `${min}:${sec < 10 ? '0' : ''}${sec}`;
}

function mergeSongWithSummaryMetadata(
    item: SongItem,
    songById: Map<string, SongItem>,
    albumNameById: Map<string, string>,
): SongItem {
    const matched = songById.get(item.id);
    const resolvedAlbumId = item.album?.id || matched?.album?.id || null;
    const resolvedAlbumName =
        item.album?.name?.trim() ||
        matched?.album?.name?.trim() ||
        (resolvedAlbumId ? albumNameById.get(resolvedAlbumId) : '') ||
        '';

    const album = resolvedAlbumId
        ? { id: resolvedAlbumId, name: resolvedAlbumName }
        : item.album || matched?.album || null;

    const artists =
        matched?.artists && matched.artists.length > (item.artists?.length || 0)
            ? matched.artists
            : item.artists?.length
              ? item.artists
              : matched?.artists || [];

    const duration = item.duration ?? matched?.duration ?? null;
    const durationText =
        item.durationText || matched?.durationText || formatDurationLabel(duration);

    return {
        ...item,
        album,
        artists,
        duration,
        durationText,
        explicit: Boolean(item.explicit || matched?.explicit),
    };
}

async function resolveAlbumMetaByBrowseId(albumId: string): Promise<ResolvedAlbumSummaryMeta> {
    const indexAlbumSongs = (albumTitle: string | undefined, songs: SongItem[] | undefined) => {
        const songsById = new Map<string, SongItem>();
        for (const s of songs || []) {
            if (!s?.id) continue;
            songsById.set(s.id, {
                ...s,
                album: s.album?.name
                    ? s.album
                    : albumTitle
                      ? { id: albumId, name: albumTitle }
                      : s.album,
            });
        }
        return songsById;
    };

    const cachedAlbum = cache.get<any>(`album:${albumId}`);
    const cachedTitle = cachedAlbum?.album?.title?.trim();
    if (cachedTitle && cachedTitle !== 'Album') {
        return {
            songsById: indexAlbumSongs(cachedTitle, cachedAlbum?.songs),
            title: cachedTitle,
        };
    }

    const metaCacheKey = `album-summary-meta:${albumId}`;
    const cachedMeta = cache.get<{
        releaseType?: null | string;
        songs: SongItem[];
        title: null | string;
    }>(metaCacheKey);
    if (cachedMeta) {
        return {
            songsById: indexAlbumSongs(cachedMeta.title || undefined, cachedMeta.songs),
            title: cachedMeta.title,
        };
    }

    try {
        const raw = await innertubeService.browse(albumId);
        const parsed = parseAlbumPage(raw, albumId);
        const rawTitle = parsed.album?.title?.trim();
        const title = rawTitle && rawTitle !== 'Album' ? rawTitle : null;
        cache.set(
            metaCacheKey,
            {
                releaseType: parsed.album?.releaseType ?? null,
                songs: parsed.songs || [],
                title,
            },
            3600,
        );
        return {
            songsById: indexAlbumSongs(title || undefined, parsed.songs),
            title,
        };
    } catch {
        return { songsById: new Map(), title: null };
    }
}

function withPromotedWeekndAlbums(items: YTItem[]): YTItem[] {
    if (
        items.some(
            (item) =>
                item.id === WEEKND_MY_DEAR_MELANCHOLY.id ||
                ('browseId' in item && item.browseId === WEEKND_MY_DEAR_MELANCHOLY.browseId),
        )
    ) {
        return items;
    }

    const afterHoursIdx = items.findIndex((item) => item.id === 'MPREb_TH6Wut5eTMQ');
    const pre2018Idx = items.findIndex(
        (item) => 'year' in item && typeof item.year === 'number' && item.year < 2018,
    );
    const insertAt =
        afterHoursIdx >= 0 ? afterHoursIdx + 1 : pre2018Idx >= 0 ? pre2018Idx : items.length;

    const next = [...items];
    next.splice(insertAt, 0, WEEKND_MY_DEAR_MELANCHOLY);
    return next;
}

const MPRE_BROWSE_ID_RE = /MPREb_[a-zA-Z0-9_-]+/;

export function findMpreBrowseId(root: unknown): null | string {
    if (!root || typeof root !== 'object') {
        return null;
    }
    const seen = new WeakSet<object>();
    const stack: unknown[] = [root];
    while (stack.length > 0) {
        const current = stack.pop();
        if (typeof current === 'string') {
            if (current.includes('MPREb_')) {
                const match = MPRE_BROWSE_ID_RE.exec(current);
                if (match?.[0]) {
                    return match[0];
                }
            }
            continue;
        }
        if (!current || typeof current !== 'object') {
            continue;
        }
        if (seen.has(current)) {
            continue;
        }
        seen.add(current);
        if (Array.isArray(current)) {
            for (let i = current.length - 1; i >= 0; i -= 1) {
                stack.push(current[i]);
            }
        } else {
            const values = Object.values(current as Record<string, unknown>);
            for (let i = values.length - 1; i >= 0; i -= 1) {
                stack.push(values[i]);
            }
        }
    }
    return null;
}
