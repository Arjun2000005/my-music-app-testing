import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    LyricsProvider,
    NormalizedTrackQuery,
    ProviderResult,
    ProviderTrust,
    SyncLevel,
} from '../../src/main/backend/services/lyrics-v2/types';

import {
    isInstrumentalTitle,
    normalizeCompareString,
} from '../../src/main/backend/services/lyrics-v2/normalize';
import { LyricsOrchestrator } from '../../src/main/backend/services/lyrics-v2/orchestrator';
import {
    parseAnyLrc,
    parseLrcToLyrics,
} from '../../src/main/backend/services/lyrics-v2/parsers/lrc.parser';
import { isPlaceholderText } from '../../src/main/backend/services/lyrics-v2/parsers/model-utils';
import { ProviderRegistry } from '../../src/main/backend/services/lyrics-v2/registry';

const ENHANCED =
    '[00:01.00]<00:01.00>Hello <00:01.50>world\n[00:05.00]<00:05.00>Second <00:05.50>line';
const LINE = '[00:01.00]Hello\n[00:05.00]World';

const QUERY = { artist: 'Artist', durationSec: 200, id: 't1', title: 'Song' };

interface FakeProvider extends LyricsProvider {
    aborted: boolean;
    calls: number;
}

function makeFakeProvider(opts: {
    delayMs?: number;
    id: string;
    matched?: { artists?: string[]; durationMs?: number; title?: string };
    outcome: 'error' | 'found' | 'hang' | 'not_found';
    rawLyrics?: string;
    retryAfterMs?: number;
    topPriority?: boolean;
    trust?: ProviderTrust;
}): FakeProvider {
    const trust = opts.trust ?? 'verified';
    const provider: FakeProvider = {
        aborted: false,
        calls: 0,
        capabilities: {
            maxSync: opts.rawLyrics?.includes('<00:') ? 'word' : 'line',
            needsDuration: false,
            needsIsrc: false,
        },
        fetch(q: NormalizedTrackQuery, signal: AbortSignal): Promise<ProviderResult> {
            provider.calls++;
            return new Promise<ProviderResult>((resolve) => {
                const onAbort = () => {
                    provider.aborted = true;
                    resolve({ kind: 'error', reason: 'Aborted', retryable: true });
                };
                if (signal.aborted) {
                    onAbort();
                    return;
                }
                signal.addEventListener('abort', onAbort, { once: true });

                if (opts.outcome === 'hang') return;

                setTimeout(() => {
                    signal.removeEventListener('abort', onAbort);
                    if (opts.outcome === 'not_found') {
                        resolve({ kind: 'not_found' });
                        return;
                    }
                    if (opts.outcome === 'error') {
                        resolve({
                            kind: 'error',
                            reason: 'Simulated error',
                            retryable: true,
                            retryAfterMs: opts.retryAfterMs,
                        });
                        return;
                    }

                    const raw = opts.rawLyrics ?? LINE;
                    const lyrics = parseLrcToLyrics(raw, {
                        provider: opts.id,
                        syncLevelHint: raw.includes('<00:')
                            ? ('word' as SyncLevel)
                            : ('line' as SyncLevel),
                    });

                    resolve({
                        candidate: {
                            lyrics,
                            matched: {
                                artists: opts.matched?.artists ?? q.artists,
                                durationMs: opts.matched?.durationMs ?? q.durationMs,
                                title: opts.matched?.title ?? q.title,
                            },
                            provider: opts.id,
                            provisional: trust === 'provisional',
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
                            topPriority: opts.topPriority,
                        },
                        kind: 'found',
                    });
                }, opts.delayMs ?? 0);
            });
        },
        id: opts.id,
        name: opts.id,
        trust,
    };
    return provider;
}

function makeOrch(
    providers: LyricsProvider[],
    timing?: {
        hardDeadlineMs?: number;
        providerTimeoutMs?: number;
        softDeadlineMs?: number;
        staggerMs?: number;
    },
) {
    const registry = new ProviderRegistry();
    registry.registerAll(providers);
    return new LyricsOrchestrator({
        registry,
        ...timing,
    });
}

function track<T>(p: Promise<T>) {
    const s = { done: false, value: undefined as T | undefined };
    p.then((v) => {
        s.done = true;
        s.value = v;
    });
    return s;
}

describe('orchestrator behavior', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('fixture sanity: ENHANCED parses as word-synced', () => {
        expect(parseAnyLrc(ENHANCED).isEnhanced).toBe(true);
    });

    it('word-synced candidate with match >= 0.9 returns immediately and cancels later staggered providers', async () => {
        const a = makeFakeProvider({ delayMs: 20, id: 'A', outcome: 'found', rawLyrics: ENHANCED });
        const b = makeFakeProvider({ delayMs: 50, id: 'B', outcome: 'found', rawLyrics: LINE });
        const orch = makeOrch([a, b], { staggerMs: 300 });

        const r = track(orch.getLyricsState(QUERY));
        await vi.advanceTimersByTimeAsync(25);
        expect(r.done).toBe(true);
        expect(r.value?.kind).toBe('ready');
        if (r.value?.kind === 'ready') {
            expect(r.value.selectedProvider).toBe('A');
            expect(r.value.lyrics.syncLevel).toBe('word');
        }
        // B was staggered at 300ms and cancelled before even starting
        expect(b.calls).toBe(0);
    });

    it('top-priority candidate wins immediately over equal or faster sources', async () => {
        const top = makeFakeProvider({
            delayMs: 10,
            id: 'Top',
            outcome: 'found',
            rawLyrics: LINE,
            topPriority: true,
        });
        const slowWord = makeFakeProvider({
            delayMs: 1000,
            id: 'SlowWord',
            outcome: 'found',
            rawLyrics: ENHANCED,
        });
        const orch = makeOrch([top, slowWord], { staggerMs: 300 });

        const r = track(orch.getLyricsState(QUERY));
        await vi.advanceTimersByTimeAsync(15);
        expect(r.done).toBe(true);
        expect(r.value?.kind).toBe('ready');
        if (r.value?.kind === 'ready') {
            expect(r.value.selectedProvider).toBe('Top');
            expect(r.value.selectedCandidate.topPriority).toBe(true);
        }
    });

    it('staggers parallel provider starts by 300ms each', async () => {
        const p0 = makeFakeProvider({ delayMs: 2000, id: 'P0', outcome: 'not_found' });
        const p1 = makeFakeProvider({ delayMs: 2000, id: 'P1', outcome: 'not_found' });
        const p2 = makeFakeProvider({ delayMs: 2000, id: 'P2', outcome: 'not_found' });
        const orch = makeOrch([p0, p1, p2], { staggerMs: 300 });

        void orch.getLyricsState(QUERY);
        await vi.advanceTimersByTimeAsync(10);
        expect([p0.calls, p1.calls, p2.calls]).toEqual([1, 0, 0]);

        await vi.advanceTimersByTimeAsync(300);
        expect([p0.calls, p1.calls, p2.calls]).toEqual([1, 1, 0]);

        await vi.advanceTimersByTimeAsync(300);
        expect([p0.calls, p1.calls, p2.calls]).toEqual([1, 1, 1]);
    });

    it('5s per-provider timeout aborts hanging provider and selects passing fallback', async () => {
        const hanger = makeFakeProvider({ id: 'Hang', outcome: 'hang' });
        const line = makeFakeProvider({
            delayMs: 50,
            id: 'Line',
            outcome: 'found',
            rawLyrics: LINE,
        });
        const orch = makeOrch([hanger, line], {
            hardDeadlineMs: 8000,
            providerTimeoutMs: 5000,
            softDeadlineMs: 2500,
            staggerMs: 300,
        });

        const r = track(orch.getLyricsState(QUERY));
        await vi.advanceTimersByTimeAsync(2550);
        expect(r.done).toBe(true);
        expect(r.value?.kind).toBe('ready');
        if (r.value?.kind === 'ready') {
            expect(r.value.selectedProvider).toBe('Line');
        }

        await vi.advanceTimersByTimeAsync(3000);
        expect(hanger.aborted).toBe(true);
    });

    it('soft deadline (2.5s) returns best candidate so far and emits background upgrade when word arrives before hard deadline', async () => {
        const fastLine = makeFakeProvider({
            delayMs: 100,
            id: 'FastLine',
            outcome: 'found',
            rawLyrics: LINE,
        });
        const slowWord = makeFakeProvider({
            delayMs: 3500,
            id: 'SlowWord',
            outcome: 'found',
            rawLyrics: ENHANCED,
        });
        const orch = makeOrch([fastLine, slowWord], {
            hardDeadlineMs: 8000,
            providerTimeoutMs: 5000,
            softDeadlineMs: 2500,
            staggerMs: 300,
        });

        const upgrades: string[] = [];
        orch.onBackgroundUpgrade((_key, state) => {
            if (state.kind === 'ready') upgrades.push(state.selectedProvider);
        });

        const r = track(orch.getLyricsState(QUERY));
        await vi.advanceTimersByTimeAsync(2490);
        expect(r.done).toBe(false);

        await vi.advanceTimersByTimeAsync(20);
        expect(r.done).toBe(true);
        if (r.value?.kind === 'ready') {
            expect(r.value.selectedProvider).toBe('FastLine');
        }

        // SlowWord finishes at 300ms stagger + 3500ms = 3800ms -> emits upgrade cleanly
        await vi.advanceTimersByTimeAsync(1500);
        expect(upgrades).toContain('SlowWord');

        // Subsequent cache lookup now serves SlowWord with alternates intact
        const cached = await orch.getLyricsState(QUERY);
        expect(cached.kind).toBe('ready');
        if (cached.kind === 'ready') {
            expect(cached.selectedProvider).toBe('SlowWord');
            expect(cached.alternates.map((a) => a.provider)).toContain('FastLine');
        }
    });

    it('hard deadline (8s) stops waiting when no candidate resolved and classifies timeout as retryable error (not miss)', async () => {
        const h1 = makeFakeProvider({ id: 'H1', outcome: 'hang' });
        const h2 = makeFakeProvider({ id: 'H2', outcome: 'hang' });
        const orch = makeOrch([h1, h2], {
            hardDeadlineMs: 8000,
            providerTimeoutMs: 5000,
            softDeadlineMs: 2500,
            staggerMs: 300,
        });

        const r = track(orch.getLyricsState(QUERY));
        await vi.advanceTimersByTimeAsync(5350);
        expect(r.done).toBe(true);
        expect(r.value?.kind).toBe('error');
        if (r.value?.kind === 'error') {
            expect(r.value.retryable).toBe(true);
        }
        expect(h1.aborted).toBe(true);
        expect(h2.aborted).toBe(true);
    });

    it('caches miss (24h) ONLY when every planned provider cleanly answered not_found', async () => {
        const a = makeFakeProvider({ delayMs: 10, id: 'A', outcome: 'not_found' });
        const b = makeFakeProvider({ delayMs: 10, id: 'B', outcome: 'not_found' });
        const orch = makeOrch([a, b], { staggerMs: 50 });

        const r1 = await (async () => {
            const p = orch.getLyricsState(QUERY);
            await vi.advanceTimersByTimeAsync(100);
            return p;
        })();
        expect(r1.kind).toBe('not_found');

        const r2 = await orch.getLyricsState(QUERY);
        expect(r2.kind).toBe('not_found');
        if (r2.kind === 'not_found') {
            expect(r2.fromCache).toBe(true);
        }
        expect(a.calls).toBe(1);
        expect(b.calls).toBe(1);
    });

    it('does NOT cache a 24h miss when one provider errored (caches error for 5m only)', async () => {
        const a = makeFakeProvider({ delayMs: 10, id: 'A', outcome: 'not_found' });
        const b = makeFakeProvider({ delayMs: 10, id: 'B', outcome: 'error' });
        const orch = makeOrch([a, b], { staggerMs: 50 });

        const p1 = orch.getLyricsState(QUERY);
        await vi.advanceTimersByTimeAsync(100);
        const r1 = await p1;
        expect(r1.kind).toBe('error');

        // Within 5m backoff error is returned; after 6m it retries instead of sticking 24h
        await vi.advanceTimersByTimeAsync(6 * 60 * 1000);
        const p2 = orch.getLyricsState(QUERY);
        await vi.advanceTimersByTimeAsync(100);
        await p2;
        expect(a.calls).toBe(2);
    });

    it('verified beats provisional at equal sync level, while provisional wins when strictly higher sync', async () => {
        const provLine = makeFakeProvider({
            delayMs: 10,
            id: 'ProvLine',
            outcome: 'found',
            rawLyrics: LINE,
            trust: 'provisional',
        });
        const verLine = makeFakeProvider({
            delayMs: 30,
            id: 'VerLine',
            outcome: 'found',
            rawLyrics: LINE,
            trust: 'verified',
        });

        const orch1 = makeOrch([provLine, verLine], { staggerMs: 10 });
        const p1 = orch1.getLyricsState(QUERY);
        await vi.advanceTimersByTimeAsync(100);
        const r1 = await p1;
        expect(r1.kind).toBe('ready');
        if (r1.kind === 'ready') expect(r1.selectedProvider).toBe('VerLine');

        const provWord = makeFakeProvider({
            delayMs: 10,
            id: 'ProvWord',
            outcome: 'found',
            rawLyrics: ENHANCED,
            trust: 'provisional',
        });
        const verLine2 = makeFakeProvider({
            delayMs: 10,
            id: 'VerLine2',
            outcome: 'found',
            rawLyrics: LINE,
            trust: 'verified',
        });
        const orch2 = makeOrch([provWord, verLine2], { staggerMs: 10 });
        const p2 = orch2.getLyricsState(QUERY);
        await vi.advanceTimersByTimeAsync(100);
        const r2 = await p2;
        expect(r2.kind).toBe('ready');
        if (r2.kind === 'ready') expect(r2.selectedProvider).toBe('ProvWord');
    });

    it('single-flight deduplication shares one live fetch across concurrent callers even on abort', async () => {
        const p = makeFakeProvider({ delayMs: 200, id: 'A', outcome: 'found', rawLyrics: LINE });
        const orch = makeOrch([p], { staggerMs: 0 });

        const ac1 = new AbortController();
        const r1 = track(orch.getLyricsState(QUERY, { signal: ac1.signal }));
        const r2 = track(orch.getLyricsState(QUERY));

        await vi.advanceTimersByTimeAsync(50);
        ac1.abort();
        await vi.advanceTimersByTimeAsync(200);

        expect(p.calls).toBe(1);
        expect(p.aborted).toBe(false);
        expect(r2.done).toBe(true);
        if (r2.value?.kind === 'ready') {
            expect(r2.value.selectedProvider).toBe('A');
        }
        expect(r1.done).toBe(true);
    });

    it('returns instrumental immediately without calling providers for any title containing instrument', async () => {
        expect(isInstrumentalTitle('Starboy (Instrumental)')).toBe(true);
        expect(isInstrumentalTitle('Wake Me Up [Instrumental Version]')).toBe(true);
        expect(isInstrumentalTitle('Timeless - Instrumental')).toBe(true);
        expect(isInstrumentalTitle('Timeless Instrumental')).toBe(true);
        expect(isInstrumentalTitle('Timeless (Instrumental) (feat. Playboi Carti)')).toBe(true);
        expect(isInstrumentalTitle('Broken Instruments')).toBe(true);
        expect(isInstrumentalTitle('Instrumental Love')).toBe(true);
        expect(isInstrumentalTitle('Song Instrument')).toBe(true);
        expect(isInstrumentalTitle('Starboy')).toBe(false);

        const p = makeFakeProvider({ delayMs: 50, id: 'A', outcome: 'found', rawLyrics: LINE });
        const orch = makeOrch([p], { staggerMs: 0 });
        const res = await orch.getLyricsState(
            {
                artist: 'The Weeknd',
                durationSec: 230,
                id: 'inst-1',
                title: 'Starboy (Instrumental)',
            },
            { preferredProvider: 'A' },
        );
        const broken = await orch.getLyricsState({
            artist: 'Artist',
            durationSec: 200,
            id: 'inst-2',
            title: 'Broken Instruments',
        });
        const all = await orch.getAllLyrics({
            artist: 'Artist',
            durationSec: 200,
            id: 'inst-3',
            title: 'Instrumental Love',
        });

        expect(res.kind).toBe('instrumental');
        expect(broken.kind).toBe('instrumental');
        expect(all).toEqual([]);
        expect(p.calls).toBe(0);
    });

    it('blocks BGM titles while allowing vocal songs from Original Score albums and preserving Tamil normalization', async () => {
        expect(isInstrumentalTitle('Entry BGM')).toBe(true);
        expect(isInstrumentalTitle('My Only Vice (feat. The Weeknd)')).toBe(false);
        expect(
            isInstrumentalTitle(
                'Flower In A Hurricane (feat. Tame Impala, SZA) [From GTAVI: Original Score]',
            ),
        ).toBe(false);
        expect(isInstrumentalTitle('God Mode')).toBe(false);
        expect(normalizeCompareString('சிங்கம்')).toBe('சிங்கம்');
        expect(isPlaceholderText('此歌曲为没有填词的纯音乐，请您欣赏')).toBe(true);

        const p = makeFakeProvider({ delayMs: 20, id: 'A', outcome: 'found', rawLyrics: LINE });
        const orch = makeOrch([p], { staggerMs: 0 });
        const vocalScorePromise = orch.getLyricsState({
            album: 'Grand Theft Auto VI: Original Score',
            artist: 'Justice, The Weeknd',
            durationSec: 300,
            id: 'score-vocal-1',
            title: 'My Only Vice (feat. The Weeknd)',
        });
        await vi.advanceTimersByTimeAsync(100);
        const vocalScoreRes = await vocalScorePromise;
        const bgmRes = await orch.getLyricsState({
            album: 'Some Movie',
            artist: 'Composer',
            durationSec: 186,
            id: 'bgm-1',
            title: 'Entry BGM',
        });

        expect(vocalScoreRes.kind).toBe('ready');
        expect(p.calls).toBe(1);
        expect(bgmRes.kind).toBe('instrumental');
        expect(p.calls).toBe(1);
    });
});
