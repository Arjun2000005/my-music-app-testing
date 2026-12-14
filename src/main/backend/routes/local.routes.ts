import { Request, Response, Router } from 'express';
import fsSync from 'node:fs';

import {
    getSavedLocalRoots,
    readLocalTrackArtwork,
    resolveLocalStreamInfo,
    scanLocalSources,
} from '../services/local-library.service';

export const localRouter = Router();

// GET /api/local/library -> returns scanned songs and folders for persisted user roots
localRouter.get('/local/library', async (_req: Request, res: Response): Promise<void> => {
    try {
        const result = await scanLocalSources();
        res.status(200).json(result);
    } catch (err: any) {
        res.status(500).json({
            error: 'Failed to scan local library',
            message: err?.message || String(err),
        });
    }
});

localRouter.get('/local/roots', (_req: Request, res: Response): void => {
    res.status(200).json({ roots: getSavedLocalRoots() });
});

// GET /api/local/artwork?path=... or ?id=...
localRouter.get('/local/artwork', async (req: Request, res: Response): Promise<void> => {
    const target = (req.query.path as string) || (req.query.id as string) || '';
    if (!target) {
        res.status(400).json({ error: 'path or id is required' });
        return;
    }

    const art = await readLocalTrackArtwork(target);
    if (!art) {
        res.status(404).end();
        return;
    }

    res.setHeader('Content-Type', art.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.status(200).send(art.buffer);
});

// GET /api/local/stream?path=... or ?id=... (with byte-range seeking support)
localRouter.get('/local/stream', (req: Request, res: Response): void => {
    const target = (req.query.path as string) || (req.query.id as string) || '';
    if (!target) {
        res.status(400).json({ error: 'path or id is required' });
        return;
    }

    const info = resolveLocalStreamInfo(target);
    if (!info) {
        res.status(404).json({ error: 'Local track not found or access denied' });
        return;
    }

    const { filePath, mimeType, size } = info;
    const rangeHeader = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', mimeType);

    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
        const parts = rangeHeader.replace(/bytes=/, '').split('-');
        const start = Number.parseInt(parts[0], 10);
        const rawEnd = parts[1] ? Number.parseInt(parts[1], 10) : size - 1;

        if (Number.isNaN(start) || start < 0 || start >= size) {
            res.status(416).setHeader('Content-Range', `bytes */${size}`).end();
            return;
        }

        const end = Number.isNaN(rawEnd) ? size - 1 : Math.min(rawEnd, size - 1);
        const chunkSize = end - start + 1;

        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
        res.setHeader('Content-Length', String(chunkSize));

        const stream = fsSync.createReadStream(filePath, { end, start });
        stream.on('error', () => {
            if (!res.headersSent) res.status(500);
            res.end();
        });
        res.on('close', () => stream.destroy());
        stream.pipe(res);
        return;
    }

    res.status(200);
    res.setHeader('Content-Length', String(size));
    const stream = fsSync.createReadStream(filePath);
    stream.on('error', () => {
        if (!res.headersSent) res.status(500);
        res.end();
    });
    res.on('close', () => stream.destroy());
    stream.pipe(res);
});
