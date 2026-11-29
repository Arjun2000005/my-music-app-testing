import type { Router as ExpressRouter } from 'express';

import { NextFunction, Request, Response, Router } from 'express';

import { LyricsController } from '../controllers/lyrics.controller';

export const lyricsRouter: ExpressRouter = Router();

lyricsRouter.get('/lyrics', (req: Request, res: Response, next: NextFunction) => {
    LyricsController.getLyrics(req, res).catch(next);
});

lyricsRouter.get('/lyrics/search', (req: Request, res: Response, next: NextFunction) => {
    LyricsController.searchLyrics(req, res).catch(next);
});

lyricsRouter.get('/lyrics/export', (req: Request, res: Response, next: NextFunction) => {
    LyricsController.exportLyrics(req, res).catch(next);
});

lyricsRouter.get('/lyrics/metrics', (req: Request, res: Response, next: NextFunction) => {
    LyricsController.getMetrics(req, res).catch(next);
});

lyricsRouter.post('/lyrics/pick', (req: Request, res: Response, next: NextFunction) => {
    LyricsController.pickProvider(req, res).catch(next);
});

lyricsRouter.post('/lyrics/offset', (req: Request, res: Response, next: NextFunction) => {
    LyricsController.setOffset(req, res).catch(next);
});
