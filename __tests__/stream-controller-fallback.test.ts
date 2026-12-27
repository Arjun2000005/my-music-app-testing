import type { Request, Response } from 'express';

import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    buildContentDisposition,
    resolveDownloadFilename,
    StreamController,
} from '../src/main/backend/controllers/stream.controller';
import { streamInfoCache } from '../src/main/backend/services/cache/cache.service';
import { CLIENTS } from '../src/main/backend/services/innertube/clients';
import { innertubeService } from '../src/main/backend/services/innertube/innertube.service';
import { parsePlayerResponse } from '../src/main/backend/services/innertube/parsers/player.parser';

function createMockRes() {
    const res: Partial<Response> & {
        bodyJson?: unknown;
        headersMap: Record<string, string>;
        statusCodeSent?: number;
    } = {
        end: vi.fn().mockReturnThis(),
        headersMap: {},
        headersSent: false,
        json: vi.fn((payload: unknown) => {
            res.bodyJson = payload;
            return res as Response;
        }),
        setHeader: vi.fn((k: string, v: string) => {
            res.headersMap[k.toLowerCase()] = v;
            return res as Response;
        }),
        status: vi.fn((code: number) => {
            res.statusCodeSent = code;
            return res as Response;
        }),
        write: vi.fn(() => true),
    };
    return res as Response & {
        bodyJson?: unknown;
        headersMap: Record<string, string>;
        statusCodeSent?: number;
    };
}

describe('StreamController Innertube client fallback and playability errors', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        streamInfoCache.delete('stream_info:vidFallback1');
        streamInfoCache.delete('stream_info:vidAndroidVr1');
        streamInfoCache.delete('stream_info:vidChunkRefresh1');
        streamInfoCache.delete('stream_info:vidSingleResume1');
        streamInfoCache.delete('stream_info:vidRotate403');
        streamInfoCache.delete('stream_info:vidAll403');
        streamInfoCache.delete('stream_info:vidDownload1');
        streamInfoCache.delete('stream_info:vidHead1');
        streamInfoCache.delete('stream_info:2h8M185Yoeo');
    });

    it('extracts playabilityStatus and playabilityReason in parsePlayerResponse', () => {
        const parsed = parsePlayerResponse(
            {
                playabilityStatus: {
                    reason: 'Sign in to confirm your age',
                    status: 'LOGIN_REQUIRED',
                },
                videoDetails: { lengthSeconds: '12', title: "I Can't Fucking Sing" },
            },
            '2h8M185Yoeo',
        );

        expect(parsed.playabilityStatus).toBe('LOGIN_REQUIRED');
        expect(parsed.playabilityReason).toBe('Sign in to confirm your age');
        expect(parsed.formats).toEqual([]);
    });

    it('falls back to CLIENTS.ANDROID when VISIONOS and ANDROID_VR have no direct URLs and proxies with matching ANDROID User-Agent', async () => {
        const playerSpy = vi
            .spyOn(innertubeService, 'player')
            .mockResolvedValueOnce({
                playabilityStatus: { reason: 'Bot check', status: 'UNPLAYABLE' },
            })
            .mockResolvedValueOnce({
                playabilityStatus: {
                    reason: 'Sign in to confirm you are not a bot',
                    status: 'LOGIN_REQUIRED',
                },
            })
            .mockResolvedValueOnce({
                playabilityStatus: { status: 'OK' },
                streamingData: {
                    adaptiveFormats: [
                        {
                            bitrate: 128_000,
                            itag: 140,
                            mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                            url: 'https://rr1.googlevideo.com/videoplayback?c=ANDROID&itag=140',
                        },
                    ],
                },
                videoDetails: { author: 'Artist', lengthSeconds: '180', title: 'Track' },
            });

        const fetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new globalThis.Response('audio-bytes', { status: 200 }));

        const req = {
            headers: {},
            on: vi.fn(),
            params: { id: 'vidFallback1' },
            query: {},
        } as unknown as Request;
        const res = createMockRes();

        await StreamController.proxyStream(req, res);

        expect(playerSpy).toHaveBeenCalledTimes(3);
        expect(playerSpy.mock.calls[2][1]).toBe(CLIENTS.ANDROID);
        expect(fetchSpy).toHaveBeenCalledTimes(1);
        const [, init] = fetchSpy.mock.calls[0];
        expect((init?.headers as Record<string, string>)['User-Agent']).toBe(
            CLIENTS.ANDROID.userAgent,
        );
        expect(res.statusCodeSent).toBe(200);
    });

    it('returns 404 with playabilityStatus and reason when all clients reject age-restricted track', async () => {
        vi.spyOn(innertubeService, 'player').mockResolvedValue({
            playabilityStatus: {
                reason: 'This video may be inappropriate for some users.',
                status: 'LOGIN_REQUIRED',
            },
            videoDetails: { lengthSeconds: '12', title: "I Can't Fucking Sing" },
        });

        const req = {
            headers: {},
            on: vi.fn(),
            params: { id: '2h8M185Yoeo' },
            query: {},
        } as unknown as Request;
        const res = createMockRes();

        await StreamController.proxyStream(req, res);

        expect(res.statusCodeSent).toBe(404);
        expect(res.bodyJson).toEqual({
            error: 'No playable stream format found for track',
            playabilityStatus: 'LOGIN_REQUIRED',
            reason: 'This video may be inappropriate for some users.',
        });
    });

    it('builds safe filenames and RFC 5987 Content-Disposition headers for downloads', () => {
        const name1 = resolveDownloadFilename(
            {
                artists: [{ id: 'ch1', name: 'The Weeknd - Topic' }],
                bestFormat: null,
                duration: 215,
                formats: [],
                id: 'RmYCOm4ehKs',
                thumbnail: '',
                title: 'São Paulo / Remix?',
            },
            {
                bitrate: 128000,
                codec: 'mp4a.40.2',
                container: 'm4a',
                hasDirectUrl: true,
                itag: 140,
                mimeType: 'audio/mp4',
                url: 'https://example.com',
            },
        );
        expect(name1).toBe('The Weeknd - São Paulo Remix.m4a');
        expect(buildContentDisposition(name1)).toBe(
            `attachment; filename="The Weeknd - S_o Paulo Remix.m4a"; filename*=UTF-8''The%20Weeknd%20-%20S%C3%A3o%20Paulo%20Remix.m4a`,
        );

        const name2 = resolveDownloadFilename(
            {
                artists: [{ id: 'ch2', name: 'The Weeknd' }],
                bestFormat: null,
                duration: 200,
                formats: [],
                id: 'vid2',
                thumbnail: '',
                title: 'Track Title',
            },
            {
                bitrate: 128000,
                codec: 'opus',
                container: 'webm',
                hasDirectUrl: true,
                itag: 251,
                mimeType: 'audio/webm; codecs="opus"',
                url: 'https://example.com',
            },
            'Custom Artist - Custom Song.mp3',
        );
        expect(name2).toBe('Custom Artist - Custom Song.webm');
    });

    it('sets Content-Disposition and uses chunked Range fetching when download=1 on VISIONOS stream', async () => {
        vi.spyOn(innertubeService, 'player').mockResolvedValueOnce({
            playabilityStatus: { status: 'OK' },
            streamingData: {
                adaptiveFormats: [
                    {
                        bitrate: 131371,
                        contentLength: '1500000',
                        itag: 140,
                        mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                        url: 'https://rr1.googlevideo.com/videoplayback?c=VISIONOS&itag=140',
                    },
                ],
            },
            videoDetails: {
                author: 'The Weeknd - Topic',
                lengthSeconds: '215',
                title: 'Save Your Tears',
            },
        });

        const fetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(1048576), {
                    headers: {
                        'content-range': 'bytes 0-1048575/1500000',
                        'content-type': 'audio/mp4',
                    },
                    status: 206,
                }),
            )
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(451424), {
                    headers: {
                        'content-range': 'bytes 1048576-1499999/1500000',
                        'content-type': 'audio/mp4',
                    },
                    status: 206,
                }),
            );

        const req = {
            headers: {},
            method: 'GET',
            on: vi.fn(),
            params: { id: 'vidDownload1' },
            query: { download: '1' },
        } as unknown as Request;
        const res = createMockRes();

        await StreamController.proxyStream(req, res);

        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect((fetchSpy.mock.calls[0][1]?.headers as Record<string, string>)['Range']).toBe(
            'bytes=0-1048575',
        );
        expect((fetchSpy.mock.calls[1][1]?.headers as Record<string, string>)['Range']).toBe(
            'bytes=1048576-1499999',
        );
        expect(res.statusCodeSent).toBe(200);
        expect(res.headersMap['content-length']).toBe('1500000');
        expect(res.headersMap['content-disposition']).toBe(
            `attachment; filename="The Weeknd - Save Your Tears.m4a"; filename*=UTF-8''The%20Weeknd%20-%20Save%20Your%20Tears.m4a`,
        );
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('handles HEAD download requests without streaming the body', async () => {
        vi.spyOn(innertubeService, 'player').mockResolvedValueOnce({
            playabilityStatus: { status: 'OK' },
            streamingData: {
                adaptiveFormats: [
                    {
                        bitrate: 131371,
                        contentLength: '1500000',
                        itag: 140,
                        mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                        url: 'https://rr1.googlevideo.com/videoplayback?c=VISIONOS&itag=140',
                    },
                ],
            },
            videoDetails: {
                author: 'The Weeknd - Topic',
                lengthSeconds: '215',
                title: 'Blinding Lights',
            },
        });

        const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new globalThis.Response(new Uint8Array(10), {
                headers: {
                    'content-range': 'bytes 0-1048575/1500000',
                    'content-type': 'audio/mp4',
                },
                status: 206,
            }),
        );

        const req = {
            headers: {},
            method: 'HEAD',
            on: vi.fn(),
            params: { id: 'vidHead1' },
            query: { download: '1' },
        } as unknown as Request;
        const res = createMockRes();

        await StreamController.proxyStream(req, res);

        expect(fetchSpy).toHaveBeenCalledTimes(1);
        expect(res.statusCodeSent).toBe(200);
        expect(res.headersMap['content-disposition']).toContain(
            'The%20Weeknd%20-%20Blinding%20Lights.m4a',
        );
        expect(res.write).not.toHaveBeenCalled();
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('retries once when initial upstream fetch fails transiently and succeeds cleanly', async () => {
        streamInfoCache.delete('stream_info:vidRetry1');
        vi.spyOn(innertubeService, 'player').mockResolvedValueOnce({
            playabilityStatus: { status: 'OK' },
            streamingData: {
                adaptiveFormats: [
                    {
                        bitrate: 131371,
                        itag: 140,
                        mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                        url: 'https://rr1.googlevideo.com/videoplayback?c=VISIONOS&itag=140',
                    },
                ],
            },
            videoDetails: { author: 'Artist', lengthSeconds: '180', title: 'Track' },
        });

        const fetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockRejectedValueOnce(new Error('fetch failed'))
            .mockResolvedValueOnce(new globalThis.Response('audio-bytes', { status: 200 }));

        const req = {
            headers: {},
            method: 'GET',
            on: vi.fn(),
            params: { id: 'vidRetry1' },
            query: {},
        } as unknown as Request;
        const res = createMockRes();

        await StreamController.proxyStream(req, res);

        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect(res.statusCodeSent).toBe(200);
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('uses bounded chunked Range fetching for ANDROID_VR streams to avoid upstream 403', async () => {
        vi.spyOn(innertubeService, 'player').mockResolvedValueOnce({
            playabilityStatus: { status: 'OK' },
            streamingData: {
                adaptiveFormats: [
                    {
                        bitrate: 131371,
                        contentLength: '700000',
                        itag: 140,
                        mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                        url: 'https://rr6.googlevideo.com/videoplayback?c=ANDROID_VR&itag=140',
                    },
                ],
            },
            videoDetails: { author: 'Artist', lengthSeconds: '180', title: 'Track' },
        });

        const fetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(524288), {
                    headers: {
                        'content-range': 'bytes 0-524287/700000',
                        'content-type': 'audio/mp4',
                    },
                    status: 206,
                }),
            )
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(175712), {
                    headers: {
                        'content-range': 'bytes 524288-699999/700000',
                        'content-type': 'audio/mp4',
                    },
                    status: 206,
                }),
            );

        const req = {
            headers: { range: 'bytes=0-' },
            method: 'GET',
            on: vi.fn(),
            params: { id: 'vidAndroidVr1' },
            query: {},
        } as unknown as Request;
        const res = createMockRes();

        await StreamController.proxyStream(req, res);

        expect(fetchSpy).toHaveBeenCalledTimes(2);
        const firstHeaders = fetchSpy.mock.calls[0][1]?.headers as Record<string, string>;
        const secondHeaders = fetchSpy.mock.calls[1][1]?.headers as Record<string, string>;
        expect(firstHeaders['Range']).toBe('bytes=0-524287');
        expect(firstHeaders['User-Agent']).toBe(CLIENTS.ANDROID_VR_1_65_10.userAgent);
        expect(secondHeaders['Range']).toBe('bytes=524288-699999');
        expect(secondHeaders['User-Agent']).toBe(CLIENTS.ANDROID_VR_1_65_10.userAgent);
        expect(res.statusCodeSent).toBe(206);
        expect(res.headersMap['content-range']).toBe('bytes 0-699999/700000');
        expect(res.headersMap['content-length']).toBe('700000');
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('refreshes URL on mid-stream 403 in chunked mode instead of returning truncated 206', async () => {
        const playerSpy = vi
            .spyOn(innertubeService, 'player')
            .mockResolvedValueOnce({
                playabilityStatus: { status: 'OK' },
                streamingData: {
                    adaptiveFormats: [
                        {
                            bitrate: 131371,
                            contentLength: '700000',
                            itag: 140,
                            mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                            url: 'https://rr1.googlevideo.com/videoplayback?c=ANDROID_VR&itag=140&v=1',
                        },
                    ],
                },
                videoDetails: { author: 'Artist', lengthSeconds: '180', title: 'Track' },
            })
            .mockResolvedValueOnce({
                playabilityStatus: { status: 'OK' },
                streamingData: {
                    adaptiveFormats: [
                        {
                            bitrate: 131371,
                            contentLength: '700000',
                            itag: 140,
                            mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                            url: 'https://rr2.googlevideo.com/videoplayback?c=VISIONOS&itag=140&v=2',
                        },
                    ],
                },
                videoDetails: { author: 'Artist', lengthSeconds: '180', title: 'Track' },
            });

        const fetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(524288), {
                    headers: {
                        'content-range': 'bytes 0-524287/700000',
                        'content-type': 'audio/mp4',
                    },
                    status: 206,
                }),
            )
            .mockResolvedValueOnce(new globalThis.Response('', { status: 403 }))
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(175712), {
                    headers: {
                        'content-range': 'bytes 524288-699999/700000',
                        'content-type': 'audio/mp4',
                    },
                    status: 206,
                }),
            );

        const req = {
            headers: { range: 'bytes=0-' },
            method: 'GET',
            on: vi.fn(),
            params: { id: 'vidChunkRefresh1' },
            query: {},
        } as unknown as Request;
        const res = createMockRes();

        await StreamController.proxyStream(req, res);

        expect(playerSpy).toHaveBeenCalledTimes(2);
        expect(fetchSpy).toHaveBeenCalledTimes(3);
        expect(String(fetchSpy.mock.calls[2][0])).toContain('c=VISIONOS');
        expect((fetchSpy.mock.calls[2][1]?.headers as Record<string, string>)['Range']).toBe(
            'bytes=524288-699999',
        );
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('resumes single-response stream transparently when upstream ends early', async () => {
        vi.spyOn(innertubeService, 'player').mockResolvedValueOnce({
            playabilityStatus: { status: 'OK' },
            streamingData: {
                adaptiveFormats: [
                    {
                        bitrate: 131371,
                        contentLength: '100',
                        itag: 251,
                        mimeType: 'audio/webm; codecs="opus"',
                        url: 'https://rr1.googlevideo.com/videoplayback?c=VISIONOS&itag=251',
                    },
                ],
            },
            videoDetails: { author: 'Artist', lengthSeconds: '180', title: 'Track' },
        });

        const fetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(40), {
                    headers: {
                        'content-length': '100',
                        'content-range': 'bytes 0-99/100',
                        'content-type': 'audio/webm',
                    },
                    status: 206,
                }),
            )
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(60), {
                    headers: {
                        'content-length': '60',
                        'content-range': 'bytes 40-99/100',
                        'content-type': 'audio/webm',
                    },
                    status: 206,
                }),
            );

        const req = {
            headers: { range: 'bytes=0-' },
            method: 'GET',
            on: vi.fn(),
            params: { id: 'vidSingleResume1' },
            query: {},
        } as unknown as Request;
        const res = createMockRes();

        await StreamController.proxyStream(req, res);

        expect(fetchSpy).toHaveBeenCalledTimes(2);
        expect((fetchSpy.mock.calls[1][1]?.headers as Record<string, string>)['Range']).toBe(
            'bytes=40-99',
        );
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('rejects a 200 full-file response during mid-stream Range resume instead of splicing byte 0', async () => {
        vi.spyOn(innertubeService, 'player').mockResolvedValueOnce({
            playabilityStatus: { status: 'OK' },
            streamingData: {
                adaptiveFormats: [
                    {
                        bitrate: 131371,
                        contentLength: '100',
                        itag: 251,
                        mimeType: 'audio/webm; codecs="opus"',
                        url: 'https://rr1.googlevideo.com/videoplayback?c=VISIONOS&itag=251',
                    },
                ],
            },
            videoDetails: { author: 'Artist', lengthSeconds: '180', title: 'Track' },
        });

        vi.spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(40), {
                    headers: {
                        'content-length': '100',
                        'content-range': 'bytes 0-99/100',
                        'content-type': 'audio/webm',
                    },
                    status: 206,
                }),
            )
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(100), {
                    headers: {
                        'content-length': '100',
                        'content-type': 'audio/webm',
                    },
                    status: 200,
                }),
            );

        const req = {
            headers: { range: 'bytes=0-' },
            method: 'GET',
            on: vi.fn(),
            params: { id: 'vidSingleResume1' },
            query: {},
        } as unknown as Request;
        const destroy = vi.fn();
        const res = createMockRes();
        (res as unknown as { destroy: typeof destroy }).destroy = destroy;

        await StreamController.proxyStream(req, res);

        expect(destroy).toHaveBeenCalledTimes(1);
        expect(res.end).not.toHaveBeenCalled();
    });

    it('rotates past a fresh 403-rejected client to the next Innertube client instead of re-requesting it', async () => {
        const futureExpire = Math.floor(Date.now() / 1000) + 3600;
        const playerSpy = vi
            .spyOn(innertubeService, 'player')
            .mockResolvedValueOnce({
                playabilityStatus: { status: 'OK' },
                streamingData: {
                    adaptiveFormats: [
                        {
                            bitrate: 131371,
                            contentLength: '600000',
                            itag: 251,
                            mimeType: 'audio/webm; codecs="opus"',
                            url: `https://rr2.googlevideo.com/videoplayback?c=VISIONOS&itag=251&expire=${futureExpire}`,
                        },
                    ],
                },
                videoDetails: { author: 'Artist', lengthSeconds: '180', title: 'Track' },
            })
            .mockResolvedValueOnce({
                playabilityStatus: { status: 'OK' },
                streamingData: {
                    adaptiveFormats: [
                        {
                            bitrate: 131371,
                            contentLength: '600000',
                            itag: 140,
                            mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                            url: `https://rr3.googlevideo.com/videoplayback?c=ANDROID_VR&itag=140&expire=${futureExpire}`,
                        },
                    ],
                },
                videoDetails: { author: 'Artist', lengthSeconds: '180', title: 'Track' },
            });

        const fetchSpy = vi
            .spyOn(globalThis, 'fetch')
            .mockResolvedValueOnce(new globalThis.Response('', { status: 403 }))
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(524288), {
                    headers: {
                        'content-range': 'bytes 0-524287/600000',
                        'content-type': 'audio/mp4',
                    },
                    status: 206,
                }),
            )
            .mockResolvedValueOnce(
                new globalThis.Response(new Uint8Array(75712), {
                    headers: {
                        'content-range': 'bytes 524288-599999/600000',
                        'content-type': 'audio/mp4',
                    },
                    status: 206,
                }),
            );

        const req = {
            headers: { range: 'bytes=0-' },
            method: 'GET',
            on: vi.fn(),
            params: { id: 'vidRotate403' },
            query: { itag: '251' },
        } as unknown as Request;
        const res = createMockRes();

        await StreamController.proxyStream(req, res);

        expect(playerSpy).toHaveBeenCalledTimes(2);
        expect(playerSpy.mock.calls[0][1]).toBe(CLIENTS.VISIONOS);
        expect(playerSpy.mock.calls[1][1]).toBe(CLIENTS.ANDROID_VR_1_65_10);
        expect(fetchSpy).toHaveBeenCalledTimes(3);
        expect(String(fetchSpy.mock.calls[1][0])).toContain('c=ANDROID_VR');
        expect(res.statusCodeSent).toBe(206);
        expect(res.end).toHaveBeenCalledTimes(1);
    });

    it('evicts poisoned cache entry when every client returns 403', async () => {
        const futureExpire = Math.floor(Date.now() / 1000) + 3600;
        const playerSpy = vi
            .spyOn(innertubeService, 'player')
            .mockImplementation(async (_id, client) => ({
                playabilityStatus: { status: 'OK' },
                streamingData: {
                    adaptiveFormats: [
                        {
                            bitrate: 131371,
                            contentLength: '600000',
                            itag: 251,
                            mimeType: 'audio/webm; codecs="opus"',
                            url: `https://rr2.googlevideo.com/videoplayback?c=${client?.clientName}&itag=251&expire=${futureExpire}`,
                        },
                    ],
                },
                videoDetails: { author: 'Artist', lengthSeconds: '180', title: 'Track' },
            }));

        vi.spyOn(globalThis, 'fetch').mockResolvedValue(
            new globalThis.Response('', { status: 403 }),
        );

        const req = {
            headers: {},
            method: 'GET',
            on: vi.fn(),
            params: { id: 'vidAll403' },
            query: {},
        } as unknown as Request;
        const res = createMockRes();

        await StreamController.proxyStream(req, res);

        expect(playerSpy).toHaveBeenCalledTimes(3);
        expect(res.statusCodeSent).toBe(403);
        expect(streamInfoCache.get('stream_info:vidAll403')).toBeNull();
    });
});
