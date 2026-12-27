import { app, ipcMain } from 'electron';
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

import { cache } from '../../../backend/services/cache/cache.service';
import { innertubeService } from '../../../backend/services/innertube/innertube.service';
import { parseAlbumPage } from '../../../backend/services/innertube/parsers/browse.parser';

import log from '/@/main/logger';

export type MotionCoverQuality = 'high' | 'low' | 'medium';

export interface MotionCoverQuery {
    album?: null | string;
    albumId?: null | string;
    artist?: null | string;
    quality?: MotionCoverQuality;
    title?: null | string;
}

export interface MotionCoverResult {
    source: string;
    tall: boolean;
    url: string;
}

export interface MotionLookupHit {
    kind: 'hls' | 'mp4';
    source: string;
    tall: boolean;
    url: string;
}

interface CacheIndexEntry {
    at: number;
    found: MotionLookupHit | null;
    v?: number;
}

const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36';
const TIDAL_TOKEN = 'vNVdglQOjFJJGG2U';
const COMMUNITY_URL = 'https://vivimusicanvas.mkmdevilmi.workers.dev/canvas.json';
const M8TEC_URL = 'https://artwork.m8tec.top/api/v1/artwork/search';

const HIT_TTL_MS = 30 * 24 * 3600 * 1000;
const MISS_TTL_MS = 3 * 24 * 3600 * 1000;
const CACHE_VERSION = 5;
const DEFAULT_MAX_CACHE_MB = 250;
const MIN_CACHE_MB = 25;
const MAX_CACHE_MB = 2048;
const MAX_INDEX_ENTRIES = 2000;
let configuredMaxCacheMb = DEFAULT_MAX_CACHE_MB;

const SAFE_FILENAME_RE = /^[a-f0-9]{20}\.mp4$/;
const DIACRITICS_RE = /[\u0300-\u036f]/g;
const NOISE_SUFFIX_RE =
    /\s*[([][^)\]]*(?:official|lyric|audio|video|visuali[sz]er|hd|4k|mv)[^)\]]*[)\]]|\s*\|.*$/gi;
const ARTIST_SPLIT_RE = /\s*(?:,|&|×|\bx\b|\bfeat\.?|\bft\.?|\bfeaturing\b|\bwith\b|;|\/)\s*/i;
const COMPILATION_RE =
    /playlist|set list|essentials|dj mix|mixed|apple music|today's hits|session/i;
const EDITION_RE = /deluxe|expanded|remaster|remix|version|edit|mix|bonus/i;
const NO_ALBUM_RE = /^\s*(?:unknown album|unknown|untitled)?\s*$/i;
const SINGLE_ALBUM_RE =
    /^(?:single|singles)$|(?:\(\s*single(?:\s+version)?\s*\)|\[\s*single(?:\s+version)?\s*\]|-\s*single(?:\s*[([][^)\]]*[)\]])?\s*$)/i;

function albumsMatch(wanted?: null | string, got?: null | string): boolean {
    const want = norm(wanted);
    if (!want) return true;
    const have = norm(got);
    if (!have) return false;
    if (want === have) return true;
    const wantBase = stripAlbumEdition(wanted);
    const haveBase = stripAlbumEdition(got);
    return Boolean(wantBase) && wantBase === haveBase;
}

function isSingleAlbumName(album?: null | string): boolean {
    const trimmed = String(album || '').trim();
    return Boolean(trimmed) && SINGLE_ALBUM_RE.test(trimmed);
}

function stripAlbumEdition(value?: null | string): string {
    return norm(
        String(value || '')
            .replace(/\s*[([][^)\]]*[)\]]/g, '')
            .replace(/\s*[:–—-].*$/, ''),
    );
}

function stripSingleSuffix(value?: null | string): string {
    return String(value || '')
        .replace(/\s*-\s*single(?:\s*[([][^)\]]*[)\]])?\s*$/i, '')
        .replace(/\s*(?:\(\s*single(?:\s+version)?\s*\)|\[\s*single(?:\s+version)?\s*\])/gi, '')
        .replace(/\s*\((?:feat\.?|ft\.?|featuring)\s+[^)]+\)/gi, '')
        .trim();
}

const SINGLE_RELEASE_TTL_SEC = 86_400;

type AlbumReleaseStatus = 'album' | 'single' | 'unknown';

export async function getAlbumReleaseStatusById(
    albumId?: null | string,
): Promise<AlbumReleaseStatus> {
    const id = albumId?.trim() || '';
    if (!id) return 'unknown';
    if (id.startsWith('album_')) return 'single';
    if (!id.startsWith('MPREb_')) return 'unknown';

    const flagKey = `motion-release:${id}`;
    const cachedFlag = cache.get<AlbumReleaseStatus>(flagKey);
    if (cachedFlag === 'album' || cachedFlag === 'single') {
        return cachedFlag;
    }

    const cachedAlbum = cache.get<{
        album?: { releaseType?: null | string; songCount?: null | number };
        songs?: unknown[];
    }>(`album:${id}`);
    if (cachedAlbum && (cachedAlbum.album?.releaseType || (cachedAlbum.songs?.length ?? 0) > 0)) {
        const result = classifyAlbumRelease(cachedAlbum);
        if (result !== 'unknown') {
            cache.set(flagKey, result, SINGLE_RELEASE_TTL_SEC);
        }
        return result;
    }

    const cachedMeta = cache.get<{
        releaseType?: null | string;
        songs?: unknown[];
    }>(`album-summary-meta:${id}`);
    if (cachedMeta && (cachedMeta.releaseType || (cachedMeta.songs?.length ?? 0) > 0)) {
        const result = classifyAlbumRelease(cachedMeta);
        if (result !== 'unknown') {
            cache.set(flagKey, result, SINGLE_RELEASE_TTL_SEC);
        }
        return result;
    }

    try {
        const raw = await innertubeService.browse(id);
        const parsed = parseAlbumPage(raw, id);
        if (parsed.album.releaseType || parsed.songs.length > 0) {
            const result = classifyAlbumRelease(parsed);
            if (result !== 'unknown') {
                cache.set(flagKey, result, SINGLE_RELEASE_TTL_SEC);
            }
            return result;
        }
    } catch {
        // Fall through to self-verifying album-only providers if YouTube browse is unreachable
    }

    return 'unknown';
}

export async function isSingleReleaseByAlbumId(albumId?: null | string): Promise<boolean> {
    return (await getAlbumReleaseStatusById(albumId)) === 'single';
}

function classifyAlbumRelease(data: {
    album?: { releaseType?: null | string; songCount?: null | number };
    releaseType?: null | string;
    songCount?: null | number;
    songs?: unknown[];
}): AlbumReleaseStatus {
    const releaseType = (data.album?.releaseType ?? data.releaseType)?.toLowerCase();
    if (releaseType === 'single') return 'single';
    const count = data.album?.songCount ?? data.songCount ?? data.songs?.length;
    if (count === 1) return 'single';
    if (releaseType === 'album' || releaseType === 'ep') return 'album';
    if (typeof count === 'number' && count > 1) return 'album';
    return 'unknown';
}

const badAppleTokens = new Set<string>();
const inFlightLookups = new Map<string, Promise<MotionCoverResult | null>>();
const inFlightDownloads = new Map<string, Promise<null | string>>();

let appleToken: null | { exp: number; jwt: string } = null;
let appleTokenFailedAt = 0;
let communityCache: { at: number; items: any[] } = { at: 0, items: [] };
let cacheIndex: Map<string, CacheIndexEntry> | null = null;
let resolvedFfmpegPath: null | string | undefined;

export interface Fmp4Chunk {
    length?: number;
    offset?: number;
    url: string;
}

export async function chooseHlsVariant(masterUrl: string, target = 768): Promise<string> {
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

    // Prefer H.264 before HEVC at any resolution: Windows Electron lacks HEVC decoding by default.
    const eligible = variants.filter((v) => Math.min(v.width, v.height) >= target);
    const h264Eligible = eligible.filter((v) => v.codec === 'h264').sort((a, b) => a.area - b.area);
    if (h264Eligible.length) return h264Eligible[0].uri;

    const fallbackH264 = variants.filter((v) => v.codec === 'h264').sort((a, b) => b.area - a.area);
    if (fallbackH264.length) return fallbackH264[0].uri;

    const hevcEligible = eligible.filter((v) => v.codec === 'hevc').sort((a, b) => a.area - b.area);
    if (hevcEligible.length) return hevcEligible[0].uri;

    variants.sort((a, b) => b.area - a.area);
    return variants[0].uri;
}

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

const MIN_CLIP_BYTES = 1024;
const ISO_BMFF_BOXES = new Set(['free', 'ftyp', 'moof', 'moov', 'skip', 'styp', 'wide']);

export async function clearMotionCoverCache(): Promise<{ freedBytes: number }> {
    let freedBytes = 0;
    try {
        const dir = motionCacheDir();
        const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            // Remove completed clips and index JSON; skip active partial downloads
            if (entry.name.endsWith('.part.mp4')) continue;
            const filePath = path.join(dir, entry.name);
            const stat = await fsp.stat(filePath).catch(() => null);
            await fsp.unlink(filePath).catch(() => {});
            if (stat) freedBytes += stat.size;
        }
    } catch {
        // Ignore directory errors
    }
    cacheIndex = new Map();
    return { freedBytes };
}

export function coalesceFmp4Chunks(chunks: readonly Fmp4Chunk[]): Fmp4Chunk[] {
    const merged: Fmp4Chunk[] = [];
    for (const chunk of chunks) {
        const prev = merged[merged.length - 1];
        if (
            prev &&
            prev.url === chunk.url &&
            prev.offset !== undefined &&
            prev.length !== undefined &&
            chunk.offset !== undefined &&
            chunk.length !== undefined &&
            prev.offset + prev.length === chunk.offset
        ) {
            prev.length += chunk.length;
        } else {
            merged.push({ ...chunk });
        }
    }
    return merged;
}

export async function downloadFmp4HlsVariant(
    variantUrl: string,
    dest: string,
    timeoutMs = 60_000,
): Promise<'downloaded' | 'not_fmp4'> {
    const playlistText = await fetchText(variantUrl);
    const rawChunks = parseFmp4HlsPlaylist(playlistText, variantUrl);
    if (!rawChunks) return 'not_fmp4';

    const chunks = coalesceFmp4Chunks(rawChunks);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const buffers: Buffer[] = new Array(chunks.length);
        let nextIdx = 0;
        const workers = Math.min(4, chunks.length);
        await Promise.all(
            Array.from({ length: workers }, async () => {
                while (nextIdx < chunks.length) {
                    const idx = nextIdx++;
                    buffers[idx] = await fetchFmp4Chunk(chunks[idx], controller.signal);
                }
            }),
        );

        const merged = Buffer.concat(buffers);
        if (!hasIsoBmffHeader(merged)) {
            return 'not_fmp4';
        }
        await fsp.writeFile(dest, merged);
        return 'downloaded';
    } finally {
        clearTimeout(timer);
    }
}

export function getMotionCoverCacheLimitMb(): number {
    return configuredMaxCacheMb;
}

export function parseFmp4HlsPlaylist(text: string, playlistUrl: string): Fmp4Chunk[] | null {
    const lines = text.split(/\r?\n/).map((line) => line.trim());
    if (lines.some((line) => line.startsWith('#EXT-X-STREAM-INF:'))) {
        return null;
    }

    const chunks: Fmp4Chunk[] = [];
    let sawMap = false;
    let lastMapKey = '';
    let pendingByteRange: null | { length: number; offset?: number } = null;
    const lastEndByUrl = new Map<string, number>();

    for (const line of lines) {
        if (!line) continue;

        if (line.startsWith('#EXT-X-KEY:')) {
            const method = (line.match(/METHOD=([^,\s]+)/i) || [])[1]?.toUpperCase();
            if (method !== 'NONE') {
                return null;
            }
            continue;
        }

        if (line.startsWith('#EXT-X-MAP:')) {
            const uriMatch = line.match(/URI="([^"]+)"/);
            if (!uriMatch) return null;
            const byteRangeMatch = line.match(/BYTERANGE="(\d+)(?:@(\d+))?"/);
            const mapUrl = new URL(uriMatch[1], playlistUrl).href;
            const length = byteRangeMatch ? Number(byteRangeMatch[1]) : undefined;
            const offset = byteRangeMatch ? Number(byteRangeMatch[2] ?? 0) : undefined;
            if (length !== undefined && length <= 0) return null;
            const mapKey = `${mapUrl}|${offset ?? ''}|${length ?? ''}`;
            if (mapKey !== lastMapKey) {
                chunks.push(
                    length !== undefined ? { length, offset, url: mapUrl } : { url: mapUrl },
                );
                lastMapKey = mapKey;
            }
            sawMap = true;
            continue;
        }

        if (line.startsWith('#EXT-X-BYTERANGE:')) {
            const rangeMatch = line.match(/^#EXT-X-BYTERANGE:(\d+)(?:@(\d+))?$/);
            if (!rangeMatch) return null;
            const length = Number(rangeMatch[1]);
            const offset = rangeMatch[2] !== undefined ? Number(rangeMatch[2]) : undefined;
            if (length <= 0) return null;
            pendingByteRange = { length, offset };
            continue;
        }

        if (line.startsWith('#')) continue;

        const segUrl = new URL(line, playlistUrl).href;
        if (!sawMap && !/\.(?:mp4|m4s|cmfv)(?:[?#]|$)/i.test(segUrl)) {
            return null;
        }

        if (pendingByteRange) {
            const offset = pendingByteRange.offset ?? lastEndByUrl.get(segUrl);
            if (offset === undefined) return null;
            chunks.push({ length: pendingByteRange.length, offset, url: segUrl });
            lastEndByUrl.set(segUrl, offset + pendingByteRange.length);
            pendingByteRange = null;
        } else {
            chunks.push({ url: segUrl });
        }
    }

    return chunks.length > 0 ? chunks : null;
}

export function resolveFfmpegBinary(): null | string {
    if (resolvedFfmpegPath !== undefined) return resolvedFfmpegPath;

    const isWin = process.platform === 'win32';
    const exeName = isWin ? 'ffmpeg.exe' : 'ffmpeg';
    const candidates: string[] = [];

    if (process.resourcesPath) {
        candidates.push(
            path.join(process.resourcesPath, exeName),
            path.join(process.resourcesPath, 'bin', exeName),
        );
    }

    if (isWin) {
        if (process.env.LOCALAPPDATA) {
            candidates.push(
                path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WinGet', 'Links', exeName),
            );
        }
        if (process.env.ProgramFiles) {
            candidates.push(path.join(process.env.ProgramFiles, 'ffmpeg', 'bin', exeName));
        }
        if (process.env.ChocolateyInstall) {
            candidates.push(path.join(process.env.ChocolateyInstall, 'bin', exeName));
        }
        candidates.push('C:\\ffmpeg\\bin\\ffmpeg.exe');
    } else {
        candidates.push('/usr/bin/ffmpeg', '/opt/homebrew/bin/ffmpeg', '/usr/local/bin/ffmpeg');
    }

    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
        const trimmed = dir.trim();
        if (trimmed) {
            candidates.push(path.join(trimmed, exeName));
        }
    }

    for (const candidate of candidates) {
        if (isExecutableFile(candidate)) {
            resolvedFfmpegPath = candidate;
            return candidate;
        }
    }

    resolvedFfmpegPath = null;
    return null;
}

export async function setMotionCoverCacheLimitMb(limitMb: number): Promise<number> {
    const cleanMb = Math.min(MAX_CACHE_MB, Math.max(MIN_CACHE_MB, Math.round(limitMb)));
    configuredMaxCacheMb = cleanMb;
    await trimMotionCache('');
    return cleanMb;
}

function buildCommunityStats(items: any[]): {
    groupSongs: Map<string, Set<string>>;
    urlPrimaryAlbum: Map<string, { album: string; count: number }>;
} {
    const groupSongs = new Map<string, Set<string>>();
    for (const item of items) {
        if (typeof item?.url !== 'string' || !item.url || !item?.album || !item?.song) continue;
        const key = `${norm(item.album)}||${item.url}`;
        let songs = groupSongs.get(key);
        if (!songs) {
            songs = new Set<string>();
            groupSongs.set(key, songs);
        }
        songs.add(norm(cleanTitle(item.song)));
    }
    const urlPrimaryAlbum = new Map<string, { album: string; count: number }>();
    for (const [key, songs] of groupSongs) {
        const sep = key.indexOf('||');
        const alb = key.slice(0, sep);
        const url = key.slice(sep + 2);
        const prev = urlPrimaryAlbum.get(url);
        if (!prev || songs.size > prev.count) {
            urlPrimaryAlbum.set(url, { album: alb, count: songs.size });
        }
    }
    return { groupSongs, urlPrimaryAlbum };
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
        if (!hasIsoBmffHeader(buffer)) {
            throw new Error('invalid or empty clip');
        }
        await fsp.writeFile(dest, buffer);
    } finally {
        clearTimeout(timer);
    }
}

const QUALITY_TARGET_PX: Record<MotionCoverQuality, number> = {
    high: 1080,
    low: 486,
    medium: 768,
};

async function ensureCachedClip(
    hit: MotionLookupHit,
    quality: MotionCoverQuality = 'medium',
): Promise<null | string> {
    const dir = motionCacheDir();
    await fsp.mkdir(dir, { recursive: true });
    // Key HLS clips by URL + quality so switching tiers fetches the chosen resolution cleanly.
    const cacheIdentity = hit.kind === 'hls' ? `${hit.url}|${quality}` : hit.url;
    const hash = crypto.createHash('sha1').update(cacheIdentity).digest('hex').slice(0, 20);
    const filename = `${hash}.mp4`;
    const dest = path.join(dir, filename);

    const existingStat = await fsp.stat(dest).catch(() => null);
    if (existingStat && existingStat.isFile()) {
        if (existingStat.size >= MIN_CLIP_BYTES) {
            const now = new Date();
            await fsp.utimes(dest, now, now).catch(() => {});
            return filename;
        }
        await fsp.unlink(dest).catch(() => {});
    }

    const existingJob = inFlightDownloads.get(filename);
    if (existingJob) return existingJob;

    const job = (async () => {
        const temp = `${dest}.${process.pid}.part.mp4`;
        try {
            if (hit.kind === 'hls') {
                const variantUrl = await chooseHlsVariant(hit.url, QUALITY_TARGET_PX[quality]);
                const status = await downloadFmp4HlsVariant(variantUrl, temp);
                if (status === 'not_fmp4') {
                    const ffmpeg = resolveFfmpegBinary();
                    if (!ffmpeg) {
                        log.warn('Cannot remux non-fMP4 HLS motion cover: ffmpeg not found', {
                            source: hit.source,
                        });
                        return null;
                    }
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
                }
            } else {
                await downloadFile(hit.url, temp);
            }
            const writtenStat = await fsp.stat(temp).catch(() => null);
            if (!writtenStat || writtenStat.size < MIN_CLIP_BYTES) {
                throw new Error('empty clip output');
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

async function fetchFmp4Chunk(chunk: Fmp4Chunk, signal: AbortSignal): Promise<Buffer> {
    const hasRange = chunk.offset !== undefined && chunk.length !== undefined;
    const headers: Record<string, string> = { 'User-Agent': USER_AGENT };
    if (hasRange) {
        const end = chunk.offset! + chunk.length! - 1;
        headers.Range = `bytes=${chunk.offset}-${end}`;
    }

    const response = await fetch(chunk.url, { headers, signal });
    if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
    }

    const body = Buffer.from(await response.arrayBuffer());
    if (!hasRange) return body;

    const wantedOffset = chunk.offset!;
    const wantedLength = chunk.length!;
    if (response.status === 200) {
        if (body.length < wantedOffset + wantedLength) {
            throw new Error('Truncated HTTP 200 body for byte-range chunk');
        }
        return body.subarray(wantedOffset, wantedOffset + wantedLength);
    }

    const contentRange = response.headers.get('content-range');
    const rangeMatch = contentRange?.match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
    if (rangeMatch) {
        const start = Number(rangeMatch[1]);
        if (start < wantedOffset) {
            const sliceStart = wantedOffset - start;
            if (body.length < sliceStart + wantedLength) {
                throw new Error('Truncated HTTP 206 Content-Range response');
            }
            return body.subarray(sliceStart, sliceStart + wantedLength);
        }
        if (start > wantedOffset) {
            throw new Error('Unexpected Content-Range start offset');
        }
    }

    if (body.length < wantedLength) {
        throw new Error('Truncated HTTP 206 chunk response');
    }
    return body.subarray(0, wantedLength);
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

function hasIsoBmffHeader(buf: Buffer): boolean {
    if (buf.length < MIN_CLIP_BYTES) return false;
    const boxSize = buf.readUInt32BE(0);
    const boxType = buf.subarray(4, 8).toString('ascii');
    if (!ISO_BMFF_BOXES.has(boxType)) return false;
    return boxSize === 1 || (boxSize >= 8 && boxSize <= buf.length);
}

function indexFilePath(): string {
    return path.join(motionCacheDir(), 'index.json');
}

function isExecutableFile(candidate: string): boolean {
    try {
        return fs.statSync(candidate).isFile();
    } catch {
        return false;
    }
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

async function loadCommunityItems(): Promise<any[]> {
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
    return communityCache.items;
}

async function lookupApple({ album, artist }: MotionCoverQuery): Promise<MotionLookupHit | null> {
    const wantAlbum = norm(album);
    const term = [firstArtist(artist) || artist, album].filter(Boolean).join(' ');
    if (!term || !wantAlbum) return null;

    const base = 'https://amp-api.music.apple.com/v1/catalog/us';
    // Search albums directly so single releases and song-level editorial videos never enter album art.
    const res = await appleGet(
        `${base}/search?term=${encodeURIComponent(term)}&types=albums&limit=10&extend=editorialVideo`,
    );
    const albums: any[] = res?.results?.albums?.data || [];
    const matches: { pick: { tall: boolean; url: string }; score: number }[] = [];

    for (const entry of albums) {
        const attrs = entry?.attributes || {};
        if (
            !attrs.name ||
            COMPILATION_RE.test(attrs.name) ||
            attrs.isSingle === true ||
            typeof attrs.trackCount !== 'number' ||
            attrs.trackCount <= 1 ||
            isSingleAlbumName(attrs.name)
        ) {
            continue;
        }
        if (!artistsMatch(artist, attrs.artistName)) continue;
        if (!albumsMatch(album, attrs.name)) continue;

        const pick = pickAppleRendition(attrs.editorialVideo);
        if (!pick) continue;

        const gotAlbum = norm(attrs.name);
        let score = gotAlbum === wantAlbum ? 30 : 20;
        if (EDITION_RE.test(attrs.name)) {
            score += EDITION_RE.test(album || '') ? 5 : -3;
        }
        matches.push({ pick, score });
    }

    matches.sort((a, b) => b.score - a.score);
    const best = matches[0]?.pick;
    if (!best) return null;
    return { kind: 'hls', source: 'apple', tall: best.tall, url: best.url };
}

async function lookupAppleSingle({
    album,
    artist,
    title,
}: MotionCoverQuery): Promise<MotionLookupHit | null> {
    const cleanedTitle = cleanTitle(title, artist);
    const wantSingle = norm(stripSingleSuffix(album || cleanedTitle));
    const term = [firstArtist(artist) || artist, stripSingleSuffix(album || cleanedTitle), 'Single']
        .filter(Boolean)
        .join(' ');
    if (!term || !wantSingle) return null;

    const base = 'https://amp-api.music.apple.com/v1/catalog/us';
    // Singles lane accepts ONLY verified single releases so album covers never leak onto singles.
    const res = await appleGet(
        `${base}/search?term=${encodeURIComponent(term)}&types=albums&limit=10&extend=editorialVideo`,
    );
    const entries: any[] = res?.results?.albums?.data || [];

    for (const entry of entries) {
        const attrs = entry?.attributes || {};
        if (!attrs.name || COMPILATION_RE.test(attrs.name)) continue;
        const isSingleRelease =
            attrs.isSingle === true || attrs.trackCount === 1 || isSingleAlbumName(attrs.name);
        if (!isSingleRelease) continue;
        if (!artistsMatch(artist, attrs.artistName)) continue;
        if (norm(stripSingleSuffix(attrs.name)) !== wantSingle) continue;

        const pick = pickAppleRendition(attrs.editorialVideo);
        if (pick) {
            return { kind: 'hls', source: 'apple', tall: pick.tall, url: pick.url };
        }
    }

    return null;
}

async function lookupCommunityAlbum({
    album,
    artist,
}: MotionCoverQuery): Promise<MotionLookupHit | null> {
    const wantAlbum = norm(album);
    if (!wantAlbum) return null;
    const items = await loadCommunityItems();
    const { groupSongs, urlPrimaryAlbum } = buildCommunityStats(items);

    for (const item of items) {
        if (typeof item?.url !== 'string' || !item.url || !item?.album) continue;
        if (isSingleAlbumName(item.album)) continue;
        if (!artistsMatch(artist, item.artist) && !artistsMatch(item.artist, artist)) continue;
        if (!albumsMatch(album, item.album)) continue;

        const normAlbum = norm(item.album);
        const count = groupSongs.get(`${normAlbum}||${item.url}`)?.size ?? 0;
        const primary = urlPrimaryAlbum.get(item.url);
        // Require >= 3 distinct tracks sharing the same album+URL so single canvases never leak into albums.
        if (count < 3 || primary?.album !== normAlbum) continue;

        return {
            kind: /\.m3u8(?:[?#]|$)/i.test(item.url) ? 'hls' : 'mp4',
            source: 'community',
            tall: false,
            url: item.url,
        };
    }
    return null;
}

async function lookupCommunitySingle({
    album,
    artist,
    title,
}: MotionCoverQuery): Promise<MotionLookupHit | null> {
    const cleanedTitle = cleanTitle(title, artist);
    const wantTitle = norm(cleanedTitle);
    const wantSingle = norm(stripSingleSuffix(album || cleanedTitle));
    if (!wantTitle || !wantSingle) return null;
    const items = await loadCommunityItems();
    const { groupSongs } = buildCommunityStats(items);

    for (const item of items) {
        if (typeof item?.url !== 'string' || !item.url || !item?.album || !item?.song) continue;
        const candidateTitle = norm(cleanTitle(item.song));
        if (candidateTitle !== wantTitle) continue;
        if (!artistsMatch(artist, item.artist) && !artistsMatch(item.artist, artist)) continue;

        const count = groupSongs.get(`${norm(item.album)}||${item.url}`)?.size ?? 0;
        if (count !== 1) continue;

        const itemSingleName = norm(stripSingleSuffix(item.album));
        if (itemSingleName !== wantSingle && candidateTitle !== wantSingle) continue;

        return {
            kind: /\.m3u8(?:[?#]|$)/i.test(item.url) ? 'hls' : 'mp4',
            source: 'community',
            tall: false,
            url: item.url,
        };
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
    if (isSingleAlbumName(data?.album) || String(data?.type || '').toLowerCase() === 'single') {
        return null;
    }
    if (album && !albumsMatch(album, data?.album)) return null;

    return {
        kind: /\.m3u8(?:[?#]|$)/i.test(url) ? 'hls' : 'mp4',
        source: 'm8tec',
        tall: !data?.url,
        url,
    };
}

async function lookupM8tecSingle({
    album,
    artist,
    title,
}: MotionCoverQuery): Promise<MotionLookupHit | null> {
    const leadArtist = firstArtist(artist) || String(artist || '').trim();
    const cleanedTitle = cleanTitle(title, artist);
    const wantSingle = norm(stripSingleSuffix(album || cleanedTitle));
    if (!leadArtist || !cleanedTitle || !wantSingle) return null;

    const queryAlbum = album && isSingleAlbumName(album) ? album : `${cleanedTitle} - Single`;
    const params = new URLSearchParams({
        album: queryAlbum,
        artist: leadArtist,
        title: cleanedTitle,
    });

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
    const isSingleResult =
        isSingleAlbumName(data?.album) || String(data?.type || '').toLowerCase() === 'single';
    if (!isSingleResult) return null;
    if (norm(stripSingleSuffix(data?.album)) !== wantSingle) return null;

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
        const albumType = String(item.album?.type || '').toUpperCase();
        if (
            isSingleAlbumName(item.album?.title) ||
            (albumType !== 'ALBUM' && albumType !== 'EP') ||
            typeof item.album?.numberOfTracks !== 'number' ||
            item.album.numberOfTracks <= 1
        ) {
            continue;
        }
        if (wantAlbum && !albumsMatch(album, item.album?.title)) continue;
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

async function lookupTidalSingle({
    album,
    artist,
    title,
}: MotionCoverQuery): Promise<MotionLookupHit | null> {
    const cleanedTitle = cleanTitle(title, artist);
    const wantTitle = norm(cleanedTitle);
    const wantSingle = norm(stripSingleSuffix(album || cleanedTitle));
    const query = [firstArtist(artist) || artist, cleanedTitle].filter(Boolean).join(' ');
    if (!query || !wantTitle || !wantSingle) return null;

    const res = await fetchJson(
        `https://api.tidal.com/v1/search?query=${encodeURIComponent(query)}&limit=10&types=TRACKS&countryCode=US`,
        { 'X-Tidal-Token': TIDAL_TOKEN },
    ).catch(() => null);

    for (const item of res?.tracks?.items || []) {
        if (norm(cleanTitle(item.title)) !== wantTitle) continue;
        const tidalArtists = (item.artists || []).map((a: any) => a?.name).filter(Boolean);
        if (!artistsMatch(artist, tidalArtists)) continue;
        const albumType = String(item.album?.type || '').toUpperCase();
        const isSingleRelease =
            isSingleAlbumName(item.album?.title) ||
            albumType === 'SINGLE' ||
            item.album?.numberOfTracks === 1;
        if (!isSingleRelease) continue;
        if (norm(stripSingleSuffix(item.album?.title)) !== wantSingle) continue;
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

function normalizeMotionQuality(raw?: null | string): MotionCoverQuality {
    return raw === 'low' || raw === 'high' ? raw : 'medium';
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

        const maxCacheBytes = configuredMaxCacheMb * 1024 * 1024;
        if (totalBytes <= maxCacheBytes) return;
        stats.sort((a, b) => a.mtimeMs - b.mtimeMs);
        for (const item of stats) {
            if (totalBytes <= maxCacheBytes) break;
            if (item.filePath === keepFile) continue;
            await fsp.unlink(item.filePath).catch(() => {});
            totalBytes -= item.size;
        }
    } catch {
        // Cache trimming is best-effort
    }
}

const ALBUM_PROVIDERS = [lookupApple, lookupTidal, lookupM8tec, lookupCommunityAlbum] as const;
const SINGLE_PROVIDERS = [
    lookupAppleSingle,
    lookupTidalSingle,
    lookupM8tecSingle,
    lookupCommunitySingle,
] as const;

export type MotionCoverProvider = (query: MotionCoverQuery) => Promise<MotionLookupHit | null>;

export function getMotionCoverFilePath(filename: string): null | string {
    if (!SAFE_FILENAME_RE.test(filename)) return null;
    const candidate = path.join(motionCacheDir(), filename);
    return fs.existsSync(candidate) ? candidate : null;
}

export function resetMotionCoverStateForTests(): void {
    cacheIndex = null;
    communityCache = { at: 0, items: [] };
    inFlightDownloads.clear();
    inFlightLookups.clear();
    resolvedFfmpegPath = undefined;
}

export async function resolveMotionCover(
    rawQuery: MotionCoverQuery,
    providers?: readonly MotionCoverProvider[],
): Promise<MotionCoverResult | null> {
    if (!rawQuery?.title || !rawQuery?.artist) return null;
    const rawAlbum = NO_ALBUM_RE.test(rawQuery.album || '') ? '' : (rawQuery.album || '').trim();
    const albumId = rawQuery.albumId?.trim() || '';
    const quality = normalizeMotionQuality(rawQuery.quality);

    const query: MotionCoverQuery = {
        album: rawAlbum,
        albumId: albumId || undefined,
        artist: rawQuery.artist,
        quality,
        title: rawQuery.title,
    };

    const byIdStatus = await getAlbumReleaseStatusById(albumId);
    const scope: AlbumReleaseStatus =
        !rawAlbum || isSingleAlbumName(rawAlbum) || albumId.startsWith('album_')
            ? 'single'
            : byIdStatus;

    // Strictly isolate single and album cache keys so neither release type can overwrite the other.
    const cacheKey =
        scope === 'single'
            ? albumId.startsWith('MPREb_')
                ? `single:${albumId}`
                : `single:${norm(cleanTitle(query.title, query.artist))}|${norm(firstArtist(query.artist) || query.artist)}|${norm(stripSingleSuffix(rawAlbum))}`
            : albumId.startsWith('MPREb_')
              ? `album:${albumId}`
              : `album:${norm(firstArtist(query.artist) || query.artist)}|${norm(rawAlbum)}`;

    const inflightKey = `${cacheKey}|${quality}`;
    const usingDefaultProviders = !providers;
    const activeProviders = providers ?? (scope === 'single' ? SINGLE_PROVIDERS : ALBUM_PROVIDERS);
    const inflight = usingDefaultProviders ? inFlightLookups.get(inflightKey) : undefined;
    if (inflight) return inflight;

    const job = (async (): Promise<MotionCoverResult | null> => {
        const index = loadCacheIndex();
        const cached = index.get(cacheKey);

        if (cached) {
            const ttl = cached.found ? HIT_TTL_MS : MISS_TTL_MS;
            const versionOk = cached.v === CACHE_VERSION;
            if (versionOk && Date.now() - cached.at < ttl) {
                if (!cached.found) return null;
                const cachedFile = await ensureCachedClip(cached.found, quality);
                if (cachedFile) {
                    return {
                        source: cached.found.source,
                        tall: cached.found.tall,
                        url: `feishin-media://motion-cover/${cachedFile}`,
                    };
                }
                index.delete(cacheKey);
                await saveCacheIndex(index);
            }
        }

        let hit: MotionLookupHit | null = null;
        let filename: null | string = null;
        let transientFailure = false;
        let hadDownloadFailure = false;

        for (const provider of activeProviders) {
            // In album/unknown scope, m8tec lacks isSingle/trackCount so only run it for confirmed albums.
            if (provider === lookupM8tec && scope !== 'album') {
                continue;
            }
            let candidate: MotionLookupHit | null = null;
            try {
                candidate = await provider(query);
            } catch (error: any) {
                if (error?.transient) transientFailure = true;
            }
            if (!candidate) continue;

            const cachedFile = await ensureCachedClip(candidate, quality);
            if (cachedFile) {
                hit = candidate;
                filename = cachedFile;
                break;
            }
            hadDownloadFailure = true;
        }

        if (hit || (!transientFailure && !hadDownloadFailure)) {
            index.delete(cacheKey);
            index.set(cacheKey, { at: Date.now(), found: hit, v: CACHE_VERSION });
            await saveCacheIndex(index);
        }

        if (!hit || !filename) return null;

        return {
            source: hit.source,
            tall: hit.tall,
            url: `feishin-media://motion-cover/${filename}`,
        };
    })().finally(() => {
        if (usingDefaultProviders) {
            inFlightLookups.delete(inflightKey);
        }
    });

    if (usingDefaultProviders) {
        inFlightLookups.set(inflightKey, job);
    }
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
