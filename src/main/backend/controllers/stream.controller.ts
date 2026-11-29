import type { Request, Response } from 'express';

import type { AudioStreamFormat, SongDetailsResult, StreamInfoResult } from '../types/music.types';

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

export class StreamController {
    // GET /api/stream/info/:id
    static async getStreamInfo(req: Request, res: Response): Promise<void> {
        try {
            const id = typeof req.params.id === 'string' ? req.params.id : req.params.id?.[0] || '';
            if (!id) {
                res.status(400).json({ error: 'Song ID is required' });
                return;
            }

            const songDetails = await resolveStreamDetails(id);

            const streamInfo: StreamInfoResult = {
                artists: songDetails.artists,
                bestFormat: songDetails.bestFormat || null,
                duration: songDetails.duration,
                formats: songDetails.formats,
                id: songDetails.id,
                streamUrl: `/api/stream/${id}`,
                thumbnail: songDetails.thumbnail,
                title: songDetails.title,
            };

            res.status(200).json(streamInfo);
        } catch (err: any) {
            res.status(500).json({ error: 'Stream info failed', message: err.message });
        }
    }

    // GET /api/stream/:id?itag=...&format=...&redirect=...
    static async proxyStream(req: Request, res: Response): Promise<void> {
        try {
            const id = typeof req.params.id === 'string' ? req.params.id : req.params.id?.[0] || '';
            if (!id) {
                res.status(400).json({ error: 'Song ID is required' });
                return;
            }

            const itagParam = req.query.itag ? parseInt(req.query.itag as string, 10) : null;
            const formatParam = (req.query.format as string) || null;
            const redirectParam = req.query.redirect === 'true';

            let songDetails = await resolveStreamDetails(id);
            let selectedFormat = selectFormat(songDetails.formats, songDetails.bestFormat, {
                format: formatParam,
                itag: itagParam,
            });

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

            // Prepare request headers to upstream GoogleVideo matching the URL client
            const rangeHeader = req.headers.range;
            const fetchHeaders: Record<string, string> = {
                'User-Agent': getUserAgentForStreamUrl(selectedFormat.url),
            };

            if (rangeHeader) {
                fetchHeaders['Range'] = rangeHeader;
            }

            let upstreamRes = await fetch(selectedFormat.url, { headers: fetchHeaders });

            // If upstream returns 403 or 410 (stale / expired URL), refresh resolution once
            if (upstreamRes.status === 403 || upstreamRes.status === 410) {
                console.warn(
                    `[StreamProxy] Upstream ${upstreamRes.status} on ${redactSignedUrl(selectedFormat.url)}. Refreshing resolution...`,
                );
                songDetails = await resolveStreamDetails(id, true);
                const refreshedFormat = selectFormat(songDetails.formats, songDetails.bestFormat, {
                    format: formatParam,
                    itag: itagParam,
                });

                if (refreshedFormat?.url) {
                    selectedFormat = refreshedFormat;
                    fetchHeaders['User-Agent'] = getUserAgentForStreamUrl(selectedFormat.url);
                    upstreamRes = await fetch(selectedFormat.url, { headers: fetchHeaders });
                }
            }

            if (!upstreamRes.ok && upstreamRes.status !== 206) {
                console.error(
                    `[StreamProxy] Upstream rejected request with status ${upstreamRes.status} for track ${id}`,
                );
                res.status(upstreamRes.status === 403 ? 403 : 502).json({
                    error: 'Upstream audio stream unavailable',
                    upstreamStatus: upstreamRes.status,
                });
                return;
            }

            // Set response headers for proxy streaming
            res.status(upstreamRes.status);
            res.setHeader(
                'Content-Type',
                upstreamRes.headers.get('content-type') || selectedFormat.mimeType,
            );
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

            const contentLength = upstreamRes.headers.get('content-length');
            if (contentLength) {
                res.setHeader('Content-Length', contentLength);
            }

            const contentRange = upstreamRes.headers.get('content-range');
            if (contentRange) {
                res.setHeader('Content-Range', contentRange);
            }

            // Stream audio bytes to the client
            if (upstreamRes.body) {
                const reader = upstreamRes.body.getReader();
                let aborted = false;

                req.on('close', () => {
                    aborted = true;
                    reader.cancel().catch(() => {});
                });

                while (!aborted) {
                    const { done, value } = await reader.read();
                    if (done) {
                        res.end();
                        break;
                    }
                    if (!res.write(value)) {
                        await new Promise((resolve) => res.once('drain', resolve));
                    }
                }
            } else {
                res.end();
            }
        } catch (err: any) {
            if (!res.headersSent) {
                res.status(500).json({ error: 'Stream proxy error', message: err.message });
            }
        }
    }
}

async function resolveStreamDetails(id: string, forceFresh = false): Promise<SongDetailsResult> {
    const cacheKey = `stream_info:${id}`;
    if (forceFresh) {
        cache.delete(cacheKey);
    }

    const cached = cache.get<SongDetailsResult>(cacheKey);
    if (cached) {
        return cached;
    }

    let parsed: null | SongDetailsResult = null;
    for (const client of PLAYER_CLIENTS) {
        try {
            const raw = await innertubeService.player(id, client);
            const candidate = parsePlayerResponse(raw, id);
            if (!parsed || candidate.formats.some((f) => f.hasDirectUrl)) {
                parsed = candidate;
            }
            if (candidate.formats.some((f) => f.hasDirectUrl)) {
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
        : parsed.playabilityStatus === 'LOGIN_REQUIRED' || parsed.playabilityStatus === 'UNPLAYABLE'
          ? 300
          : 15;
    cache.set(cacheKey, parsed, ttlSec);

    return parsed;
}

function selectFormat(
    formats: AudioStreamFormat[],
    bestFormat: AudioStreamFormat | null | undefined,
    options: { format?: null | string; itag?: null | number },
): AudioStreamFormat | null {
    const { format, itag } = options;

    if (itag) {
        const match = formats.find((f) => f.itag === itag && f.hasDirectUrl);
        if (match) return match;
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
