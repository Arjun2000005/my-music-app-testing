import * as https from 'https';

import { cache } from '../cache/cache.service';

export interface ArtistPortraitResult {
    kawarpUrl: null | string;
    portraitUrl: null | string;
}

interface DeezerArtistEntry {
    id?: number | string;
    name?: string;
    nb_fan?: number;
    picture_big?: string;
    picture_medium?: string;
    picture_xl?: string;
    type?: string;
}

interface DeezerMatchResult {
    deezerId: null | string;
    failed: boolean;
    kawarpUrl: null | string;
    portraitUrl: null | string;
}

interface HttpJsonResponse<T> {
    data: null | T;
    ok: boolean;
    status: number;
}

interface HttpTextResponse {
    ok: boolean;
    status: number;
    text: string;
}

interface ItunesSongResult {
    artistId?: number;
    artistName?: string;
    artistViewUrl?: string;
    collectionName?: string;
    trackName?: string;
}

interface WikidataClaimsResponse {
    claims?: Record<string, Array<{ mainsnak?: { datavalue?: { value?: string } } }>>;
}

interface WikidataSearchResponse {
    search?: Array<{
        description?: string;
        id?: string;
        label?: string;
        match?: { text?: string; type?: string };
    }>;
}

const DEEZER_TIMEOUT_MS = 2000;
const WIKIDATA_TIMEOUT_MS = 2500;
const WIKIDATA_SEARCH_TIMEOUT_MS = 2500;
const SPOTIFY_OEMBED_TIMEOUT_MS = 2000;
const APPLE_ITUNES_TIMEOUT_MS = 2200;
const APPLE_PAGE_TIMEOUT_MS = 2200;
const WIKIDATA_COOLDOWN_MS = 60_000;
const APPLE_ARTIST_IMAGE_RE = /\/(?:AMCArtistImages\d*|Features\d*)\//i;
const APPLE_OG_IMAGE_RE =
    /<meta[^>]*(?:property=["']og:image["'][^>]*content=["']([^"']+)["']|content=["']([^"']+)["'][^>]*property=["']og:image["'])/i;
const APPLE_OG_TITLE_RE =
    /<meta[^>]*(?:property=["']og:title["'][^>]*content=["']([^"']+)["']|content=["']([^"']+)["'][^>]*property=["']og:title["'])/i;
const APPLE_IMAGE_SIZE_SUFFIX_RE = /\/\d+x\d+[^/]*$/;
const DEEZER_EMPTY_HASH = 'd41d8cd98f00b204e9800998ecf8427e';
const VALID_DEEZER_ARTIST_IMAGE_RE = /\/images\/artist\/([a-f0-9]{32})\//i;
const YOUTUBE_CHANNEL_ID_RE = /^UC[A-Za-z0-9_-]+$/;
const SPOTIFY_ARTIST_ID_RE = /^[A-Za-z0-9]{22}$/;
const SPOTIFY_MEDIUM_HASH_RE = /(\/ab6761610000)5174([a-f0-9]+)/i;
const SPOTIFY_ALBUM_IMAGE_RE = /\/ab67616d/i;
const WIKIDATA_USER_AGENT = 'FeishinMusicApp/1.17.0 (https://github.com/jeffvli/feishin)';
const EMPTY_PORTRAIT: ArtistPortraitResult = { kawarpUrl: null, portraitUrl: null };
const HIT_CACHE_TTL_SECONDS = 86400;
const TRANSIENT_FALLBACK_CACHE_TTL_SECONDS = 300;
const MISS_CACHE_TTL_SECONDS = 1800;
const PINNED_CHANNEL_SPOTIFY_IDS: Record<string, string> = {
    // The Weeknd (YouTube Music artist channel)
    'UClYV6hHlupm_S_ObS1W-DYw': '1Xyo4u8uXC1ZmMpatF05PJ',
};

// Force IPv4 + keepAlive in Electron/Node so broken IPv6 routes don't trigger Happy Eyeballs stalls
const ipv4KeepAliveAgent = new https.Agent({
    family: 4,
    keepAlive: true,
    maxSockets: 12,
});

const inflightPortraitRequests = new Map<string, Promise<ArtistPortraitResult>>();
const inflightChannelSpotifyRequests = new Map<
    string,
    Promise<{ failed: boolean; spotifyId: null | string }>
>();
const inflightOEmbedRequests = new Map<
    string,
    Promise<ArtistPortraitResult & { failed: boolean }>
>();
let wikidataCooldownUntil = 0;

/**
 * Resolves the latest verified artist portrait using track-anchored Apple Music lookup and Wikidata P2397 -> Spotify oEmbed
 * (plus name/Deezer fallback only when no YouTube channel ID is available).
 * Never throws so artist page rendering stays resilient and lag-free.
 */
export async function fetchArtistPortrait(
    artistName: string,
    youtubeChannelId?: null | string,
    trackHints?: string[],
): Promise<ArtistPortraitResult> {
    const cleanQuery = stripChannelNoise(artistName);
    const normalizedTarget = normalizeArtistName(cleanQuery);
    const validChannelId = parseValidChannelId(youtubeChannelId);
    const cleanTrackHints = normalizeTrackHints(trackHints);

    if (
        !normalizedTarget ||
        normalizedTarget === 'artist' ||
        normalizedTarget === 'various artists'
    ) {
        return EMPTY_PORTRAIT;
    }

    const cached = getCachedArtistPortrait(artistName, youtubeChannelId);
    if (
        cached !== null &&
        (cached.portraitUrl || !validChannelId || cleanTrackHints.length === 0)
    ) {
        return cached;
    }

    const primaryKey = `${getPortraitCacheKey(normalizedTarget, validChannelId)}:${cleanTrackHints[0] || ''}`;
    const existing = inflightPortraitRequests.get(primaryKey);
    if (existing) {
        return existing;
    }

    const pending = (async (): Promise<ArtistPortraitResult> => {
        try {
            const pinnedSpotifyId = validChannelId
                ? PINNED_CHANNEL_SPOTIFY_IDS[validChannelId] || null
                : null;
            if (pinnedSpotifyId) {
                const pinnedPortrait = await fetchSpotifyOEmbedPortrait(pinnedSpotifyId);
                if (pinnedPortrait.portraitUrl) {
                    const pinnedResult: ArtistPortraitResult = {
                        kawarpUrl: pinnedPortrait.kawarpUrl,
                        portraitUrl: pinnedPortrait.portraitUrl,
                    };
                    setPortraitCache(
                        normalizedTarget,
                        validChannelId,
                        pinnedResult,
                        HIT_CACHE_TTL_SECONDS,
                    );
                    return pinnedResult;
                }
            }

            const canQueryWikidata = Date.now() >= wikidataCooldownUntil;

            // When a YouTube channel ID is known, anchor external matches using that channel's own
            // songs (Apple Music) or exact Wikidata P2397 links so homonyms never cross-contaminate.
            const applePromise =
                cleanTrackHints.length > 0
                    ? lookupAppleMusicPortrait(cleanQuery, normalizedTarget, cleanTrackHints)
                    : Promise.resolve<ArtistPortraitResult & { failed: boolean }>({
                          ...EMPTY_PORTRAIT,
                          failed: false,
                      });
            const deezerPromise = validChannelId
                ? Promise.resolve<DeezerMatchResult>({
                      ...EMPTY_PORTRAIT,
                      deezerId: null,
                      failed: false,
                  })
                : lookupDeezerArtist(cleanQuery, normalizedTarget);
            const channelSpotifyPromise =
                validChannelId && canQueryWikidata
                    ? lookupSpotifyIdByYoutubeChannel(validChannelId)
                    : Promise.resolve({ failed: false, spotifyId: null });
            const entitySpotifyPromise =
                !validChannelId && canQueryWikidata
                    ? lookupSpotifyIdByEntitySearch(cleanQuery, normalizedTarget)
                    : Promise.resolve({ failed: false, spotifyId: null });

            // Return as soon as a verified artist portrait (Apple Music track-matched or Wikidata Spotify) resolves
            const fastVerifiedResult = await firstTruthyPortrait([
                applePromise,
                channelSpotifyPromise.then((res) =>
                    res.spotifyId ? fetchSpotifyOEmbedPortrait(res.spotifyId) : null,
                ),
                entitySpotifyPromise.then((res) =>
                    res.spotifyId
                        ? fetchSpotifyOEmbedPortrait(res.spotifyId, normalizedTarget)
                        : null,
                ),
            ]);

            if (fastVerifiedResult?.portraitUrl) {
                const fastResult: ArtistPortraitResult = {
                    kawarpUrl: fastVerifiedResult.kawarpUrl,
                    portraitUrl: fastVerifiedResult.portraitUrl,
                };
                setPortraitCache(
                    normalizedTarget,
                    validChannelId,
                    fastResult,
                    HIT_CACHE_TTL_SECONDS,
                );
                return fastResult;
            }

            // Wait for pending branches before falling back to P2722 or Deezer (unverified name mode only)
            const [appleResult, channelResult, entityResult, deezerResult] = await Promise.all([
                applePromise,
                channelSpotifyPromise,
                entitySpotifyPromise,
                deezerPromise,
            ]);

            let spotifyId = channelResult.spotifyId || entityResult.spotifyId;
            let hadTransientFailure =
                appleResult.failed ||
                deezerResult.failed ||
                channelResult.failed ||
                entityResult.failed;

            if (
                !validChannelId &&
                !spotifyId &&
                deezerResult.deezerId &&
                Date.now() >= wikidataCooldownUntil
            ) {
                const deezerSpotifyLookup = await lookupSpotifyIdInWikidata(
                    'P2722',
                    deezerResult.deezerId,
                );
                spotifyId = deezerSpotifyLookup.spotifyId;
                hadTransientFailure = hadTransientFailure || deezerSpotifyLookup.failed;
            }

            if (spotifyId) {
                const spotifyPortrait = await fetchSpotifyOEmbedPortrait(
                    spotifyId,
                    channelResult.spotifyId ? undefined : normalizedTarget,
                );
                if (spotifyPortrait.portraitUrl) {
                    const resolved: ArtistPortraitResult = {
                        kawarpUrl: spotifyPortrait.kawarpUrl,
                        portraitUrl: spotifyPortrait.portraitUrl,
                    };
                    setPortraitCache(
                        normalizedTarget,
                        validChannelId,
                        resolved,
                        HIT_CACHE_TTL_SECONDS,
                    );
                    return resolved;
                }
                hadTransientFailure = hadTransientFailure || spotifyPortrait.failed;
            }

            if (deezerResult.portraitUrl) {
                const fallbackDeezer: ArtistPortraitResult = {
                    kawarpUrl: deezerResult.kawarpUrl,
                    portraitUrl: deezerResult.portraitUrl,
                };
                // Never lock into a 24h Deezer cache if Wikidata failed transiently
                setPortraitCache(
                    normalizedTarget,
                    validChannelId,
                    fallbackDeezer,
                    hadTransientFailure
                        ? TRANSIENT_FALLBACK_CACHE_TTL_SECONDS
                        : HIT_CACHE_TTL_SECONDS,
                );
                return fallbackDeezer;
            }

            // Avoid locking a UC channel miss if track hints were unavailable on this call
            if (!hadTransientFailure && (!validChannelId || cleanTrackHints.length > 0)) {
                setPortraitCache(
                    normalizedTarget,
                    validChannelId,
                    EMPTY_PORTRAIT,
                    MISS_CACHE_TTL_SECONDS,
                );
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
 * Synchronous memory cache check so hot artist responses never wait on network lookups.
 */
export function getCachedArtistPortrait(
    artistName: string,
    youtubeChannelId?: null | string,
): ArtistPortraitResult | null {
    const cleanQuery = stripChannelNoise(artistName);
    const normalizedTarget = normalizeArtistName(cleanQuery);
    const validChannelId = parseValidChannelId(youtubeChannelId);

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

/**
 * Pre-warms Wikidata P2397 -> Spotify oEmbed chain by YouTube channel ID before InnerTube browse resolves.
 */
export function warmSpotifyIdForChannel(youtubeChannelId?: null | string): void {
    const validChannelId = parseValidChannelId(youtubeChannelId);
    if (!validChannelId || Date.now() < wikidataCooldownUntil) return;
    void lookupSpotifyIdByYoutubeChannel(validChannelId).then((res) => {
        if (res.spotifyId) {
            void fetchSpotifyOEmbedPortrait(res.spotifyId);
        }
    });
}

function cleanTrackTitle(rawTitle: string): string {
    return rawTitle
        .replace(/\s*[([][^\])]*[\])]\s*/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function collapseArtistName(normalized: string): string {
    return normalized.replace(/\s+/g, '');
}

function extractPrimaryArtistName(rawArtistName: string): string {
    return rawArtistName
        .split(/\s*(?:,|&|\/|\bfeat\.?\b|\bft\.?\b|\bwith\b|\bx\b|×)\s*/i)[0]
        .trim();
}

async function fetchAppleMusicArtistOgPortrait(
    artistViewUrl: string,
    normalizedTarget: string,
): Promise<ArtistPortraitResult & { failed: boolean }> {
    const cleanUrl = artistViewUrl.split('?')[0];
    const cacheKey = `appleArtistPage:${cleanUrl}`;
    const cached = cache.get<{
        artistName?: string;
        failed: boolean;
        kawarpUrl: null | string;
        portraitUrl: null | string;
    }>(cacheKey);
    if (cached !== null) {
        if (cached.artistName && !matchesArtistTitle(cached.artistName, normalizedTarget)) {
            return { ...EMPTY_PORTRAIT, failed: false };
        }
        return {
            failed: cached.failed,
            kawarpUrl: cached.kawarpUrl,
            portraitUrl: cached.portraitUrl,
        };
    }

    try {
        const res = await fetchTextIpv4(
            cleanUrl,
            { 'User-Agent': 'Mozilla/5.0' },
            APPLE_PAGE_TIMEOUT_MS,
        );
        if (!res.ok) {
            return { ...EMPTY_PORTRAIT, failed: res.status >= 500 || res.status === 429 };
        }

        const titleMatch = res.text.match(APPLE_OG_TITLE_RE);
        const rawOgTitle = (titleMatch?.[1] || titleMatch?.[2] || '')
            .replace(/\s+on\s+Apple\s+Music$/i, '')
            .trim();
        if (!rawOgTitle || !matchesArtistTitle(rawOgTitle, normalizedTarget)) {
            cache.set(
                cacheKey,
                { artistName: rawOgTitle, failed: false, kawarpUrl: null, portraitUrl: null },
                HIT_CACHE_TTL_SECONDS,
            );
            return { ...EMPTY_PORTRAIT, failed: false };
        }

        const imgMatch = res.text.match(APPLE_OG_IMAGE_RE);
        const ogImage = (imgMatch?.[1] || imgMatch?.[2] || '').trim();
        if (!ogImage.startsWith('https://') || !APPLE_ARTIST_IMAGE_RE.test(ogImage)) {
            const miss = {
                artistName: rawOgTitle,
                failed: false,
                kawarpUrl: null,
                portraitUrl: null,
            };
            cache.set(cacheKey, miss, MISS_CACHE_TTL_SECONDS);
            return { ...EMPTY_PORTRAIT, failed: false };
        }

        const portraitUrl = ogImage.replace(APPLE_IMAGE_SIZE_SUFFIX_RE, '/800x800cc.jpg');
        const kawarpUrl = ogImage.replace(APPLE_IMAGE_SIZE_SUFFIX_RE, '/400x400cc.jpg');
        cache.set(
            cacheKey,
            { artistName: rawOgTitle, failed: false, kawarpUrl, portraitUrl },
            HIT_CACHE_TTL_SECONDS,
        );
        return { failed: false, kawarpUrl, portraitUrl };
    } catch {
        return { ...EMPTY_PORTRAIT, failed: true };
    }
}

async function fetchJsonIpv4<T>(
    url: string,
    headers: Record<string, string>,
    timeoutMs: number,
): Promise<HttpJsonResponse<T>> {
    // Allow Vitest vi.stubGlobal('fetch', ...) mocks to intercept seamlessly
    const globalFetch = (globalThis as { fetch?: typeof fetch & { mock?: unknown } }).fetch;
    if (globalFetch && globalFetch.mock) {
        const res = await globalFetch(url, {
            headers,
            signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
            return { data: null, ok: false, status: res.status };
        }
        return { data: (await res.json()) as T, ok: true, status: res.status };
    }

    const res = await fetchTextIpv4(url, headers, timeoutMs);
    if (!res.ok) {
        return { data: null, ok: false, status: res.status };
    }
    return { data: JSON.parse(res.text) as T, ok: true, status: res.status };
}

async function fetchSpotifyOEmbedPortrait(
    spotifyId: string,
    expectedNormalizedName?: string,
): Promise<ArtistPortraitResult & { failed: boolean }> {
    const cacheKey = `spotifyOEmbed:${spotifyId}`;
    const cached = cache.get<ArtistPortraitResult & { failed: boolean; title?: string }>(cacheKey);
    if (cached !== null) {
        if (!matchesArtistTitle(cached.title, expectedNormalizedName)) {
            return { ...EMPTY_PORTRAIT, failed: false };
        }
        return {
            failed: cached.failed,
            kawarpUrl: cached.kawarpUrl,
            portraitUrl: cached.portraitUrl,
        };
    }

    const existing = inflightOEmbedRequests.get(spotifyId);
    if (existing) {
        const shared = (await existing) as ArtistPortraitResult & {
            failed: boolean;
            title?: string;
        };
        if (!matchesArtistTitle(shared.title, expectedNormalizedName)) {
            return { ...EMPTY_PORTRAIT, failed: false };
        }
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
                {},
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
    if (!matchesArtistTitle(resolved.title, expectedNormalizedName)) {
        return { ...EMPTY_PORTRAIT, failed: false };
    }
    return {
        failed: resolved.failed,
        kawarpUrl: resolved.kawarpUrl,
        portraitUrl: resolved.portraitUrl,
    };
}

async function fetchTextIpv4(
    url: string,
    headers: Record<string, string>,
    timeoutMs: number,
): Promise<HttpTextResponse> {
    const globalFetch = (globalThis as { fetch?: typeof fetch & { mock?: unknown } }).fetch;
    if (globalFetch && globalFetch.mock) {
        const res = await globalFetch(url, {
            headers,
            signal: AbortSignal.timeout(timeoutMs),
        });
        if (!res.ok) {
            return { ok: false, status: res.status, text: '' };
        }
        const text =
            typeof (res as { text?: () => Promise<string> }).text === 'function'
                ? await (res as { text: () => Promise<string> }).text()
                : JSON.stringify(await res.json());
        return { ok: true, status: res.status, text };
    }

    return new Promise((resolve, reject) => {
        const req = https.get(
            url,
            {
                agent: ipv4KeepAliveAgent,
                headers,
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
                        resolve({ ok: false, status, text: '' });
                        return;
                    }
                    resolve({
                        ok: true,
                        status,
                        text: Buffer.concat(chunks).toString('utf8'),
                    });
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

async function firstTruthyPortrait(
    tasks: Array<Promise<(ArtistPortraitResult & { failed: boolean }) | null>>,
): Promise<(ArtistPortraitResult & { failed: boolean }) | null> {
    const wrapped = tasks.map((task) =>
        task.then((res) => {
            if (res?.portraitUrl) return res;
            throw new Error('Portrait miss');
        }),
    );
    try {
        return await Promise.any(wrapped);
    } catch {
        return null;
    }
}

function getClaimValues(
    claims: Record<string, Array<{ mainsnak?: { datavalue?: { value?: string } } }>> | undefined,
    property: string,
): string[] {
    const entries = claims?.[property];
    if (!Array.isArray(entries)) return [];
    const values: string[] = [];
    for (const item of entries) {
        const val = item?.mainsnak?.datavalue?.value;
        if (typeof val === 'string' && val.trim()) {
            values.push(val.trim());
        }
    }
    return values;
}

function getPortraitCacheKey(normalizedTarget: string, validChannelId: null | string): string {
    return `artistPortrait:v2:${validChannelId || normalizedTarget}`;
}

function isValidDeezerArtistImage(url?: null | string): url is string {
    if (!url) return false;
    const match = url.match(VALID_DEEZER_ARTIST_IMAGE_RE);
    return Boolean(match?.[1] && match[1].toLowerCase() !== DEEZER_EMPTY_HASH);
}

function isVitestFetchMock(): boolean {
    return Boolean((globalThis as { fetch?: { mock?: unknown } }).fetch?.mock);
}

async function lookupAppleMusicPortrait(
    cleanQuery: string,
    normalizedTarget: string,
    trackHints: string[],
): Promise<ArtistPortraitResult & { failed: boolean }> {
    const artistTerm = cleanQuery.replace(/\.+/g, ' ').replace(/\s+/g, ' ').trim() || cleanQuery;
    const triedArtistUrls = new Set<string>();
    let hadTransientFailure = false;

    for (const trackHint of trackHints.slice(0, 3)) {
        try {
            const url = `https://itunes.apple.com/search?term=${encodeURIComponent(`${artistTerm} ${trackHint}`)}&entity=song&limit=6`;
            const res = await fetchJsonIpv4<{ results?: ItunesSongResult[] }>(
                url,
                {},
                APPLE_ITUNES_TIMEOUT_MS,
            );
            if (!res.ok) {
                if (res.status >= 500 || res.status === 429) hadTransientFailure = true;
                continue;
            }

            const candidates = (res.data?.results || [])
                .filter((item): item is ItunesSongResult & { artistViewUrl: string } => {
                    if (
                        !item?.artistViewUrl ||
                        !item.artistViewUrl.startsWith('https://music.apple.com/')
                    ) {
                        return false;
                    }
                    const cleanBaseUrl = item.artistViewUrl.split('?')[0];
                    if (triedArtistUrls.has(cleanBaseUrl)) return false;
                    return (
                        matchesPrimaryItunesArtist(item.artistName, normalizedTarget) &&
                        matchesItunesTrack(item.trackName, item.collectionName, trackHint)
                    );
                })
                .sort((a, b) => {
                    const aExact =
                        normalizeArtistName(a.artistName || '') === normalizedTarget ? 1 : 0;
                    const bExact =
                        normalizeArtistName(b.artistName || '') === normalizedTarget ? 1 : 0;
                    return bExact - aExact;
                });

            if (candidates.length === 0) continue;

            const chosen = candidates[0];
            triedArtistUrls.add(chosen.artistViewUrl.split('?')[0]);
            const ogPortrait = await fetchAppleMusicArtistOgPortrait(
                chosen.artistViewUrl,
                normalizedTarget,
            );
            if (ogPortrait.portraitUrl) {
                return ogPortrait;
            }
            hadTransientFailure = hadTransientFailure || ogPortrait.failed;
        } catch {
            hadTransientFailure = true;
        }
    }

    return { ...EMPTY_PORTRAIT, failed: hadTransientFailure };
}

async function lookupDeezerArtist(
    cleanQuery: string,
    normalizedTarget: string,
): Promise<DeezerMatchResult> {
    try {
        const searchTerm =
            cleanQuery.replace(/\.+/g, ' ').replace(/\s+/g, ' ').trim() || cleanQuery;
        const url = `https://api.deezer.com/search/artist?q=${encodeURIComponent(searchTerm)}&limit=6`;
        const res = await fetchJsonIpv4<{ data?: DeezerArtistEntry[] }>(url, {}, DEEZER_TIMEOUT_MS);
        if (!res.ok) {
            return { ...EMPTY_PORTRAIT, deezerId: null, failed: res.status >= 500 };
        }

        const entries = Array.isArray(res.data?.data) ? res.data.data : [];
        const match = selectBestDeezerArtist(entries, normalizedTarget);

        if (!match) {
            return { ...EMPTY_PORTRAIT, deezerId: null, failed: false };
        }

        const deezerId =
            match.id !== undefined && match.id !== null && /^\d+$/.test(String(match.id))
                ? String(match.id)
                : null;
        const portraitUrl =
            (isValidDeezerArtistImage(match.picture_xl) && match.picture_xl) ||
            (isValidDeezerArtistImage(match.picture_big) && match.picture_big) ||
            (isValidDeezerArtistImage(match.picture_medium) && match.picture_medium) ||
            null;
        const kawarpUrl =
            (isValidDeezerArtistImage(match.picture_medium) && match.picture_medium) ||
            (isValidDeezerArtistImage(match.picture_big) && match.picture_big) ||
            portraitUrl;

        return { deezerId, failed: false, kawarpUrl, portraitUrl };
    } catch (err) {
        console.warn(
            'Deezer artist portrait lookup failed:',
            err instanceof Error ? err.message : err,
        );
        return { ...EMPTY_PORTRAIT, deezerId: null, failed: true };
    }
}

const MUSICIAN_DESC_RE =
    /\b(singer|musician|rapper|band|duo|trio|group|dj|artist|composer|songwriter|producer|vocalist|performer|pianist|guitarist|drummer|conductor|orchestra|director)\b/i;
const NON_ARTIST_DESC_RE =
    /\b(album|single|song|ep|discography|tour|film|movie|episode|television|book|university|family name|given name)\b/i;

async function fetchSpotifyIdClaimForQid(
    qid: string,
): Promise<{ failed: boolean; spotifyId: null | string }> {
    const claimsUrl = `https://www.wikidata.org/w/api.php?action=wbgetclaims&entity=${encodeURIComponent(qid)}&property=P1902&format=json`;
    const claimRes = await fetchJsonIpv4<WikidataClaimsResponse>(
        claimsUrl,
        { 'User-Agent': WIKIDATA_USER_AGENT },
        WIKIDATA_SEARCH_TIMEOUT_MS,
    );
    if (claimRes.status === 429) {
        recordWikidataFailure(claimRes.status);
        return { failed: true, spotifyId: null };
    }
    if (!claimRes.ok) {
        if (claimRes.status >= 500) recordWikidataFailure(claimRes.status);
        return { failed: claimRes.status >= 500, spotifyId: null };
    }
    const spotifyIds = getClaimValues(claimRes.data?.claims, 'P1902');
    const spotifyId = spotifyIds.find((id) => SPOTIFY_ARTIST_ID_RE.test(id)) || null;
    return { failed: false, spotifyId };
}

async function lookupSpotifyIdByEntitySearch(
    cleanQuery: string,
    normalizedTarget: string,
): Promise<{ failed: boolean; spotifyId: null | string }> {
    if (Date.now() < wikidataCooldownUntil) {
        return { failed: true, spotifyId: null };
    }

    try {
        const searchTerm =
            cleanQuery.replace(/\.+/g, ' ').replace(/\s+/g, ' ').trim() || cleanQuery;
        const searchUrl = `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(searchTerm)}&language=en&format=json&limit=6`;
        const searchRes = await fetchJsonIpv4<WikidataSearchResponse>(
            searchUrl,
            { 'User-Agent': WIKIDATA_USER_AGENT },
            WIKIDATA_SEARCH_TIMEOUT_MS,
        );
        if (searchRes.status === 429) {
            recordWikidataFailure(searchRes.status);
            return { failed: true, spotifyId: null };
        }
        if (!searchRes.ok) {
            if (searchRes.status >= 500) recordWikidataFailure(searchRes.status);
            return { failed: searchRes.status >= 500, spotifyId: null };
        }

        const searchItems = Array.isArray(searchRes.data?.search) ? searchRes.data.search : [];
        const collapsedTarget = collapseArtistName(normalizedTarget);

        const candidates = searchItems
            .map((item, idx) => {
                const qid = item?.id;
                if (!qid || !/^Q\d+$/.test(qid)) return null;

                const desc = item.description || '';
                const isMusician = MUSICIAN_DESC_RE.test(desc);
                const isNonArtist = !isMusician && NON_ARTIST_DESC_RE.test(desc);

                const nameCandidates = [item.label, item.match?.text].filter(
                    (val): val is string => typeof val === 'string' && val.trim().length > 0,
                );
                const exactMatch = nameCandidates.some((val) => {
                    const normalizedLabel = normalizeArtistName(val);
                    return (
                        normalizedLabel === normalizedTarget ||
                        collapseArtistName(normalizedLabel) === collapsedTarget
                    );
                });
                const prefixMatch =
                    !exactMatch &&
                    isMusician &&
                    normalizedTarget.length >= 5 &&
                    nameCandidates.some((val) =>
                        normalizeArtistName(val).startsWith(`${normalizedTarget} `),
                    );
                if (!exactMatch && !prefixMatch) return null;

                const score = exactMatch ? (isMusician ? 3 : isNonArtist ? 0 : 2) : 1;
                return { idx, qid, score };
            })
            .filter((entry): entry is { idx: number; qid: string; score: number } => entry !== null)
            .sort((a, b) => b.score - a.score || a.idx - b.idx)
            .slice(0, 3);

        if (candidates.length === 0) {
            return { failed: false, spotifyId: null };
        }

        // Check top ranked candidate first (1 request covers ~95% of artists cleanly without rate bursts)
        const primaryClaim = await fetchSpotifyIdClaimForQid(candidates[0].qid);
        if (primaryClaim.spotifyId) {
            return { failed: false, spotifyId: primaryClaim.spotifyId };
        }

        let hadFailure = primaryClaim.failed;
        for (const candidate of candidates.slice(1)) {
            const claim = await fetchSpotifyIdClaimForQid(candidate.qid);
            if (claim.spotifyId) {
                return { failed: false, spotifyId: claim.spotifyId };
            }
            hadFailure = hadFailure || claim.failed;
        }

        return { failed: hadFailure, spotifyId: null };
    } catch (err) {
        recordWikidataFailure();
        warnWikidataFailure('Wikidata entity search Spotify ID lookup failed', err);
        return { failed: true, spotifyId: null };
    }
}

function lookupSpotifyIdByYoutubeChannel(
    validChannelId: string,
): Promise<{ failed: boolean; spotifyId: null | string }> {
    const cacheKey = `wikidataChannelSpotify:${validChannelId}`;
    const cached = cache.get<{ failed: boolean; spotifyId: null | string }>(cacheKey);
    if (cached !== null) {
        return Promise.resolve(cached);
    }

    const existing = inflightChannelSpotifyRequests.get(validChannelId);
    if (existing) {
        return existing;
    }

    const pending = lookupSpotifyIdInWikidata('P2397', validChannelId)
        .then((res) => {
            if (!res.failed) {
                cache.set(
                    cacheKey,
                    res,
                    res.spotifyId ? HIT_CACHE_TTL_SECONDS : MISS_CACHE_TTL_SECONDS,
                );
            }
            return res;
        })
        .finally(() => {
            inflightChannelSpotifyRequests.delete(validChannelId);
        });

    inflightChannelSpotifyRequests.set(validChannelId, pending);
    return pending;
}

async function lookupSpotifyIdInWikidata(
    property: 'P2397' | 'P2722',
    value: string,
): Promise<{ failed: boolean; spotifyId: null | string }> {
    if (Date.now() < wikidataCooldownUntil) {
        return { failed: true, spotifyId: null };
    }

    const sparqlLookup = async (): Promise<{ failed: boolean; spotifyId: null | string }> => {
        try {
            const query = `SELECT ?spotifyId WHERE { ?item wdt:${property} "${value}" ; wdt:P1902 ?spotifyId . } LIMIT 1`;
            const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(query)}`;
            const res = await fetchJsonIpv4<{
                results?: { bindings?: Array<{ spotifyId?: { value?: string } }> };
            }>(
                url,
                {
                    Accept: 'application/sparql-results+json',
                    'User-Agent': WIKIDATA_USER_AGENT,
                },
                WIKIDATA_TIMEOUT_MS,
            );
            if (res.status === 429) {
                recordWikidataFailure(res.status);
                return { failed: true, spotifyId: null };
            }
            if (!res.ok) {
                if (res.status >= 500) recordWikidataFailure(res.status);
                return { failed: res.status >= 500, spotifyId: null };
            }

            const rawSpotifyId = res.data?.results?.bindings?.[0]?.spotifyId?.value?.trim() || '';
            return {
                failed: false,
                spotifyId: SPOTIFY_ARTIST_ID_RE.test(rawSpotifyId) ? rawSpotifyId : null,
            };
        } catch (err) {
            recordWikidataFailure();
            warnWikidataFailure(`Wikidata ${property} SPARQL lookup failed`, err);
            return { failed: true, spotifyId: null };
        }
    };

    const statementLookup = async (): Promise<{ failed: boolean; spotifyId: null | string }> => {
        try {
            const searchUrl = `https://www.wikidata.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(`haswbstatement:${property}=${value}`)}&srnamespace=0&srlimit=1&format=json`;
            const searchRes = await fetchJsonIpv4<{
                query?: { search?: Array<{ title?: string }> };
            }>(searchUrl, { 'User-Agent': WIKIDATA_USER_AGENT }, WIKIDATA_SEARCH_TIMEOUT_MS);
            if (searchRes.status === 429) {
                recordWikidataFailure(searchRes.status);
                return { failed: true, spotifyId: null };
            }
            if (!searchRes.ok) {
                if (searchRes.status >= 500) recordWikidataFailure(searchRes.status);
                return { failed: searchRes.status >= 500, spotifyId: null };
            }

            const qid = searchRes.data?.query?.search?.[0]?.title?.trim() || '';
            if (!/^Q\d+$/.test(qid)) {
                return { failed: false, spotifyId: null };
            }

            return await fetchSpotifyIdClaimForQid(qid);
        } catch (err) {
            recordWikidataFailure();
            warnWikidataFailure(`Wikidata ${property} statement lookup failed`, err);
            return { failed: true, spotifyId: null };
        }
    };

    const sparqlRes = await sparqlLookup();
    if (sparqlRes.spotifyId || !sparqlRes.failed || Date.now() < wikidataCooldownUntil) {
        return sparqlRes;
    }

    return statementLookup();
}

function matchesArtistTitle(oembedTitle: string | undefined, expectedNormalized?: string): boolean {
    if (!oembedTitle || !expectedNormalized) return true;
    const normalizedTitle = normalizeArtistName(oembedTitle);
    if (!normalizedTitle) return true;
    return (
        normalizedTitle === expectedNormalized ||
        collapseArtistName(normalizedTitle) === collapseArtistName(expectedNormalized)
    );
}

function matchesItunesTrack(
    trackName: string | undefined,
    collectionName: string | undefined,
    trackHint: string,
): boolean {
    const normHint = normalizeArtistName(trackHint);
    if (!normHint || normHint.length < 2) return false;

    const candidates = [trackName, collectionName]
        .filter((val): val is string => typeof val === 'string' && val.trim().length > 0)
        .map((val) => normalizeArtistName(cleanTrackTitle(val)));

    for (const candidate of candidates) {
        if (!candidate) continue;
        if (
            candidate === normHint ||
            (normHint.length >= 3 && candidate.includes(normHint)) ||
            (candidate.length >= 3 && normHint.includes(candidate))
        ) {
            return true;
        }
        const hintTokens = normHint.split(' ').filter((tok) => tok.length >= 3);
        const candidateTokens = new Set(candidate.split(' ').filter((tok) => tok.length >= 3));
        if (hintTokens.length > 0 && hintTokens.every((tok) => candidateTokens.has(tok))) {
            return true;
        }
    }

    return false;
}

function matchesPrimaryItunesArtist(
    rawArtistName: string | undefined,
    normalizedTarget: string,
): boolean {
    if (!rawArtistName) return false;
    const collapsedTarget = collapseArtistName(normalizedTarget);
    const normFull = normalizeArtistName(rawArtistName);
    const normPrimary = normalizeArtistName(extractPrimaryArtistName(rawArtistName));
    return (
        normFull === normalizedTarget ||
        collapseArtistName(normFull) === collapsedTarget ||
        normPrimary === normalizedTarget ||
        collapseArtistName(normPrimary) === collapsedTarget
    );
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

function normalizeTrackHints(trackHints?: string[]): string[] {
    if (!Array.isArray(trackHints) || trackHints.length === 0) return [];
    const seen = new Set<string>();
    const normalized: string[] = [];
    for (const raw of trackHints) {
        if (typeof raw !== 'string') continue;
        const cleaned = cleanTrackTitle(raw);
        if (cleaned.length < 2) continue;
        const key = cleaned.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        normalized.push(cleaned);
        if (normalized.length >= 4) break;
    }
    return normalized;
}

function parseValidChannelId(youtubeChannelId?: null | string): null | string {
    if (!youtubeChannelId) return null;
    const trimmed = youtubeChannelId.trim();
    return YOUTUBE_CHANNEL_ID_RE.test(trimmed) ? trimmed : null;
}

function recordWikidataFailure(status?: number): void {
    if (isVitestFetchMock()) return;
    if (status === undefined || status === 429 || status >= 500) {
        wikidataCooldownUntil = Date.now() + WIKIDATA_COOLDOWN_MS;
    }
}

function selectBestDeezerArtist(
    entries: DeezerArtistEntry[],
    normalizedTarget: string,
): DeezerArtistEntry | null {
    const collapsedTarget = collapseArtistName(normalizedTarget);
    const minFansForShortName = normalizedTarget.length <= 3 ? 1000 : 0;
    let bestEntry: DeezerArtistEntry | null = null;
    let bestTier = 0;
    let bestFans = -1;

    for (const entry of entries) {
        if (entry?.type !== 'artist' || !entry.name) continue;
        const rawImage = entry.picture_xl || entry.picture_big || entry.picture_medium;
        if (!isValidDeezerArtistImage(rawImage)) continue;

        const normalizedCandidate = normalizeArtistName(entry.name);
        let tier = 0;
        if (normalizedCandidate === normalizedTarget) {
            tier = 2;
        } else if (collapseArtistName(normalizedCandidate) === collapsedTarget) {
            tier = 1;
        }
        if (tier === 0) continue;

        const fans = Number(entry.nb_fan) || 0;
        if (fans < minFansForShortName) continue;
        if (tier > bestTier || (tier === bestTier && fans > bestFans)) {
            bestTier = tier;
            bestFans = fans;
            bestEntry = entry;
        }
    }

    return bestEntry;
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

function warnWikidataFailure(context: string, err: unknown): void {
    const message = err instanceof Error ? err.message : String(err);
    if (!/timed out/i.test(message)) {
        console.warn(`${context}:`, message);
    }
}
