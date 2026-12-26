import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockIpcHandlers, mockLog, mockState } = vi.hoisted(() => ({
    mockIpcHandlers: new Map<string, (...args: unknown[]) => unknown>(),
    mockLog: {
        debug: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
    },
    mockState: {
        userDataDir: '',
    },
}));

vi.mock('electron', () => ({
    app: {
        getPath: (name: string) => {
            if (name === 'userData') return mockState.userDataDir;
            return os.tmpdir();
        },
    },
    ipcMain: {
        handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
            mockIpcHandlers.set(channel, handler);
        },
    },
}));

vi.mock('/@/main/logger', () => ({
    default: mockLog,
}));

import { cache } from '../src/main/backend/services/cache/cache.service';
import { innertubeService } from '../src/main/backend/services/innertube/innertube.service';
import {
    chooseHlsVariant,
    coalesceFmp4Chunks,
    downloadFmp4HlsVariant,
    type MotionLookupHit,
    parseFmp4HlsPlaylist,
    resetMotionCoverStateForTests,
    resolveFfmpegBinary,
    resolveMotionCover,
} from '../src/main/features/core/artwork/motion-cover';

function createFakeIsoBmffBuffer(totalBytes = 4096, marker = 'test-payload'): Buffer {
    const buf = Buffer.alloc(totalBytes, 0);
    // ftyp box (24 bytes)
    buf.writeUInt32BE(24, 0);
    buf.write('ftyp', 4, 'ascii');
    buf.write('isom', 8, 'ascii');
    buf.writeUInt32BE(512, 12);
    buf.write('isomiso2', 16, 'ascii');
    // moov box (696 bytes -> ends at 720)
    buf.writeUInt32BE(696, 24);
    buf.write('moov', 28, 'ascii');
    // mdat box for the remaining bytes
    buf.writeUInt32BE(totalBytes - 720, 720);
    buf.write('mdat', 724, 'ascii');
    buf.write(marker, 728, 'ascii');
    return buf;
}

describe('motion-cover Windows HLS & fallback support', () => {
    const clipPayload = createFakeIsoBmffBuffer(4096, 'apple-fmp4-video');
    const mp4FallbackPayload = createFakeIsoBmffBuffer(2048, 'direct-mp4-video');
    let server: http.Server;
    let baseUrl = '';
    let rangeHitCount = 0;
    let tempDirs: string[] = [];

    beforeAll(async () => {
        server = http.createServer((req, res) => {
            const urlPath = (req.url || '').split('?')[0];

            if (urlPath === '/master-hevc-preferred-above-target.m3u8') {
                res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
                res.end(
                    [
                        '#EXTM3U',
                        '#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1080x1080,CODECS="hvc1.1.6.L120.90"',
                        '/variant-hevc.m3u8',
                        '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=486x486,CODECS="avc1.640028"',
                        '/apple/fmp4-variant.m3u8',
                        '#EXT-X-STREAM-INF:BANDWIDTH=800000,RESOLUTION=360x360,CODECS="avc1.640028"',
                        '/variant-h264-360.m3u8',
                    ].join('\n'),
                );
                return;
            }

            if (urlPath === '/master-multi-h264.m3u8') {
                res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
                res.end(
                    [
                        '#EXTM3U',
                        '#EXT-X-STREAM-INF:BANDWIDTH=3500000,RESOLUTION=1080x1080,CODECS="avc1.640028"',
                        '/variant-h264-1080.m3u8',
                        '#EXT-X-STREAM-INF:BANDWIDTH=2000000,RESOLUTION=768x768,CODECS="avc1.640028"',
                        '/apple/fmp4-variant.m3u8',
                        '#EXT-X-STREAM-INF:BANDWIDTH=900000,RESOLUTION=486x486,CODECS="avc1.640028"',
                        '/variant-h264-486.m3u8',
                    ].join('\n'),
                );
                return;
            }

            if (urlPath === '/master-ts.m3u8') {
                res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
                res.end(
                    [
                        '#EXTM3U',
                        '#EXT-X-STREAM-INF:BANDWIDTH=1500000,RESOLUTION=768x768,CODECS="avc1.640028"',
                        '/ts-variant.m3u8',
                    ].join('\n'),
                );
                return;
            }

            if (urlPath === '/apple/fmp4-variant.m3u8') {
                res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
                res.end(
                    [
                        '#EXTM3U',
                        '#EXT-X-VERSION:7',
                        '#EXT-X-TARGETDURATION:10',
                        '#EXT-X-MAP:URI="clip-.mp4",BYTERANGE="720@0"',
                        '#EXTINF:5.0,',
                        '#EXT-X-BYTERANGE:1000@720',
                        'clip-.mp4',
                        '#EXTINF:5.0,',
                        '#EXT-X-BYTERANGE:2376',
                        'clip-.mp4',
                        '#EXT-X-ENDLIST',
                    ].join('\n'),
                );
                return;
            }

            if (urlPath === '/split/fmp4-variant.m3u8') {
                res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
                res.end(
                    [
                        '#EXTM3U',
                        '#EXT-X-VERSION:7',
                        '#EXT-X-MAP:URI="init.mp4"',
                        '#EXTINF:5.0,',
                        'seg1.m4s',
                        '#EXTINF:5.0,',
                        'seg2.m4s',
                        '#EXT-X-ENDLIST',
                    ].join('\n'),
                );
                return;
            }

            if (urlPath === '/no-range/fmp4-variant.m3u8') {
                res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
                res.end(
                    [
                        '#EXTM3U',
                        '#EXT-X-VERSION:7',
                        '#EXT-X-MAP:URI="clip-no-range.mp4",BYTERANGE="720@0"',
                        '#EXTINF:5.0,',
                        '#EXT-X-BYTERANGE:1000@1720',
                        'clip-no-range.mp4',
                        '#EXT-X-ENDLIST',
                    ].join('\n'),
                );
                return;
            }

            if (urlPath === '/ts-variant.m3u8') {
                res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl' });
                res.end(
                    [
                        '#EXTM3U',
                        '#EXT-X-VERSION:3',
                        '#EXTINF:5.0,',
                        'seg0.ts',
                        '#EXT-X-ENDLIST',
                    ].join('\n'),
                );
                return;
            }

            if (urlPath === '/apple/clip-.mp4') {
                rangeHitCount += 1;
                const rangeHeader = req.headers.range;
                if (typeof rangeHeader === 'string') {
                    const match = rangeHeader.match(/^bytes=(\d+)-(\d+)$/);
                    if (match) {
                        const start = Number(match[1]);
                        const end = Number(match[2]);
                        const slice = clipPayload.subarray(start, end + 1);
                        res.writeHead(206, {
                            'Content-Length': String(slice.length),
                            'Content-Range': `bytes ${start}-${end}/${clipPayload.length}`,
                            'Content-Type': 'video/mp4',
                        });
                        res.end(slice);
                        return;
                    }
                }
                res.writeHead(200, { 'Content-Length': String(clipPayload.length) });
                res.end(clipPayload);
                return;
            }

            if (urlPath === '/no-range/clip-no-range.mp4') {
                res.writeHead(200, {
                    'Content-Length': String(clipPayload.length),
                    'Content-Type': 'video/mp4',
                });
                res.end(clipPayload);
                return;
            }

            if (urlPath === '/split/init.mp4') {
                const init = clipPayload.subarray(0, 720);
                res.writeHead(200, { 'Content-Length': String(init.length) });
                res.end(init);
                return;
            }

            if (urlPath === '/split/seg1.m4s') {
                const seg1 = clipPayload.subarray(720, 2000);
                res.writeHead(200, { 'Content-Length': String(seg1.length) });
                res.end(seg1);
                return;
            }

            if (urlPath === '/split/seg2.m4s') {
                const seg2 = clipPayload.subarray(2000);
                res.writeHead(200, { 'Content-Length': String(seg2.length) });
                res.end(seg2);
                return;
            }

            if (urlPath === '/fallback.mp4') {
                res.writeHead(200, {
                    'Content-Length': String(mp4FallbackPayload.length),
                    'Content-Type': 'video/mp4',
                });
                res.end(mp4FallbackPayload);
                return;
            }

            res.writeHead(404);
            res.end();
        });

        await new Promise<void>((resolve) => {
            server.listen(0, '127.0.0.1', () => {
                const address = server.address();
                if (address && typeof address !== 'string') {
                    baseUrl = `http://127.0.0.1:${address.port}`;
                }
                resolve();
            });
        });
    });

    afterAll(async () => {
        await new Promise<void>((resolve) => server.close(() => resolve()));
    });

    beforeEach(async () => {
        const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'feishin-motion-cover-'));
        tempDirs.push(dir);
        mockState.userDataDir = dir;
        rangeHitCount = 0;
        resetMotionCoverStateForTests();
        vi.clearAllMocks();
    });

    afterEach(async () => {
        vi.restoreAllMocks();
        for (const dir of tempDirs) {
            await fsp.rm(dir, { force: true, recursive: true }).catch(() => {});
        }
        tempDirs = [];
    });

    describe('chooseHlsVariant', () => {
        it('prefers H.264 below target over higher-resolution HEVC for Windows compatibility', async () => {
            const chosen = await chooseHlsVariant(
                `${baseUrl}/master-hevc-preferred-above-target.m3u8`,
                768,
            );
            expect(chosen).toBe(`${baseUrl}/apple/fmp4-variant.m3u8`);
        });

        it('picks the smallest H.264 variant meeting target resolution', async () => {
            const chosen = await chooseHlsVariant(`${baseUrl}/master-multi-h264.m3u8`, 768);
            expect(chosen).toBe(`${baseUrl}/apple/fmp4-variant.m3u8`);
        });
    });

    describe('parseFmp4HlsPlaylist & coalesceFmp4Chunks', () => {
        it('parses EXT-X-MAP + explicit and implicit EXT-X-BYTERANGE and coalesces contiguous chunks', () => {
            const playlist = [
                '#EXTM3U',
                '#EXT-X-VERSION:7',
                '#EXT-X-MAP:URI="clip-.mp4",BYTERANGE="720@0"',
                '#EXTINF:5.0,',
                '#EXT-X-BYTERANGE:1000@720',
                'clip-.mp4',
                '#EXTINF:5.0,',
                '#EXT-X-BYTERANGE:2376',
                'clip-.mp4',
                '#EXT-X-ENDLIST',
            ].join('\n');

            const chunks = parseFmp4HlsPlaylist(playlist, 'https://cdn.example.com/hls/v.m3u8');
            expect(chunks).toEqual([
                { length: 720, offset: 0, url: 'https://cdn.example.com/hls/clip-.mp4' },
                { length: 1000, offset: 720, url: 'https://cdn.example.com/hls/clip-.mp4' },
                { length: 2376, offset: 1720, url: 'https://cdn.example.com/hls/clip-.mp4' },
            ]);

            expect(coalesceFmp4Chunks(chunks!)).toEqual([
                { length: 4096, offset: 0, url: 'https://cdn.example.com/hls/clip-.mp4' },
            ]);
        });

        it('rejects encrypted playlists and MPEG-TS playlists', () => {
            const encrypted = [
                '#EXTM3U',
                '#EXT-X-KEY:METHOD=AES-128,URI="key.bin"',
                '#EXT-X-MAP:URI="init.mp4"',
                '#EXTINF:4.0,',
                'seg1.m4s',
            ].join('\n');
            expect(parseFmp4HlsPlaylist(encrypted, `${baseUrl}/v.m3u8`)).toBeNull();

            const mpegTs = ['#EXTM3U', '#EXTINF:4.0,', 'seg1.ts', '#EXT-X-ENDLIST'].join('\n');
            expect(parseFmp4HlsPlaylist(mpegTs, `${baseUrl}/v.m3u8`)).toBeNull();
        });
    });

    describe('downloadFmp4HlsVariant', () => {
        it('downloads coalesced byte-range fMP4 via single HTTP 206 request without ffmpeg', async () => {
            const dest = path.join(mockState.userDataDir, 'single-range.mp4');
            const status = await downloadFmp4HlsVariant(`${baseUrl}/apple/fmp4-variant.m3u8`, dest);

            expect(status).toBe('downloaded');
            expect(rangeHitCount).toBe(1);
            const written = await fsp.readFile(dest);
            expect(written.equals(clipPayload)).toBe(true);
        });

        it('assembles multi-segment init.mp4 + .m4s playlist without byte ranges', async () => {
            const dest = path.join(mockState.userDataDir, 'split.mp4');
            const status = await downloadFmp4HlsVariant(`${baseUrl}/split/fmp4-variant.m3u8`, dest);

            expect(status).toBe('downloaded');
            const written = await fsp.readFile(dest);
            expect(written.equals(clipPayload)).toBe(true);
        });

        it('handles servers that ignore Range and return HTTP 200', async () => {
            const dest = path.join(mockState.userDataDir, 'no-range.mp4');
            const status = await downloadFmp4HlsVariant(
                `${baseUrl}/no-range/fmp4-variant.m3u8`,
                dest,
            );

            expect(status).toBe('downloaded');
            const expected = Buffer.concat([
                clipPayload.subarray(0, 720),
                clipPayload.subarray(1720, 2720),
            ]);
            const written = await fsp.readFile(dest);
            expect(written.equals(expected)).toBe(true);
        });

        it('returns not_fmp4 for MPEG-TS playlists', async () => {
            const dest = path.join(mockState.userDataDir, 'ts.mp4');
            const status = await downloadFmp4HlsVariant(`${baseUrl}/ts-variant.m3u8`, dest);

            expect(status).toBe('not_fmp4');
            expect(fs.existsSync(dest)).toBe(false);
        });
    });

    describe('resolveFfmpegBinary & resolveMotionCover', () => {
        const stubMissingFfmpeg = () => {
            const origStatSync = fs.statSync;
            vi.spyOn(fs, 'statSync').mockImplementation(
                (...args: Parameters<typeof fs.statSync>) => {
                    const targetPath = String(args[0]);
                    if (/ffmpeg(?:\.exe)?$/i.test(targetPath)) {
                        const err = new Error('ENOENT') as NodeJS.ErrnoException;
                        err.code = 'ENOENT';
                        throw err;
                    }
                    return origStatSync.apply(fs, args);
                },
            );
        };

        it('returns null from resolveFfmpegBinary when no ffmpeg executable exists on disk', () => {
            stubMissingFfmpeg();
            expect(resolveFfmpegBinary()).toBeNull();
        });

        it('resolves Apple-style HLS motion covers on systems without ffmpeg installed', async () => {
            stubMissingFfmpeg();

            const result = await resolveMotionCover(
                { album: 'Album', artist: 'Artist', title: 'Song' },
                [
                    async (): Promise<MotionLookupHit> => ({
                        kind: 'hls',
                        source: 'apple',
                        tall: false,
                        url: `${baseUrl}/master-hevc-preferred-above-target.m3u8`,
                    }),
                ],
            );

            expect(result).not.toBeNull();
            expect(result?.source).toBe('apple');
            expect(result?.url).toMatch(/^feishin-media:\/\/motion-cover\/[a-f0-9]{20}\.mp4$/);

            const filename = result!.url.split('/').pop()!;
            const cachedFile = await fsp.readFile(
                path.join(mockState.userDataDir, 'motion-covers', filename),
            );
            expect(cachedFile.equals(clipPayload)).toBe(true);
        });

        it('falls back to subsequent providers when first provider yields non-fMP4 HLS without ffmpeg', async () => {
            stubMissingFfmpeg();

            const result = await resolveMotionCover(
                { album: 'Album', artist: 'Artist', title: 'Fallback Song' },
                [
                    async (): Promise<MotionLookupHit> => ({
                        kind: 'hls',
                        source: 'm8tec',
                        tall: false,
                        url: `${baseUrl}/master-ts.m3u8`,
                    }),
                    async (): Promise<MotionLookupHit> => ({
                        kind: 'mp4',
                        source: 'tidal',
                        tall: false,
                        url: `${baseUrl}/fallback.mp4`,
                    }),
                ],
            );

            expect(result).not.toBeNull();
            expect(result?.source).toBe('tidal');

            const filename = result!.url.split('/').pop()!;
            const cachedFile = await fsp.readFile(
                path.join(mockState.userDataDir, 'motion-covers', filename),
            );
            expect(cachedFile.equals(mp4FallbackPayload)).toBe(true);
        });

        it('re-resolves via fallback provider if a cached hit clip becomes unavailable', async () => {
            stubMissingFfmpeg();

            const cacheDir = path.join(mockState.userDataDir, 'motion-covers');
            await fsp.mkdir(cacheDir, { recursive: true });
            await fsp.writeFile(
                path.join(cacheDir, 'index.json'),
                JSON.stringify({
                    'stale song|artist|album': {
                        at: Date.now(),
                        found: {
                            kind: 'mp4',
                            source: 'apple',
                            tall: false,
                            url: `${baseUrl}/missing-404.mp4`,
                        },
                    },
                }),
                'utf8',
            );

            const result = await resolveMotionCover(
                { album: 'Album', artist: 'Artist', title: 'Stale Song' },
                [
                    async () => null,
                    async (): Promise<MotionLookupHit> => ({
                        kind: 'mp4',
                        source: 'community',
                        tall: true,
                        url: `${baseUrl}/fallback.mp4`,
                    }),
                ],
            );

            expect(result).not.toBeNull();
            expect(result?.source).toBe('community');
            expect(result?.tall).toBe(true);
        });

        it('returns null immediately without calling providers for single releases', async () => {
            const provider = vi.fn(async () => ({
                kind: 'mp4' as const,
                source: 'tidal',
                tall: false,
                url: `${baseUrl}/fallback.mp4`,
            }));

            expect(
                await resolveMotionCover(
                    { album: 'Timeless - Single', artist: 'The Weeknd', title: 'Timeless' },
                    [provider],
                ),
            ).toBeNull();
            expect(
                await resolveMotionCover(
                    { album: 'Wake Me Up (Single)', artist: 'The Weeknd', title: 'Wake Me Up' },
                    [provider],
                ),
            ).toBeNull();
            expect(
                await resolveMotionCover(
                    {
                        album: 'Timeless - Single (feat. Playboi Carti)',
                        artist: 'The Weeknd',
                        title: 'Timeless',
                    },
                    [provider],
                ),
            ).toBeNull();
            expect(
                await resolveMotionCover({ album: '', artist: 'The Weeknd', title: 'Timeless' }, [
                    provider,
                ]),
            ).toBeNull();
            expect(
                await resolveMotionCover(
                    { album: 'Unknown Album', artist: 'The Weeknd', title: 'Timeless' },
                    [provider],
                ),
            ).toBeNull();
            expect(provider).not.toHaveBeenCalled();
        });

        it('invalidates legacy v1 cached hits and re-resolves via providers', async () => {
            stubMissingFfmpeg();

            const cacheDir = path.join(mockState.userDataDir, 'motion-covers');
            await fsp.mkdir(cacheDir, { recursive: true });
            await fsp.writeFile(
                path.join(cacheDir, 'index.json'),
                JSON.stringify({
                    'legacy song|artist|real album': {
                        at: Date.now(),
                        found: {
                            kind: 'mp4',
                            source: 'apple',
                            tall: false,
                            url: `${baseUrl}/fallback.mp4`,
                        },
                    },
                }),
                'utf8',
            );

            const provider = vi.fn(async () => null);
            const res = await resolveMotionCover(
                { album: 'Real Album', artist: 'Artist', title: 'Legacy Song' },
                [provider],
            );

            expect(res).toBeNull();
            expect(provider).toHaveBeenCalledTimes(1);
        });

        it('rejects single and mismatched-album Apple song-level editorial videos and prefers album video', async () => {
            stubMissingFfmpeg();

            const jwtHeader = Buffer.from(JSON.stringify({ alg: 'ES256', typ: 'JWT' })).toString(
                'base64url',
            );
            const jwtPayload = Buffer.from(
                JSON.stringify({
                    exp: Math.floor(Date.now() / 1000) + 3600,
                    iss: 'WebPlay',
                }),
            ).toString('base64url');
            const fakeJwt = `${jwtHeader}.${jwtPayload}.sig`;

            const realFetch = globalThis.fetch;
            vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
                const url = String(input);
                if (url === 'https://music.apple.com/us/browse') {
                    return new Response('<script src="/assets/index-test.js"></script>', {
                        status: 200,
                    });
                }
                if (url === 'https://music.apple.com/assets/index-test.js') {
                    return new Response(`const t="${fakeJwt}";`, { status: 200 });
                }
                if (url.includes('/v1/catalog/us/search?')) {
                    const searchTerm = decodeURIComponent(
                        new URL(url).searchParams.get('term') || '',
                    );
                    if (searchTerm.includes('Hurry Up Tomorrow')) {
                        return new Response(
                            JSON.stringify({
                                resources: {
                                    albums: {
                                        '999': {
                                            attributes: {
                                                editorialVideo: {
                                                    motionDetailSquare: {
                                                        video: `${baseUrl}/master-multi-h264.m3u8`,
                                                    },
                                                },
                                                isSingle: false,
                                                name: 'Hurry Up Tomorrow',
                                                trackCount: 22,
                                            },
                                        },
                                    },
                                },
                                results: {
                                    songs: {
                                        data: [
                                            {
                                                attributes: {
                                                    albumName: 'Timeless',
                                                    artistName: 'The Weeknd',
                                                    editorialVideo: {
                                                        motionDetailSquare: {
                                                            video: 'https://single.invalid/bad.m3u8',
                                                        },
                                                    },
                                                    name: 'Timeless',
                                                    url: 'https://music.apple.com/us/album/timeless/111?i=1',
                                                },
                                                relationships: {
                                                    albums: { data: [{ id: '111' }] },
                                                },
                                            },
                                            {
                                                attributes: {
                                                    albumName: 'Hurry Up Tomorrow',
                                                    artistName: 'The Weeknd',
                                                    editorialVideo: {
                                                        motionDetailSquare: {
                                                            video: 'https://song.invalid/wrong.m3u8',
                                                        },
                                                    },
                                                    name: 'Timeless',
                                                    url: 'https://music.apple.com/us/album/hurry-up-tomorrow/999?i=2',
                                                },
                                                relationships: {
                                                    albums: { data: [{ id: '999' }] },
                                                },
                                            },
                                        ],
                                    },
                                },
                            }),
                            { headers: { 'Content-Type': 'application/json' }, status: 200 },
                        );
                    }
                    // Single with 2 tracks and no "- Single" suffix, missing inline resources.albums
                    return new Response(
                        JSON.stringify({
                            results: {
                                songs: {
                                    data: [
                                        {
                                            attributes: {
                                                albumName: 'Secret Single',
                                                artistName: 'The Weeknd',
                                                editorialVideo: {
                                                    motionDetailSquare: {
                                                        video: 'https://single.invalid/leak.m3u8',
                                                    },
                                                },
                                                name: 'Secret Single',
                                                url: 'https://music.apple.com/us/album/secret-single/222?i=3',
                                            },
                                            relationships: {
                                                albums: { data: [{ id: '222' }] },
                                            },
                                        },
                                    ],
                                },
                            },
                        }),
                        { headers: { 'Content-Type': 'application/json' }, status: 200 },
                    );
                }
                if (url.includes('/v1/catalog/us/albums/222?')) {
                    return new Response(
                        JSON.stringify({
                            data: [
                                {
                                    attributes: {
                                        isSingle: true,
                                        name: 'Secret Single',
                                        trackCount: 2,
                                    },
                                },
                            ],
                        }),
                        { headers: { 'Content-Type': 'application/json' }, status: 200 },
                    );
                }
                if (
                    url.includes('vivimusicanvas') ||
                    url.includes('m8tec') ||
                    url.includes('tidal')
                ) {
                    return new Response(JSON.stringify({}), { status: 404 });
                }
                return realFetch(input, init);
            });

            const singleRes = await resolveMotionCover({
                album: 'Secret Single',
                artist: 'The Weeknd',
                title: 'Secret Single',
            });
            expect(singleRes).toBeNull();

            const albumRes = await resolveMotionCover({
                album: 'Hurry Up Tomorrow',
                artist: 'The Weeknd',
                title: 'Timeless',
            });
            expect(albumRes).not.toBeNull();
            expect(albumRes?.source).toBe('apple');
        });

        it('blocks MPREb singles via YouTube Music releaseType even without "- Single" in title and evicts stale cache hits', async () => {
            stubMissingFfmpeg();
            const singleId = 'MPREb_single_test_1';
            const albumId = 'MPREb_album_test_1';
            cache.delete(`motion-single:${singleId}`);
            cache.delete(`motion-single:${albumId}`);
            cache.delete(`album:${singleId}`);
            cache.delete(`album:${albumId}`);
            cache.delete(`album-summary-meta:${singleId}`);
            cache.delete(`album-summary-meta:${albumId}`);

            const cacheDir = path.join(mockState.userDataDir, 'motion-covers');
            await fsp.mkdir(cacheDir, { recursive: true });
            await fsp.writeFile(
                path.join(cacheDir, 'index.json'),
                JSON.stringify({
                    'dancing in the flames|the weeknd|dancing in the flames': {
                        at: Date.now(),
                        found: {
                            kind: 'mp4',
                            source: 'apple',
                            tall: false,
                            url: `${baseUrl}/fallback.mp4`,
                        },
                    },
                }),
                'utf8',
            );

            vi.spyOn(innertubeService, 'browse').mockImplementation(async (browseId) => {
                if (browseId === singleId) {
                    return {
                        header: {
                            musicResponsiveHeaderRenderer: {
                                subtitle: {
                                    runs: [{ text: 'Single' }, { text: ' • ' }, { text: '2024' }],
                                },
                                title: { runs: [{ text: 'Dancing In The Flames' }] },
                            },
                        },
                    };
                }
                return {
                    contents: {
                        twoColumnBrowseResultsRenderer: {
                            secondaryContents: {
                                sectionListRenderer: {
                                    contents: [
                                        {
                                            musicShelfRenderer: {
                                                contents: Array.from({ length: 2 }, (_, idx) => ({
                                                    musicResponsiveListItemRenderer: {
                                                        flexColumns: [],
                                                        playlistItemData: {
                                                            videoId: `vid_${idx}`,
                                                        },
                                                    },
                                                })),
                                            },
                                        },
                                    ],
                                },
                            },
                        },
                    },
                    header: {
                        musicResponsiveHeaderRenderer: {
                            subtitle: {
                                runs: [{ text: 'Album' }, { text: ' • ' }, { text: '2016' }],
                            },
                            title: { runs: [{ text: 'Starboy' }] },
                        },
                    },
                };
            });

            const provider = vi.fn(async () => ({
                kind: 'mp4' as const,
                source: 'tidal',
                tall: false,
                url: `${baseUrl}/fallback.mp4`,
            }));

            const singleRes = await resolveMotionCover(
                {
                    album: 'Dancing In The Flames',
                    albumId: singleId,
                    artist: 'The Weeknd',
                    title: 'Dancing In The Flames',
                },
                [provider],
            );
            expect(singleRes).toBeNull();
            expect(provider).not.toHaveBeenCalled();

            const albumRes = await resolveMotionCover(
                {
                    album: 'Starboy',
                    albumId,
                    artist: 'The Weeknd',
                    title: 'Starboy',
                },
                [provider],
            );
            expect(albumRes).not.toBeNull();
            expect(provider).toHaveBeenCalledTimes(1);
        });
    });
});
