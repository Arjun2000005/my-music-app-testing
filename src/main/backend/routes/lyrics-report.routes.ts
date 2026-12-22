import express, { NextFunction, Request, Response, Router } from 'express';

import {
    FEEDBACK_MAX_ATTACHMENT_BYTES,
    FEEDBACK_MAX_RAW_BODY_BYTES,
} from '../../../shared/types/feedback';
import { LyricsReportController } from '../controllers/lyrics-report.controller';

export const lyricsReportRouter = Router();

lyricsReportRouter.post(
    '/lyrics-report',
    express.raw({
        limit: FEEDBACK_MAX_RAW_BODY_BYTES,
        type: (req) => Boolean(req.headers['content-type']?.includes('multipart/form-data')),
    }),
    (req: Request, res: Response, next: NextFunction) => {
        LyricsReportController.submit(req, res).catch(next);
    },
);

lyricsReportRouter.use((err: unknown, _req: Request, res: Response, next: NextFunction) => {
    const bodyErr = err as { status?: number; statusCode?: number; type?: string };
    if (
        bodyErr?.type === 'entity.too.large' ||
        bodyErr?.status === 413 ||
        bodyErr?.statusCode === 413
    ) {
        res.status(413).json({
            code: 'ATTACHMENT_TOO_LARGE',
            error: `Upload exceeds the ${Math.round(FEEDBACK_MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB limit.`,
            ok: false,
        });
        return;
    }
    next(err);
});
