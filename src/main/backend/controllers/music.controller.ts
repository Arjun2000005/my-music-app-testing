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
  parsePlaylistPage
} from '../services/innertube/parsers/browse.parser';
import { parseNextResult } from '../services/innertube/parsers/next.parser';
import { parsePlayerResponse } from '../services/innertube/parsers/player.parser';
import {
  parseSearchResult,
  parseSearchSuggestions,
  parseSearchSummary
} from '../services/innertube/parsers/search.parser';

const SEARCH_FILTERS: Record<string, string> = {
  songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA==',
  song: 'EgWKAQIIAWoKEAkQBRAKEAMQBA==',
  videos: 'EgWKAQIQAWoKEAkQChAFEAMQBA==',
  video: 'EgWKAQIQAWoKEAkQChAFEAMQBA==',
  albums: 'EgWKAQIYAWoKEAkQChAFEAMQBA==',
  album: 'EgWKAQIYAWoKEAkQChAFEAMQBA==',
  artists: 'EgWKAQIgAWoKEAkQChAFEAMQBA==',
  artist: 'EgWKAQIgAWoKEAkQChAFEAMQBA==',
  playlists: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  playlist: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  community_playlists: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  community_playlist: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  'community playlists': 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  'community playlist': 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  featured_playlists: 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ=',
  featured_playlist: 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ=',
  'featured playlists': 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ=',
  'featured playlist': 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ='
};

export class MusicController {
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

      res.status(200).json(result);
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

      res.status(200).json(result);
    } catch (err: any) {
      res.status(500).json({ error: 'Search summary failed', message: err.message });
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
        // Try VISIONOS first
        let raw: any;
        let parsed: SongDetailsResult | null = null;
        try {
          raw = await innertubeService.player(id, CLIENTS.VISIONOS);
          parsed = parsePlayerResponse(raw, id);
        } catch {
          // Fallback below
        }

        // Fallback to ANDROID_VR if VISIONOS failed or had no direct URLs
        if (!parsed || !parsed.formats.some((f) => f.hasDirectUrl)) {
          try {
            raw = await innertubeService.player(id, CLIENTS.ANDROID_VR_1_65_10);
            parsed = parsePlayerResponse(raw, id);
          } catch {
            // keep previous
          }
        }

        if (!parsed) {
          throw new Error(`Failed to retrieve song details for ${id}`);
        }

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
        (m: any) => m.menuNavigationItemRenderer?.icon?.iconType === 'ALBUM'
      );
      const albumBrowseId =
        albumMenuItem?.menuNavigationItemRenderer?.navigationEndpoint?.browseEndpoint?.browseId;
      if (albumBrowseId && (albumBrowseId.startsWith('MPREb_') || albumBrowseId.startsWith('OLAK5uy_'))) {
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
            (item.id.startsWith('MPREb_') || item.id.startsWith('OLAK5uy_'))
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

  // GET /api/album/:id
  static async getAlbum(req: Request, res: Response): Promise<void> {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id : req.params.id?.[0] || '';
      if (!id) {
        res.status(400).json({ error: 'Album ID is required' });
        return;
      }

      let browseId = id;
      const isSongFallbackId =
        id.startsWith('album_') ||
        (!id.startsWith('MPREb_') && !id.startsWith('OLAK5uy_') && !id.startsWith('VL') && id.length === 11);

      if (isSongFallbackId) {
        const videoId = id.replace(/^album_/, '');
        browseId = await MusicController.resolveAlbumIdForSong(videoId);
      } else if (!browseId.startsWith('MPREb_') && !browseId.startsWith('OLAK5uy_') && !browseId.startsWith('VL')) {
        browseId = `MPREb_${id}`;
      }

      const cacheKey = `album:${browseId}`;

      const result = await cache.getOrFetch(cacheKey, 3600, async () => {
        const raw = await innertubeService.browse(browseId);
        const albumData = parseAlbumPage(raw);

        // Fetch official streaming songs using VL$playlistId (Echo Music pattern)
        const playlistId =
          albumData.album.playlistId ||
          raw.microformat?.microformatDataRenderer?.urlCanonical?.split('=').pop() ||
          '';

        if (playlistId) {
          try {
            const vlBrowseId = playlistId.startsWith('VL') ? playlistId : `VL${playlistId}`;
            const vlRaw = await innertubeService.browse(vlBrowseId);
            const vlSongs = parseAlbumSongsFromPlaylist(vlRaw, albumData.album);
            if (vlSongs.length > 0) {
              albumData.songs = vlSongs;
            }
          } catch (vlErr) {
            console.error('Failed to fetch VL album songs, using fallback songs', vlErr);
          }
        }

        return albumData;
      });

      if (isSongFallbackId && id !== browseId) {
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
            (item: any) => item.type === 'artist' || (item.id && item.id.startsWith('UC'))
          );
          if (match?.id && match.id.startsWith('UC')) {
            channelId = match.id;
          }
        } catch {
          // continue with id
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
              (item: any) => item.type === 'artist' || (item.id && item.id.startsWith('UC'))
            );
            if (match?.id && match.id.startsWith('UC')) {
              const raw = await innertubeService.browse(match.id);
              return parseArtistPage(raw, match.id);
            }
          }
          throw err;
        }
      });

      res.status(200).json(result);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to retrieve artist', message: err.message });
    }
  }

  // GET /api/artist/items (or /api/artist-items)
  static async getArtistItems(req: Request, res: Response): Promise<void> {
    try {
      const browseId = typeof req.query.browseId === 'string' ? req.query.browseId : '';
      const params = typeof req.query.params === 'string' ? req.query.params : undefined;
      const continuation = typeof req.query.continuation === 'string' ? req.query.continuation : undefined;

      if (!browseId && !continuation) {
        res.status(400).json({ error: 'browseId or continuation is required' });
        return;
      }

      const cacheKey = continuation
        ? `artistItems:cont:${continuation.slice(0, 40)}`
        : `artistItems:${browseId}:${params || ''}`;

      const result = await cache.getOrFetch(cacheKey, 1800, async () => {
        const raw = await innertubeService.browse(browseId || undefined, params, continuation);
        return parseArtistItemsPage(raw);
      });

      res.status(200).json(result);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to retrieve artist items', message: err.message });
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
}
