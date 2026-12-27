import type { Request, Response } from 'express';

import type { ExportLyricsFormat, TrackQuery } from '../services/lyrics-v2/types';

import { LyricsOrchestrator } from '../services/lyrics-v2/orchestrator';
import { createDefaultRegistry } from '../services/lyrics-v2/registry';
import {
    formatLyricsStatePayload,
    getDefaultLyricsDbPath,
    getSharedOrchestrator,
} from '../services/lyrics-v2/shared-engine';

export class LyricsController {
    // GET /api/lyrics/export?title=...&artist=...&format=lrc|elrc|txt|ttml
    static async exportLyrics(req: Request, res: Response): Promise<void> {
        try {
            const q = queryFromRequest(req);
            const format = String(req.query.format || 'lrc').toLowerCase() as ExportLyricsFormat;
            if (!['elrc', 'lrc', 'ttml', 'txt'].includes(format)) {
                res.status(400).json({
                    error: 'Unsupported format (expected lrc, elrc, txt, or ttml)',
                });
                return;
            }
            const orch = getSharedOrchestrator();
            const state = await orch.getLyricsState(q);
            if (state.kind !== 'ready') {
                res.status(404).json({ error: 'No lyrics available to export' });
                return;
            }
            const exported = orch.exportLyrics(state.lyrics, format, {
                album: q.album,
                artist: q.artists?.[0],
                title: q.title,
            });
            res.status(200).type('text/plain; charset=utf-8').send(exported);
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            res.status(500).json({ error: 'Failed to export lyrics', message });
        }
    }

    // GET /api/lyrics?title=...&artist=...&duration=...&videoId=...
    static async getLyrics(req: Request, res: Response): Promise<void> {
        try {
            const q = queryFromRequest(req);
            if (!q.title && !q.videoId && !q.isrc) {
                res.status(400).json({
                    error: 'Missing required parameter: title, videoId, or isrc',
                });
                return;
            }

            const sourcesParam = req.query.sources as string | undefined;
            const preferredProvider = req.query.provider ? String(req.query.provider) : undefined;
            const bypassCache = req.query.bypassCache === 'true';

            const enabledSources = sourcesParam
                ? sourcesParam
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean)
                : undefined;

            const temporaryOrch = enabledSources?.length
                ? new LyricsOrchestrator({
                      dbPath: getDefaultLyricsDbPath(),
                      registry: createDefaultRegistry({
                          ...getSharedOrchestrator().getRegistry().getSettings(),
                          disabledProviders: ['LocalFile'],
                          enabledProviders: enabledSources,
                      }),
                  })
                : null;
            const orch = temporaryOrch ?? getSharedOrchestrator();

            try {
                const state = await orch.getLyricsState(q, {
                    bypassCache,
                    preferredProvider,
                });
                res.status(200).json(formatLyricsStatePayload(state));
            } finally {
                temporaryOrch?.close();
            }
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            res.status(500).json({ error: 'Failed to retrieve lyrics', message });
        }
    }

    // GET /api/lyrics/metrics
    static async getMetrics(_req: Request, res: Response): Promise<void> {
        const orch = getSharedOrchestrator();
        res.status(200).json(orch.getMetrics());
    }

    // POST /api/lyrics/pick { trackKey?, query?, provider }
    static async pickProvider(req: Request, res: Response): Promise<void> {
        try {
            const body = (req.body || {}) as {
                provider?: null | string;
                query?: TrackQuery;
                trackKey?: string;
            };
            const target = body.trackKey || body.query;
            if (!target) {
                res.status(400).json({ error: 'Missing trackKey or query' });
                return;
            }
            const orch = getSharedOrchestrator();
            orch.pickProvider(target, body.provider ?? null);
            res.status(200).json({ ok: true });
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            res.status(500).json({ error: 'Failed to save provider preference', message });
        }
    }

    // GET /api/lyrics/search?title=...&artist=...
    static async searchLyrics(req: Request, res: Response): Promise<void> {
        try {
            const q = queryFromRequest(req);
            if (!q.title) {
                res.status(400).json({ error: 'Missing required parameter: title' });
                return;
            }
            const orch = getSharedOrchestrator();
            const hits = await orch.searchProviders(q);
            res.status(200).json({ results: hits });
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            res.status(500).json({ error: 'Failed to search lyrics', message });
        }
    }

    // POST /api/lyrics/offset { trackKey?, query?, offsetMs }
    static async setOffset(req: Request, res: Response): Promise<void> {
        try {
            const body = (req.body || {}) as {
                offsetMs?: number;
                query?: TrackQuery;
                trackKey?: string;
            };
            const target = body.trackKey || body.query;
            if (!target || typeof body.offsetMs !== 'number') {
                res.status(400).json({ error: 'Missing trackKey/query or numeric offsetMs' });
                return;
            }
            const orch = getSharedOrchestrator();
            orch.setOffsetMs(target, body.offsetMs);
            res.status(200).json({ offsetMs: Math.round(body.offsetMs), ok: true });
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : String(err);
            res.status(500).json({ error: 'Failed to save track offset', message });
        }
    }
}

function queryFromRequest(req: Request): TrackQuery {
    const title = String(req.query.title || '').trim();
    const artist = String(req.query.artist || '').trim();
    const durationParam = req.query.duration as string | undefined;
    const durationMsParam = req.query.durationMs as string | undefined;
    const videoId = req.query.videoId ? String(req.query.videoId) : undefined;
    const album = req.query.album ? String(req.query.album) : undefined;
    const albumArtist = req.query.albumArtist ? String(req.query.albumArtist) : undefined;
    const isrc = req.query.isrc ? String(req.query.isrc) : undefined;
    const id = req.query.id ? String(req.query.id) : undefined;

    const durationSec = durationParam ? parseFloat(durationParam) : undefined;
    const durationMs = durationMsParam
        ? parseFloat(durationMsParam)
        : durationSec && Number.isFinite(durationSec)
          ? Math.round(durationSec * 1000)
          : undefined;

    // Note: filePath is NEVER accepted over HTTP for security (SSRF / arbitrary disk read prevention)
    return {
        album,
        albumArtist,
        artist,
        artists: artist ? [artist] : [],
        durationMs: Number.isFinite(durationMs) ? durationMs : undefined,
        durationSec: Number.isFinite(durationSec) ? durationSec : undefined,
        id,
        isrc,
        title,
        videoId,
    };
}
