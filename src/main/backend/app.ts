import express, { Application, NextFunction, Request, Response } from 'express';

import { config } from './config/env';
import { apiRouter } from './routes';
import {
    createBackendAuthMiddleware,
    createBackendCorsMiddleware,
    createBackendRateLimiter,
    createNonStreamTimeoutMiddleware,
} from './security';

export const createApp = (): Application => {
    const app = express();

    // Middleware
    app.use(createBackendCorsMiddleware());
    app.use(express.json({ limit: '1mb' }));
    app.use(express.urlencoded({ extended: true, limit: '1mb' }));

    // API Routes (health stays unauthenticated; rate limits & timeouts skip media streams)
    app.use(
        '/api',
        createNonStreamTimeoutMiddleware(30_000),
        createBackendRateLimiter(),
        createBackendAuthMiddleware(),
        apiRouter,
    );

    // 404 Handler for undefined routes
    app.use((_req: Request, res: Response) => {
        res.status(404).json({
            error: 'Not Found',
            message: 'The requested resource was not found',
        });
    });

    // Global Error Handler
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
        console.error('Unhandled server error:', err);
        res.status(500).json({
            error: 'Internal Server Error',
            message: config.nodeEnv === 'production' ? 'An unexpected error occurred' : err.message,
        });
    });

    return app;
};

export const app = createApp();
