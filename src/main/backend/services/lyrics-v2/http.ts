import { createHash } from 'node:crypto';

import type { LyricsLogger, ProviderResult } from './types';

export const DEFAULT_USER_AGENT = 'Feishin/1.0 (https://github.com/jeffvli/feishin)';
export const DEFAULT_HTTP_TIMEOUT_MS = 5000;

export interface HttpResponse<T = string> {
    body: T;
    headers: Headers;
    retryAfterMs?: number;
    status: number;
}

export class ProviderHttpError extends Error {
    public readonly isCloudflare?: boolean;
    public readonly retryable: boolean;
    public readonly retryAfterMs?: number;
    public readonly status?: number;

    constructor(
        message: string,
        opts: {
            isCloudflare?: boolean;
            retryable: boolean;
            retryAfterMs?: number;
            status?: number;
        },
    ) {
        super(message);
        this.name = 'ProviderHttpError';
        this.status = opts.status;
        this.retryable = opts.retryable;
        this.retryAfterMs = opts.retryAfterMs;
        this.isCloudflare = opts.isCloudflare;
    }
}

export function classifyProviderError(err: unknown): ProviderResult {
    if (err instanceof ProviderHttpError) {
        return {
            kind: 'error',
            reason: err.message,
            retryable: err.retryable,
            retryAfterMs: err.retryAfterMs,
        };
    }
    if (isAbortError(err)) {
        return { kind: 'error', reason: 'Aborted or timed out', retryable: true };
    }
    return {
        kind: 'error',
        reason: err instanceof Error ? err.message : String(err),
        retryable: true,
    };
}

export function combineAbortSignals(
    parentSignal?: AbortSignal,
    timeoutMs: number = DEFAULT_HTTP_TIMEOUT_MS,
): { cleanup: () => void; signal: AbortSignal } {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const onParentAbort = () => {
        controller.abort(parentSignal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };

    if (parentSignal) {
        if (parentSignal.aborted) {
            onParentAbort();
            return { cleanup: () => {}, signal: controller.signal };
        }
        parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }

    if (timeoutMs > 0 && Number.isFinite(timeoutMs)) {
        timer = setTimeout(() => {
            controller.abort(new DOMException(`Timeout after ${timeoutMs}ms`, 'TimeoutError'));
        }, timeoutMs);
    }

    return {
        cleanup: () => {
            if (timer) clearTimeout(timer);
            if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
        },
        signal: controller.signal,
    };
}

export async function fetchJson<T>(
    url: string | URL,
    opts: {
        body?: BodyInit;
        headers?: Record<string, string>;
        logger?: LyricsLogger;
        method?: string;
        signal?: AbortSignal;
        timeoutMs?: number;
    } = {},
): Promise<{ data: null | T; retryAfterMs?: number; status: number }> {
    const res = await fetchText(url, opts);

    if (res.status === 404 || res.status === 204 || res.status === 422) {
        return { data: null, status: res.status };
    }
    if (res.status === 429) {
        throw new ProviderHttpError('Rate limited (429)', {
            retryable: true,
            retryAfterMs: res.retryAfterMs ?? 30_000,
            status: 429,
        });
    }
    if (res.status >= 500) {
        throw new ProviderHttpError(`Upstream HTTP ${res.status}`, {
            retryable: true,
            retryAfterMs: res.retryAfterMs,
            status: res.status,
        });
    }
    if (res.status === 401 || res.status === 403) {
        throw new ProviderHttpError(`Access denied (HTTP ${res.status})`, {
            retryable: false,
            status: res.status,
        });
    }
    if (res.status < 200 || res.status >= 300) {
        throw new ProviderHttpError(`HTTP ${res.status}`, {
            retryable: res.status >= 500,
            status: res.status,
        });
    }

    const trimmed = res.body.trim();
    if (!trimmed) {
        return { data: null, status: res.status };
    }

    try {
        return {
            data: JSON.parse(trimmed) as T,
            retryAfterMs: res.retryAfterMs,
            status: res.status,
        };
    } catch {
        opts.logger?.warn('Malformed JSON from provider', summarizeMalformedPayload(res.body));
        throw new ProviderHttpError(`Malformed JSON (${summarizeMalformedPayload(res.body)})`, {
            retryable: true,
            status: res.status,
        });
    }
}

export async function fetchText(
    url: string | URL,
    opts: {
        body?: BodyInit;
        headers?: Record<string, string>;
        method?: string;
        signal?: AbortSignal;
        timeoutMs?: number;
    } = {},
): Promise<HttpResponse<string>> {
    const { cleanup, signal } = combineAbortSignals(
        opts.signal,
        opts.timeoutMs ?? DEFAULT_HTTP_TIMEOUT_MS,
    );

    try {
        const res = await fetch(url.toString(), {
            body: opts.body,
            headers: {
                Accept: 'application/json, text/plain, */*',
                'User-Agent': DEFAULT_USER_AGENT,
                ...opts.headers,
            },
            method: opts.method ?? 'GET',
            signal,
        });

        const retryAfterMs = parseRetryAfterMs(res.headers.get('retry-after'));
        const body = await res.text();
        const isCfChallenge =
            res.headers.get('cf-mitigated')?.toLowerCase() === 'challenge' ||
            isCloudflareChallengeHtml(body);

        if (isCfChallenge) {
            throw new ProviderHttpError('Cloudflare challenge or HTML block page', {
                isCloudflare: true,
                retryable: false,
                retryAfterMs,
                status: res.status,
            });
        }

        return {
            body,
            headers: res.headers,
            retryAfterMs,
            status: res.status,
        };
    } catch (err) {
        if (err instanceof ProviderHttpError) throw err;
        if (isAbortError(err)) {
            const parentAborted = opts.signal?.aborted ?? false;
            throw new ProviderHttpError(parentAborted ? 'Aborted' : 'Request timeout', {
                retryable: !parentAborted,
            });
        }
        const message = err instanceof Error ? err.message : String(err);
        throw new ProviderHttpError(message, { retryable: true });
    } finally {
        cleanup();
    }
}

export function isAbortError(err: unknown): boolean {
    if (!err || typeof err !== 'object') return false;
    const name = (err as { name?: string }).name;
    const code = (err as { code?: string }).code;
    return name === 'AbortError' || name === 'TimeoutError' || code === 'ABORT_ERR';
}

export function isCloudflareChallengeHtml(text: string): boolean {
    if (!text) return false;
    const sample = text.slice(0, 2000).toLowerCase();
    return (
        (sample.includes('<!doctype html') || sample.includes('<html')) &&
        (sample.includes('_cf_chl_opt') ||
            sample.includes('just a moment...') ||
            sample.includes('attention required! | cloudflare') ||
            sample.includes('cf-browser-verification') ||
            sample.includes('cloudflare'))
    );
}

export function parseRetryAfterMs(headerVal: null | string): number | undefined {
    if (!headerVal) return undefined;
    const trimmed = headerVal.trim();
    const secs = Number(trimmed);
    if (Number.isFinite(secs) && secs >= 0) {
        return Math.min(Math.max(Math.round(secs * 1000), 1000), 300_000);
    }
    const target = Date.parse(trimmed);
    if (Number.isFinite(target)) {
        const diff = target - Date.now();
        return diff > 0 ? Math.min(diff, 300_000) : 1000;
    }
    return undefined;
}

export function summarizeMalformedPayload(body: string): string {
    const hash = createHash('sha256').update(body).digest('hex').slice(0, 12);
    return `bytes=${Buffer.byteLength(body, 'utf8')} sha256=${hash}`;
}
