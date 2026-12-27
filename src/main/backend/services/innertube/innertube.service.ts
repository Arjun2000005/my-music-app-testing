import * as https from 'https';
import { promisify } from 'util';
import * as zlib from 'zlib';

const brotliDecompressAsync = promisify(zlib.brotliDecompress);
const gunzipAsync = promisify(zlib.gunzip);
const inflateAsync = promisify(zlib.inflate);

import type { LyricsLine } from '../../types/music.types';

import {
    isYouTubeMusicSignedOut,
    parseYouTubeMusicPlainLyrics,
    parseYouTubeMusicTimedLyrics,
} from '../lyrics/youtube-music-lyrics.parser';
import {
    API_URL_YOUTUBE_MUSIC,
    CLIENTS,
    createClientContext,
    ORIGIN_YOUTUBE_MUSIC,
    REFERER_YOUTUBE_MUSIC,
    USER_AGENT_WEB,
    type YouTubeClientConfig,
} from './clients';

const INNERTUBE_TIMEOUT_MS = 12_000;
const VISITOR_DATA_TIMEOUT_MS = 3500;
const COLD_VISITOR_WAIT_MS = 900;

// Force IPv4 + persistent TLS keep-alive sockets across all InnerTube endpoints to eliminate
// per-request TLS handshakes and broken IPv6 Happy Eyeballs stalls.
const innertubeHttpsAgent = new https.Agent({
    family: 4,
    keepAlive: true,
    keepAliveMsecs: 30_000,
    maxSockets: 16,
});

export class InnerTubeHttpError extends Error {
    public readonly status: number;

    constructor(message: string, status: number) {
        super(message);
        this.name = 'InnerTubeHttpError';
        this.status = status;
    }
}

export class InnerTubeService {
    private inflightRequests = new Map<string, Promise<any>>();
    private locale = { gl: 'US', hl: 'en' };
    private visitorData: null | string = null;
    private visitorDataPromise: null | Promise<null | string> = null;

    constructor() {
        this.refreshVisitorData().catch(() => {});
    }

    async browse(
        browseId?: string,
        params?: string,
        continuation?: string,
        client: YouTubeClientConfig = CLIENTS.WEB_REMIX,
        signal?: AbortSignal,
    ): Promise<any> {
        if (!this.visitorData) {
            await Promise.race([
                this.refreshVisitorData(),
                new Promise<void>((resolve) => setTimeout(resolve, COLD_VISITOR_WAIT_MS)),
            ]);
        }

        const body: Record<string, any> = {};
        if (browseId) body.browseId = browseId;
        if (params) body.params = params;
        if (continuation) body.continuation = continuation;

        try {
            const response = await this.request('browse', client, body, {}, signal);
            if (isYouTubeMusicSignedOut(response)) {
                this.visitorData = null;
                await this.refreshVisitorData();
                return this.request('browse', client, body, {}, signal);
            }
            return response;
        } catch (err) {
            if (err instanceof InnerTubeHttpError && (err.status === 400 || err.status === 403)) {
                this.visitorData = null;
                await this.refreshVisitorData();
                return this.request('browse', client, body, {}, signal);
            }
            throw err;
        }
    }

    /**
     * Fetches plain text lyrics using the WEB_REMIX client.
     * Returns plain lyrics from musicDescriptionShelfRenderer.
     * Mirrors limusic's lyrics_plain endpoint.
     */
    async getPlainLyrics(
        browseId: string,
        params?: string,
        signal?: AbortSignal,
    ): Promise<null | { footer?: string; text: string }> {
        const response = await this.browse(browseId, params, undefined, CLIENTS.WEB_REMIX, signal);
        if (isYouTubeMusicSignedOut(response)) {
            throw new Error('YouTube Music signed out - plain lyrics unavailable');
        }
        return parseYouTubeMusicPlainLyrics(response);
    }

    async getSearchSuggestions(input: string): Promise<any> {
        return this.request('music/get_search_suggestions', CLIENTS.WEB_REMIX, {
            input,
        });
    }

    /**
     * Fetches line-synced lyrics using the IOS_MUSIC client (mobile).
     * Returns timed lyrics with cueRange.startTimeMilliseconds.
     * Mirrors limusic's lyrics_timed endpoint.
     */
    async getTimedLyrics(
        browseId: string,
        params?: string,
        signal?: AbortSignal,
    ): Promise<LyricsLine[]> {
        const response = await this.browse(browseId, params, undefined, CLIENTS.IOS_MUSIC, signal);
        if (isYouTubeMusicSignedOut(response)) {
            throw new Error('YouTube Music signed out - timed lyrics unavailable');
        }
        return parseYouTubeMusicTimedLyrics(response);
    }

    async getTranscript(videoId: string, signal?: AbortSignal): Promise<any> {
        const params = Buffer.from(`\n\x0b${videoId}`).toString('base64');
        return this.request(
            'get_transcript',
            CLIENTS.WEB_REMIX,
            { params },
            { key: 'AIzaSyC9XL3ZjWddXya6X74dJoCTL-WEYFDNX3' },
            signal,
        );
    }

    async next(
        videoId?: string,
        playlistId?: string,
        continuation?: string,
        signal?: AbortSignal,
        params?: string,
    ): Promise<any> {
        const body: Record<string, any> = {};
        if (videoId) body.videoId = videoId;
        if (playlistId) body.playlistId = playlistId;
        if (continuation) body.continuation = continuation;
        if (params) body.params = params;

        return this.request('next', CLIENTS.WEB_REMIX, body, {}, signal);
    }

    async player(
        videoId: string,
        client: YouTubeClientConfig = CLIENTS.VISIONOS,
        playlistId?: string,
        signal?: AbortSignal,
    ): Promise<any> {
        if (!this.visitorData) {
            if (client === CLIENTS.VISIONOS) {
                // VISIONOS requires visitorData to avoid YouTube bot-gate fallbacks onto 1MB-capped Android clients.
                await this.refreshVisitorData();
            } else {
                await Promise.race([
                    this.refreshVisitorData(),
                    new Promise<void>((resolve) => setTimeout(resolve, COLD_VISITOR_WAIT_MS)),
                ]);
            }
        }

        const body: Record<string, any> = {
            contentCheckOk: true,
            racyCheckOk: true,
            videoId,
        };
        if (playlistId) body.playlistId = playlistId;

        let response: any;
        try {
            response = await this.request('player', client, body, {}, signal);
        } catch (err) {
            if (
                client === CLIENTS.VISIONOS &&
                err instanceof InnerTubeHttpError &&
                (err.status === 400 || err.status === 403)
            ) {
                const prevVisitorData = this.visitorData;
                this.visitorData = null;
                const freshVisitorData = await this.refreshVisitorData(
                    true,
                    prevVisitorData,
                    videoId,
                );
                if (freshVisitorData) {
                    return this.request('player', client, body, {}, signal);
                }
            }
            throw err;
        }
        const needsVisitorRefresh = isBotVisitorRejection(response) || !response?.playabilityStatus;
        if (client === CLIENTS.VISIONOS && needsVisitorRefresh) {
            const prevVisitorData = this.visitorData;
            this.visitorData = null;
            const freshVisitorData = await this.refreshVisitorData(true, prevVisitorData, videoId);
            if (freshVisitorData) {
                return this.request('player', client, body, {}, signal);
            }
        }
        return response;
    }

    async refreshVisitorData(
        force = false,
        excludeToken?: null | string,
        fallbackVideoId?: string,
    ): Promise<null | string> {
        if (!force && this.visitorDataPromise) {
            return this.visitorDataPromise;
        }
        if (force && this.visitorDataPromise) {
            await this.visitorDataPromise;
        }

        this.visitorDataPromise = (async () => {
            try {
                const text = await httpsGetTextIpv4(
                    'https://music.youtube.com/sw.js_data',
                    VISITOR_DATA_TIMEOUT_MS,
                );
                const match = text.match(/Cg[a-zA-Z0-9_-]{18,}/);
                if (match?.[0] && match[0] !== excludeToken) {
                    this.visitorData = match[0];
                    return this.visitorData;
                }
                console.warn(
                    `[InnerTube] sw.js_data visitorData unusable (matched=${Boolean(match?.[0])}, unchanged=${match?.[0] === excludeToken})`,
                );
            } catch (err) {
                console.warn(
                    '[InnerTube] Failed to fetch visitorData from sw.js_data:',
                    err instanceof Error ? err.message : err,
                );
            }

            // Fallback: obtain fresh visitorData from a clean WEB_REMIX player responseContext.
            if (fallbackVideoId && !isVitestFetchMock()) {
                try {
                    const fallbackVd = await fetchVisitorDataViaWebRemix(
                        fallbackVideoId,
                        this.locale,
                    );
                    if (fallbackVd && fallbackVd !== excludeToken) {
                        this.visitorData = fallbackVd;
                        return this.visitorData;
                    }
                } catch (err) {
                    console.warn(
                        '[InnerTube] Failed to fetch fallback visitorData via WEB_REMIX:',
                        err instanceof Error ? err.message : err,
                    );
                }
            }

            this.visitorDataPromise = null;
            return this.visitorData;
        })().finally(() => {
            this.visitorDataPromise = null;
        });

        return this.visitorDataPromise;
    }

    async request<T = any>(
        endpoint: string,
        client: YouTubeClientConfig,
        body: Record<string, any> = {},
        params: Record<string, boolean | number | string | undefined> = {},
        signal?: AbortSignal,
    ): Promise<T> {
        const url = new URL(`${API_URL_YOUTUBE_MUSIC}/${endpoint}`);
        for (const [k, v] of Object.entries(params)) {
            if (v !== undefined && v !== null) {
                url.searchParams.append(k, String(v));
            }
        }

        const serializedBody = JSON.stringify(body);
        const dedupeKey = !signal
            ? `${endpoint}:${client.clientId}:${url.search}:${serializedBody}`
            : '';
        if (dedupeKey) {
            const existing = this.inflightRequests.get(dedupeKey);
            if (existing) {
                return existing as Promise<T>;
            }
        }

        const runRequest = async (): Promise<T> => {
            const payload = JSON.stringify({
                context: createClientContext(client, this.visitorData, this.locale),
                ...body,
            });

            const headers: Record<string, string> = {
                Accept: 'application/json',
                'Accept-Encoding': 'gzip, deflate, br',
                'Accept-Language': `${this.locale.hl},${this.locale.gl};q=0.9,en;q=0.8`,
                'Content-Type': 'application/json',
                Origin: ORIGIN_YOUTUBE_MUSIC,
                Referer: REFERER_YOUTUBE_MUSIC,
                'User-Agent': client.userAgent,
                'X-Goog-Api-Format-Version': '1',
                'X-YouTube-Client-Name': client.clientId,
                'X-YouTube-Client-Version': client.clientVersion,
            };

            if (this.visitorData) {
                headers['X-Goog-Visitor-Id'] = this.visitorData;
            }

            if (isVitestFetchMock()) {
                const timeoutSignal =
                    typeof AbortSignal.timeout === 'function'
                        ? AbortSignal.timeout(INNERTUBE_TIMEOUT_MS)
                        : undefined;
                const requestSignal =
                    signal && timeoutSignal && typeof AbortSignal.any === 'function'
                        ? AbortSignal.any([signal, timeoutSignal])
                        : signal || timeoutSignal;

                const response = await fetch(url.toString(), {
                    body: payload,
                    headers,
                    method: 'POST',
                    signal: requestSignal,
                });
                if (!response.ok) {
                    const errorText = await response.text();
                    throw new InnerTubeHttpError(
                        `InnerTube request to ${endpoint} failed (${response.status}): ${errorText.slice(0, 200)}`,
                        response.status,
                    );
                }
                const data = await response.json();
                this.updateVisitorDataFromResponse(data, client);
                return data as T;
            }

            const data = await new Promise<T>((resolve, reject) => {
                if (signal?.aborted) {
                    reject(signal.reason ?? new Error('Aborted'));
                    return;
                }

                const payloadBytes = Buffer.byteLength(payload, 'utf8');
                const req = https.request(
                    url,
                    {
                        agent: innertubeHttpsAgent,
                        headers: {
                            ...headers,
                            'Content-Length': String(payloadBytes),
                        },
                        method: 'POST',
                        timeout: INNERTUBE_TIMEOUT_MS,
                    },
                    (res) => {
                        const status = res.statusCode ?? 0;
                        const chunks: Buffer[] = [];
                        res.on('data', (chunk: Buffer | string) => {
                            chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
                        });
                        res.on('end', () => {
                            void (async () => {
                                try {
                                    const decoded = await decodeBodyBuffer(
                                        Buffer.concat(chunks),
                                        res.headers['content-encoding'],
                                    );
                                    const text = decoded.toString('utf8');
                                    if (status < 200 || status >= 300) {
                                        reject(
                                            new InnerTubeHttpError(
                                                `InnerTube request to ${endpoint} failed (${status}): ${text.slice(0, 200)}`,
                                                status,
                                            ),
                                        );
                                        return;
                                    }
                                    resolve(JSON.parse(text) as T);
                                } catch (err) {
                                    reject(err);
                                }
                            })();
                        });
                        res.on('error', reject);
                    },
                );

                const onAbort = () => {
                    req.destroy(
                        signal?.reason instanceof Error ? signal.reason : new Error('Aborted'),
                    );
                };
                signal?.addEventListener('abort', onAbort, { once: true });

                req.on('timeout', () => {
                    req.destroy(
                        new InnerTubeHttpError(
                            `InnerTube request to ${endpoint} timed out after ${INNERTUBE_TIMEOUT_MS}ms`,
                            408,
                        ),
                    );
                });
                req.on('error', (err) => {
                    signal?.removeEventListener('abort', onAbort);
                    reject(err);
                });
                req.on('close', () => {
                    signal?.removeEventListener('abort', onAbort);
                });

                req.write(payload);
                req.end();
            });

            this.updateVisitorDataFromResponse(data, client);
            return data;
        };

        const promise = runRequest().finally(() => {
            if (dedupeKey) {
                this.inflightRequests.delete(dedupeKey);
            }
        });
        if (dedupeKey) {
            this.inflightRequests.set(dedupeKey, promise);
        }
        return promise;
    }

    async search(query?: string, params?: string, continuation?: string): Promise<any> {
        const body: Record<string, any> = {};
        if (query) body.query = query;
        if (params) body.params = params;

        const queryParams: Record<string, string | undefined> = {};
        if (continuation) {
            queryParams.continuation = continuation;
            queryParams.ctoken = continuation;
        }

        return this.request('search', CLIENTS.WEB_REMIX, body, queryParams);
    }

    private updateVisitorDataFromResponse(data: any, client?: YouTubeClientConfig): void {
        // Never let Android/iOS client responses or bot/signed-out rejections poison visitorData.
        if (client && client !== CLIENTS.WEB_REMIX && client !== CLIENTS.VISIONOS) {
            return;
        }
        if (isBotVisitorRejection(data) || isYouTubeMusicSignedOut(data)) {
            return;
        }
        const vd = data?.responseContext?.visitorData;
        if (vd && typeof vd === 'string') {
            this.visitorData = vd;
        }
    }
}

export async function decodeBodyBuffer(buffer: Buffer, contentEncoding?: string): Promise<Buffer> {
    const enc = (contentEncoding || '').toLowerCase();
    if (enc.includes('br')) {
        return brotliDecompressAsync(buffer);
    }
    if (enc.includes('gzip')) {
        return gunzipAsync(buffer);
    }
    if (enc.includes('deflate')) {
        return inflateAsync(buffer);
    }
    return buffer;
}

function fetchVisitorDataViaWebRemix(
    videoId: string,
    locale: { gl: string; hl: string },
): Promise<null | string> {
    const payload = JSON.stringify({
        context: createClientContext(CLIENTS.WEB_REMIX, null, locale),
        videoId,
    });
    return new Promise((resolve, reject) => {
        const req = https.request(
            `${API_URL_YOUTUBE_MUSIC}/player?prettyPrint=false`,
            {
                agent: innertubeHttpsAgent,
                headers: {
                    Accept: 'application/json',
                    'Accept-Encoding': 'gzip, deflate, br',
                    'Content-Length': String(Buffer.byteLength(payload, 'utf8')),
                    'Content-Type': 'application/json',
                    Origin: ORIGIN_YOUTUBE_MUSIC,
                    Referer: REFERER_YOUTUBE_MUSIC,
                    'User-Agent': USER_AGENT_WEB,
                    'X-Goog-Api-Format-Version': '1',
                    'X-YouTube-Client-Name': CLIENTS.WEB_REMIX.clientId,
                    'X-YouTube-Client-Version': CLIENTS.WEB_REMIX.clientVersion,
                },
                method: 'POST',
                timeout: VISITOR_DATA_TIMEOUT_MS,
            },
            (res) => {
                const status = res.statusCode ?? 0;
                const chunks: Buffer[] = [];
                res.on('data', (chunk: Buffer | string) => {
                    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
                });
                res.on('end', () => {
                    void (async () => {
                        try {
                            if (status < 200 || status >= 300) {
                                reject(
                                    new InnerTubeHttpError(
                                        `WEB_REMIX player failed (${status})`,
                                        status,
                                    ),
                                );
                                return;
                            }
                            const raw = await decodeBodyBuffer(
                                Buffer.concat(chunks),
                                res.headers['content-encoding'],
                            );
                            const data = JSON.parse(raw.toString('utf8'));
                            const vd = data?.responseContext?.visitorData;
                            resolve(typeof vd === 'string' && vd.startsWith('Cg') ? vd : null);
                        } catch (err) {
                            reject(err);
                        }
                    })();
                });
                res.on('error', reject);
            },
        );
        req.on('timeout', () =>
            req.destroy(
                new Error(`WEB_REMIX visitorData timed out after ${VISITOR_DATA_TIMEOUT_MS}ms`),
            ),
        );
        req.on('error', reject);
        req.write(payload);
        req.end();
    });
}

function httpsGetTextIpv4(url: string, timeoutMs: number): Promise<string> {
    if (isVitestFetchMock()) {
        return fetch(url, { signal: AbortSignal.timeout(timeoutMs) }).then((r) => r.text());
    }

    return new Promise((resolve, reject) => {
        const req = https.get(
            url,
            {
                agent: innertubeHttpsAgent,
                headers: {
                    'Accept-Encoding': 'gzip, deflate, br',
                    'User-Agent': USER_AGENT_WEB,
                },
                timeout: timeoutMs,
            },
            (res) => {
                const status = res.statusCode ?? 0;
                const chunks: Buffer[] = [];
                res.on('data', (chunk: Buffer | string) => {
                    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
                });
                res.on('end', () => {
                    void (async () => {
                        try {
                            if (status < 200 || status >= 300) {
                                reject(
                                    new InnerTubeHttpError(`GET ${url} failed (${status})`, status),
                                );
                                return;
                            }
                            const raw = await decodeBodyBuffer(
                                Buffer.concat(chunks),
                                res.headers['content-encoding'],
                            );
                            resolve(raw.toString('utf8'));
                        } catch (err) {
                            reject(err);
                        }
                    })();
                });
                res.on('error', reject);
            },
        );
        req.on('timeout', () => req.destroy(new Error(`Request timed out after ${timeoutMs}ms`)));
        req.on('error', reject);
    });
}

function isBotVisitorRejection(response: any): boolean {
    const status = response?.playabilityStatus?.status;
    if (status !== 'UNPLAYABLE' && status !== 'LOGIN_REQUIRED') {
        return false;
    }
    const reason = String(response?.playabilityStatus?.reason || '').toLowerCase();
    return reason.includes('bot') || reason.includes('sign in');
}

function isVitestFetchMock(): boolean {
    return Boolean((globalThis as { fetch?: { mock?: unknown } }).fetch?.mock);
}

export const innertubeService = new InnerTubeService();
