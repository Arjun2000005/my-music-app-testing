import type { NextFunction, Request, Response } from 'express';

import { createHash, timingSafeEqual } from 'node:crypto';

const DEFAULT_ALLOWED_ORIGINS = new Set([
    'http://127.0.0.1:4173',
    'http://127.0.0.1:5174',
    'http://localhost:4173',
    'http://localhost:5174',
]);

const STREAM_PATH_RE = /^\/(?:local\/(?:stream|artwork)|stream\/)/;
const STRICT_RATE_PATH_RE = /^\/(?:feedback|lyrics-report)(?:\/|$)/;
const MAX_RATE_BUCKETS = 512;

export function createBackendAuthMiddleware(getToken = getConfiguredBackendToken) {
    return (req: Request, res: Response, next: NextFunction): void => {
        if (req.method === 'OPTIONS' || req.path === '/health' || req.path === '/health/') {
            next();
            return;
        }
        const expectedToken = getToken();
        if (isRequestBackendAuthorized(req, expectedToken)) {
            next();
            return;
        }
        res.status(401).json({ error: 'Unauthorized' });
    };
}

export function createBackendCorsMiddleware(getToken = getConfiguredBackendToken) {
    return (req: Request, res: Response, next: NextFunction): void => {
        const origin = req.headers.origin;
        if (!origin) {
            next();
            return;
        }
        const expectedToken = getToken();
        const hasValidToken =
            !expectedToken ||
            (typeof req.header('x-ox-backend-token') === 'string' &&
                tokensEqual(req.header('x-ox-backend-token')!.trim(), expectedToken));
        const allowed = isAllowedBackendOrigin(origin, {
            allowedOrigins: getAllowedBackendOrigins(),
            allowNullOrigin: req.method === 'OPTIONS' || hasValidToken,
        });

        if (allowed) {
            res.setHeader('Access-Control-Allow-Origin', origin);
            res.setHeader('Vary', 'Origin');
            res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,POST,PUT,PATCH,DELETE,OPTIONS');
            res.setHeader('Access-Control-Allow-Headers', 'Content-Type,X-OX-Backend-Token,Range');
            res.setHeader(
                'Access-Control-Expose-Headers',
                'Content-Length,Content-Range,Accept-Ranges',
            );
        }

        if (req.method === 'OPTIONS') {
            res.status(allowed ? 204 : 403).end();
            return;
        }
        next();
    };
}

export function createBackendRateLimiter() {
    const buckets = new Map<string, { count: number; resetAt: number }>();

    return (req: Request, res: Response, next: NextFunction): void => {
        if (
            req.method === 'OPTIONS' ||
            req.path === '/health' ||
            req.path === '/health/' ||
            STREAM_PATH_RE.test(req.path)
        ) {
            next();
            return;
        }

        const isStrict = STRICT_RATE_PATH_RE.test(req.path);
        const limit = isStrict ? 10 : 120;
        const windowMs = 60_000;
        const key = `${req.socket.remoteAddress || 'local'}:${isStrict ? 'strict' : 'api'}`;
        const now = Date.now();

        let bucket = buckets.get(key);
        if (!bucket || now >= bucket.resetAt) {
            if (buckets.size >= MAX_RATE_BUCKETS) {
                const oldestKey = buckets.keys().next().value;
                if (oldestKey !== undefined) {
                    buckets.delete(oldestKey);
                }
            }
            bucket = { count: 0, resetAt: now + windowMs };
            buckets.set(key, bucket);
        }

        bucket.count += 1;
        if (bucket.count > limit) {
            const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));
            res.setHeader('Retry-After', String(retryAfter));
            res.status(429).json({ error: 'Too many requests' });
            return;
        }

        next();
    };
}

export function createNonStreamTimeoutMiddleware(timeoutMs = 30_000) {
    return (req: Request, res: Response, next: NextFunction): void => {
        if (STREAM_PATH_RE.test(req.path)) {
            next();
            return;
        }
        res.setTimeout(timeoutMs, () => {
            if (!res.headersSent) {
                res.status(408).json({ error: 'Request Timeout' });
            }
        });
        next();
    };
}

export function extractProvidedBackendToken(req: Request): string {
    const headerToken = req.header('x-ox-backend-token');
    if (typeof headerToken === 'string' && headerToken.trim()) {
        return headerToken.trim();
    }
    const isMediaGet =
        (req.method === 'GET' || req.method === 'HEAD') && STREAM_PATH_RE.test(req.path);
    if (isMediaGet && typeof req.query.token === 'string' && req.query.token.trim()) {
        return req.query.token.trim();
    }
    return '';
}

export function getAllowedBackendOrigins(): Set<string> {
    const origins = new Set(DEFAULT_ALLOWED_ORIGINS);
    const extra = process.env.ECHO_ALLOWED_ORIGINS || '';
    for (const part of extra.split(',')) {
        const trimmed = part.trim();
        if (trimmed) {
            origins.add(trimmed);
        }
    }
    return origins;
}

export function getConfiguredBackendToken(): string {
    return (process.env.ECHO_BACKEND_TOKEN || '').trim();
}

export function isAllowedBackendOrigin(
    origin: string | undefined,
    options: { allowedOrigins: ReadonlySet<string>; allowNullOrigin: boolean },
): boolean {
    if (!origin) {
        return true;
    }
    if (origin === 'null') {
        return options.allowNullOrigin;
    }
    return options.allowedOrigins.has(origin);
}

export function isRequestBackendAuthorized(req: Request, expectedToken: string): boolean {
    if (!expectedToken) {
        return true;
    }
    const provided = extractProvidedBackendToken(req);
    if (!provided) {
        return false;
    }
    return tokensEqual(provided, expectedToken);
}

export function tokensEqual(a: string, b: string): boolean {
    const hashA = createHash('sha256').update(a, 'utf8').digest();
    const hashB = createHash('sha256').update(b, 'utf8').digest();
    return timingSafeEqual(hashA, hashB);
}
