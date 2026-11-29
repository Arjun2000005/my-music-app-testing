import type { Request, Response } from 'express';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { StreamController } from '../src/main/backend/controllers/stream.controller';
import { cache } from '../src/main/backend/services/cache/cache.service';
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
        cache.delete('stream_info:vidFallback1');
        cache.delete('stream_info:2h8M185Yoeo');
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
});
