import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockLyricsIpc = vi.hoisted(() => {
    const ipc = {
        getLyricsV2: vi.fn(),
    };
    (globalThis as any).window = {
        api: {
            lyrics: ipc,
        },
    };
    return ipc;
});

const mockApiController = vi.hoisted(() => ({
    getLyrics: vi.fn(),
    getStructuredLyrics: vi.fn(),
}));

const mockGetServerById = vi.hoisted(() => vi.fn());

vi.mock('is-electron', () => ({
    default: () => true,
}));

vi.mock('/@/renderer/api', () => ({
    api: { controller: mockApiController },
}));

vi.mock('/@/renderer/api/query-keys', () => ({
    queryKeys: {
        songs: {
            lyrics: (serverId: string, q: unknown) => [serverId, 'lyrics', q],
            lyricsByRemoteId: (q: unknown) => ['lyricsByRemoteId', q],
            lyricsSearch: (q: unknown) => ['lyricsSearch', q],
        },
    },
}));

vi.mock('/@/renderer/lib/react-query', () => ({
    queryClient: {
        getQueryData: vi.fn(),
        setQueryData: vi.fn(),
    },
}));

vi.mock('/@/renderer/store', () => ({
    getServerById: mockGetServerById,
    useSettingsStore: {
        getState: () => ({
            lyrics: {
                fetch: true,
                preferLocalLyrics: false,
            },
        }),
    },
}));

vi.mock('/@/renderer/features/lyrics/api/lyrics-utils', async () => {
    return vi.importActual('../../src/renderer/features/lyrics/api/lyrics-utils');
});

vi.mock('/@/shared/api/utils', () => ({
    hasFeature: (server: null | { features?: Record<string, number[]> }, feature: string) =>
        Boolean(server?.features?.[feature]?.length),
}));

vi.mock('/@/shared/types/domain-types', async () => {
    return vi.importActual('../../src/shared/types/domain-types');
});

vi.mock('/@/shared/types/features-types', async () => {
    return vi.importActual('../../src/shared/types/features-types');
});

vi.mock('/@/shared/utils/youtube-video-id', async () => {
    return vi.importActual('../../src/shared/utils/youtube-video-id');
});

import type {
    LyricsProvider,
    ProviderResult,
} from '../../src/main/backend/services/lyrics-v2/types';
import type { FullLyricsMetadata, QueueSong } from '../../src/shared/types/domain-types';

import { innertubeService } from '../../src/main/backend/services/innertube/innertube.service';
import {
    cleanSearchTitle,
    normalizeTrackQuery,
    splitArtists,
} from '../../src/main/backend/services/lyrics-v2/normalize';
import { LyricsOrchestrator } from '../../src/main/backend/services/lyrics-v2/orchestrator';
import { parseLrcToLyrics } from '../../src/main/backend/services/lyrics-v2/parsers/lrc.parser';
import { BiniLyricsProvider } from '../../src/main/backend/services/lyrics-v2/providers/binilyrics.provider';
import { KuGouProvider } from '../../src/main/backend/services/lyrics-v2/providers/kugou.provider';
import { LrcLibProvider } from '../../src/main/backend/services/lyrics-v2/providers/lrclib.provider';
import { YouLyPlusProvider } from '../../src/main/backend/services/lyrics-v2/providers/youlyplus.provider';
import { YouTubeSubtitleProvider } from '../../src/main/backend/services/lyrics-v2/providers/youtube.provider';
import { ProviderRegistry } from '../../src/main/backend/services/lyrics-v2/registry';
import { evaluateCandidate } from '../../src/main/backend/services/lyrics-v2/scoring';
import {
    computeSelectedFromResult,
    consumePendingLyricsUpgrade,
    fetchLocalLyrics,
    fetchRemoteLyricsAuto,
    mergeUpgradedRemoteAuto,
    recordPendingLyricsUpgrade,
    v2PayloadToMetadata,
} from '../../src/renderer/features/lyrics/api/lyrics-api';
import { ServerFeature } from '../../src/shared/types/features-types';

describe('Lyrics optimization, upgrade reliability, and matching coverage', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        vi.useRealTimers();
    });

    describe('Title/artist normalization & duration gate tolerance', () => {
        it('cleans soundtrack movie and language tags while keeping remix/live tags distinct', () => {
            expect(cleanSearchTitle('Monica (From "Coolie") [Tamil]')).toBe('Monica');
            expect(cleanSearchTitle('All The Stars (From "Black Panther")')).toBe('All The Stars');
            expect(cleanSearchTitle('One Dance - Feat. Wizkid & Kyla')).toBe('One Dance');
            expect(cleanSearchTitle('Save Your Tears (Remix)')).toBe('Save Your Tears (Remix)');
        });

        it('matches subtitle titles and full-to-stage artist names while blocking short ambiguous names', () => {
            const lyrics = parseLrcToLyrics(
                '[00:10.00]Line 1\n[00:15.00]Line 2\n[00:20.00]Line 3\n[00:25.00]Line 4',
                { provider: 'lrclib.net' },
            );
            const subtitleQuery = normalizeTrackQuery({
                artist: 'Anirudh Ravichander',
                durationSec: 220,
                title: 'Arabic Kuthu - Halamithi Habibo',
            });
            const subtitleMatch = evaluateCandidate(subtitleQuery, {
                lyrics,
                matched: {
                    artists: ['Anirudh'],
                    durationMs: 220_000,
                    title: 'Arabic Kuthu',
                },
                provider: 'lrclib.net',
                score: {
                    artistSim: 0,
                    content: 0,
                    match: 0,
                    reasons: [],
                    source: 0,
                    sync: 0,
                    titleSim: 0,
                    total: 0,
                },
            });
            expect(subtitleMatch.pass).toBe(true);

            // Short ambiguous single name ("John") still must NOT match ("John Legend")
            const shortArtistQuery = normalizeTrackQuery({
                artist: 'John Legend',
                durationSec: 220,
                title: 'All of Me',
            });
            const falseMatch = evaluateCandidate(shortArtistQuery, {
                lyrics,
                matched: {
                    artists: ['John'],
                    durationMs: 220_000,
                    title: 'All of Me',
                },
                provider: 'lrclib.net',
                score: {
                    artistSim: 0,
                    content: 0,
                    match: 0,
                    reasons: [],
                    source: 0,
                    sync: 0,
                    titleSim: 0,
                    total: 0,
                },
            });
            expect(falseMatch.pass).toBe(false);
        });

        it('splits &, x, and / collaborations while keeping band names intact', () => {
            const collab = splitArtists(['The Weeknd & Ariana Grande']);
            expect(collab).toContain('The Weeknd & Ariana Grande');
            expect(collab).toContain('The Weeknd');
            expect(collab).toContain('Ariana Grande');

            const query = normalizeTrackQuery({
                artist: 'The Weeknd & Ariana Grande',
                durationSec: 215,
                title: 'Die For You (From "Starboy") [Tamil]',
            });
            const lyrics = parseLrcToLyrics(
                '[00:10.00]Line 1\n[00:15.00]Line 2\n[00:20.00]Line 3\n[00:25.00]Line 4',
                { provider: 'lrclib.net' },
            );

            // 12s duration difference passes when title & artist match >= 0.9
            const matched = evaluateCandidate(query, {
                lyrics,
                matched: {
                    artists: ['The Weeknd'],
                    durationMs: 227_000,
                    title: 'Die For You',
                },
                provider: 'lrclib.net',
                score: {
                    artistSim: 0,
                    content: 0,
                    match: 0,
                    reasons: [],
                    source: 0,
                    sync: 0,
                    titleSim: 0,
                    total: 0,
                },
            });
            expect(matched.pass).toBe(true);
            expect(matched.score.artistSim).toBeGreaterThanOrEqual(0.95);
        });
    });

    describe('Provider candidate fallbacks & YouTube ASR capping', () => {
        it('caps YouTube auto-generated ASR word captions at line level so real lyrics win', async () => {
            const q = normalizeTrackQuery({
                artist: 'The Weeknd',
                durationSec: 200,
                title: 'Blinding Lights',
                videoId: 'fHI8X4OXluQ',
            });

            vi.spyOn(innertubeService, 'player').mockResolvedValue({
                captions: {
                    playerCaptionsTracklistRenderer: {
                        captionTracks: [
                            {
                                baseUrl: 'https://www.youtube.com/api/timedtext?v=fHI8X4OXluQ',
                                kind: 'asr',
                                languageCode: 'en',
                            },
                        ],
                    },
                },
                videoDetails: { lengthSeconds: '200' },
            });

            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response(
                    '<?xml version="1.0"?><timedtext format="3"><body><p t="2000" d="1500"><s t="0">Auto</s><s t="400"> speech</s></p></body></timedtext>',
                    { status: 200 },
                ),
            );

            const res = await YouTubeSubtitleProvider.fetch(q, new AbortController().signal);
            expect(res.kind).toBe('found');
            if (res.kind === 'found') {
                expect(res.candidate.lyrics.syncLevel).toBe('line');
            }
        });

        it('LrcLib skips mismatched #0 hit and returns valid #1 hit', async () => {
            const q = normalizeTrackQuery({
                artist: 'The Weeknd',
                durationSec: 200,
                title: 'Blinding Lights',
            });

            vi.spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(new Response('', { status: 404 }))
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify([
                            {
                                artistName: 'Cover Band',
                                duration: 200,
                                id: 1,
                                syncedLyrics:
                                    '[00:10.00]Wrong artist\n[00:15.00]Line 2\n[00:20.00]Line 3\n[00:25.00]Line 4',
                                trackName: 'Blinding Lights',
                            },
                            {
                                artistName: 'The Weeknd',
                                duration: 200,
                                id: 2,
                                syncedLyrics:
                                    '[00:10.00]Real artist\n[00:15.00]Line 2\n[00:20.00]Line 3\n[00:25.00]Line 4',
                                trackName: 'Blinding Lights',
                            },
                        ]),
                        { status: 200 },
                    ),
                );

            const res = await LrcLibProvider.fetch(q, new AbortController().signal);
            expect(res.kind).toBe('found');
            if (res.kind === 'found') {
                expect(res.candidate.matched.artists).toEqual(['The Weeknd']);
            }
        });

        it('KuGou skips empty #0 candidate download and falls back to #1 candidate', async () => {
            const q = normalizeTrackQuery({
                artist: 'The Weeknd',
                durationSec: 200,
                title: 'Blinding Lights',
            });

            const validLrcB64 = Buffer.from(
                '[00:10.00]Line 1\n[00:15.00]Line 2\n[00:20.00]Line 3\n[00:25.00]Line 4',
                'utf8',
            ).toString('base64');

            vi.spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            candidates: [
                                {
                                    accesskey: 'k1',
                                    duration: 200_000,
                                    id: '1',
                                    singer: 'The Weeknd',
                                    song: 'Blinding Lights',
                                },
                                {
                                    accesskey: 'k2',
                                    duration: 200_500,
                                    id: '2',
                                    singer: 'The Weeknd',
                                    song: 'Blinding Lights',
                                },
                            ],
                        }),
                        { status: 200 },
                    ),
                )
                .mockResolvedValueOnce(
                    new Response(JSON.stringify({ content: '' }), { status: 200 }),
                )
                .mockResolvedValueOnce(
                    new Response(JSON.stringify({ content: validLrcB64 }), { status: 200 }),
                );

            const res = await KuGouProvider.fetch(q, new AbortController().signal);
            expect(res.kind).toBe('found');
        });

        it('BiniLyrics filters invalid-duration ISRC hits and falls back to track/artist lookup', async () => {
            const q = normalizeTrackQuery({
                artist: 'The Weeknd',
                durationSec: 200,
                isrc: 'USUG11904206',
                title: 'Blinding Lights',
            });

            vi.spyOn(globalThis, 'fetch')
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            results: [
                                {
                                    artist_name: 'The Weeknd',
                                    duration: 280,
                                    lyricsUrl: 'https://lyrics-api.binimum.org/wrong.lrc',
                                    track_name: 'Blinding Lights',
                                },
                            ],
                        }),
                        { status: 200 },
                    ),
                )
                .mockResolvedValueOnce(
                    new Response(
                        JSON.stringify({
                            results: [
                                {
                                    artist_name: 'The Weeknd',
                                    duration: 200,
                                    lyricsUrl: 'https://lyrics-api.binimum.org/right.lrc',
                                    track_name: 'Blinding Lights',
                                },
                            ],
                        }),
                        { status: 200 },
                    ),
                )
                .mockResolvedValueOnce(
                    new Response(
                        '[00:10.00]Line 1\n[00:15.00]Line 2\n[00:20.00]Line 3\n[00:25.00]Line 4',
                        { status: 200 },
                    ),
                );

            const res = await BiniLyricsProvider.fetch(q, new AbortController().signal);
            expect(res.kind).toBe('found');
        });

        it('YouLyPlus retries without strict album/isrc when strict query misses', async () => {
            const q = normalizeTrackQuery({
                album: 'Wrong Album Tag',
                artist: 'The Weeknd',
                durationSec: 200,
                isrc: 'USUG11904206',
                title: 'Blinding Lights',
            });

            const fetchSpy = vi
                .spyOn(globalThis, 'fetch')
                .mockImplementation(async (input: RequestInfo | URL) => {
                    const urlStr = typeof input === 'string' ? input : input.toString();
                    if (urlStr.includes('album=')) {
                        return new Response('Not found', { status: 404 });
                    }
                    return new Response(
                        JSON.stringify({
                            lyrics: '[00:10.00]Line 1\n[00:15.00]Line 2\n[00:20.00]Line 3\n[00:25.00]Line 4',
                            metadata: {
                                artist: 'The Weeknd',
                                title: 'Blinding Lights',
                                totalDuration: 200_000,
                            },
                        }),
                        { status: 200 },
                    );
                });

            const res = await YouLyPlusProvider.fetch(q, new AbortController().signal);
            expect(res.kind).toBe('found');
            expect(fetchSpy).toHaveBeenCalled();
        });
    });

    describe('Orchestrator immediate upgrade & bypassCache override', () => {
        beforeEach(() => vi.useFakeTimers());

        it('emits better word-sync upgrade immediately without waiting for unrelated hanging providers', async () => {
            const fastLine: LyricsProvider = {
                capabilities: { maxSync: 'line', needsDuration: false, needsIsrc: false },
                fetch: async (q) => ({
                    candidate: {
                        lyrics: parseLrcToLyrics(
                            '[00:01.00]Fast line words\n[00:03.00]second line',
                            {
                                provider: 'FastLine',
                                syncLevelHint: 'line',
                            },
                        ),
                        matched: { artists: q.artists, durationMs: q.durationMs, title: q.title },
                        provider: 'FastLine',
                        score: {
                            artistSim: 1,
                            content: 15,
                            match: 40,
                            reasons: [],
                            source: 10,
                            sync: 20,
                            titleSim: 1,
                            total: 85,
                        },
                    },
                    kind: 'found',
                }),
                id: 'FastLine',
                name: 'FastLine',
                trust: 'verified',
            };

            const slowWord: LyricsProvider = {
                capabilities: { maxSync: 'word', needsDuration: false, needsIsrc: false },
                fetch: (q) =>
                    new Promise((resolve) => {
                        setTimeout(() => {
                            resolve({
                                candidate: {
                                    lyrics: parseLrcToLyrics(
                                        '[00:01.00]<00:01.00>Better <00:01.50>words\n[00:05.00]<00:05.00>Line <00:05.50>two',
                                        { provider: 'SlowWord', syncLevelHint: 'word' },
                                    ),
                                    matched: {
                                        artists: q.artists,
                                        durationMs: q.durationMs,
                                        title: q.title,
                                    },
                                    provider: 'SlowWord',
                                    score: {
                                        artistSim: 1,
                                        content: 15,
                                        match: 40,
                                        reasons: [],
                                        source: 10,
                                        sync: 35,
                                        titleSim: 1,
                                        total: 100,
                                    },
                                },
                                kind: 'found',
                            });
                        }, 1600);
                    }),
                id: 'SlowWord',
                name: 'SlowWord',
                trust: 'verified',
            };

            const hanger: LyricsProvider = {
                capabilities: { maxSync: 'line', needsDuration: false, needsIsrc: false },
                fetch: (_q, signal) =>
                    new Promise((resolve) => {
                        signal.addEventListener(
                            'abort',
                            () => resolve({ kind: 'error', reason: 'Aborted', retryable: true }),
                            { once: true },
                        );
                    }),
                id: 'Hanger',
                name: 'Hanger',
                trust: 'verified',
            };

            const reg = new ProviderRegistry();
            reg.registerAll([fastLine, slowWord, hanger]);
            const orch = new LyricsOrchestrator({
                hardDeadlineMs: 8000,
                providerTimeoutMs: 5000,
                registry: reg,
                softDeadlineMs: 1000,
                staggerMs: 0,
            });

            const upgrades: string[] = [];
            orch.onBackgroundUpgrade((_k, st) => {
                if (st.kind === 'ready') upgrades.push(st.selectedProvider);
            });

            const p = orch.getLyricsState({ artist: 'Artist', durationSec: 200, title: 'Song' });
            await vi.advanceTimersByTimeAsync(1050);
            const first = await p;
            expect(first.kind).toBe('ready');
            if (first.kind === 'ready') expect(first.selectedProvider).toBe('FastLine');

            // At 1700ms (well before 5s/8s timeout of Hanger), SlowWord upgrade fires immediately!
            await vi.advanceTimersByTimeAsync(650);
            expect(upgrades[0]).toBe('SlowWord');
        });

        it('getByProvider respects bypassCache when user manually overrides a track', async () => {
            let fetchCount = 0;
            const prov: LyricsProvider = {
                capabilities: { maxSync: 'line', needsDuration: false, needsIsrc: false },
                fetch: async (q): Promise<ProviderResult> => {
                    fetchCount++;
                    return {
                        candidate: {
                            lyrics: parseLrcToLyrics(`[00:05.00]Fetch ${fetchCount}`, {
                                provider: 'ManualProv',
                            }),
                            matched: {
                                artists: q.artists,
                                durationMs: q.durationMs,
                                title: q.title,
                            },
                            provider: 'ManualProv',
                            score: {
                                artistSim: 1,
                                content: 15,
                                match: 40,
                                reasons: [],
                                source: 10,
                                sync: 20,
                                titleSim: 1,
                                total: 85,
                            },
                        },
                        kind: 'found',
                    };
                },
                id: 'ManualProv',
                name: 'ManualProv',
                trust: 'verified',
            };

            const reg = new ProviderRegistry();
            reg.register(prov);
            const orch = new LyricsOrchestrator({ registry: reg });
            const q = { artist: 'Artist', id: 's1', title: 'Song' };

            await orch.getByProvider(q, 'ManualProv');
            expect(fetchCount).toBe(1);

            await orch.getByProvider(q, 'ManualProv');
            expect(fetchCount).toBe(1);

            const refreshed = await orch.getByProvider(q, 'ManualProv', { bypassCache: true });
            expect(fetchCount).toBe(2);
            expect(refreshed?.lyrics.lines.filter((l) => !l.isGap)[0]?.text).toBe('Fetch 2');
        });

        it('getByProvider uses fetchById for exact manual selection and leaves cache untouched on persistToCache=false', async () => {
            const reg = new ProviderRegistry();
            reg.register({
                capabilities: {
                    maxSync: 'line',
                    needsDuration: false,
                    needsIsrc: false,
                    supportsSearch: true,
                },
                fetch: async (q): Promise<ProviderResult> => ({
                    candidate: {
                        lyrics: parseLrcToLyrics('[00:05.00]Auto fetch hit', {
                            provider: 'ExactProv',
                        }),
                        matched: {
                            artists: q.artists,
                            durationMs: q.durationMs,
                            title: q.title,
                        },
                        provider: 'ExactProv',
                        score: {
                            artistSim: 1,
                            content: 15,
                            match: 40,
                            reasons: [],
                            source: 10,
                            sync: 20,
                            titleSim: 1,
                            total: 85,
                        },
                    },
                    kind: 'found',
                }),
                fetchById: async (providerId, q): Promise<ProviderResult> => ({
                    candidate: {
                        lyrics: parseLrcToLyrics(`[00:05.00]Picked ID ${providerId}`, {
                            provider: 'ExactProv',
                        }),
                        matched: {
                            artists: ['Different Cover Artist'],
                            durationMs: q.durationMs,
                            title: 'Acoustic Cover Title',
                        },
                        provider: 'ExactProv',
                        score: {
                            artistSim: 0.1,
                            content: 15,
                            match: 10,
                            reasons: [],
                            source: 10,
                            sync: 20,
                            titleSim: 0.1,
                            total: 55,
                        },
                    },
                    kind: 'found',
                }),
                id: 'ExactProv',
                name: 'ExactProv',
                trust: 'verified',
            });

            const orch = new LyricsOrchestrator({ registry: reg });
            const q = { artist: 'Original Artist', id: 'song-exact', title: 'Original Song' };

            const preview = await orch.getByProvider(q, 'ExactProv', {
                bypassCache: true,
                bypassGates: true,
                persistToCache: false,
                providerId: 'hit-42',
                saveAsPreference: false,
            });
            expect(preview?.lyrics.lines.filter((l) => !l.isGap)[0]?.text).toBe('Picked ID hit-42');
            expect(orch.getCachedState(q)).toBeNull();
        });

        it('finishEarly keeps hard deadline armed to abort hanging providers cleanly', async () => {
            let hangerAborted = false;
            const fastWord: LyricsProvider = {
                capabilities: { maxSync: 'word', needsDuration: false, needsIsrc: false },
                fetch: async (q) => ({
                    candidate: {
                        lyrics: parseLrcToLyrics(
                            '[00:01.00]<00:01.00>Fast <00:01.50>words\n[00:05.00]<00:05.00>Line <00:05.50>two',
                            { provider: 'FastWord', syncLevelHint: 'word' },
                        ),
                        matched: { artists: q.artists, durationMs: q.durationMs, title: q.title },
                        provider: 'FastWord',
                        score: {
                            artistSim: 1,
                            content: 15,
                            match: 40,
                            reasons: [],
                            source: 10,
                            sync: 35,
                            titleSim: 1,
                            total: 100,
                        },
                    },
                    kind: 'found',
                }),
                id: 'FastWord',
                name: 'FastWord',
                trust: 'verified',
            };
            const hanger: LyricsProvider = {
                capabilities: { maxSync: 'line', needsDuration: false, needsIsrc: false },
                fetch: (_q, signal) =>
                    new Promise((resolve) => {
                        signal.addEventListener(
                            'abort',
                            () => {
                                hangerAborted = true;
                                resolve({ kind: 'error', reason: 'Aborted', retryable: true });
                            },
                            { once: true },
                        );
                    }),
                id: 'LongHanger',
                name: 'LongHanger',
                trust: 'verified',
            };

            const reg = new ProviderRegistry();
            reg.registerAll([fastWord, hanger]);
            const orch = new LyricsOrchestrator({
                hardDeadlineMs: 2000,
                providerTimeoutMs: 10_000,
                registry: reg,
                softDeadlineMs: 1000,
                staggerMs: 0,
            });

            const res = await orch.getLyricsState({
                artist: 'Artist',
                durationSec: 200,
                title: 'Song',
            });
            expect(res.kind).toBe('ready');
            expect(hangerAborted).toBe(false);

            await vi.advanceTimersByTimeAsync(2050);
            expect(hangerAborted).toBe(true);
        });
    });

    describe('Renderer upgrade buffer & non-downgrade guard', () => {
        const song = {
            _serverId: 'echo-music',
            _uniqueId: 'u1',
            artistName: 'Artist',
            artists: [{ id: 'a1', name: 'Artist' }],
            duration: 200_000,
            id: 'song1',
            name: 'Song',
        } as unknown as QueueSong;

        const makeMeta = (
            source: string,
            syncLevel: 'line' | 'word',
            totalScore: number,
        ): FullLyricsMetadata => ({
            alternates: [],
            artist: 'Artist',
            attempts: {},
            id: 'song1',
            lyrics: [{ startMs: 1000, text: 'hello' }],
            name: 'Song',
            remote: true,
            score: {
                artistSim: 1,
                content: 15,
                match: 40,
                reasons: [],
                source: 10,
                sync: syncLevel === 'word' ? 35 : 20,
                titleSim: 1,
                total: totalScore,
            },
            source,
            synced: true,
            syncLevel,
            trackKey: 'id:song1',
            wordSynced: syncLevel === 'word',
        });

        it('prevents downgrading better lyrics and consumes buffered early upgrades cleanly', async () => {
            const lineMeta = makeMeta('lrclib.net', 'line', 85);
            const wordMeta = makeMeta('BetterLyrics', 'word', 100);

            expect(mergeUpgradedRemoteAuto(wordMeta, lineMeta)).toBeNull();
            expect(mergeUpgradedRemoteAuto(lineMeta, wordMeta)?.source).toBe('BetterLyrics');

            recordPendingLyricsUpgrade('id:song1', wordMeta);
            mockLyricsIpc.getLyricsV2.mockResolvedValueOnce({
                alternates: [],
                attempts: {},
                kind: 'ready',
                lyrics: '[00:01.00]hello',
                provider: 'lrclib.net',
                score: { total: 85 },
                synced: true,
                syncedLyrics: [{ startMs: 1000, text: 'hello' }],
                syncLevel: 'line',
                trackKey: 'id:song1',
                wordSynced: false,
            });

            const resolved = await fetchRemoteLyricsAuto(song);
            expect(resolved?.source).toBe('BetterLyrics');
            expect(resolved?.syncLevel).toBe('word');
            expect(consumePendingLyricsUpgrade('id:song1')).toBeNull();
        });

        it('does not treat Echo server lyrics as local in Electron so preferLocalLyrics cannot block BetterLyricsQQ upgrades', async () => {
            mockApiController.getStructuredLyrics.mockReset();
            mockGetServerById.mockImplementation((id: string) => ({
                features: {
                    [ServerFeature.LYRICS_MULTIPLE_STRUCTURED]: [1],
                    [ServerFeature.LYRICS_SINGLE_STRUCTURED]: [1],
                },
                id,
                name: id,
            }));

            const echoLocal = await fetchLocalLyrics({ serverId: 'echo-music', song });
            expect(echoLocal).toBeNull();
            expect(mockApiController.getStructuredLyrics).not.toHaveBeenCalled();

            // Subsonic/Navidrome servers with real embedded library lyrics still query local server lyrics
            mockApiController.getStructuredLyrics.mockResolvedValueOnce([
                {
                    artist: 'Artist',
                    lyrics: [{ startMs: 1000, text: 'local' }],
                    name: 'Song',
                    remote: false,
                    source: 'subsonic',
                    synced: true,
                },
            ]);
            const subsonicLocal = await fetchLocalLyrics({ serverId: 'subsonic-1', song });
            expect(Array.isArray(subsonicLocal)).toBe(true);
            expect(mockApiController.getStructuredLyrics).toHaveBeenCalledTimes(1);

            // With local === null on Echo, even preferLocalLyrics: true upgrades BiniLyrics (85 line) -> BetterLyricsQQ (99 word)
            const biniMeta = makeMeta('BiniLyrics', 'line', 85);
            const qqMeta = makeMeta('BetterLyricsQQ', 'word', 99.2);
            const merged = mergeUpgradedRemoteAuto(biniMeta, qqMeta);
            expect(merged?.source).toBe('BetterLyricsQQ');

            const selected = computeSelectedFromResult(
                {
                    local: echoLocal,
                    overrideData: null,
                    overrideSelection: null,
                    remoteAuto: merged,
                    selectedOffsetMs: null,
                },
                true,
                0,
            );
            expect(
                selected.selected && 'source' in selected.selected
                    ? selected.selected.source
                    : null,
            ).toBe('BetterLyricsQQ');
            expect(selected.selectedSynced).toBe(true);
        });

        it('rejects plain-only lyrics and returns null / no lyrics across engine, cache, and renderer', async () => {
            // Backend LrcLib ignores plain-only tracks when no syncedLyrics exist
            vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
                new Response(
                    JSON.stringify({
                        artistName: 'Artist',
                        duration: 200,
                        id: 42,
                        instrumental: false,
                        plainLyrics: 'Just plain words without timestamps\nAnother line',
                        syncedLyrics: null,
                        trackName: 'Song',
                    }),
                    { status: 200 },
                ),
            );
            const lrclibRes = await LrcLibProvider.fetch(
                normalizeTrackQuery({ artist: 'Artist', durationSec: 200, title: 'Song' }),
                new AbortController().signal,
            );
            expect(lrclibRes.kind).toBe('not_found');

            // Renderer v2PayloadToMetadata drops plain-only payloads to null (no lyrics)
            expect(
                v2PayloadToMetadata(
                    {
                        isInstrumental: false,
                        kind: 'ready',
                        lyrics: 'Unsynced plain text',
                        plainLyrics: 'Unsynced plain text',
                        provider: 'LyricsOvh',
                        synced: false,
                    },
                    song,
                ),
            ).toBeNull();

            // Unsynced local server lyrics are also filtered out so UI shows No lyrics
            mockApiController.getStructuredLyrics.mockReset();
            mockApiController.getStructuredLyrics.mockResolvedValueOnce([
                {
                    artist: 'Artist',
                    lyrics: [{ startMs: 0, text: 'Plain line' }],
                    name: 'Song',
                    remote: false,
                    source: 'subsonic',
                    synced: false,
                },
            ]);
            const localPlain = await fetchLocalLyrics({ serverId: 'subsonic-1', song });
            expect(localPlain).toBeNull();
        });
    });
});
