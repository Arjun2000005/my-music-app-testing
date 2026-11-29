import { afterEach, describe, expect, it, vi } from 'vitest';

import { parseMusicTwoRowItem } from '../../src/main/backend/services/innertube/parsers/browse.parser';
import { parseMusicResponsiveListItem } from '../../src/main/backend/services/innertube/parsers/search.parser';
import {
    CIRCUIT_FAILURE_THRESHOLD,
    PERMANENT_CIRCUIT_OPEN_MS,
    ProviderHealthTracker,
} from '../../src/main/backend/services/lyrics-v2/health';
import { normalizeTrackQuery } from '../../src/main/backend/services/lyrics-v2/normalize';
import { LyricsOrchestrator } from '../../src/main/backend/services/lyrics-v2/orchestrator';
import { GeniusProvider } from '../../src/main/backend/services/lyrics-v2/providers/genius.provider';
import {
    parsePaxsenixPayloadToLyrics,
    PaxsenixProvider,
} from '../../src/main/backend/services/lyrics-v2/providers/paxsenix.provider';
import { SimpMusicProvider } from '../../src/main/backend/services/lyrics-v2/providers/simpmusic.provider';
import { YouTubeProvider } from '../../src/main/backend/services/lyrics-v2/providers/youtube.provider';
import {
    createDefaultRegistry,
    DEFAULT_ENABLED_PROVIDERS,
    ProviderRegistry,
} from '../../src/main/backend/services/lyrics-v2/registry';
import { withEnvApiKeys } from '../../src/main/backend/services/lyrics-v2/shared-engine';
import {
    ECHO_SERVER_ID,
    extractYouTubeVideoIdFromShareLink,
    isValidYouTubeVideoId,
    resolveSongVideoId,
} from '../../src/shared/utils/youtube-video-id';

describe('Video ID propagation, 3-provider fixes, and fault handling', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        delete process.env.PAXSENIX_API_KEY;
    });

    describe('YouTube video ID validation & source-safe resolution', () => {
        it('validates 11-char IDs and extracts IDs from YouTube share links', () => {
            expect(isValidYouTubeVideoId('JGwWNGJdvx8')).toBe(true);
            expect(isValidYouTubeVideoId('short')).toBe(false);
            expect(isValidYouTubeVideoId('navidrome-12345')).toBe(false);

            expect(
                extractYouTubeVideoIdFromShareLink('https://music.youtube.com/watch?v=JGwWNGJdvx8'),
            ).toBe('JGwWNGJdvx8');
            expect(extractYouTubeVideoIdFromShareLink('https://youtu.be/dQw4w9WgXcQ')).toBe(
                'dQw4w9WgXcQ',
            );
            expect(
                extractYouTubeVideoIdFromShareLink('https://navidrome.local/share/JGwWNGJdvx8'),
            ).toBeUndefined();
        });

        it('resolves Echo song IDs even when cached without videoId, while never treating Navidrome/Jellyfin/Subsonic 11-char IDs as YouTube IDs', () => {
            // Fresh Echo song with explicit videoId
            expect(
                resolveSongVideoId({
                    _serverId: ECHO_SERVER_ID,
                    id: 'JGwWNGJdvx8',
                    videoId: 'JGwWNGJdvx8',
                }),
            ).toBe('JGwWNGJdvx8');

            // Legacy persisted Echo song missing explicit videoId
            expect(
                resolveSongVideoId({
                    _serverId: ECHO_SERVER_ID,
                    id: 'JGwWNGJdvx8',
                }),
            ).toBe('JGwWNGJdvx8');

            // Echo song falling back to shareLink
            expect(
                resolveSongVideoId({
                    _serverId: ECHO_SERVER_ID,
                    id: 'non-11-char-id',
                    shareLink: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
                }),
            ).toBe('dQw4w9WgXcQ');

            // Navidrome / Jellyfin / Subsonic IDs that happen to be 11 characters must NEVER become videoIds
            expect(
                resolveSongVideoId({
                    _serverId: 'navidrome-server-1',
                    id: 'nav12345678',
                }),
            ).toBeUndefined();
            expect(
                resolveSongVideoId({
                    _serverId: 'jellyfin-server-1',
                    id: 'jf123456789',
                }),
            ).toBeUndefined();
            expect(
                resolveSongVideoId({
                    _serverId: 'subsonic-server-1',
                    id: 'ss123456789',
                }),
            ).toBeUndefined();

            // Invalid explicit videoId is rejected (even on Echo, non-11-char ID won't match)
            expect(
                resolveSongVideoId({
                    _serverId: ECHO_SERVER_ID,
                    id: 'echo-non-youtube-id',
                    videoId: 'invalid-id',
                }),
            ).toBeUndefined();
        });

        it('extracts YouTube videoId in search.parser and browse.parser (including play-button overlay fallback)', () => {
            const searchSong = parseMusicResponsiveListItem({
                flexColumns: [
                    {
                        musicResponsiveListItemFlexColumnRenderer: {
                            text: {
                                runs: [
                                    {
                                        navigationEndpoint: {
                                            watchEndpoint: { videoId: 'JGwWNGJdvx8' },
                                        },
                                        text: 'Shape of You',
                                    },
                                ],
                            },
                        },
                    },
                    {
                        musicResponsiveListItemFlexColumnRenderer: {
                            text: {
                                runs: [{ text: 'Song' }, { text: ' • ' }, { text: 'Ed Sheeran' }],
                            },
                        },
                    },
                ],
            });
            expect(searchSong?.type).toBe('song');
            if (searchSong?.type === 'song') {
                expect(searchSong.id).toBe('JGwWNGJdvx8');
            }

            const overlaySong = parseMusicTwoRowItem({
                subtitle: { runs: [{ text: 'Ed Sheeran' }] },
                thumbnailOverlay: {
                    musicItemThumbnailOverlayRenderer: {
                        content: {
                            musicPlayButtonRenderer: {
                                playNavigationEndpoint: {
                                    watchEndpoint: { videoId: 'dQw4w9WgXcQ' },
                                },
                            },
                        },
                    },
                },
                title: { runs: [{ text: 'Never Gonna Give You Up' }] },
            });
            expect(overlaySong?.type).toBe('song');
            if (overlaySong?.type === 'song') {
                expect(overlaySong.id).toBe('dQw4w9WgXcQ');
            }
        });
    });

    describe('GeniusProvider', () => {
        const query = normalizeTrackQuery({
            artist: 'Ed Sheeran',
            durationSec: 233,
            title: 'Shape of You',
        });

        it('classifies Cloudflare HTML 403 and cf-mitigated challenge header as non-retryable error', async () => {
            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response(
                    '<!doctype html><html><title>Just a moment...</title><script>window._cf_chl_opt={}</script></html>',
                    {
                        headers: { 'content-type': 'text/html' },
                        status: 403,
                    },
                ),
            );

            const htmlCf = await GeniusProvider.fetch(query, new AbortController().signal);
            expect(htmlCf.kind).toBe('error');
            if (htmlCf.kind === 'error') {
                expect(htmlCf.retryable).toBe(false);
            }

            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response('', {
                    headers: { 'cf-mitigated': 'challenge' },
                    status: 403,
                }),
            );

            const headerCf = await GeniusProvider.fetch(query, new AbortController().signal);
            expect(headerCf.kind).toBe('error');
            if (headerCf.kind === 'error') {
                expect(headerCf.retryable).toBe(false);
            }
        });

        it('classifies HTML 403 as non-retryable, 503 as retryable, and malformed JSON as retryable', async () => {
            // Search succeeds, HTML returns 403 -> non-retryable
            vi.spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            response: {
                                sections: [
                                    {
                                        hits: [
                                            {
                                                result: {
                                                    primary_artist: { name: 'Ed Sheeran' },
                                                    title: 'Shape of You',
                                                    url: 'https://genius.com/Ed-sheeran-shape-of-you-lyrics',
                                                },
                                            },
                                        ],
                                    },
                                ],
                            },
                        }),
                        { status: 200 },
                    ),
                )
                .mockResolvedValueOnce(new Response('Forbidden', { status: 403 }));

            const htmlForbidden = await GeniusProvider.fetch(query, new AbortController().signal);
            expect(htmlForbidden.kind).toBe('error');
            if (htmlForbidden.kind === 'error') {
                expect(htmlForbidden.retryable).toBe(false);
            }

            // 503 -> retryable
            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response('Service Unavailable', { status: 503 }),
            );
            const unavailable = await GeniusProvider.fetch(query, new AbortController().signal);
            expect(unavailable.kind).toBe('error');
            if (unavailable.kind === 'error') {
                expect(unavailable.retryable).toBe(true);
            }

            // Malformed search payload -> retryable
            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response('not-json', { status: 200 }),
            );
            const malformed = await GeniusProvider.fetch(query, new AbortController().signal);
            expect(malformed.kind).toBe('error');
            if (malformed.kind === 'error') {
                expect(malformed.retryable).toBe(true);
            }
        });

        it('ranks artist+title hits and strips [data-exclude-from-selection="true"] chrome on success', async () => {
            vi.spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            response: {
                                sections: [
                                    {
                                        hits: [
                                            {
                                                result: {
                                                    primary_artist: { name: 'Cover Band' },
                                                    title: 'Shape of You',
                                                    url: 'https://genius.com/Cover-band-shape-of-you-lyrics',
                                                },
                                            },
                                            {
                                                result: {
                                                    primary_artist: { name: 'Ed Sheeran' },
                                                    title: 'Shape of You',
                                                    url: 'https://genius.com/Ed-sheeran-shape-of-you-lyrics',
                                                },
                                            },
                                        ],
                                    },
                                ],
                            },
                        }),
                        { status: 200 },
                    ),
                )
                .mockResolvedValueOnce(
                    new Response(
                        '<html><body><div data-lyrics-container="true"><div data-exclude-from-selection="true">62 ContributorsTranslations</div>The club is not the best place<br/>So the bar is where I go</div></body></html>',
                        { status: 200 },
                    ),
                );

            const res = await GeniusProvider.fetch(query, new AbortController().signal);
            expect(res.kind).toBe('found');
            if (res.kind === 'found') {
                expect(res.candidate.matched.artists).toEqual(['Ed Sheeran']);
                expect(res.candidate.lyrics.plainText).toContain('The club is not the best place');
                expect(res.candidate.lyrics.plainText).not.toContain('62 Contributors');
            }
        });
    });

    describe('PaxsenixProvider (api.paxsenix.org + Bearer auth + content[])', () => {
        const query = normalizeTrackQuery({
            artist: 'Ed Sheeran',
            durationSec: 233,
            title: 'Shape of You',
        });

        it('skips network and registry planning when API key is missing, and reads PAXSENIX_API_KEY env fallback', async () => {
            const fetchSpy = vi.spyOn(globalThis, 'fetch');
            const missingKeyRes = await PaxsenixProvider.fetch(query, new AbortController().signal);
            expect(missingKeyRes.kind).toBe('not_found');
            expect(fetchSpy).not.toHaveBeenCalled();

            const registry = createDefaultRegistry({
                enabledProviders: ['Paxsenix', 'lrclib.net'],
            });
            expect(registry.planForQuery(query).map((p) => p.id)).not.toContain('Paxsenix');

            process.env.PAXSENIX_API_KEY = 'px-env-secret';
            expect(withEnvApiKeys({})?.paxsenixApiKey).toBe('px-env-secret');
        });

        it('uses api.paxsenix.org Bearer auth, parses Syllable content[] with background vocals and turns, and supports search()', async () => {
            const fetchSpy = vi
                .spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            ok: true,
                            results: [
                                {
                                    albumName: 'Divide',
                                    artistName: 'Ed Sheeran',
                                    duration: 233,
                                    id: '1193701392',
                                    songName: 'Shape of You',
                                },
                            ],
                        }),
                        { status: 200 },
                    ),
                )
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            content: [
                                {
                                    background: false,
                                    backgroundText: [
                                        {
                                            endtime: 12000,
                                            part: false,
                                            text: 'Ooh',
                                            timestamp: 11200,
                                        },
                                    ],
                                    endtime: 12000,
                                    oppositeTurn: false,
                                    text: [
                                        {
                                            endtime: 10300,
                                            part: true,
                                            text: 'Sha',
                                            timestamp: 10000,
                                        },
                                        {
                                            endtime: 10600,
                                            part: false,
                                            text: 'pe',
                                            timestamp: 10300,
                                        },
                                        {
                                            endtime: 11000,
                                            part: false,
                                            text: 'of',
                                            timestamp: 10650,
                                        },
                                        {
                                            endtime: 11800,
                                            part: false,
                                            text: 'you',
                                            timestamp: 11000,
                                        },
                                    ],
                                    timestamp: 10000,
                                },
                                {
                                    endtime: 15000,
                                    oppositeTurn: true,
                                    text: 'Come on now follow my lead',
                                    timestamp: 12500,
                                },
                            ],
                            ok: true,
                            type: 'Syllable',
                        }),
                        { status: 200 },
                    ),
                );

            const res = await PaxsenixProvider.fetch(query, new AbortController().signal, {
                paxsenixApiKey: 'test-paxsenix-token',
            });

            expect(fetchSpy).toHaveBeenCalledTimes(2);
            const [searchUrl, searchInit] = fetchSpy.mock.calls[0];
            expect(String(searchUrl)).toContain('https://api.paxsenix.org/apple-music/search?q=');
            expect((searchInit?.headers as Record<string, string>)?.Authorization).toBe(
                'Bearer test-paxsenix-token',
            );
            expect(String(fetchSpy.mock.calls[1][0])).toBe(
                'https://api.paxsenix.org/lyrics/applemusic?id=1193701392',
            );

            expect(res.kind).toBe('found');
            if (res.kind === 'found') {
                expect(res.candidate.matched.durationMs).toBe(233_000);
                const nonGapLines = res.candidate.lyrics.lines.filter((l) => !l.isGap);
                expect(nonGapLines[0].text).toBe('Shape of you');
                expect(nonGapLines[0].words?.map((w) => w.text)).toEqual([
                    'Sha',
                    'pe ',
                    'of ',
                    'you',
                ]);
                expect(nonGapLines[0].bgText).toBe('Ooh');
                expect(nonGapLines[0].side).toBe('start');
                expect(nonGapLines[1].side).toBe('end');
            }

            // Backwards compatibility with TTML/eLRC payload format
            const legacyParsed = parsePaxsenixPayloadToLyrics(
                {
                    elrc: '[00:12.00]Fallback line',
                    ttmlContent: '<tt><body><div><p begin="12s">First line</p></div></body></tt>',
                },
                'Paxsenix',
            );
            expect(legacyParsed?.lines.filter((l) => !l.isGap)[0]?.text).toBe('First line');

            // Search method with real api.paxsenix.org Apple Music shape (playParams.id + durationInMillis)
            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        ok: true,
                        results: [
                            {
                                artistName: 'Ed Sheeran',
                                durationInMillis: 233_713,
                                name: 'Shape of You',
                                playParams: { id: '1193701392', kind: 'song' },
                            },
                        ],
                    }),
                    { status: 200 },
                ),
            );
            const hits = await PaxsenixProvider.search?.(query, new AbortController().signal, {
                paxsenixApiKey: 'test-paxsenix-token',
            });
            expect(hits).toHaveLength(1);
            expect(hits?.[0].id).toBe('1193701392');
            expect(hits?.[0].durationMs).toBe(233_713);
        });

        it('falls back cleanly from /lyrics/applemusic 404 to /lyrics/lrcget synced LRC on api.paxsenix.org', async () => {
            vi.spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            ok: true,
                            results: [
                                {
                                    artistName: 'Ed Sheeran',
                                    durationInMillis: 233_713,
                                    hasLyrics: true,
                                    name: 'Shape of You',
                                    playParams: { id: '1193701392', kind: 'song' },
                                },
                            ],
                        }),
                        { status: 200 },
                    ),
                )
                .mockResolvedValueOnce(
                    new Response(JSON.stringify({ message: 'Lyrics not found!', ok: false }), {
                        status: 404,
                    }),
                )
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            lyrics: [
                                '[00:15.82]The club is not the best place\n[00:18.43]So the bar is where I go',
                            ],
                            ok: true,
                        }),
                        { status: 200 },
                    ),
                );

            const fallbackRes = await PaxsenixProvider.fetch(query, new AbortController().signal, {
                paxsenixApiKey: 'test-paxsenix-token',
            });
            expect(fallbackRes.kind).toBe('found');
            if (fallbackRes.kind === 'found') {
                expect(fallbackRes.candidate.lyrics.syncLevel).toBe('line');
                expect(fallbackRes.candidate.matched.durationMs).toBe(233_713);
                const nonGap = fallbackRes.candidate.lyrics.lines.filter((l) => !l.isGap);
                expect(nonGap[0].text).toBe('The club is not the best place');
            }
        });

        it('handles 401/403 non-retryable, 503 retryable, and malformed responses', async () => {
            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        error: 'key_required',
                        message: 'API key is required to create a request.',
                        ok: false,
                    }),
                    { status: 401 },
                ),
            );

            const unauth = await PaxsenixProvider.fetch(query, new AbortController().signal, {
                paxsenixApiKey: 'bad-key',
            });
            expect(unauth.kind).toBe('error');
            if (unauth.kind === 'error') {
                expect(unauth.retryable).toBe(false);
            }

            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response('Service Unavailable', { status: 503 }),
            );
            const down = await PaxsenixProvider.fetch(query, new AbortController().signal, {
                paxsenixApiKey: 'bad-key',
            });
            expect(down.kind).toBe('error');
            if (down.kind === 'error') {
                expect(down.retryable).toBe(true);
            }

            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response('{"unexpected":true}', { status: 200 }),
            );
            const malformed = await PaxsenixProvider.fetch(query, new AbortController().signal, {
                paxsenixApiKey: 'bad-key',
            });
            expect(malformed.kind).toBe('error');
            if (malformed.kind === 'error') {
                expect(malformed.retryable).toBe(true);
            }
        });
    });

    describe('SimpMusicProvider', () => {
        const noVidQuery = normalizeTrackQuery({
            artist: 'Ed Sheeran',
            durationSec: 233,
            title: 'Shape of You',
        });
        const vidQuery = normalizeTrackQuery({
            artist: 'Ed Sheeran',
            durationSec: 233,
            title: 'Shape of You',
            videoId: 'JGwWNGJdvx8',
        });

        it('skips missing videoId without making network calls', async () => {
            const fetchSpy = vi.spyOn(globalThis, 'fetch');
            const res = await SimpMusicProvider.fetch(noVidQuery, new AbortController().signal);
            expect(res.kind).toBe('not_found');
            expect(fetchSpy).not.toHaveBeenCalled();

            const reg = new ProviderRegistry({ enabledProviders: ['SimpMusic'] });
            reg.register(SimpMusicProvider);
            expect(reg.planForQuery(noVidQuery)).toEqual([]);
            expect(reg.planForQuery(vidQuery).map((p) => p.id)).toEqual(['SimpMusic']);
        });

        it('handles Cloudflare 403 immediately (without suspended Render 503 fallback), 503, malformed JSON, and valid durationSeconds response', async () => {
            // Cloudflare 403 -> single attempt, retryable: false
            const cfSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response('<!doctype html><title>Attention Required! | Cloudflare</title>', {
                    headers: { 'content-type': 'text/html' },
                    status: 403,
                }),
            );
            const cfRes = await SimpMusicProvider.fetch(vidQuery, new AbortController().signal);
            expect(cfSpy).toHaveBeenCalledTimes(1);
            expect(String(cfSpy.mock.calls[0][0])).toBe(
                'https://api-lyrics.simpmusic.org/v1/JGwWNGJdvx8',
            );
            expect(cfRes.kind).toBe('error');
            if (cfRes.kind === 'error') {
                expect(cfRes.retryable).toBe(false);
            }

            // HTTP 503 -> retryable: true
            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response('Service Unavailable', { status: 503 }),
            );
            const err503 = await SimpMusicProvider.fetch(vidQuery, new AbortController().signal);
            expect(err503.kind).toBe('error');
            if (err503.kind === 'error') {
                expect(err503.retryable).toBe(true);
            }

            // Malformed JSON -> retryable: true
            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response('{bad-json', { status: 200 }),
            );
            const malformed = await SimpMusicProvider.fetch(vidQuery, new AbortController().signal);
            expect(malformed.kind).toBe('error');
            if (malformed.kind === 'error') {
                expect(malformed.retryable).toBe(true);
            }

            // Valid official LyricsResponse with durationSeconds
            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        data: [
                            {
                                artistName: 'Wrong Match',
                                durationSeconds: 120,
                                songTitle: 'Shape of You',
                                syncedLyrics: '[00:05.00]Too short track',
                                vote: 99,
                            },
                            {
                                artistName: 'Ed Sheeran',
                                durationSeconds: 234,
                                songTitle: 'Shape of You',
                                syncedLyrics: '[00:10.00]The club is not the best place',
                                vote: 1,
                            },
                        ],
                        success: true,
                    }),
                    { status: 200 },
                ),
            );
            const ok = await SimpMusicProvider.fetch(vidQuery, new AbortController().signal);
            expect(ok.kind).toBe('found');
            if (ok.kind === 'found') {
                expect(ok.candidate.matched.durationMs).toBe(234_000);
                const nonGapLines = ok.candidate.lyrics.lines.filter((l) => !l.isGap);
                expect(nonGapLines[0].text).toBe('The club is not the best place');
            }
        });
    });

    describe('Circuit breaker permanent-403 protection and default provider flags', () => {
        it('opens circuit immediately on retryable:false errors and resets when Paxsenix API key updates', async () => {
            const health = new ProviderHealthTracker();
            const t0 = 1_000_000;
            health.recordOutcome('Genius', 'error', 120, { now: t0, retryable: false });

            const state = health.getHealthState('Genius', t0 + 100);
            expect(state.consecutiveFailures).toBe(CIRCUIT_FAILURE_THRESHOLD);
            expect(state.circuitState).toBe('open');
            expect(state.openUntil).toBe(t0 + PERMANENT_CIRCUIT_OPEN_MS);

            const reg = new ProviderRegistry({ enabledProviders: ['Paxsenix'] });
            let calls = 0;
            reg.register({
                capabilities: {
                    maxSync: 'word',
                    needsDuration: false,
                    needsIsrc: false,
                    requiresApiKey: true,
                },
                async fetch(_q, _signal, ctx) {
                    calls++;
                    if (ctx?.paxsenixApiKey === 'bad') {
                        return { kind: 'error', reason: 'HTTP 401', retryable: false };
                    }
                    return { kind: 'not_found' };
                },
                id: 'Paxsenix',
                name: 'Paxsenix',
                trust: 'verified',
            });

            const orch = new LyricsOrchestrator({
                dbPath: ':memory:',
                registry: reg,
                settings: { enabledProviders: ['Paxsenix'], paxsenixApiKey: 'bad' },
            });

            await orch.getLyrics({ artist: 'Artist', title: 'Track 1' });
            expect(calls).toBe(1);

            // Second track is skipped by fast-opened circuit breaker while key is still invalid
            await orch.getLyrics({ artist: 'Artist', title: 'Track 2' });
            expect(calls).toBe(1);

            // Updating paxsenixApiKey resets health circuit and allows fetching immediately
            orch.updateSettings({ enabledProviders: ['Paxsenix'], paxsenixApiKey: 'valid-key' });
            await orch.getLyrics({ artist: 'Artist', title: 'Track 2' });
            expect(calls).toBe(2);
        });

        it('keeps YouTubeProvider non-fragile and enabled by default', () => {
            expect(YouTubeProvider.capabilities.isFragileScraper).toBeUndefined();
            expect(DEFAULT_ENABLED_PROVIDERS.has('YouTubeMusic')).toBe(true);
            expect(DEFAULT_ENABLED_PROVIDERS.has('Paxsenix')).toBe(true);
            expect(DEFAULT_ENABLED_PROVIDERS.has('Genius')).toBe(false);
            expect(DEFAULT_ENABLED_PROVIDERS.has('SimpMusic')).toBe(false);
        });
    });
});
