import type { Request, Response } from 'express';

import { cache } from '../services/cache/cache.service';
import { lyricsService } from '../services/lyrics/lyrics.service';

export class LyricsController {
    // GET /api/lyrics?title=...&artist=...&duration=...&videoId=...
    static async getLyrics(req: Request, res: Response): Promise<void> {
        try {
            const title = (req.query.title as string) || '';
            const artist = (req.query.artist as string) || '';
            const durationParam = req.query.duration as string | undefined;
            const videoId = req.query.videoId as string | undefined;

            if (!title && !videoId) {
                res.status(400).json({ error: 'Title or videoId is required' });
                return;
            }

            const duration = durationParam ? parseInt(durationParam, 10) : undefined;
            const album = (req.query.album as string) || undefined;
            const albumArtist = (req.query.albumArtist as string) || undefined;
            const isrc = (req.query.isrc as string) || undefined;
            const sourcesParam = req.query.sources as string | undefined;
            const enabledSources = sourcesParam
                ? sourcesParam
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean)
                : undefined;

            const cacheKey = `lyrics:${title}:${artist}:${album || ''}:${albumArtist || ''}:${duration || 0}:${videoId || ''}:${sourcesParam || 'default'}`;

            const result = await cache.getOrFetch(cacheKey, 86400, async () => {
                return lyricsService.getLyrics(
                    title,
                    artist,
                    duration,
                    videoId,
                    enabledSources,
                    undefined,
                    isrc,
                    album,
                    albumArtist,
                );
            });

            res.status(200).json(result);
        } catch (err: any) {
            res.status(500).json({ error: 'Failed to retrieve lyrics', message: err.message });
        }
    }
}
