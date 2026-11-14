import type { Router as ExpressRouter } from 'express';

import { NextFunction, Request, Response, Router } from 'express';

import { LyricsController } from '../controllers/lyrics.controller';

export const lyricsRouter: ExpressRouter = Router();

lyricsRouter.get('/lyrics', (req: Request, res: Response, next: NextFunction) => {
    LyricsController.getLyrics(req, res).catch(next);
});
