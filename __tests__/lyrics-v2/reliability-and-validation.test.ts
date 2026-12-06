import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    LyricsProvider,
    LyricsProviderCapabilities,
    LyricsState,
    TrackQuery,
} from '../../src/main/backend/services/lyrics-v2/types';

import { CACHE_TTL_MS, LyricsCache } from '../../src/main/backend/services/lyrics-v2/cache';
import { ProviderHealthTracker } from '../../src/main/backend/services/lyrics-v2/health';
import { normalizeTrackQuery } from '../../src/main/backend/services/lyrics-v2/normalize';
import { LyricsOrchestrator } from '../../src/main/backend/services/lyrics-v2/orchestrator';
import { parseLrcToLyrics } from '../../src/main/backend/services/lyrics-v2/parsers/lrc.parser';
import {
    buildLyricsModel,
    calibrateLyricsSyncLevel,
    hasUsableLyrics,
} from '../../src/main/backend/services/lyrics-v2/parsers/model-utils';
import { NetEaseProvider } from '../../src/main/backend/services/lyrics-v2/providers/netease.provider';
import { QQMusicProvider } from '../../src/main/backend/services/lyrics-v2/providers/qqmusic.provider';
import { ProviderRegistry } from '../../src/main/backend/services/lyrics-v2/registry';
import { evaluateCandidate } from '../../src/main/backend/services/lyrics-v2/scoring';

const BASE_QUERY: TrackQuery = {
    artist: 'The Weeknd',
    artists: ['The Weeknd'],
    durationMs: 240_000,
    id: 'faith-live-test',
    title: 'Faith',
};

const REALISTIC_WORD_LRC = [
    '[00:12.00]<00:12.00>Light <00:12.40>blinds <00:12.80>my <00:13.20>eyes',
    '[00:45.00]<00:45.00>I <00:45.30>lost <00:45.70>my <00:46.10>faith',
    '[01:20.00]<01:20.00>In <01:20.40>the <01:20.80>night <01:21.20>sky',
    '[02:10.00]<02:10.00>Walking <02:10.50>down <02:11.00>the <02:11.50>road',
    '[03:05.00]<03:05.00>Until <03:05.50>the <03:06.00>morning <03:06.50>comes',
].join('\n');

const REALISTIC_LINE_LRC = [
    '[00:12.00]Light blinds my eyes',
    '[00:45.00]I lost my faith',
    '[01:20.00]In the night sky',
    '[02:10.00]Walking down the road',
    '[03:05.00]Until the morning comes',
].join('\n');

function makeProvider(opts: {
    delayMs?: number;
    id: string;
    outcome: 'error' | 'found' | 'not_found';
    rawLyrics?: string;
    retryable?: boolean;
    trust?: 'provisional' | 'verified';
}): LyricsProvider & { calls: number } {
    const capabilities: LyricsProviderCapabilities = {
        maxSync: 'word',
        needsDuration: false,
        needsIsrc: false,
        supportsSearch: false,
    };
    const provider: LyricsProvider & { calls: number } = {
        calls: 0,
        capabilities,
        async fetch(q, signal) {
            provider.calls++;
            if (opts.delayMs) {
                await new Promise<void>((resolve) => {
                    const timer = setTimeout(resolve, opts.delayMs);
                    signal.addEventListener(
                        'abort',
                        () => {
                            clearTimeout(timer);
                            resolve();
                        },
                        { once: true },
                    );
                });
            }
            if (signal.aborted) {
                return { kind: 'error', reason: 'Cancelled', retryable: false };
            }
            if (opts.outcome === 'error') {
                return {
                    kind: 'error',
                    reason: 'boom',
                    retryable: opts.retryable ?? true,
                };
            }
            if (opts.outcome === 'not_found') {
                return { kind: 'not_found' };
            }
            const parsed = parseLrcToLyrics(opts.rawLyrics ?? REALISTIC_WORD_LRC, opts.id);
            if (!parsed) {
                return { kind: 'not_found' };
            }
            return {
                candidate: {
                    lyrics: parsed,
                    matched: {
                        artists: q.artists,
                        durationMs: q.durationMs,
                        title: q.title,
                    },
                    provider: opts.id,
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
                },
                kind: 'found',
            };
        },
        id: opts.id,
        name: opts.id,
        trust: opts.trust ?? 'verified',
    };
    return provider;
}

describe('Lyrics Reliability, Validation & Circuit Breaker Release', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    it('releases half-open probe lock when provider run is aborted mid-flight', async () => {
        const fastWinner = makeProvider({
            delayMs: 25,
            id: 'FastWord',
            outcome: 'found',
            rawLyrics: REALISTIC_WORD_LRC,
            trust: 'verified',
        });
        const flakySlow = makeProvider({
            delayMs: 10,
            id: 'SlowProbe',
            outcome: 'error',
        });

        const reg = new ProviderRegistry({
            enabledProviders: ['SlowProbe', 'FastWord'],
        });
        reg.register(flakySlow);
        reg.register(fastWinner);
        const orch = new LyricsOrchestrator({
            dbPath: ':memory:',
            hardDeadlineMs: 1000,
            providerTimeoutMs: 5000,
            registry: reg,
            softDeadlineMs: 500,
            staggerMs: 0,
        });

        // Disable FastWord temporarily while tripping SlowProbe circuit 3 times
        reg.updateSettings({ enabledProviders: ['SlowProbe'] });
        for (let i = 0; i < 3; i++) {
            const p = orch.getLyricsState(BASE_QUERY, { bypassCache: true });
            await vi.advanceTimersByTimeAsync(50);
            await p;
        }
        expect(
            orch.getMetrics().providers.find((m) => m.provider === 'SlowProbe')?.circuitState,
        ).toBe('open');

        // Re-enable FastWord and make SlowProbe slow so FastWord's finishEarly aborts SlowProbe's half-open probe
        await vi.advanceTimersByTimeAsync(61_000);
        reg.updateSettings({ enabledProviders: ['SlowProbe', 'FastWord'] });

        const slowFetchStarted = vi.fn();
        flakySlow.fetch = async (_q, signal) => {
            slowFetchStarted();
            return await new Promise((resolve) => {
                const timer = setTimeout(() => resolve({ kind: 'not_found' }), 5000);
                signal.addEventListener(
                    'abort',
                    () => {
                        clearTimeout(timer);
                        resolve({ kind: 'error', reason: 'Cancelled', retryable: false });
                    },
                    { once: true },
                );
            });
        };

        const runPromise = orch.getLyricsState(BASE_QUERY, { bypassCache: true });
        await vi.advanceTimersByTimeAsync(100);
        const state = await runPromise;
        expect(state.kind).toBe('ready');
        expect(slowFetchStarted).toHaveBeenCalledTimes(1);

        // Advance past hardDeadlineMs (2000ms) so SlowProbe's in-flight half-open probe is aborted
        await vi.advanceTimersByTimeAsync(2050);

        // SlowProbe must still be eligible after abort (halfOpenProbeActive was released cleanly)
        flakySlow.fetch = async () => ({ kind: 'not_found' });
        reg.updateSettings({ enabledProviders: ['SlowProbe'] });
        const verifyPromise = orch.getLyricsState(
            { ...BASE_QUERY, id: 'verify-probe-released' },
            { bypassCache: true },
        );
        await vi.advanceTimersByTimeAsync(50);
        const verifyState = await verifyPromise;
        expect(verifyState.attempts.SlowProbe).toBe('Not found');
    });

    it('rejects timeline overrun and HTML/noise corruption in scoring & usability checks', () => {
        const nq = normalizeTrackQuery({ ...BASE_QUERY, durationMs: 180_000 });

        const overrunLyrics = buildLyricsModel({
            lines: [
                { endMs: 15_000, isGap: false, startMs: 10_000, text: 'Line one' },
                { endMs: 320_000, isGap: false, startMs: 310_000, text: 'Wrong longer remix' },
            ],
            provider: 'LRCLIB',
            syncLevel: 'line',
        });
        const overrunEval = evaluateCandidate(
            nq,
            {
                lyrics: overrunLyrics,
                matched: { artists: ['The Weeknd'], durationMs: 180_000, title: 'Faith' },
                provider: 'LRCLIB',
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
            },
            { trust: 'verified' },
        );
        expect(overrunEval.pass).toBe(false);
        expect(overrunEval.reasons.some((r) => r.includes('exceeds track duration'))).toBe(true);

        const corruptLines = [
            { isGap: false, startMs: 5000, text: '<div>Auto-generated captions</div>' },
            { isGap: false, startMs: 10000, text: 'https://example.com/lyrics' },
            { isGap: false, startMs: 15000, text: 'bad\uFFFDencoding' },
            { isGap: false, startMs: 20000, text: 'One real line' },
        ];
        expect(hasUsableLyrics(corruptLines)).toBe(false);
    });

    it('calibrates deceptive word sync without real word cues down to line sync', () => {
        const fakeWordLyrics = buildLyricsModel({
            lines: [
                {
                    endMs: 15_000,
                    isGap: false,
                    startMs: 12_000,
                    text: 'Hello world today',
                    words: [{ endMs: 15_000, startMs: 12_000, text: 'Hello world today' }],
                },
                {
                    endMs: 45_000,
                    isGap: false,
                    startMs: 42_000,
                    text: 'Second line here',
                    words: [{ endMs: 45_000, startMs: 42_000, text: 'Second line here' }],
                },
                {
                    endMs: 95_000,
                    isGap: false,
                    startMs: 92_000,
                    text: 'Third line here',
                    words: [{ endMs: 95_000, startMs: 92_000, text: 'Third line here' }],
                },
                {
                    endMs: 155_000,
                    isGap: false,
                    startMs: 152_000,
                    text: 'Fourth line here',
                    words: [{ endMs: 155_000, startMs: 152_000, text: 'Fourth line here' }],
                },
            ],
            provider: 'FakeWord',
            syncLevel: 'word',
        });

        const calibrated = calibrateLyricsSyncLevel(fakeWordLyrics);
        expect(calibrated.syncLevel).toBe('line');

        const nq = normalizeTrackQuery(BASE_QUERY);
        const evalRes = evaluateCandidate(
            nq,
            {
                lyrics: fakeWordLyrics,
                matched: { artists: ['The Weeknd'], durationMs: 240_000, title: 'Faith' },
                provider: 'FakeWord',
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
            },
            { trust: 'verified' },
        );
        expect(evalRes.pass).toBe(true);
        expect(evalRes.score.sync).toBe(20);
    });

    it('penalizes truncated 5+ line preview lyrics covering under 25% of track duration', () => {
        const previewLyrics = buildLyricsModel({
            lines: [
                { endMs: 5000, isGap: false, startMs: 3000, text: 'Preview one' },
                { endMs: 9000, isGap: false, startMs: 6000, text: 'Preview two' },
                { endMs: 13_000, isGap: false, startMs: 10_000, text: 'Preview three' },
                { endMs: 17_000, isGap: false, startMs: 14_000, text: 'Preview four' },
                { endMs: 21_000, isGap: false, startMs: 18_000, text: 'Preview five' },
            ],
            provider: 'PreviewSrc',
            syncLevel: 'line',
        });

        const nq = normalizeTrackQuery(BASE_QUERY);
        const res = evaluateCandidate(
            nq,
            {
                lyrics: previewLyrics,
                matched: { artists: ['The Weeknd'], durationMs: 240_000, title: 'Faith' },
                provider: 'PreviewSrc',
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
            },
            { trust: 'verified' },
        );
        expect(res.pass).toBe(true);
        expect(res.score.content).toBe(7);
        expect(res.reasons.some((r) => r.includes('Low timeline coverage'))).toBe(true);
    });

    it('does not finishEarly on a penalized low-score word candidate while a full word candidate is pending', async () => {
        const truncatedWordLrc = [
            '[00:05.00]<00:05.00>A <00:05.50>B',
            '[00:10.00]<00:10.00>C <00:10.50>D',
            '[00:15.00]<00:15.00>E <00:15.50>F',
            '[00:20.00]<00:20.00>G <00:20.50>H',
            '[00:25.00]<00:25.00>I <00:25.50>J',
        ].join('\n');

        const fastTruncated = makeProvider({
            delayMs: 10,
            id: 'FastTruncated',
            outcome: 'found',
            rawLyrics: truncatedWordLrc,
            trust: 'verified',
        });
        const truncatedParsed = parseLrcToLyrics(truncatedWordLrc, 'FastTruncated')!;
        fastTruncated.fetch = async (q) => ({
            candidate: {
                lyrics: truncatedParsed,
                matched: {
                    artists: q.artists,
                    durationMs: (q.durationMs ?? 240_000) + 9500,
                    title: q.title,
                },
                provider: 'FastTruncated',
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
            },
            kind: 'found',
        });

        const slowerFull = makeProvider({
            delayMs: 60,
            id: 'SlowFull',
            outcome: 'found',
            rawLyrics: REALISTIC_WORD_LRC,
            trust: 'verified',
        });

        const reg = new ProviderRegistry({
            enabledProviders: ['FastTruncated', 'SlowFull'],
        });
        reg.register(fastTruncated);
        reg.register(slowerFull);
        const orch = new LyricsOrchestrator({
            dbPath: ':memory:',
            hardDeadlineMs: 1000,
            providerTimeoutMs: 900,
            registry: reg,
            softDeadlineMs: 500,
            staggerMs: 0,
        });

        const statePromise = orch.getLyricsState(BASE_QUERY);
        await vi.advanceTimersByTimeAsync(200);
        const state: LyricsState = await statePromise;
        expect(state.kind).toBe('ready');
        if (state.kind === 'ready') {
            expect(state.selectedProvider).toBe('SlowFull');
            expect(state.selectedCandidate?.score.total).toBeGreaterThanOrEqual(95);
        }
    });

    it('does not cache miss when capable providers are temporarily skipped by open circuit', async () => {
        const cooledProvider = makeProvider({
            delayMs: 5,
            id: 'Cooled',
            outcome: 'error',
        });
        const healthyMiss = makeProvider({
            delayMs: 5,
            id: 'HealthyMiss',
            outcome: 'not_found',
        });

        const reg = new ProviderRegistry({
            enabledProviders: ['Cooled'],
        });
        reg.register(cooledProvider);
        reg.register(healthyMiss);
        const orch = new LyricsOrchestrator({
            dbPath: ':memory:',
            hardDeadlineMs: 500,
            providerTimeoutMs: 400,
            registry: reg,
            softDeadlineMs: 250,
            staggerMs: 0,
        });

        for (let i = 0; i < 3; i++) {
            const p = orch.getLyricsState(
                { ...BASE_QUERY, id: `trip-${i}` },
                { bypassCache: true },
            );
            await vi.advanceTimersByTimeAsync(20);
            await p;
        }
        expect(orch.getMetrics().providers.find((m) => m.provider === 'Cooled')?.circuitState).toBe(
            'open',
        );

        reg.updateSettings({ enabledProviders: ['Cooled', 'HealthyMiss'] });
        const missWhileCooled = orch.getLyricsState(BASE_QUERY);
        await vi.advanceTimersByTimeAsync(20);
        const res1 = await missWhileCooled;
        // Must return error (1m short TTL), not not_found (miss cache)
        expect(res1.kind).toBe('error');

        // Once cooldown passes, Cooled recovers and succeeds
        await vi.advanceTimersByTimeAsync(65_000);
        const recoveredCooled = makeProvider({
            delayMs: 5,
            id: 'Cooled',
            outcome: 'found',
            rawLyrics: REALISTIC_LINE_LRC,
        });
        reg.register(recoveredCooled);
        const resPromise = orch.getLyricsState(BASE_QUERY);
        await vi.advanceTimersByTimeAsync(20);
        const res2 = await resPromise;
        expect(res2.kind).toBe('ready');
        if (res2.kind === 'ready') {
            expect(res2.selectedProvider).toBe('Cooled');
        }
    });

    it('uses bounded 5-minute miss TTL instead of 30-day miss lock-out', () => {
        const cache = new LyricsCache(':memory:');
        const now = Date.now();
        cache.save({
            bestProvider: null,
            candidates: [],
            now,
            state: 'miss',
            trackKey: 'id:short-miss-ttl',
        });

        expect(CACHE_TTL_MS.miss).toBe(5 * 60 * 1000);
        expect(cache.lookup('id:short-miss-ttl', now + 60_000).freshness).toBe('fresh');
        expect(cache.lookup('id:short-miss-ttl', now + 6 * 60 * 1000).freshness).toBe('none');
    });

    it('NetEase and QQMusic reject wrong-duration search results instead of falling back blindly', async () => {
        const fetchMock = vi.spyOn(globalThis, 'fetch');

        // NetEase returns only a 120s cover when track is 240s
        fetchMock.mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    result: {
                        songs: [
                            {
                                artists: [{ name: 'The Weeknd' }],
                                duration: 120_000,
                                id: 999,
                                name: 'Faith',
                            },
                        ],
                    },
                }),
                { status: 200 },
            ),
        );

        const neteaseRes = await NetEaseProvider.fetch(
            normalizeTrackQuery(BASE_QUERY),
            new AbortController().signal,
            {},
        );
        expect(neteaseRes.kind).toBe('not_found');
        expect(fetchMock).toHaveBeenCalledTimes(1);

        // QQMusic returns only a 120s track (interval=120s) when track is 240s
        fetchMock.mockResolvedValueOnce(
            new Response(
                JSON.stringify({
                    data: {
                        song: {
                            list: [
                                {
                                    interval: 120,
                                    singer: [{ name: 'The Weeknd' }],
                                    songmid: 'qq-wrong-dur',
                                    songname: 'Faith',
                                },
                            ],
                        },
                    },
                }),
                { status: 200 },
            ),
        );

        const qqRes = await QQMusicProvider.fetch(
            normalizeTrackQuery(BASE_QUERY),
            new AbortController().signal,
            {},
        );
        expect(qqRes.kind).toBe('not_found');
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('ProviderHealthTracker releaseProbe leaves healthy state intact', () => {
        const health = new ProviderHealthTracker();
        health.markAttemptStarted('TestProv', 1000);
        health.releaseProbe('TestProv');
        expect(health.canAttempt('TestProv', 1001)).toBe(true);
    });
});
