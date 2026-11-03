import { Router } from 'express';
import { StreamController } from '../controllers/stream.controller';

export const streamRouter = Router();

streamRouter.get('/stream/info/:id', StreamController.getStreamInfo);
streamRouter.get('/stream/:id', StreamController.proxyStream);
