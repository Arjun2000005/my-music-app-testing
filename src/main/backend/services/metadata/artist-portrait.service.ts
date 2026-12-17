import * as https from 'https';

import { cache } from '../cache/cache.service';

export interface ArtistPortraitResult {
    kawarpUrl: null | string;
    portraitUrl: null | string;
}

interface HttpJsonResponse<T> {
    data: null | T;
    ok: boolean;
    status: number;
}

const SPOTIFY_OEMBED_TIMEOUT_MS = 2000;
const YOUTUBE_CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]+$/;
const SPOTIFY_MEDIUM_HASH_RE = /(\/ab6761610000)5174([a-f0-9]+)/i;
const SPOTIFY_ALBUM_IMAGE_RE = /\/ab67616d/i;
const EMPTY_PORTRAIT: ArtistPortraitResult = { kawarpUrl: null, portraitUrl: null };
const HIT_CACHE_TTL_SECONDS = 86400;
const MISS_CACHE_TTL_SECONDS = 1800;

const WEEKND_SPOTIFY_ID = '1Xyo4u8uXC1ZmMpatF05PJ';
const WEEKND_CHANNEL_IDS = new Set([
    'UC0WP5P-ufpRfjbNrmOWwLBQ', // The Weeknd (Official artist channel)
    'UClYV6hHlupm_S_ObS1W-DYw', // The Weeknd (YouTube Music channel)
]);

// Force IPv4 + keepAlive in Electron/Node so broken IPv6 routes don't trigger Happy Eyeballs stalls
const ipv4KeepAliveAgent = new https.Agent({
    family: 4,
    keepAlive: true,
    maxSockets: 12,
});

const inflightPortraitRequests = new Map<string, Promise<ArtistPortraitResult>>();
const inflightOEmbedRequests = new Map<
    string,
    Promise<ArtistPortraitResult & { failed: boolean; title?: string }>
>();

/**
 * Resolves an external portrait ONLY for The Weeknd via Spotify oEmbed; all other artists return
 * EMPTY_PORTRAIT immediately so they render directly from YouTube Music thumbnails with zero delay.
 */
export async function fetchArtistPortrait(
    artistName: string,
    youtubeChannelId?: null | string,
): Promise<ArtistPortraitResult> {
    const cleanQuery = stripChannelNoise(artistName);
    const normalizedTarget = normalizeArtistName(cleanQuery);
    const validChannelId = parseValidChannelId(youtubeChannelId);

    if (!isWeekndArtist(normalizedTarget, validChannelId)) {
        return EMPTY_PORTRAIT;
    }

    const cached = getCachedArtistPortrait(artistName, youtubeChannelId);
    if (cached !== null) {
        return cached;
    }

    const primaryKey = getPortraitCacheKey(normalizedTarget, validChannelId);
    const existing = inflightPortraitRequests.get(primaryKey);
    if (existing) {
        return existing;
    }

    const pending = (async (): Promise<ArtistPortraitResult> => {
        try {
            const portrait = await fetchSpotifyOEmbedPortrait(WEEKND_SPOTIFY_ID);
            if (portrait.portraitUrl) {
                const resolved: ArtistPortraitResult = {
                    kawarpUrl: portrait.kawarpUrl,
                    portraitUrl: portrait.portraitUrl,
                };
                setPortraitCache(normalizedTarget, validChannelId, resolved, HIT_CACHE_TTL_SECONDS);
                return resolved;
            }
            return EMPTY_PORTRAIT;
        } finally {
            inflightPortraitRequests.delete(primaryKey);
        }
    })();

    inflightPortraitRequests.set(primaryKey, pending);
    return pending;
}

/**
 * Synchronous memory cache check for resolved Weeknd portraits.
 */
export function getCachedArtistPortrait(
    artistName: string,
    youtubeChannelId?: null | string,
): ArtistPortraitResult | null {
    const cleanQuery = stripChannelNoise(artistName);
    const normalizedTarget = normalizeArtistName(cleanQuery);
    const validChannelId = parseValidChannelId(youtubeChannelId);

    if (!isWeekndArtist(normalizedTarget, validChannelId)) {
        return null;
    }

    if (validChannelId) {
        return cache.get<ArtistPortraitResult>(
            getPortraitCacheKey(normalizedTarget, validChannelId),
        );
    }

    if (normalizedTarget) {
        return cache.get<ArtistPortraitResult>(getPortraitCacheKey(normalizedTarget, null));
    }

    return null;
}

export function isWeekndArtistRef(
    artistName?: null | string,
    youtubeChannelId?: null | string,
): boolean {
    const cleanQuery = stripChannelNoise(artistName || '');
    const normalizedTarget = normalizeArtistName(cleanQuery);
    const validChannelId = parseValidChannelId(youtubeChannelId);
    return isWeekndArtist(normalizedTarget, validChannelId);
}

async function fetchJsonIpv4<T>(url: string, timeoutMs: number): Promise<HttpJsonResponse<T>> {
    // Allow Vitest vi.stubGlobal('fetch', ...) mocks to intercept seamlessly
    const globalFetch = (globalThis as { fetch?: typeof fetch & { mock?: unknown } }).fetch;
    if (globalFetch && globalFetch.mock) {
        const res = await globalFetch(url, {
            signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
            return { data: null, ok: false, status: res.status };
        }
        return { data: (await res.json()) as T, ok: true, status: res.status };
    }

    return new Promise((resolve, reject) => {
        const req = https.get(
            url,
            {
                agent: ipv4KeepAliveAgent,
                timeout: timeoutMs,
            },
            (res) => {
                const status = res.statusCode ?? 0;
                const chunks: Buffer[] = [];
                res.on('data', (chunk: Buffer | string) => {
                    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
                });
                res.on('end', () => {
                    if (status < 200 || status >= 300) {
                        resolve({ data: null, ok: false, status });
                        return;
                    }
                    try {
                        const data = JSON.parse(Buffer.concat(chunks).toString('utf8')) as T;
                        resolve({ data, ok: true, status });
                    } catch {
                        resolve({ data: null, ok: false, status });
                    }
                });
                res.on('error', reject);
            },
        );

        req.on('timeout', () => {
            req.destroy(new Error(`Request timed out after ${timeoutMs}ms`));
        });
        req.on('error', reject);
    });
}

async function fetchSpotifyOEmbedPortrait(
    spotifyId: string,
): Promise<ArtistPortraitResult & { failed: boolean }> {
    const cacheKey = `spotifyOEmbed:${spotifyId}`;
    const cached = cache.get<ArtistPortraitResult & { failed: boolean; title?: string }>(cacheKey);
    if (cached !== null) {
        return {
            failed: cached.failed,
            kawarpUrl: cached.kawarpUrl,
            portraitUrl: cached.portraitUrl,
        };
    }

    const existing = inflightOEmbedRequests.get(spotifyId);
    if (existing) {
        const shared = await existing;
        return {
            failed: shared.failed,
            kawarpUrl: shared.kawarpUrl,
            portraitUrl: shared.portraitUrl,
        };
    }

    const pending = (async (): Promise<
        ArtistPortraitResult & { failed: boolean; title?: string }
    > => {
        try {
            const artistUrl = `https://open.spotify.com/artist/${spotifyId}`;
            const url = `https://open.spotify.com/oembed?url=${encodeURIComponent(artistUrl)}`;
            const res = await fetchJsonIpv4<{ thumbnail_url?: string; title?: string }>(
                url,
                SPOTIFY_OEMBED_TIMEOUT_MS,
            );
            if (!res.ok) {
                return { ...EMPTY_PORTRAIT, failed: res.status >= 500 || res.status === 429 };
            }

            const rawThumb =
                typeof res.data?.thumbnail_url === 'string' ? res.data.thumbnail_url : '';
            const title = typeof res.data?.title === 'string' ? res.data.title : undefined;
            if (!rawThumb.startsWith('https://') || SPOTIFY_ALBUM_IMAGE_RE.test(rawThumb)) {
                const miss = { ...EMPTY_PORTRAIT, failed: false, title };
                cache.set(cacheKey, miss, MISS_CACHE_TTL_SECONDS);
                return miss;
            }

            const portraitUrl = upgradeSpotifyImageUrl(rawThumb);
            const result = {
                failed: false,
                kawarpUrl: rawThumb,
                portraitUrl,
                title,
            };
            cache.set(cacheKey, result, HIT_CACHE_TTL_SECONDS);
            return result;
        } catch (err) {
            console.warn(
                'Spotify oEmbed portrait lookup failed:',
                err instanceof Error ? err.message : err,
            );
            return { ...EMPTY_PORTRAIT, failed: true };
        } finally {
            inflightOEmbedRequests.delete(spotifyId);
        }
    })();

    inflightOEmbedRequests.set(spotifyId, pending);
    const resolved = await pending;
    return {
        failed: resolved.failed,
        kawarpUrl: resolved.kawarpUrl,
        portraitUrl: resolved.portraitUrl,
    };
}

function getPortraitCacheKey(normalizedTarget: string, validChannelId: null | string): string {
    return `artistPortrait:v2:${validChannelId || normalizedTarget}`;
}

function isWeekndArtist(normalizedTarget: string, validChannelId: null | string): boolean {
    if (validChannelId && WEEKND_CHANNEL_IDS.has(validChannelId)) {
        return true;
    }
    return normalizedTarget === 'the weeknd';
}

function normalizeArtistName(name: string): string {
    return stripChannelNoise(name)
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/&/g, ' and ')
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();
}

function parseValidChannelId(youtubeChannelId?: null | string): null | string {
    if (!youtubeChannelId) return null;
    const trimmed = youtubeChannelId.trim();
    return YOUTUBE_CHANNEL_ID_RE.test(trimmed) ? trimmed : null;
}

function setPortraitCache(
    normalizedTarget: string,
    validChannelId: null | string,
    result: ArtistPortraitResult,
    ttlSeconds: number,
): void {
    if (validChannelId) {
        cache.set(getPortraitCacheKey(normalizedTarget, validChannelId), result, ttlSeconds);
        return;
    }
    if (normalizedTarget) {
        cache.set(getPortraitCacheKey(normalizedTarget, null), result, ttlSeconds);
    }
}

function stripChannelNoise(name: string): string {
    return name
        .replace(/\s*-\s*topic$/i, '')
        .replace(/\s+vevo$/i, '')
        .trim();
}

function upgradeSpotifyImageUrl(url: string): string {
    return url.replace(SPOTIFY_MEDIUM_HASH_RE, '$1e5eb$2');
}
