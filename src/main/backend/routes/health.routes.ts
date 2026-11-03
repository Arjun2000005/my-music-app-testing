import { Router, Request, Response } from 'express';
import type { HealthResponse } from '../types/music.types';

export const healthRouter = Router();

healthRouter.get('/health', (_req: Request, res: Response) => {
  const response: HealthResponse = {
    status: 'ok',
    uptime: process.uptime(),
    timestamp: new Date().toISOString()
  };
  res.status(200).json(response);
});
