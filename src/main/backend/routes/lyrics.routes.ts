import { Router } from 'express';
import { LyricsController } from '../controllers/lyrics.controller';

export const lyricsRouter = Router();

lyricsRouter.get('/lyrics', LyricsController.getLyrics);
