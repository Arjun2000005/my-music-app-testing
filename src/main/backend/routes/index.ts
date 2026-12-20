import { Router } from 'express';

import { feedbackRouter } from './feedback.routes';
import { healthRouter } from './health.routes';
import { localRouter } from './local.routes';
import { lyricsReportRouter } from './lyrics-report.routes';
import { lyricsRouter } from './lyrics.routes';
import { musicRouter } from './music.routes';
import { streamRouter } from './stream.routes';

export const apiRouter = Router();

apiRouter.use(healthRouter);
apiRouter.use(feedbackRouter);
apiRouter.use(lyricsReportRouter);
apiRouter.use(musicRouter);
apiRouter.use(localRouter);
apiRouter.use(streamRouter);
apiRouter.use(lyricsRouter);
