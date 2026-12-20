import { NextFunction, Request, Response, Router } from 'express';

import { LyricsReportController } from '../controllers/lyrics-report.controller';

export const lyricsReportRouter = Router();

lyricsReportRouter.post('/lyrics-report', (req: Request, res: Response, next: NextFunction) => {
    LyricsReportController.submit(req, res).catch(next);
});
