import type { Request, Response } from 'express';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { StreamController } from '../src/main/backend/controllers/stream.controller';
import { streamInfoCache } from '../src/main/backend/services/cache/cache.service';
import { CLIENTS } from '../src/main/backend/services/innertube/clients';
import { innertubeService } from '../src/main/backend/services/innertube/innertube.service';
import { parsePlayerResponse } from '../src/main/backend/services/innertube/parsers/player.parser';

function buildPlayerPayload(videoId: string, withVideoFormats = true) {
    return {
        playabilityStatus: { status: 'OK' },
        streamingData: {
            adaptiveFormats: [
                {
                    audioChannels: 2,
                    audioQuality: 'AUDIO_QUALITY_MEDIUM',
                    audioSampleRate: '44100',
                    bitrate: 130000,
                    contentLength: '123456',
                    itag: 140,
                    mimeType: 'audio/mp4; codecs="mp4a.40.2"',
                    url: `https://rr1---sn-test.googlevideo.com/videoplayback?c=ANDROID&id=${videoId}&itag=140`,
                },
                ...(withVideoFormats
                    ? [
                          {
                              bitrate: 420000,
                              contentLength: '1500000',
                              fps: 30,
                              height: 360,
                              itag: 134,
                              mimeType: 'video/mp4; codecs="avc1.4d401e"',
                              qualityLabel: '360p',
                              url: `https://rr1---sn-test.googlevideo.com/videoplayback?c=ANDROID&id=${videoId}&itag=134`,
                              width: 640,
                          },
                          {
                              bitrate: 2100000,
                              contentLength: '5000000',
                              fps: 30,
                              height: 1080,
                              itag: 399,
                              mimeType: 'video/mp4; codecs="av01.0.08M.08"',
                              qualityLabel: '1080p',
                              url: `https://rr1---sn-test.googlevideo.com/videoplayback?c=ANDROID&id=${videoId}&itag=399`,
                              width: 1920,
                          },
                          {
                              bitrate: 2400000,
                              contentLength: '5000000',
                              fps: 30,
                              height: 1080,
                              itag: 248,
                              mimeType: 'video/webm; codecs="vp9"',
                              qualityLabel: '1080p',
                              url: `https://rr1---sn-test.googlevideo.com/videoplayback?c=ANDROID&id=${videoId}&itag=248`,
                              width: 1920,
                          },
                          {
                              bitrate: 2200000,
                              contentLength: '5000000',
                              fps: 30,
                              height: 1080,
                              itag: 137,
                              mimeType: 'video/mp4; codecs="avc1.640028"',
                              qualityLabel: '1080p',
                              url: `https://rr1---sn-test.googlevideo.com/videoplayback?c=ANDROID&id=${videoId}&itag=137`,
                              width: 1920,
                          },
                          {
                              bitrate: 1200000,
                              contentLength: '3000000',
                              fps: 60,
                              height: 720,
                              itag: 298,
                              mimeType: 'video/mp4; codecs="avc1.4d4020"',
                              qualityLabel: '720p60',
                              url: `https://rr1---sn-test.googlevideo.com/videoplayback?c=ANDROID&id=${videoId}&itag=298`,
                              width: 1280,
                          },
                          {
                              bitrate: 14000000,
                              contentLength: '25000000',
                              fps: 30,
                              height: 2160,
                              itag: 313,
                              mimeType: 'video/webm; codecs="vp9"',
                              qualityLabel: '2160p',
                              url: `https://rr1---sn-test.googlevideo.com/videoplayback?c=ANDROID&id=${videoId}&itag=313`,
                              width: 3840,
                          },
                      ]
                    : []),
            ],
            formats: withVideoFormats
                ? [
                      {
                          bitrate: 500000,
                          contentLength: '1600000',
                          fps: 30,
                          height: 360,
                          itag: 18,
                          mimeType: 'video/mp4; codecs="avc1.42001E, mp4a.40.2"',
                          qualityLabel: '360p',
                          url: `https://rr1---sn-test.googlevideo.com/videoplayback?c=ANDROID&id=${videoId}&itag=18`,
                          width: 640,
                      },
                  ]
                : [],
        },
        videoDetails: {
            author: 'Test Artist',
            channelId: 'UCtest123',
            lengthSeconds: '215',
            thumbnail: {
                thumbnails: [
                    { height: 720, url: 'https://i.ytimg.com/vi/vid/hq720.jpg', width: 1280 },
                ],
            },
            title: 'Test Live Performance',
        },
    };
}

function createMockResponse() {
    let statusCode = 200;
    let jsonPayload: unknown;
    const headers: Record<string, string> = {};
    const chunks: Uint8Array[] = [];

    const res = {
        destroy: vi.fn(),
        end: vi.fn(() => {
            res.writableFinished = true;
        }),
        getHeaders: () => headers,
        getJson: () => jsonPayload,
        getStatus: () => statusCode,
        getWrittenText: () => Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf8'),
        headersSent: false,
        json: vi.fn((payload: unknown) => {
            jsonPayload = payload;
            res.headersSent = true;
            return res;
        }),
        off: vi.fn(),
        once: vi.fn(),
        redirect: vi.fn(),
        setHeader: vi.fn((key: string, value: string) => {
            headers[key.toLowerCase()] = String(value);
        }),
        status: vi.fn((code: number) => {
            statusCode = code;
            return res;
        }),
        writableFinished: false,
        write: vi.fn((chunk: Uint8Array) => {
            chunks.push(chunk);
            return true;
        }),
    };

    return res;
}

describe('parsePlayerResponse video formats', () => {
    it('deduplicates tiers, prefers adaptive over muxed, ranks avc1 > vp9 > av01, and sorts descending', () => {
        const parsed = parsePlayerResponse(buildPlayerPayload('vid-parse-1', true), 'vid-parse-1');

        expect(parsed.formats.map((f) => f.itag)).toEqual([140]);
        expect(parsed.videoFormats).toBeDefined();
        expect(
            parsed.videoFormats?.map((f) => [f.qualityLabel, f.itag, f.codec, f.isMuxed]),
        ).toEqual([
            ['2160p', 313, 'vp9', false],
            ['1080p', 137, 'avc1.640028', false],
            ['720p60', 298, 'avc1.4d4020', false],
            ['360p', 134, 'avc1.4d401e', false],
        ]);
    });
});

describe('StreamController video routing', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
        streamInfoCache.clear();
    });

    it('uses CLIENTS.ANDROID first when query.video=1 and preserves default VISIONOS order for audio', async () => {
        const playerSpy = vi
            .spyOn(innertubeService, 'player')
            .mockImplementation(async (videoId: string) => buildPlayerPayload(videoId, true));

        const videoReq = {
            params: { id: 'vid-route-1' },
            query: { video: '1' },
        } as unknown as Request;
        const videoRes = createMockResponse();

        await StreamController.getStreamInfo(videoReq, videoRes as unknown as Response);

        expect(playerSpy).toHaveBeenCalledTimes(1);
        expect(playerSpy.mock.calls[0]?.[1]).toBe(CLIENTS.ANDROID);
        expect(videoRes.getStatus()).toBe(200);
        const videoJson = videoRes.getJson() as { videoFormats?: Array<{ itag: number }> };
        expect(videoJson.videoFormats?.map((f) => f.itag)).toEqual([313, 137, 298, 134]);

        playerSpy.mockClear();

        const audioReq = {
            params: { id: 'aud-route-1' },
            query: {},
        } as unknown as Request;
        const audioRes = createMockResponse();

        await StreamController.getStreamInfo(audioReq, audioRes as unknown as Response);

        expect(playerSpy).toHaveBeenCalledTimes(1);
        expect(playerSpy.mock.calls[0]?.[1]).toBe(CLIENTS.VISIONOS);
        expect(audioRes.getStatus()).toBe(200);
    });

    it('refreshes audio-only cache when proxyStream requests a video itag and fetches 1MB chunks as ANDROID', async () => {
        streamInfoCache.set(
            'stream_info:vid-proxy-1',
            parsePlayerResponse(buildPlayerPayload('vid-proxy-1', false), 'vid-proxy-1'),
            3600,
        );

        const playerSpy = vi
            .spyOn(innertubeService, 'player')
            .mockImplementation(async (videoId: string) => buildPlayerPayload(videoId, true));

        const mockFetch = vi.fn().mockImplementation(
            async () =>
                new globalThis.Response(new Uint8Array([1, 2, 3, 4]), {
                    headers: {
                        'content-length': '4',
                        'content-range': 'bytes 0-3/4',
                        'content-type': 'video/mp4',
                    },
                    status: 206,
                }),
        );
        vi.stubGlobal('fetch', mockFetch);

        const req = {
            headers: { range: 'bytes=0-' },
            method: 'GET',
            params: { id: 'vid-proxy-1' },
            query: { itag: '137' },
        } as unknown as Request;
        const res = createMockResponse();

        await StreamController.proxyStream(req, res as unknown as Response);

        expect(playerSpy).toHaveBeenCalledWith('vid-proxy-1', CLIENTS.ANDROID);
        expect(mockFetch).toHaveBeenCalledTimes(1);

        const [upstreamUrl, init] = mockFetch.mock.calls[0] as [
            string,
            { headers: Record<string, string> },
        ];
        expect(upstreamUrl).toContain('itag=137');
        expect(init.headers['User-Agent']).toBe(CLIENTS.ANDROID.userAgent);
        expect(init.headers.Range).toBe(`bytes=0-${1024 * 1024 - 1}`);
        expect(res.getStatus()).toBe(206);
        expect(res.getHeaders()['content-type']).toBe('video/mp4');
    });
});
