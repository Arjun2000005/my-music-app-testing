import type { Request, Response } from 'express';
import type { SongDetailsResult } from '../types/music.types';
import { cache } from '../services/cache/cache.service';
import { CLIENTS } from '../services/innertube/clients';
import { innertubeService } from '../services/innertube/innertube.service';
import {
  parseAlbumPage,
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
  songs: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
  song: 'EgWKAQIIAWoKEAkQBRAKEAMQBA%3D%3D',
  videos: 'EgWKAQIQAWoKEAkQChAFEAMQBA%3D%3D',
  video: 'EgWKAQIQAWoKEAkQChAFEAMQBA%3D%3D',
  albums: 'EgWKAQIYAWoKEAkQChAFEAMQBA%3D%3D',
  album: 'EgWKAQIYAWoKEAkQChAFEAMQBA%3D%3D',
  artists: 'EgWKAQIgAWoKEAkQChAFEAMQBA%3D%3D',
  artist: 'EgWKAQIgAWoKEAkQChAFEAMQBA%3D%3D',
  playlists: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  playlist: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  community_playlists: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  community_playlist: 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  'community playlists': 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  'community playlist': 'EgeKAQQoAEABagoQAxAEEAoQCRAF',
  featured_playlists: 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ%3D',
  featured_playlist: 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ%3D',
  'featured playlists': 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ%3D',
  'featured playlist': 'EgeKAQQoADgBagwQDhAKEAMQBRAJEAQ%3D'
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

        parsed.streamUrl = `/api/stream/${id}`;
        return parsed;
      });

      res.status(200).json(result);
    } catch (err: any) {
      res.status(500).json({ error: 'Failed to retrieve song', message: err.message });
    }
  }

  // GET /api/album/:id
  static async getAlbum(req: Request, res: Response): Promise<void> {
    try {
      const id = typeof req.params.id === 'string' ? req.params.id : req.params.id?.[0] || '';
      if (!id) {
        res.status(400).json({ error: 'Album ID is required' });
        return;
      }

      const browseId = id.startsWith('MPREb_') ? id : `MPREb_${id}`;
      const cacheKey = `album:${browseId}`;

      const result = await cache.getOrFetch(cacheKey, 3600, async () => {
        const raw = await innertubeService.browse(browseId);
        return parseAlbumPage(raw);
      });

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
