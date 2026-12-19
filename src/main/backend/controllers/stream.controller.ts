import type { Request, Response } from 'express';

import type {
    AudioStreamFormat,
    SongDetailsResult,
    StreamInfoResult,
    VideoStreamFormat,
} from '../types/music.types';

import { cache } from '../services/cache/cache.service';
import { CLIENTS } from '../services/innertube/clients';
import { innertubeService } from '../services/innertube/innertube.service';
import { parsePlayerResponse } from '../services/innertube/parsers/player.parser';

function getUserAgentForStreamUrl(url: string): string {
    try {
        const u = new URL(url);
        const client = u.searchParams.get('c')?.toUpperCase() || '';
        if (client.includes('ANDROID_VR')) {
            return CLIENTS.ANDROID_VR_1_65_10.userAgent;
        }
        if (client.includes('ANDROID')) {
            return CLIENTS.ANDROID.userAgent;
        }
    } catch {
        // fallback
    }
    return CLIENTS.VISIONOS.userAgent;
}

function redactSignedUrl(url: string): string {
    try {
        const u = new URL(url);
        const itag = u.searchParams.get('itag');
        const expire = u.searchParams.get('expire');
        const sparams = u.searchParams.get('sparams');
        return `${u.origin}${u.pathname}?itag=${itag}&expire=${expire}&sparams=${sparams}&[REDACTED]`;
    } catch {
        return '[REDACTED_URL]';
    }
}

const PLAYER_CLIENTS = [CLIENTS.VISIONOS, CLIENTS.ANDROID_VR_1_65_10, CLIENTS.ANDROID];
const VIDEO_PLAYER_CLIENTS = [CLIENTS.ANDROID, CLIENTS.VISIONOS, CLIENTS.ANDROID_VR_1_65_10];
const ANDROID_CHUNK_BYTES = 512 * 1024;
const ANDROID_VIDEO_CHUNK_BYTES = 1024 * 1024;
const DOWNLOAD_CHUNK_BYTES = 1024 * 1024;
const STREAM_HEADER_TIMEOUT_MS = 15_000;
const inflightResolutions = new Map<string, Promise<SongDetailsResult>>();

export class StreamController {
    // GET /api/stream/info/:id?video=1
    static async getStreamInfo(req: Request, res: Response): Promise<void> {
        try {
            const id = typeof req.params.id === 'string' ? req.params.id : req.params.id?.[0] || '';
            if (!id) {
                res.status(400).json({ error: 'Song ID is required' });
                return;
            }

            const preferVideo = req.query.video === '1' || req.query.video === 'true';
            const songDetails = await resolveStreamDetails(id, false, preferVideo);

            const streamInfo: StreamInfoResult = {
                artists: songDetails.artists,
                bestFormat: songDetails.bestFormat || null,
                duration: songDetails.duration,
                formats: songDetails.formats,
                id: songDetails.id,
                streamUrl: `/api/stream/${id}`,
                thumbnail: songDetails.thumbnail,
                title: songDetails.title,
                videoFormats: songDetails.videoFormats || [],
            };

            res.status(200).json(streamInfo);
        } catch (err: any) {
            res.status(500).json({ error: 'Stream info failed', message: err.message });
        }
    }

    // GET /api/stream/:id?itag=...&format=...&redirect=...
    static async proxyStream(req: Request, res: Response): Promise<void> {
        const abortController = new AbortController();
        let aborted = false;
        const id = typeof req.params.id === 'string' ? req.params.id : req.params.id?.[0] || '';

        try {
            if (!id) {
                res.status(400).json({ error: 'Song ID is required' });
                return;
            }

            if (typeof res.once === 'function') {
                res.once('close', () => {
                    if (!res.writableFinished) {
                        aborted = true;
                        abortController.abort();
                    }
                });
            }

            const itagParam = req.query.itag ? parseInt(req.query.itag as string, 10) : null;
            const formatParam = (req.query.format as string) || null;
            const redirectParam = req.query.redirect === 'true';
            const isDownload = req.query.download === '1' || req.query.download === 'true';
            const requestedFilename =
                typeof req.query.filename === 'string' ? req.query.filename : undefined;

            let songDetails = await resolveStreamDetails(id);
            let selectedFormat = selectFormat(
                songDetails.formats,
                songDetails.bestFormat,
                {
                    format: formatParam,
                    itag: itagParam,
                },
                songDetails.videoFormats,
            );

            // If caller requested a video itag missing from cached audio-only resolution, resolve via ANDROID client
            if (!selectedFormat && itagParam) {
                songDetails = await resolveStreamDetails(id, true, true);
                selectedFormat = selectFormat(
                    songDetails.formats,
                    songDetails.bestFormat,
                    {
                        format: formatParam,
                        itag: itagParam,
                    },
                    songDetails.videoFormats,
                );
            }

            if (!selectedFormat || !selectedFormat.url) {
                res.status(404).json({
                    error: 'No playable stream format found for track',
                    playabilityStatus: songDetails.playabilityStatus,
                    reason: songDetails.playabilityReason,
                });
                return;
            }

            // If client explicitly requested direct redirect
            if (redirectParam) {
                res.redirect(302, selectedFormat.url);
                return;
            }

            const isVideoStream = 'height' in selectedFormat;
            // Prepare request headers to upstream GoogleVideo matching the URL client
            const rangeHeader = req.headers.range;
            const parsedRange = parseByteRange(rangeHeader);
            const reqStart = parsedRange?.start ?? 0;
            const explicitEnd = parsedRange?.end;
            const initialPlan = buildUpstreamRangePlan(
                selectedFormat.url,
                selectedFormat.contentLength,
                reqStart,
                explicitEnd,
                rangeHeader,
                isDownload,
                isVideoStream,
            );
            let { chunkBytes, initialChunkEnd } = initialPlan;

            let upstreamRes: globalThis.Response;
            try {
                upstreamRes = await fetchUpstreamResponse(
                    selectedFormat.url,
                    initialPlan.fetchHeaders,
                    abortController.signal,
                );
            } catch (err) {
                if (aborted || abortController.signal.aborted) {
                    throw err;
                }
                // Retry one transient socket/connect glitch before failing the proxy request.
                upstreamRes = await fetchUpstreamResponse(
                    selectedFormat.url,
                    initialPlan.fetchHeaders,
                    abortController.signal,
                );
            }

            // If upstream returns 403 or 410 (stale / expired URL), refresh resolution once
            if (upstreamRes.status === 403 || upstreamRes.status === 410) {
                console.warn(
                    `[StreamProxy] Upstream ${upstreamRes.status} on ${redactSignedUrl(selectedFormat.url)}. Refreshing resolution...`,
                );
                void upstreamRes.body?.cancel();
                songDetails = await resolveStreamDetails(id, true, isVideoStream);
                const refreshedFormat = selectFormat(
                    songDetails.formats,
                    songDetails.bestFormat,
                    {
                        format: formatParam,
                        itag: itagParam,
                    },
                    songDetails.videoFormats,
                );

                if (refreshedFormat?.url) {
                    selectedFormat = refreshedFormat;
                    const refreshedPlan = buildUpstreamRangePlan(
                        selectedFormat.url,
                        selectedFormat.contentLength,
                        reqStart,
                        explicitEnd,
                        rangeHeader,
                        isDownload,
                        'height' in selectedFormat,
                    );
                    chunkBytes = refreshedPlan.chunkBytes;
                    initialChunkEnd = refreshedPlan.initialChunkEnd;
                    upstreamRes = await fetchUpstreamResponse(
                        selectedFormat.url,
                        refreshedPlan.fetchHeaders,
                        abortController.signal,
                    );
                }
            }

            if (!upstreamRes.ok && upstreamRes.status !== 206) {
                void upstreamRes.body?.cancel();
                console.error(
                    `[StreamProxy] Upstream rejected request with status ${upstreamRes.status} for track ${id}`,
                );
                res.status(upstreamRes.status === 403 ? 403 : 502).json({
                    error: 'Upstream audio stream unavailable',
                    upstreamStatus: upstreamRes.status,
                });
                return;
            }

            const upstreamTotal = parseTotalFromContentRange(
                upstreamRes.headers.get('content-range'),
            );
            const totalSize =
                upstreamTotal ??
                (selectedFormat.contentLength
                    ? Number.parseInt(String(selectedFormat.contentLength), 10)
                    : undefined);
            const contentDisposition = isDownload
                ? buildContentDisposition(
                      resolveDownloadFilename(songDetails, selectedFormat, requestedFilename),
                  )
                : null;

            const isMultiChunk =
                initialChunkEnd !== undefined &&
                (isAndroidStreamUrl(selectedFormat.url) || isDownload) &&
                upstreamRes.status === 206 &&
                totalSize !== undefined;

            if (isMultiChunk) {
                const targetEnd =
                    explicitEnd !== undefined
                        ? explicitEnd
                        : totalSize !== undefined
                          ? totalSize - 1
                          : initialChunkEnd;

                res.status(rangeHeader ? 206 : 200);
                res.setHeader(
                    'Content-Type',
                    upstreamRes.headers.get('content-type') || selectedFormat.mimeType,
                );
                res.setHeader('Accept-Ranges', 'bytes');
                res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
                if (contentDisposition) {
                    res.setHeader('Content-Disposition', contentDisposition);
                }
                if (totalSize !== undefined && targetEnd !== undefined) {
                    res.setHeader('Content-Length', String(targetEnd - reqStart + 1));
                    if (rangeHeader) {
                        res.setHeader(
                            'Content-Range',
                            `bytes ${reqStart}-${targetEnd}/${totalSize}`,
                        );
                    }
                }

                if (req.method === 'HEAD') {
                    void upstreamRes.body?.cancel();
                    res.end();
                    return;
                }

                let nextOffset = reqStart;
                if (upstreamRes.body) {
                    nextOffset += await pipeReadableStream(upstreamRes.body, res, () => aborted);
                }

                while (!aborted && targetEnd !== undefined && nextOffset <= targetEnd) {
                    const chunkEnd = Math.min(targetEnd, nextOffset + chunkBytes - 1);
                    const chunkRes = await fetchUpstreamResponse(
                        selectedFormat.url,
                        {
                            Range: `bytes=${nextOffset}-${chunkEnd}`,
                            'User-Agent': getUserAgentForStreamUrl(selectedFormat.url),
                        },
                        abortController.signal,
                    );
                    if (!chunkRes.ok && chunkRes.status !== 206) {
                        void chunkRes.body?.cancel();
                        break;
                    }
                    if (!chunkRes.body) {
                        break;
                    }
                    const written = await pipeReadableStream(chunkRes.body, res, () => aborted);
                    if (written === 0) {
                        break;
                    }
                    nextOffset += written;
                }

                if (!aborted) {
                    res.end();
                }
                return;
            }

            // Single-response proxy streaming
            res.status(upstreamRes.status);
            res.setHeader(
                'Content-Type',
                upstreamRes.headers.get('content-type') || selectedFormat.mimeType,
            );
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            if (contentDisposition) {
                res.setHeader('Content-Disposition', contentDisposition);
            }

            const contentLength = upstreamRes.headers.get('content-length');
            if (contentLength) {
                res.setHeader('Content-Length', contentLength);
            }

            const contentRange = upstreamRes.headers.get('content-range');
            if (contentRange) {
                res.setHeader('Content-Range', contentRange);
            }

            if (req.method === 'HEAD') {
                void upstreamRes.body?.cancel();
                res.end();
                return;
            }

            if (upstreamRes.body) {
                await pipeReadableStream(upstreamRes.body, res, () => aborted);
            }
            if (!aborted) {
                res.end();
            }
        } catch (err: any) {
            if (aborted || (abortController.signal.aborted && err?.name === 'AbortError')) {
                return;
            }
            console.error(
                `[StreamProxy] Proxy error for track ${id}:`,
                err?.cause || err?.message || err,
            );
            if (!res.headersSent) {
                res.status(500).json({ error: 'Stream proxy error', message: err.message });
            } else if (typeof res.destroy === 'function') {
                res.destroy(err instanceof Error ? err : undefined);
            } else {
                res.end();
            }
        }
    }
}

export function buildContentDisposition(filename: string): string {
    const asciiFallback = filename.replace(/[^ -~]/g, '_').replace(/["\\;]/g, '_') || 'track';
    return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}

export function getFormatExtension(format: AudioStreamFormat | VideoStreamFormat): string {
    if ('height' in format) {
        return format.container === 'webm' ? 'webm' : 'mp4';
    }
    if (format.container === 'm4a' || format.container === 'webm') {
        return format.container;
    }
    const mime = (format.mimeType || '').toLowerCase();
    if (mime.includes('webm') || mime.includes('opus')) return 'webm';
    if (mime.includes('mpeg') || mime.includes('mp3')) return 'mp3';
    if (mime.includes('ogg')) return 'ogg';
    return 'm4a';
}

export function prefetchStreamDetails(id: string): void {
    if (!id || cache.get<SongDetailsResult>(`stream_info:${id}`)) {
        return;
    }
    void resolveStreamDetails(id).catch(() => {});
}

export function resolveDownloadFilename(
    songDetails: SongDetailsResult,
    format: AudioStreamFormat | VideoStreamFormat,
    requestedFilename?: string,
): string {
    const ext = getFormatExtension(format);
    const rawRequested = requestedFilename
        ?.trim()
        .replace(/\.(m4a|mp4|webm|opus|mp3|ogg|flac|wav|aac)$/i, '');

    let base = rawRequested || '';
    if (!base) {
        const rawArtist = songDetails.artists?.[0]?.name || '';
        const artist = rawArtist.replace(/\s*-\s*Topic$/i, '').trim();
        const title = (songDetails.title || '').trim();
        if (
            artist &&
            artist !== 'Unknown Artist' &&
            title &&
            !title.toLowerCase().startsWith(`${artist.toLowerCase()} - `)
        ) {
            base = `${artist} - ${title}`;
        } else {
            base = title || songDetails.id;
        }
    }

    const sanitized =
        sanitizeDownloadFilename(base) || sanitizeDownloadFilename(songDetails.id) || 'track';
    return `${sanitized}.${ext}`;
}

export async function resolveStreamDetails(
    id: string,
    forceFresh = false,
    preferVideo = false,
): Promise<SongDetailsResult> {
    const cacheKey = `stream_info:${id}`;
    const inflightKey = preferVideo ? `${id}:video` : id;
    if (forceFresh) {
        cache.delete(cacheKey);
        inflightResolutions.delete(id);
        inflightResolutions.delete(`${id}:video`);
    }

    const cached = cache.get<SongDetailsResult>(cacheKey);
    if (cached && (!preferVideo || cached.videoFormats?.some((f) => f.hasDirectUrl))) {
        return cached;
    }

    const existingPromise = inflightResolutions.get(inflightKey);
    if (existingPromise) {
        return existingPromise;
    }

    const clients = preferVideo ? VIDEO_PLAYER_CLIENTS : PLAYER_CLIENTS;
    const promise = (async () => {
        let parsed: null | SongDetailsResult = cached || null;
        for (const client of clients) {
            try {
                const raw = await innertubeService.player(id, client);
                const candidate = parsePlayerResponse(raw, id);
                const hasPlayableAudio = candidate.formats.some((f) => f.hasDirectUrl);
                const hasPlayableVideo = Boolean(
                    candidate.videoFormats?.some((f) => f.hasDirectUrl),
                );

                if (!parsed || hasPlayableAudio || hasPlayableVideo) {
                    parsed = candidate;
                }
                if (preferVideo ? hasPlayableVideo && hasPlayableAudio : hasPlayableAudio) {
                    break;
                }
            } catch {
                // Try next Innertube client
            }
        }

        if (!parsed) {
            throw new Error(`Failed to resolve player stream for track ${id}`);
        }

        // Avoid long negative caching when transient bot/network errors blocked all formats
        const ttlSec = parsed.formats.some((f) => f.hasDirectUrl)
            ? 1800
            : parsed.playabilityStatus === 'LOGIN_REQUIRED' ||
                parsed.playabilityStatus === 'UNPLAYABLE'
              ? 300
              : 15;
        cache.set(cacheKey, parsed, ttlSec);

        return parsed;
    })();

    inflightResolutions.set(inflightKey, promise);
    try {
        return await promise;
    } finally {
        if (inflightResolutions.get(inflightKey) === promise) {
            inflightResolutions.delete(inflightKey);
        }
    }
}

export function sanitizeDownloadFilename(name: string): string {
    let cleaned = '';
    for (let i = 0; i < name.length; i += 1) {
        const ch = name[i];
        const code = name.charCodeAt(i);
        cleaned += code < 32 || '<>:"/\\|?*'.includes(ch) ? ' ' : ch;
    }
    return cleaned
        .replace(/\s+/g, ' ')
        .replace(/^[.\s]+|[.\s]+$/g, '')
        .slice(0, 180)
        .trim();
}

function buildUpstreamRangePlan(
    streamUrl: string,
    contentLength: number | string | undefined,
    reqStart: number,
    explicitEnd: number | undefined,
    rangeHeader: string | undefined,
    isDownload: boolean,
    isVideo = false,
): { chunkBytes: number; fetchHeaders: Record<string, string>; initialChunkEnd?: number } {
    const fetchHeaders: Record<string, string> = {
        'User-Agent': getUserAgentForStreamUrl(streamUrl),
    };
    const isAndroid = isAndroidStreamUrl(streamUrl);
    const chunkBytes = isAndroid
        ? isVideo
            ? ANDROID_VIDEO_CHUNK_BYTES
            : ANDROID_CHUNK_BYTES
        : DOWNLOAD_CHUNK_BYTES;
    const useChunked = isAndroid || isDownload;

    if (useChunked && (explicitEnd === undefined || explicitEnd - reqStart + 1 > chunkBytes)) {
        const knownTotal = contentLength ? Number.parseInt(String(contentLength), 10) : undefined;
        let initialChunkEnd =
            explicitEnd !== undefined
                ? Math.min(explicitEnd, reqStart + chunkBytes - 1)
                : reqStart + chunkBytes - 1;
        if (
            knownTotal &&
            Number.isFinite(knownTotal) &&
            knownTotal > reqStart &&
            initialChunkEnd >= knownTotal
        ) {
            initialChunkEnd = knownTotal - 1;
        }
        fetchHeaders['Range'] = `bytes=${reqStart}-${initialChunkEnd}`;
        return { chunkBytes, fetchHeaders, initialChunkEnd };
    }

    if (rangeHeader) {
        fetchHeaders['Range'] = rangeHeader;
    }

    return { chunkBytes, fetchHeaders };
}

async function fetchUpstreamResponse(
    url: string,
    headers: Record<string, string>,
    parentSignal: AbortSignal,
    timeoutMs = STREAM_HEADER_TIMEOUT_MS,
): Promise<globalThis.Response> {
    const timeoutController = new AbortController();
    const timer = setTimeout(() => timeoutController.abort(), timeoutMs);
    const signal =
        typeof AbortSignal.any === 'function'
            ? AbortSignal.any([parentSignal, timeoutController.signal])
            : parentSignal;

    try {
        return await fetch(url, { headers, signal });
    } catch (err) {
        if (timeoutController.signal.aborted && !parentSignal.aborted) {
            throw new Error(`Upstream stream timed out after ${timeoutMs}ms`);
        }
        throw err;
    } finally {
        clearTimeout(timer);
    }
}

function isAndroidStreamUrl(url: string): boolean {
    try {
        const client = new URL(url).searchParams.get('c')?.toUpperCase() || '';
        return client === 'ANDROID' || client.startsWith('ANDROID_');
    } catch {
        return false;
    }
}

function parseByteRange(rangeHeader: string | undefined): null | { end?: number; start: number } {
    if (!rangeHeader) return null;
    const match = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match) return null;
    const start = Number.parseInt(match[1], 10);
    const end = match[2] ? Number.parseInt(match[2], 10) : undefined;
    if (!Number.isFinite(start) || start < 0) return null;
    if (end !== undefined && (!Number.isFinite(end) || end < start)) return null;
    return { end, start };
}

function parseTotalFromContentRange(header: null | string): number | undefined {
    if (!header) return undefined;
    const slash = header.lastIndexOf('/');
    if (slash === -1) return undefined;
    const total = Number.parseInt(header.slice(slash + 1), 10);
    return Number.isFinite(total) && total > 0 ? total : undefined;
}

async function pipeReadableStream(
    body: ReadableStream<Uint8Array>,
    res: Response,
    isAborted: () => boolean,
): Promise<number> {
    const reader = body.getReader();
    let written = 0;

    try {
        while (!isAborted()) {
            const { done, value } = await reader.read();
            if (done) {
                break;
            }
            if (value && value.byteLength > 0) {
                written += value.byteLength;
                if (!res.write(value)) {
                    await new Promise<void>((resolve) => {
                        const onDrain = () => {
                            res.off('close', onClose);
                            resolve();
                        };
                        const onClose = () => {
                            res.off('drain', onDrain);
                            resolve();
                        };
                        res.once('drain', onDrain);
                        res.once('close', onClose);
                    });
                }
            }
        }
    } finally {
        if (isAborted()) {
            reader.cancel().catch(() => {});
        }
    }

    return written;
}

function selectFormat(
    formats: AudioStreamFormat[],
    bestFormat: AudioStreamFormat | null | undefined,
    options: { format?: null | string; itag?: null | number },
    videoFormats: VideoStreamFormat[] = [],
): AudioStreamFormat | null | VideoStreamFormat {
    const { format, itag } = options;

    if (itag) {
        const audioMatch = formats.find((f) => f.itag === itag && f.hasDirectUrl);
        if (audioMatch) return audioMatch;
        const videoMatch = videoFormats.find((f) => f.itag === itag && f.hasDirectUrl);
        if (videoMatch) return videoMatch;
        return null;
    }

    if (format) {
        const norm = format.toLowerCase();
        if (norm === 'm4a' || norm === 'aac' || norm === 'mp4') {
            const match = formats.find((f) => f.container === 'm4a' && f.hasDirectUrl);
            if (match) return match;
        }
        if (norm === 'webm' || norm === 'opus') {
            const match = formats.find((f) => f.container === 'webm' && f.hasDirectUrl);
            if (match) return match;
        }
    }

    return bestFormat || null;
}
