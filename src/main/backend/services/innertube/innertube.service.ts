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
    type YouTubeClientConfig,
} from './clients';

export class InnerTubeHttpError extends Error {
    public readonly status: number;

    constructor(message: string, status: number) {
        super(message);
        this.name = 'InnerTubeHttpError';
        this.status = status;
    }
}

export class InnerTubeService {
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
            await this.refreshVisitorData();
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
    ): Promise<any> {
        const body: Record<string, any> = {};
        if (videoId) body.videoId = videoId;
        if (playlistId) body.playlistId = playlistId;
        if (continuation) body.continuation = continuation;

        return this.request('next', CLIENTS.WEB_REMIX, body, {}, signal);
    }

    async player(
        videoId: string,
        client: YouTubeClientConfig = CLIENTS.VISIONOS,
        playlistId?: string,
        signal?: AbortSignal,
    ): Promise<any> {
        if (!this.visitorData) {
            await this.refreshVisitorData();
        }

        const body: Record<string, any> = {
            contentCheckOk: true,
            racyCheckOk: true,
            videoId,
        };
        if (playlistId) body.playlistId = playlistId;

        return this.request('player', client, body, {}, signal);
    }

    async refreshVisitorData(): Promise<null | string> {
        if (this.visitorDataPromise) {
            return this.visitorDataPromise;
        }

        this.visitorDataPromise = (async () => {
            try {
                const res = await fetch('https://music.youtube.com/sw.js_data', {
                    signal: AbortSignal.timeout(8000),
                });
                const text = await res.text();
                const regex = /Cg[a-zA-Z0-9_-]{18,}/;
                const match = text.match(regex);
                if (match && match[0]) {
                    this.visitorData = match[0];
                    return this.visitorData;
                }
            } catch {
                // Fallback: visitorData can be updated from any responseContext
            } finally {
                this.visitorDataPromise = null;
            }
            return this.visitorData;
        })();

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

        const payload = {
            context: createClientContext(client, this.visitorData, this.locale),
            ...body,
        };

        const headers: Record<string, string> = {
            Accept: 'application/json',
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

        const timeoutSignal =
            typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(15_000) : undefined;
        const requestSignal =
            signal && timeoutSignal && typeof AbortSignal.any === 'function'
                ? AbortSignal.any([signal, timeoutSignal])
                : signal || timeoutSignal;

        const response = await fetch(url.toString(), {
            body: JSON.stringify(payload),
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
        this.updateVisitorDataFromResponse(data);
        return data as T;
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

    private updateVisitorDataFromResponse(data: any): void {
        const vd = data?.responseContext?.visitorData;
        if (vd && typeof vd === 'string') {
            this.visitorData = vd;
        }
    }
}

export const innertubeService = new InnerTubeService();
