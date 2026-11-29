import type { Request, Response } from 'express';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { LyricsController } from '../../src/main/backend/controllers/lyrics.controller';
import { innertubeService } from '../../src/main/backend/services/innertube/innertube.service';
import { normalizeTrackQuery } from '../../src/main/backend/services/lyrics-v2/normalize';
import { LyricsOrchestrator } from '../../src/main/backend/services/lyrics-v2/orchestrator';
import { parseSpicyLyricsToLyrics } from '../../src/main/backend/services/lyrics-v2/parsers/richsync.parser';
import { SpicyLyricsProvider } from '../../src/main/backend/services/lyrics-v2/providers/spicylyrics.provider';
import { UnisonProvider } from '../../src/main/backend/services/lyrics-v2/providers/unison.provider';
import {
    parseYouTubeTimedTextXml,
    selectBestCaptionTrack,
    YouTubeSubtitleProvider,
} from '../../src/main/backend/services/lyrics-v2/providers/youtube.provider';
import { ProviderRegistry } from '../../src/main/backend/services/lyrics-v2/registry';
import { resetSharedOrchestrator } from '../../src/main/backend/services/lyrics-v2/shared-engine';

describe('Enhanced Provider Parsers, Fallbacks, Validation & Faults', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        resetSharedOrchestrator();
    });

    describe('SpicyLyrics RichSync Parser & Provider', () => {
        it('parses Body envelope, Lead.Syllables, IsPartOfWord spacing, Background groups, OppositeAligned, and TransliteratedText', () => {
            const payload = {
                Body: {
                    Content: [
                        {
                            Background: [
                                {
                                    EndTime: 4.1,
                                    StartTime: 3.1,
                                    Syllables: [
                                        {
                                            EndTime: 3.6,
                                            IsPartOfWord: false,
                                            StartTime: 3.1,
                                            Text: 'yeah',
                                        },
                                        {
                                            EndTime: 4.1,
                                            IsPartOfWord: false,
                                            StartTime: 3.6,
                                            Text: 'oh',
                                        },
                                    ],
                                },
                            ],
                            Lead: {
                                EndTime: 3.0,
                                StartTime: 1.0,
                                Syllables: [
                                    {
                                        EndTime: 1.4,
                                        IsPartOfWord: true,
                                        StartTime: 1.0,
                                        Text: 'Hel',
                                    },
                                    {
                                        EndTime: 1.9,
                                        IsPartOfWord: false,
                                        StartTime: 1.4,
                                        Text: 'lo',
                                    },
                                    {
                                        EndTime: 3.0,
                                        IsPartOfWord: false,
                                        StartTime: 2.0,
                                        Text: 'world',
                                    },
                                ],
                                TransliteratedText: 'he-lo werld',
                            },
                            OppositeAligned: true,
                        },
                    ],
                    Type: 'Syllable',
                    UploadAttribution: {
                        Maker: { username: 'maker1' },
                        Uploader: { username: 'up1' },
                    },
                },
            };

            const parsed = parseSpicyLyricsToLyrics(payload, 'SpicyLyrics');
            expect(parsed).not.toBeNull();
            expect(parsed!.syncLevel).toBe('syllable');
            expect(parsed!.attribution).toBe('SpicyLyrics (maker1 / up1)');
            expect(parsed!.lines[0].text).toBe('Hello world');
            expect(parsed!.lines[0].startMs).toBe(1000);
            expect(parsed!.lines[0].endMs).toBe(3000);
            expect(parsed!.lines[0].side).toBe('end');
            expect(parsed!.lines[0].agent).toBe('v2');
            expect(parsed!.lines[0].romanization).toBe('he-lo werld');
            expect(parsed!.lines[0].words?.map((w) => w.text)).toEqual(['Hel', 'lo ', 'world']);
            expect(parsed!.lines[0].bgText).toBe('yeah oh');
            expect(parsed!.lines[0].bgWords?.map((w) => w.text)).toEqual(['yeah ', 'oh']);
        });

        it('preserves compatibility with unwrapped Line, Static, and integer millisecond payloads', () => {
            const legacyMs = parseSpicyLyricsToLyrics(
                {
                    Body: {
                        Content: [
                            {
                                Lead: {
                                    StartTime: 0,
                                    Syllables: [{ EndTime: 1000, StartTime: 0, Text: 'Test' }],
                                },
                            },
                        ],
                        Type: 'Syllable',
                    },
                },
                'SpicyLyrics',
            );
            expect(legacyMs?.lines[0].words?.[0]).toMatchObject({
                endMs: 1000,
                startMs: 0,
                text: 'Test',
            });

            const lineMode = parseSpicyLyricsToLyrics(
                {
                    Content: [
                        {
                            EndTime: 15.5,
                            OppositeAligned: false,
                            StartTime: 12.2,
                            Text: 'Line one',
                            TransliteratedText: 'L1',
                        },
                    ],
                    Type: 'Line',
                },
                'SpicyLyrics',
            );
            expect(lineMode?.syncLevel).toBe('line');
            expect(lineMode?.lines.some((l) => l.isGap)).toBe(true);
            const sungLine = lineMode?.lines.find((l) => !l.isGap);
            expect(sungLine).toMatchObject({
                endMs: 15500,
                romanization: 'L1',
                startMs: 12200,
                text: 'Line one',
            });

            const staticMode = parseSpicyLyricsToLyrics(
                {
                    Content: [{ Text: 'Plain one' }, { Text: 'Plain two' }],
                    Type: 'Static',
                },
                'SpicyLyrics',
            );
            expect(staticMode?.syncLevel).toBe('plain');
            expect(staticMode?.lines.map((l) => l.text)).toEqual(['Plain one', 'Plain two']);

            const translated = parseSpicyLyricsToLyrics(
                {
                    Body: {
                        Content: [
                            {
                                Lead: {
                                    EndTime: 3.0,
                                    StartTime: 1.0,
                                    Syllables: [
                                        {
                                            EndTime: 2.0,
                                            IsPartOfWord: true,
                                            StartTime: 1.0,
                                            Text: 'こ',
                                            TransliteratedIsPartOfWord: true,
                                            TransliteratedText: 'ko',
                                        },
                                        {
                                            EndTime: 3.0,
                                            IsPartOfWord: false,
                                            StartTime: 2.0,
                                            Text: 'れ',
                                            TransliteratedIsPartOfWord: false,
                                            TransliteratedText: 're',
                                        },
                                    ],
                                    TranslatedText: 'this',
                                },
                            },
                        ],
                        Type: 'Syllable',
                    },
                },
                'SpicyLyrics',
            );
            expect(translated?.lines[0].romanization).toBe('kore');
            expect(translated?.lines[0].translation).toBe('this');
        });

        it('SpicyLyricsProvider requires API key, searches /v1/tracks/search, validates candidates, and handles variant fallback + faults', async () => {
            const q = normalizeTrackQuery({
                artist: 'Ed Sheeran',
                durationSec: 234,
                isrc: 'GBAHS1700003',
                title: 'Shape of You',
            });

            // Missing key -> immediate not_found without network, search() -> []
            const fetchSpy = vi.spyOn(globalThis, 'fetch');
            const noKey = await SpicyLyricsProvider.fetch(q, new AbortController().signal);
            expect(noKey.kind).toBe('not_found');
            expect(await SpicyLyricsProvider.search!(q, new AbortController().signal)).toEqual([]);
            expect(fetchSpy).not.toHaveBeenCalled();

            // Key configured -> /v1/tracks/search -> variant fallback on 404 -> /v1/lyrics/{id} with Bearer header
            fetchSpy
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            Body: {
                                results: [
                                    {
                                        artists: ['Cover Band'],
                                        duration: 234,
                                        id: 'coverWrongId1234567890',
                                        tier: 'other_artist',
                                        title: 'Shape of You',
                                        variants: [],
                                    },
                                    {
                                        artists: ['Ed Sheeran'],
                                        duration: 234,
                                        id: '7qiZfU4dY1lWllzX7mPBI3',
                                        ids: {
                                            isrc: 'GBAHS1700003',
                                            spotify: '7qiZfU4dY1lWllzX7mPBI3',
                                        },
                                        tier: 'exact',
                                        title: 'Shape of You',
                                        variants: [
                                            {
                                                album: 'Deluxe',
                                                duration: 234,
                                                id: 'variantSpotifyId123456',
                                            },
                                        ],
                                    },
                                ],
                            },
                            Status: 200,
                        }),
                        { status: 200 },
                    ),
                )
                .mockResolvedValueOnce(
                    new Response(JSON.stringify({ Body: { error: 'lyrics_not_found' } }), {
                        status: 404,
                    }),
                )
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            Body: {
                                Content: [
                                    {
                                        Lead: {
                                            EndTime: 2.5,
                                            StartTime: 1.0,
                                            Syllables: [
                                                {
                                                    EndTime: 2.5,
                                                    IsPartOfWord: false,
                                                    StartTime: 1.0,
                                                    Text: 'Club',
                                                },
                                            ],
                                        },
                                    },
                                ],
                                ids: { isrc: 'GBAHS1700003', spotify: 'variantSpotifyId123456' },
                                Type: 'Syllable',
                            },
                        }),
                        { status: 200 },
                    ),
                );

            const withKey = await SpicyLyricsProvider.fetch(q, new AbortController().signal, {
                spicyLyricsApiKey: 'secret-token',
            });
            expect(withKey.kind).toBe('found');
            if (withKey.kind === 'found') {
                expect(withKey.candidate.lyrics.syncLevel).toBe('syllable');
                expect(withKey.candidate.lyrics.lines[0].text).toBe('Club');
            }
            expect(fetchSpy).toHaveBeenCalledTimes(3);
            expect(String(fetchSpy.mock.calls[0][0])).toContain('/v1/tracks/search');
            expect(String(fetchSpy.mock.calls[1][0])).toContain(
                '/v1/lyrics/7qiZfU4dY1lWllzX7mPBI3',
            );
            expect(String(fetchSpy.mock.calls[2][0])).toContain(
                '/v1/lyrics/variantSpotifyId123456',
            );
            const spicyReqInit = fetchSpy.mock.calls[2][1] as RequestInit;
            expect((spicyReqInit.headers as Record<string, string>).Authorization).toBe(
                'Bearer secret-token',
            );

            // Wrong match rejection (other_artist + wrong duration)
            fetchSpy.mockReset();
            fetchSpy.mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        Body: {
                            results: [
                                {
                                    artists: ['Wrong Artist'],
                                    duration: 234,
                                    id: 'wrongArtistId1234567890',
                                    tier: 'other_artist',
                                    title: 'Shape of You',
                                },
                                {
                                    artists: ['Ed Sheeran'],
                                    duration: 400,
                                    id: 'wrongDurId123456789012',
                                    tier: 'version',
                                    title: 'Shape of You - Live Remix',
                                },
                            ],
                        },
                    }),
                    { status: 200 },
                ),
            );
            const rejected = await SpicyLyricsProvider.fetch(
                normalizeTrackQuery({
                    artist: 'Ed Sheeran',
                    durationSec: 234,
                    title: 'Shape of You',
                }),
                new AbortController().signal,
                { spicyLyricsApiKey: 'secret-token' },
            );
            expect(rejected.kind).toBe('not_found');

            // 401 invalid key -> non-retryable error
            fetchSpy.mockReset();
            fetchSpy.mockResolvedValueOnce(
                new Response(JSON.stringify({ Body: { error: 'key_not_found' } }), { status: 401 }),
            );
            const unauth = await SpicyLyricsProvider.fetch(q, new AbortController().signal, {
                spicyLyricsApiKey: 'bad-token',
            });
            expect(unauth.kind).toBe('error');
            if (unauth.kind === 'error') {
                expect(unauth.retryable).toBe(false);
                expect(unauth.reason).toContain('401');
            }

            // 429 rate limit & malformed JSON & cancellation
            fetchSpy.mockReset();
            fetchSpy.mockResolvedValueOnce(
                new Response('', { headers: { 'retry-after': '5' }, status: 429 }),
            );
            const rl = await SpicyLyricsProvider.fetch(q, new AbortController().signal, {
                spicyLyricsApiKey: 'secret-token',
            });
            expect(rl.kind).toBe('error');

            fetchSpy.mockReset();
            fetchSpy.mockResolvedValueOnce(new Response('not-json', { status: 200 }));
            const badJson = await SpicyLyricsProvider.fetch(q, new AbortController().signal, {
                spicyLyricsApiKey: 'secret-token',
            });
            expect(badJson.kind).toBe('error');

            const aborted = new AbortController();
            aborted.abort();
            const abortRes = await SpicyLyricsProvider.fetch(q, aborted.signal, {
                spicyLyricsApiKey: 'secret-token',
            });
            expect(abortRes.kind).toBe('error');

            // search() returns ProviderSearchHit[]
            fetchSpy.mockReset();
            fetchSpy.mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        Body: {
                            results: [
                                {
                                    album: 'Divide',
                                    artists: ['Ed Sheeran'],
                                    duration: 233.7,
                                    id: '7qiZfU4dY1lWllzX7mPBI3',
                                    ids: { isrc: 'GBAHS1700003' },
                                    tier: 'exact',
                                    title: 'Shape of You',
                                },
                            ],
                        },
                    }),
                    { status: 200 },
                ),
            );
            const hits = await SpicyLyricsProvider.search!(q, new AbortController().signal, {
                spicyLyricsApiKey: 'secret-token',
            });
            expect(hits).toHaveLength(1);
            expect(hits[0]).toMatchObject({
                id: '7qiZfU4dY1lWllzX7mPBI3',
                isrc: 'GBAHS1700003',
                provider: 'SpicyLyrics',
                syncLevel: 'syllable',
                title: 'Shape of You',
            });
        });

        it('SpicyLyrics integration with LyricsController uses SPICY_LYRICS_API_KEY env fallback cleanly', async () => {
            const prevEnv = process.env.SPICY_LYRICS_API_KEY;
            process.env.SPICY_LYRICS_API_KEY = 'env-spicy-secret';

            try {
                vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
                    const u = input.toString();
                    if (u.includes('/v1/tracks/search')) {
                        return new Response(
                            JSON.stringify({
                                Body: {
                                    results: [
                                        {
                                            artists: ['Real Artist'],
                                            duration: 210,
                                            id: 'spTrack123456789012345',
                                            tier: 'exact',
                                            title: 'Real Track',
                                        },
                                    ],
                                },
                            }),
                            { status: 200 },
                        );
                    }
                    if (u.includes('/v1/lyrics/spTrack123456789012345')) {
                        return new Response(
                            JSON.stringify({
                                Body: {
                                    Content: [
                                        {
                                            Lead: {
                                                EndTime: 3.0,
                                                StartTime: 1.0,
                                                Syllables: [
                                                    {
                                                        EndTime: 3.0,
                                                        IsPartOfWord: false,
                                                        StartTime: 1.0,
                                                        Text: 'Spicy line',
                                                    },
                                                ],
                                            },
                                        },
                                    ],
                                    Type: 'Syllable',
                                },
                            }),
                            { status: 200 },
                        );
                    }
                    return new Response('', { status: 404 });
                });

                const reqSources = {
                    query: {
                        artist: 'Real Artist',
                        duration: '210',
                        sources: 'SpicyLyrics',
                        title: 'Real Track',
                    },
                } as unknown as Request;
                const resBody: { body?: any; statusCode?: number } = {};
                const res = {
                    json(b: unknown) {
                        resBody.body = b;
                        return this;
                    },
                    status(c: number) {
                        resBody.statusCode = c;
                        return this;
                    },
                } as unknown as Response;

                await LyricsController.getLyrics(reqSources, res);
                expect(resBody.statusCode).toBe(200);
                expect(resBody.body?.provider).toBe('SpicyLyrics');
                expect(resBody.body?.wordSynced).toBe(true);
            } finally {
                if (prevEnv === undefined) {
                    delete process.env.SPICY_LYRICS_API_KEY;
                } else {
                    process.env.SPICY_LYRICS_API_KEY = prevEnv;
                }
            }
        });
    });

    describe('YouTubeSubtitle Caption Tracks & Timedtext XML', () => {
        it('selects manual track over asr and prefers matching language', () => {
            const best = selectBestCaptionTrack([
                { baseUrl: 'https://yt/asr-en', kind: 'asr', languageCode: 'en' },
                { baseUrl: 'https://yt/man-es', languageCode: 'es' },
                { baseUrl: 'https://yt/man-en', languageCode: 'en-US' },
            ]);
            expect(best).toEqual({
                baseUrl: 'https://yt/man-en',
                languageCode: 'en-US',
                trackType: 'manual',
            });

            const fallbackAsr = selectBestCaptionTrack([
                { baseUrl: 'https://yt/asr-fr', kind: 'asr', languageCode: 'fr' },
                { baseUrl: 'https://yt/asr-en', kind: 'asr', languageCode: 'en' },
            ]);
            expect(fallbackAsr).toEqual({
                baseUrl: 'https://yt/asr-en',
                languageCode: 'en',
                trackType: 'asr',
            });
        });

        it('parses timedtext format="3" (timestamps, durations, nested <s> words, entities) and classic transcript XML', () => {
            const format3 = `<?xml version="1.0" encoding="utf-8" ?><timedtext format="3"><body>
<p t="1100" d="1000">[♪♪♪]</p>
<p t="5000" d="2400">♪ I&#39;m in love\nwith the &quot;shape&quot; ♪</p>
<p t="8000" d="2000"><s t="0">Push </s><s t="500">and pull</s></p>
</body></timedtext>`;

            const lines = parseYouTubeTimedTextXml(format3);
            expect(lines).not.toBeNull();
            expect(lines!.length).toBe(2);
            expect(lines![0]).toMatchObject({
                endMs: 7400,
                startMs: 5000,
                text: 'I\'m in love with the "shape"',
            });
            expect(lines![1].words?.map((w) => ({ startMs: w.startMs, text: w.text }))).toEqual([
                { startMs: 8000, text: 'Push ' },
                { startMs: 8500, text: 'and pull' },
            ]);

            const classic = `<transcript><text start="12.5" dur="2.25">Classic &amp; timed</text></transcript>`;
            const classicLines = parseYouTubeTimedTextXml(classic);
            expect(classicLines).toEqual([
                { endMs: 14750, startMs: 12500, text: 'Classic & timed' },
            ]);

            expect(parseYouTubeTimedTextXml('<html>not xml</html>')).toBeNull();
        });

        it('YouTubeSubtitleProvider fetches Android player captions, handles malformed XML, aborts, and unavailable servers', async () => {
            const q = normalizeTrackQuery({
                artist: 'Ed Sheeran',
                durationSec: 234,
                title: 'Shape of You',
                videoId: 'JGwWNGJdvx8',
            });

            vi.spyOn(innertubeService, 'player').mockResolvedValue({
                captions: {
                    playerCaptionsTracklistRenderer: {
                        captionTracks: [
                            {
                                baseUrl: 'https://www.youtube.com/api/timedtext?v=JGwWNGJdvx8',
                                languageCode: 'en',
                            },
                        ],
                    },
                },
                videoDetails: { lengthSeconds: '234' },
            });

            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response(
                    '<?xml version="1.0"?><timedtext format="3"><body><p t="2000" d="1500">Sung lyric line</p></body></timedtext>',
                    { status: 200 },
                ),
            );

            const found = await YouTubeSubtitleProvider.fetch(q, new AbortController().signal);
            expect(found.kind).toBe('found');
            if (found.kind === 'found') {
                expect(found.candidate.lyrics.language).toBe('en');
                expect(found.candidate.lyrics.attribution).toContain('manual');
                expect(found.candidate.lyrics.lines[0].endMs).toBe(3500);
            }

            // Malformed caption XML -> retryable error
            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response('{corrupt-not-xml}', { status: 200 }),
            );
            const malformed = await YouTubeSubtitleProvider.fetch(q, new AbortController().signal);
            expect(malformed.kind).toBe('error');
            if (malformed.kind === 'error') {
                expect(malformed.retryable).toBe(true);
            }

            // Cancellation via AbortSignal
            const ac = new AbortController();
            ac.abort();
            const aborted = await YouTubeSubtitleProvider.fetch(q, ac.signal);
            expect(aborted.kind).toBe('error');

            // Unavailable Innertube server -> retryable error
            vi.spyOn(innertubeService, 'player').mockRejectedValueOnce(new Error('ECONNREFUSED'));
            const offline = await YouTubeSubtitleProvider.fetch(q, new AbortController().signal);
            expect(offline.kind).toBe('error');
            if (offline.kind === 'error') expect(offline.retryable).toBe(true);
        });
    });

    describe('Unison Search Fallback, Strict Candidate Filtering & Fault Handling', () => {
        it('falls back to /lyrics/search on 404, rejects wrong matches/parodies, picks highest validated match, and supports search()', async () => {
            const q = normalizeTrackQuery({
                artist: 'Ed Sheeran',
                durationSec: 234,
                title: 'Shape of You',
            });

            const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
                const url = input.toString();
                if (url.includes('/lyrics/search')) {
                    return new Response(
                        JSON.stringify({
                            data: [
                                {
                                    artist: 'Parody Guy',
                                    duration: 234,
                                    format: 'ttml',
                                    id: 1,
                                    song: "Ed Sheeran ''Shape of You'' PARODI",
                                    syncType: 'richsync',
                                    videoId: 'wrong1',
                                },
                                {
                                    artist: 'Ed Sheeran',
                                    duration: 300, // >10s duration delta -> reject!
                                    format: 'ttml',
                                    id: 2,
                                    song: 'Shape of You',
                                    syncType: 'richsync',
                                    videoId: 'wrongDur',
                                },
                                {
                                    artist: 'Ed Sheeran',
                                    duration: 234,
                                    format: 'lrc',
                                    id: 3,
                                    song: 'Shape of You',
                                    syncType: 'line',
                                    videoId: 'goodLine',
                                },
                                {
                                    artist: 'Ed Sheeran',
                                    duration: 233,
                                    format: 'ttml',
                                    id: 4,
                                    song: 'Shape of You',
                                    syncType: 'richsync',
                                    videoId: 'goodWord',
                                },
                            ],
                            success: true,
                        }),
                        { status: 200 },
                    );
                }

                if (url.includes('v=goodWord')) {
                    return new Response(
                        JSON.stringify({
                            data: {
                                artist: 'Ed Sheeran',
                                duration: 233,
                                lyrics: '<tt xmlns="http://www.w3.org/ns/ttml" itunes:timing="Word"><body><div><p begin="1s" end="3s"><span begin="1s" end="2s">The </span><span begin="2s" end="3s">club</span></p></div></body></tt>',
                                song: 'Shape of You',
                                videoId: 'goodWord',
                            },
                            success: true,
                        }),
                        { status: 200 },
                    );
                }

                return new Response(JSON.stringify({ success: false }), { status: 404 });
            });

            const res = await UnisonProvider.fetch(q, new AbortController().signal);
            expect(res.kind).toBe('found');
            if (res.kind === 'found') {
                expect(res.candidate.lyrics.syncLevel).toBe('word');
                expect(res.candidate.lyrics.lines[0].text).toBe('The club');
            }
            expect(fetchSpy.mock.calls.some((c) => c[0].toString().includes('v=wrong1'))).toBe(
                false,
            );
            expect(fetchSpy.mock.calls.some((c) => c[0].toString().includes('v=wrongDur'))).toBe(
                false,
            );

            // Multi-result search endpoint exposes all hits for Search Modal
            const hits = await UnisonProvider.search!(q, new AbortController().signal);
            expect(hits.length).toBe(4);
            expect(hits.map((h) => h.id)).toContain('goodWord');
        });

        it('rejects all candidates when only wrong songs exist in /lyrics/search (never inflates hit rate with false matches)', async () => {
            const q = normalizeTrackQuery({
                artist: 'Target Artist',
                durationSec: 200,
                title: 'Exact Track',
            });

            vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
                if (input.toString().includes('/lyrics/search')) {
                    return new Response(
                        JSON.stringify({
                            data: [
                                {
                                    artist: 'Wrong Singer',
                                    duration: 200,
                                    format: 'ttml',
                                    id: 99,
                                    song: 'Totally Different Song',
                                    syncType: 'richsync',
                                    videoId: 'bad1',
                                },
                            ],
                            success: true,
                        }),
                        { status: 200 },
                    );
                }
                return new Response('', { status: 404 });
            });

            const res = await UnisonProvider.fetch(q, new AbortController().signal);
            expect(res.kind).toBe('not_found');
        });

        it('returns retryable error when all Unison servers fail or timeout or return malformed JSON', async () => {
            const q = normalizeTrackQuery({
                artist: 'Artist',
                durationSec: 200,
                title: 'Song',
            });

            vi.spyOn(globalThis, 'fetch').mockResolvedValue(
                new Response('{bad json', { status: 200 }),
            );
            const malformed = await UnisonProvider.fetch(q, new AbortController().signal);
            expect(malformed.kind).toBe('error');

            vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNREFUSED'));
            const offline = await UnisonProvider.fetch(q, new AbortController().signal);
            expect(offline.kind).toBe('error');
            if (offline.kind === 'error') expect(offline.retryable).toBe(true);
        });
    });

    describe('Orchestrator & Express Endpoint Integration for New Providers', () => {
        it('integrates Unison search fallback + YouTubeSubtitle caption fetch cleanly through LyricsOrchestrator and LyricsController', async () => {
            vi.spyOn(innertubeService, 'player').mockResolvedValue({
                captions: {
                    playerCaptionsTracklistRenderer: {
                        captionTracks: [
                            {
                                baseUrl: 'https://www.youtube.com/api/timedtext?v=vid1',
                                languageCode: 'en',
                            },
                        ],
                    },
                },
                videoDetails: { lengthSeconds: '210' },
            });

            vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
                const u = input.toString();
                if (u.includes('timedtext')) {
                    return new Response(
                        '<timedtext format="3"><body><p t="2000" d="1800">Caption verse</p></body></timedtext>',
                        { status: 200 },
                    );
                }
                if (u.includes('unison.boidu.dev/lyrics/search')) {
                    return new Response(
                        JSON.stringify({
                            data: [
                                {
                                    artist: 'Real Artist',
                                    duration: 210,
                                    format: 'lrc',
                                    id: 77,
                                    song: 'Real Track',
                                    syncType: 'line',
                                    videoId: 'uVid1',
                                },
                            ],
                            success: true,
                        }),
                        { status: 200 },
                    );
                }
                if (u.includes('unison.boidu.dev/lyrics?v=uVid1')) {
                    return new Response(
                        JSON.stringify({
                            data: {
                                artist: 'Real Artist',
                                duration: 210,
                                lyrics: '[00:05.00]Unison search line',
                                song: 'Real Track',
                            },
                            success: true,
                        }),
                        { status: 200 },
                    );
                }
                return new Response('', { status: 404 });
            });

            const reg = new ProviderRegistry({
                enabledProviders: ['Unison', 'YouTubeSubtitle'],
            });
            reg.registerAll([UnisonProvider, YouTubeSubtitleProvider]);

            const orch = new LyricsOrchestrator({ registry: reg, staggerMs: 10 });
            const state = await orch.getLyricsState({
                artist: 'Real Artist',
                durationSec: 210,
                title: 'Real Track',
                videoId: 'vid1',
            });

            expect(state.kind).toBe('ready');
            if (state.kind === 'ready') {
                const providers = state.alternates.map((a) => a.provider);
                expect(providers).toContain('Unison');
                expect(providers).toContain('YouTubeSubtitle');
            }

            // Express controller search route test
            const req = {
                query: { artist: 'Real Artist', title: 'Real Track' },
            } as unknown as Request;
            const resBody: { body?: any; statusCode?: number } = {};
            const res = {
                json(b: unknown) {
                    resBody.body = b;
                    return this;
                },
                status(c: number) {
                    resBody.statusCode = c;
                    return this;
                },
            } as unknown as Response;

            await LyricsController.searchLyrics(req, res);
            expect(resBody.statusCode).toBe(200);
            expect(Array.isArray(resBody.body?.results)).toBe(true);
        });
    });
});
