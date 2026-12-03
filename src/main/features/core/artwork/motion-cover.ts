import { app, ipcMain } from 'electron';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import log from '/@/main/logger';

export interface MotionCoverQuery {
    album?: null | string;
    artist?: null | string;
    title?: null | string;
}

export interface MotionCoverResult {
    source: string;
    tall: boolean;
    url: string;
}

interface CacheIndexEntry {
    at: number;
    found: MotionLookupHit | null;
}

interface MotionLookupHit {
    kind: 'hls' | 'mp4';
    source: string;
    tall: boolean;
    url: string;
}

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const TIDAL_TOKEN = 'vNVdglQOjFJJGG2U';
const COMMUNITY_URL = 'https://vivimusicanvas.mkmdevilmi.workers.dev/canvas.json';
const M8TEC_URL = 'https://artwork.m8tec.top/api/v1/artwork/search';

const HIT_TTL_MS = 30 * 24 * 3600 * 1000;
const MISS_TTL_MS = 3 * 24 * 3600 * 1000;
const MAX_CACHE_BYTES = 250 * 1024 * 1024;
const MAX_INDEX_ENTRIES = 2000;

const SAFE_FILENAME_RE = /^[a-f0-9]{20}\.mp4$/;
const DIACRITICS_RE = /[\u0300-\u036f]/g;
const NOISE_SUFFIX_RE =
    /\s*[([][^)\]]*(?:official|lyric|audio|video|visuali[sz]er|hd|4k|mv)[^)\]]*[)\]]|\s*\|.*$/gi;
const ARTIST_SPLIT_RE = /\s*(?:,|&|×|\bx\b|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|;|\/)\s*/i;
const COMPILATION_RE =
    /playlist|set list|essentials|dj mix|mixed|apple music|today's hits|session/i;
const EDITION_RE = /deluxe|expanded|remaster|remix|version|edit|mix|bonus/i;
const NO_ALBUM_RE = /^\s*(?:unknown album|unknown|untitled)?\s*$/i;

const badAppleTokens = new Set<string>();
const inFlightLookups = new Map<string, Promise<MotionCoverResult | null>>();
const inFlightDownloads = new Map<string, Promise<null | string>>();

let appleToken: null | { exp: number; jwt: string } = null;
let appleTokenFailedAt = 0;
let communityCache: { at: number; items: any[] } = { at: 0, items: [] };
let cacheIndex: Map<string, CacheIndexEntry> | null = null;
let resolvedFfmpegPath: null | string | undefined;

async function appleGet(url: string): Promise<any> {
    const jwt = await getAppleToken();
    if (!jwt) return null;
    try {
        return await fetchJson(url, {
            Authorization: `Bearer ${jwt}`,
            Origin: 'https://music.apple.com',
            Referer: 'https://music.apple.com/',
        });
    } catch (error: any) {
        if (error?.status === 401) {
            badAppleTokens.add(jwt);
            appleToken = null;
        }
        return null;
    }
}

function artistsMatch(wanted?: null | string, got?: null | string | string[]): boolean {
    const want = splitArtists(wanted);
    const gotList = Array.isArray(got) ? got : [got];
    const have = new Set(gotList.flatMap((entry) => splitArtists(entry)));
    const joined = [...have].join(' ');
    return want.length > 0 && want.every((a) => have.has(a) || joined.includes(a));
}

async function chooseHlsVariant(masterUrl: string, target = 768): Promise<string> {
    const text = await fetchText(masterUrl);
    const lines = text.split(/\r?\n/);
    const variants: {
        area: number;
        codec: 'h264' | 'hevc';
        height: number;
        uri: string;
        width: number;
    }[] = [];

    for (let i = 0; i < lines.length; i++) {
        const match = lines[i].match(/^#EXT-X-STREAM-INF:(.*)$/);
        if (!match) continue;
        const attrs = match[1];
        const uri = lines.slice(i + 1).find((line) => line && !line.startsWith('#'));
        const codecs = (attrs.match(/CODECS="([^"]+)"/) || [])[1] || '';
        const res = (attrs.match(/RESOLUTION=(\d+)x(\d+)/) || []).slice(1).map(Number);
        if (!uri || !/(?:avc1|hvc1|hev1)/i.test(codecs)) continue;
        const width = res[0] || 0;
        const height = res[1] || 0;
        variants.push({
            area: width * height,
            codec: /(?:hvc1|hev1)/i.test(codecs) ? 'hevc' : 'h264',
            height,
            uri: new URL(uri, masterUrl).href,
            width,
        });
    }

    if (!variants.length) return masterUrl;

    const eligible = variants.filter((v) => Math.min(v.width, v.height) >= target);
    const h264Eligible = eligible.filter((v) => v.codec === 'h264').sort((a, b) => a.area - b.area);
    if (h264Eligible.length) return h264Eligible[0].uri;

    const hevcEligible = eligible.filter((v) => v.codec === 'hevc').sort((a, b) => a.area - b.area);
    if (hevcEligible.length) return hevcEligible[0].uri;

    const fallbackH264 = variants.filter((v) => v.codec === 'h264').sort((a, b) => b.area - a.area);
    if (fallbackH264.length) return fallbackH264[0].uri;

    variants.sort((a, b) => b.area - a.area);
    return variants[0].uri;
}

function cleanTitle(title?: null | string, artist?: null | string): string {
    let cleaned = String(title || '')
        .replace(NOISE_SUFFIX_RE, '')
        .trim();
    const leadArtist = firstArtist(artist);
    if (leadArtist) {
        const prefixMatch = cleaned.match(/^(.+?)\s+[-–—]\s+(.+)$/);
        if (prefixMatch && norm(prefixMatch[1]) === norm(leadArtist)) {
            cleaned = prefixMatch[2].trim();
        }
    }
    return cleaned.replace(/\s*\((?:feat\.?|ft\.?|featuring)\s+[^)]+\)/gi, '').trim();
}

function decodeJwtPayload(
    jwt: string,
): null | { exp?: number; header: string; payloadText: string } {
    try {
        const [headerB64, payloadB64] = jwt.split('.');
        if (!headerB64 || !payloadB64) return null;
        const header = Buffer.from(headerB64, 'base64url').toString('utf8');
        const payloadText = Buffer.from(payloadB64, 'base64url').toString('utf8');
        const payload = JSON.parse(payloadText) as { exp?: number };
        return { exp: payload.exp, header, payloadText };
    } catch {
        return null;
    }
}

async function downloadFile(url: string, dest: string, timeoutMs = 60_000): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            headers: { 'User-Agent': USER_AGENT },
            signal: controller.signal,
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        const buffer = Buffer.from(await response.arrayBuffer());
        if (buffer.length < 1024) {
            throw new Error('empty clip');
        }
        await fsp.writeFile(dest, buffer);
    } finally {
        clearTimeout(timer);
    }
}

async function ensureCachedClip(hit: MotionLookupHit): Promise<null | string> {
    const dir = motionCacheDir();
    await fsp.mkdir(dir, { recursive: true });
    const hash = crypto.createHash('sha1').update(hit.url).digest('hex').slice(0, 20);
    const filename = `${hash}.mp4`;
    const dest = path.join(dir, filename);

    if (fs.existsSync(dest)) {
        const now = new Date();
        await fsp.utimes(dest, now, now).catch(() => {});
        return filename;
    }

    const existingJob = inFlightDownloads.get(filename);
    if (existingJob) return existingJob;

    const job = (async () => {
        const temp = `${dest}.${process.pid}.part.mp4`;
        try {
            if (hit.kind === 'hls') {
                const ffmpeg = resolveFfmpegBinary();
                if (!ffmpeg) {
                    log.warn('Cannot remux HLS motion cover: ffmpeg binary not found');
                    return null;
                }
                const variantUrl = await chooseHlsVariant(hit.url);
                await runFfmpeg(ffmpeg, [
                    '-hide_banner',
                    '-nostdin',
                    '-y',
                    '-i',
                    variantUrl,
                    '-map',
                    '0:v:0',
                    '-c',
                    'copy',
                    '-an',
                    '-movflags',
                    '+faststart',
                    temp,
                ]);
            } else {
                await downloadFile(hit.url, temp);
            }
            await fsp.rename(temp, dest);
            void trimMotionCache(dest);
            return filename;
        } catch (error) {
            log.warn('Failed to fetch/cache motion cover clip', {
                error: error instanceof Error ? error.message : String(error),
                source: hit.source,
            });
            await fsp.unlink(temp).catch(() => {});
            return null;
        }
    })().finally(() => {
        inFlightDownloads.delete(filename);
    });

    inFlightDownloads.set(filename, job);
    return job;
}

async function fetchJson(
    url: string,
    headers: Record<string, string> = {},
    timeoutMs = 12000,
): Promise<any> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            headers: {
                Accept: 'application/json',
                'User-Agent': USER_AGENT,
                ...headers,
            },
            signal: controller.signal,
        });
        if (!response.ok) {
            const error = new Error(`HTTP ${response.status}`) as Error & { status?: number };
            error.status = response.status;
            throw error;
        }
        return await response.json();
    } finally {
        clearTimeout(timer);
    }
}

async function fetchText(url: string, timeoutMs = 12000): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
        const response = await fetch(url, {
            headers: { 'User-Agent': USER_AGENT },
            signal: controller.signal,
        });
        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }
        return await response.text();
    } finally {
        clearTimeout(timer);
    }
}

function firstArtist(artist?: null | string): string {
    return (
        String(artist || '')
            .split(ARTIST_SPLIT_RE)
            .map((s) => s.trim())
            .find(Boolean) || ''
    );
}

async function getAppleToken(): Promise<null | string> {
    if (appleToken && appleToken.exp * 1000 > Date.now() + 60_000) {
        return appleToken.jwt;
    }
    if (Date.now() - appleTokenFailedAt < 30 * 60_000) {
        return null;
    }
    try {
        const html = await fetchText('https://music.apple.com/us/browse');
        const bundles = [
            ...new Set(html.match(/\/assets\/index(?:-legacy)?[~-][A-Za-z0-9_-]+\.js/g) || []),
        ];
        for (const bundle of bundles) {
            const js = await fetchText(`https://music.apple.com${bundle}`, 20_000);
            for (const jwt of js.match(/ey[\w-]+\.ey[\w-]+\.[\w-]+/g) || []) {
                if (badAppleTokens.has(jwt)) continue;
                const decoded = decodeJwtPayload(jwt);
                if (!decoded?.exp || decoded.exp * 1000 < Date.now()) continue;
                if (!/WebPlay/.test(decoded.header) && !/WebPlay/.test(decoded.payloadText)) {
                    continue;
                }
                appleToken = { exp: decoded.exp, jwt };
                return jwt;
            }
        }
    } catch (error) {
        log.debug('Failed to obtain Apple Music web token', {
            error: error instanceof Error ? error.message : String(error),
        });
    }
    appleTokenFailedAt = Date.now();
    return null;
}

function indexFilePath(): string {
    return path.join(motionCacheDir(), 'index.json');
}

function loadCacheIndex(): Map<string, CacheIndexEntry> {
    if (cacheIndex) return cacheIndex;
    const map = new Map<string, CacheIndexEntry>();
    try {
        const raw = fs.readFileSync(indexFilePath(), 'utf8');
        const parsed = JSON.parse(raw) as Record<string, CacheIndexEntry>;
        if (parsed && typeof parsed === 'object') {
            for (const [k, v] of Object.entries(parsed)) {
                if (v && typeof v.at === 'number') {
                    map.set(k, v);
                }
            }
        }
    } catch {
        // Fresh cache directory or invalid JSON starts empty
    }
    cacheIndex = map;
    return map;
}

async function lookupApple({
    album,
    artist,
    title,
}: MotionCoverQuery): Promise<MotionLookupHit | null> {
    const cleanedTitle = cleanTitle(title, artist);
    const term = [firstArtist(artist) || artist, cleanedTitle, album].filter(Boolean).join(' ');
    if (!term) return null;

    const base = 'https://amp-api.music.apple.com/v1/catalog/us';
    const res = await appleGet(
        `${base}/search?term=${encodeURIComponent(term)}&types=songs&limit=10&extend=editorialVideo&include=albums`,
    );
    const songs: any[] = res?.results?.songs?.data || [];
    const wantTitle = norm(cleanedTitle);
    const wantAlbum = norm(album);
    const matches: { score: number; song: any }[] = [];

    for (const song of songs) {
        const attrs = song?.attributes || {};
        if (COMPILATION_RE.test(attrs.albumName || '')) continue;
        if (!artistsMatch(artist, attrs.artistName)) continue;

        const gotTitle = norm(cleanTitle(attrs.name, attrs.artistName));
        let score =
            10 +
            (gotTitle === wantTitle
                ? 15
                : gotTitle.includes(wantTitle) || wantTitle.includes(gotTitle)
                  ? 7
                  : -10);

        const gotAlbum = norm(attrs.albumName);
        if (wantAlbum) {
            score +=
                gotAlbum === wantAlbum
                    ? 20
                    : gotAlbum.includes(wantAlbum) || wantAlbum.includes(gotAlbum)
                      ? 10
                      : 0;
        }
        if (EDITION_RE.test(attrs.albumName || '')) {
            score += EDITION_RE.test(album || '') ? 5 : -3;
        }
        if (score >= 12) {
            matches.push({ score, song });
        }
    }

    matches.sort((a, b) => b.score - a.score);
    const seenAlbums = new Set<string>();

    for (const { song } of matches.slice(0, 4)) {
        let video = song?.attributes?.editorialVideo;
        if (!pickAppleRendition(video)) {
            const albumId =
                song?.relationships?.albums?.data?.[0]?.id ||
                String(song?.attributes?.url || '').match(/\/album\/[^?]*?(\d+)(?:\?|$)/)?.[1];
            if (!albumId || String(albumId).startsWith('pl.') || seenAlbums.has(String(albumId))) {
                continue;
            }
            seenAlbums.add(String(albumId));
            const albumRes = await appleGet(`${base}/albums/${albumId}?extend=editorialVideo`);
            video = albumRes?.data?.[0]?.attributes?.editorialVideo;
        }
        const pick = pickAppleRendition(video);
        if (pick) {
            return { kind: 'hls', source: 'apple', tall: pick.tall, url: pick.url };
        }
    }

    return null;
}

async function lookupCommunity({
    album,
    artist,
    title,
}: MotionCoverQuery): Promise<MotionLookupHit | null> {
    if (Date.now() - communityCache.at > 30 * 60_000) {
        try {
            const data = await fetchJson(COMMUNITY_URL, {}, 15_000);
            communityCache = {
                at: Date.now(),
                items: Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [],
            };
        } catch {
            communityCache.at = Date.now() - 25 * 60_000;
        }
    }

    const wantTitle = norm(cleanTitle(title, artist));
    const wantAlbum = norm(album);
    for (const item of communityCache.items) {
        const candidateTitle = norm(cleanTitle(item?.song));
        if (
            !candidateTitle ||
            !(
                candidateTitle === wantTitle ||
                candidateTitle.includes(wantTitle) ||
                wantTitle.includes(candidateTitle)
            )
        ) {
            continue;
        }
        if (!artistsMatch(artist, item?.artist) && !artistsMatch(item?.artist, artist)) continue;
        if (item?.album && wantAlbum && norm(item.album) !== wantAlbum) continue;
        if (typeof item?.url === 'string' && item.url) {
            return {
                kind: /\.m3u8(?:[?#]|$)/i.test(item.url) ? 'hls' : 'mp4',
                source: 'community',
                tall: false,
                url: item.url,
            };
        }
    }

    return null;
}

async function lookupM8tec({
    album,
    artist,
    title,
}: MotionCoverQuery): Promise<MotionLookupHit | null> {
    const leadArtist = firstArtist(artist) || String(artist || '').trim();
    const cleanedTitle = cleanTitle(title, artist);
    if (!leadArtist || !cleanedTitle) return null;

    const params = new URLSearchParams({
        artist: leadArtist,
        title: cleanedTitle,
    });
    if (album) params.set('album', album);

    let data: any;
    try {
        data = await fetchJson(`${M8TEC_URL}?${params.toString()}`, {}, 15_000);
    } catch (error: any) {
        if (error?.status === 404) return null;
        const wrapped = error instanceof Error ? error : new Error(String(error));
        (wrapped as Error & { transient?: boolean }).transient = true;
        throw wrapped;
    }

    const url = data?.url || data?.url_tall;
    if (typeof url !== 'string' || !url) return null;
    if (data?.artist && !artistsMatch(artist, data.artist) && !artistsMatch(data.artist, artist)) {
        return null;
    }
    if (album && data?.album && norm(data.album) !== norm(album)) return null;

    return {
        kind: /\.m3u8(?:[?#]|$)/i.test(url) ? 'hls' : 'mp4',
        source: 'm8tec',
        tall: !data?.url,
        url,
    };
}

async function lookupTidal({
    album,
    artist,
    title,
}: MotionCoverQuery): Promise<MotionLookupHit | null> {
    const cleanedTitle = cleanTitle(title, artist);
    const query = [album, firstArtist(artist) || artist, cleanedTitle].filter(Boolean).join(' ');
    if (!query) return null;

    const res = await fetchJson(
        `https://api.tidal.com/v1/search?query=${encodeURIComponent(query)}&limit=10&types=TRACKS&countryCode=US`,
        { 'X-Tidal-Token': TIDAL_TOKEN },
    ).catch(() => null);

    const wantTitle = norm(cleanedTitle);
    const wantAlbum = norm(album);
    for (const item of res?.tracks?.items || []) {
        if (norm(cleanTitle(item.title)) !== wantTitle) continue;
        const tidalArtists = (item.artists || []).map((a: any) => a?.name).filter(Boolean);
        if (!artistsMatch(artist, tidalArtists)) continue;
        if (wantAlbum && item.album?.title && norm(item.album.title) !== wantAlbum) continue;
        const uuid = item.album?.videoCover;
        if (typeof uuid !== 'string' || uuid.split('-').length !== 5) continue;
        return {
            kind: 'mp4',
            source: 'tidal',
            tall: false,
            url: `https://resources.tidal.com/videos/${uuid.split('-').join('/')}/1280x1280.mp4`,
        };
    }

    return null;
}

function motionCacheDir(): string {
    return path.join(app.getPath('userData'), 'motion-covers');
}

function norm(value?: null | string): string {
    return String(value || '')
        .normalize('NFD')
        .replace(DIACRITICS_RE, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function pickAppleRendition(video: any): null | { tall: boolean; url: string } {
    if (!video || typeof video !== 'object') return null;
    const order = [
        'motionDetailSquare',
        'motionSquareVideo1x1',
        'motionDetailRaw',
        'motionDetailTall',
        'motionTallVideo3x4',
    ];
    for (const key of order) {
        const variant = video[key];
        const url = variant && (variant.video || variant.videoUrl || variant.hlsUrl || variant.url);
        if (typeof url === 'string' && url) {
            return { tall: /Tall|3x4/.test(key), url };
        }
    }
    return null;
}

function resolveFfmpegBinary(): null | string {
    if (resolvedFfmpegPath !== undefined) return resolvedFfmpegPath;
    const candidates =
        process.platform === 'win32'
            ? ['ffmpeg.exe']
            : ['/usr/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg', 'ffmpeg'];
    for (const candidate of candidates) {
        if (path.isAbsolute(candidate)) {
            if (fs.existsSync(candidate)) {
                resolvedFfmpegPath = candidate;
                return candidate;
            }
        } else {
            resolvedFfmpegPath = candidate;
            return candidate;
        }
    }
    resolvedFfmpegPath = null;
    return null;
}

function runFfmpeg(binary: string, args: string[], timeoutMs = 120_000): Promise<void> {
    return new Promise((resolve, reject) => {
        let proc;
        try {
            proc = spawn(binary, args, { windowsHide: true });
        } catch (error) {
            reject(error);
            return;
        }
        let stderr = '';
        const timer = setTimeout(() => {
            try {
                proc.kill('SIGKILL');
            } catch {
                // Ignore kill errors
            }
        }, timeoutMs);
        proc.stderr.on('data', (chunk) => {
            stderr = (stderr + String(chunk)).slice(-1000);
        });
        proc.on('error', (error) => {
            clearTimeout(timer);
            reject(error);
        });
        proc.on('close', (code) => {
            clearTimeout(timer);
            if (code === 0) {
                resolve();
            } else {
                reject(new Error(stderr.trim().split('\n').pop() || `ffmpeg exited ${code}`));
            }
        });
    });
}

async function saveCacheIndex(map: Map<string, CacheIndexEntry>): Promise<void> {
    while (map.size > MAX_INDEX_ENTRIES) {
        const oldestKey = map.keys().next().value;
        if (!oldestKey) break;
        map.delete(oldestKey);
    }
    try {
        await fsp.mkdir(motionCacheDir(), { recursive: true });
        await fsp.writeFile(indexFilePath(), JSON.stringify(Object.fromEntries(map)), 'utf8');
    } catch (error) {
        log.debug('Failed to persist motion cover index', {
            error: error instanceof Error ? error.message : String(error),
        });
    }
}

function splitArtists(artist?: null | string): string[] {
    return String(artist || '')
        .split(ARTIST_SPLIT_RE)
        .map(norm)
        .filter(Boolean);
}

async function trimMotionCache(keepFile: string): Promise<void> {
    try {
        const dir = motionCacheDir();
        const entries = await fsp.readdir(dir, { withFileTypes: true });
        const stats: { filePath: string; mtimeMs: number; size: number }[] = [];
        let totalBytes = 0;

        for (const entry of entries) {
            if (!entry.isFile() || !SAFE_FILENAME_RE.test(entry.name)) continue;
            const filePath = path.join(dir, entry.name);
            const stat = await fsp.stat(filePath).catch(() => null);
            if (!stat) continue;
            totalBytes += stat.size;
            stats.push({ filePath, mtimeMs: stat.mtimeMs, size: stat.size });
        }

        if (totalBytes <= MAX_CACHE_BYTES) return;
        stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
        for (const item of stats) {
            if (totalBytes <= MAX_CACHE_BYTES) break;
            if (item.filePath === keepFile) continue;
            await fsp.unlink(item.filePath).catch(() => {});
            totalBytes -= item.size;
        }
    } catch {
        // Cache trimming is best-effort
    }
}

const PROVIDERS = [lookupApple, lookupTidal, lookupCommunity, lookupM8tec] as const;

export function getMotionCoverFilePath(filename: string): null | string {
    if (!SAFE_FILENAME_RE.test(filename)) return null;
    const candidate = path.join(motionCacheDir(), filename);
    return fs.existsSync(candidate) ? candidate : null;
}

async function resolveMotionCover(rawQuery: MotionCoverQuery): Promise<MotionCoverResult | null> {
    if (!rawQuery?.title || !rawQuery?.artist) return null;
    const query: MotionCoverQuery = {
        album: NO_ALBUM_RE.test(rawQuery.album || '') ? '' : rawQuery.album || '',
        artist: rawQuery.artist,
        title: rawQuery.title,
    };

    const cacheKey = `${norm(cleanTitle(query.title, query.artist))}|${norm(firstArtist(query.artist) || query.artist)}|${norm(query.album)}`;
    const inflight = inFlightLookups.get(cacheKey);
    if (inflight) return inflight;

    const job = (async (): Promise<MotionCoverResult | null> => {
        const index = loadCacheIndex();
        const cached = index.get(cacheKey);
        let hit: MotionLookupHit | null | undefined;

        if (cached) {
            const ttl = cached.found ? HIT_TTL_MS : MISS_TTL_MS;
            if (Date.now() - cached.at < ttl) {
                hit = cached.found;
            }
        }

        if (hit === undefined) {
            hit = null;
            let transientFailure = false;
            for (const provider of PROVIDERS) {
                try {
                    hit = await provider(query);
                } catch (error: any) {
                    hit = null;
                    if (error?.transient) transientFailure = true;
                }
                if (hit) break;
            }
            if (hit || !transientFailure) {
                index.delete(cacheKey);
                index.set(cacheKey, { at: Date.now(), found: hit });
                void saveCacheIndex(index);
            }
        }

        if (!hit) return null;
        const filename = await ensureCachedClip(hit);
        if (!filename) return null;

        return {
            source: hit.source,
            tall: hit.tall,
            url: `feishin-media://motion-cover/${filename}`,
        };
    })().finally(() => {
        inFlightLookups.delete(cacheKey);
    });

    inFlightLookups.set(cacheKey, job);
    return job;
}

ipcMain.handle('artwork-motion-cover', async (_event, query: MotionCoverQuery) => {
    try {
        return await resolveMotionCover(query);
    } catch (error) {
        log.warn('Motion cover lookup failed', {
            error: error instanceof Error ? error.message : String(error),
        });
        return null;
    }
});
