import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LyricsOrchestrator } from '../../src/main/backend/services/lyrics-v2/orchestrator';
import { parseAnyLrc } from '../../src/main/backend/services/lyrics-v2/parsers/lrc.parser';
import type { ProviderRegistry } from '../../src/main/backend/services/lyrics-v2/registry';

// Inline fixtures so this file does not depend on fixture paths.
const ENHANCED = '[00:01.00]<00:01.00>Hello <00:01.50>world\n[00:05.00]<00:05.00>Second <00:05.50>line';
const LINE = '[00:01.00]Hello\n[00:05.00]World';
const PLAIN = 'Just some words\nand some more words';

const QUERY = { artist: 'Artist', durationSec: 200, id: 't1', title: 'Song' };

interface FakeProvider {
    aborted: boolean;
    calls: number;
    getLyrics: (q: unknown, signal?: AbortSignal) => Promise<string>;
    isEnabled: () => boolean;
    name: string;
    chooseProvider: (order: string[], outcomes: Map<string, ProviderOutcome>) => { type: 'selected' | 'none' | 'pending'; name?: string };
}

// lyrics: string = resolves after delayMs, null = rejects after delayMs, 'never' = hangs
function fake(name: string, lyrics: null | string, delayMs: number, enabled = true): FakeProvider {
    const p: FakeProvider = {
        aborted: false,
        calls: 0,
        getLyrics: (_q, signal) => {
            p.calls++;
            return new Promise<string>((res, rej) => {
                signal?.addEventListener('abort', () => {
                    p.aborted = true;
                    rej(new Error('aborted'));
                });
                if (lyrics === 'never') return;
                setTimeout(() => (lyrics === null ? rej(new Error('fail')) : res(lyrics)), delayMs);
            });
        },
        isEnabled: () => enabled,
        name,
    };
    return p;
}

const hang = (name: string) => fake(name, 'never', 0);

function makeOrch(providers: FakeProvider[]) {
    return new LyricsOrchestrator({
        getOrderedProvidersFromSettings: () => providers.map((p) => [p.name, p]),
    } as unknown as ProviderRegistry);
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

    it('fast word-synced wins and aborts the others', async () => {
        const a = fake('A', ENHANCED, 10);
        const b = fake('B', LINE, 3000);
        const r = track(makeOrch([a, b]).getLyrics(QUERY));
        await vi.advanceTimersByTimeAsync(20);
        expect(r.done).toBe(true);
        expect(r.value?.provider).toBe('A');
        expect(r.value?.wordSynced).toBe(true);
        expect(b.aborted).toBe(true);
    });

    it('slow synced result is awaited', async () => {
        const r = track(makeOrch([fake('A', LINE, 3000)]).getLyrics(QUERY));
        await vi.advanceTimersByTimeAsync(2999);
        expect(r.done).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        expect(r.done).toBe(true);
        expect(r.value?.synced).toBe(true);
    });

    it('failing provider is skipped', async () => {
        const r = track(makeOrch([fake('F', null, 10), fake('L', LINE, 100)]).getLyrics(QUERY));
        await vi.advanceTimersByTimeAsync(2000);
        expect(r.value?.provider).toBe('L');
    });

    it('unsynced-only returns plain text', async () => {
        const r = track(makeOrch([fake('P', PLAIN, 10), fake('F', null, 20)]).getLyrics(QUERY));
        await vi.advanceTimersByTimeAsync(100);
        expect(r.done).toBe(true);
        expect(r.value?.synced).toBe(false);
        expect(r.value?.plainLyrics).toContain('Just some words');
    });

    it('all providers fail: resolves with an empty result and does not hang', async () => {
        const r = track(makeOrch([fake('A', null, 10), fake('B', null, 20)]).getLyrics(QUERY));
        await vi.advanceTimersByTimeAsync(100);
        expect(r.done).toBe(true);
        expect(r.value?.provider).toBe('none');
    });

    it('a disabled provider is not called and does not block the result', async () => {
        const off = fake('Off', LINE, 10, false);
        const on = fake('On', LINE, 10);
        const r = track(makeOrch([off, on]).getLyrics(QUERY));
        await vi.advanceTimersByTimeAsync(2000);
        expect(off.calls).toBe(0);
        expect(r.value?.provider).toBe('On');
    });

    it('5s timeout: a hanging provider is cut off and aborted', async () => {
        const h = hang('H');
        const r = track(makeOrch([h]).getLyrics(QUERY));
        await vi.advanceTimersByTimeAsync(4999);
        expect(r.done).toBe(false);
        await vi.advanceTimersByTimeAsync(2);
        expect(r.done).toBe(true);
        expect(r.value?.provider).toBe('none');
        expect(h.aborted).toBe(true);
    });

    it('line-synced then word-synced within the 1s grace period: word wins', async () => {
        const r = track(makeOrch([fake('L', LINE, 100), fake('W', ENHANCED, 600)]).getLyrics(QUERY));
        await vi.advanceTimersByTimeAsync(700);
        expect(r.done).toBe(true);
        expect(r.value?.provider).toBe('W');
        expect(r.value?.wordSynced).toBe(true);
    });

    it('word-synced after the grace period is ignored', async () => {
        const w = fake('W', ENHANCED, 2000);
        const r = track(makeOrch([fake('L', LINE, 100), w]).getLyrics(QUERY));
        await vi.advanceTimersByTimeAsync(1101);
        expect(r.done).toBe(true);
        expect(r.value?.provider).toBe('L');
        expect(w.aborted).toBe(true);
    });

    it('line-synced at 0.5s with others taking 4s returns at about 1.5s', async () => {
        const slow = fake('Slow', ENHANCED, 4000);
        const r = track(makeOrch([fake('L', LINE, 500), slow, hang('H')]).getLyrics(QUERY));
        await vi.advanceTimersByTimeAsync(1499);
        expect(r.done).toBe(false);
        await vi.advanceTimersByTimeAsync(2);
        expect(r.done).toBe(true);
        expect(r.value?.provider).toBe('L');
        expect(slow.aborted).toBe(true);
    });

    it('dedup: two concurrent callers cause one provider call', async () => {
        const p = fake('A', LINE, 100);
        const orch = makeOrch([p]);
        const r1 = track(orch.getLyrics(QUERY, 'caller-1'));
        await vi.advanceTimersByTimeAsync(50);
        const r2 = track(orch.getLyrics(QUERY, 'caller-2'));
        await vi.advanceTimersByTimeAsync(2000);
        expect(p.calls).toBe(1);
        expect(r1.value?.provider).toBe('A');
        expect(r2.value?.provider).toBe('A');
    });

    it('a caller joining late still gets the result (callers never abort the fetch)', async () => {
        const p = fake('A', LINE, 500);
        const orch = makeOrch([p]);
        void orch.getLyrics(QUERY, 'first'); // first caller walks away and ignores the result
        await vi.advanceTimersByTimeAsync(300);
        const r2 = track(orch.getLyrics(QUERY, 'second'));
        await vi.advanceTimersByTimeAsync(1000);
        expect(p.aborted).toBe(false);
        expect(r2.value?.provider).toBe('A');
    });

    it('second request for the same song is served from the cache', async () => {
        const p = fake('A', LINE, 10);
        const orch = makeOrch([p]);
        const r1 = track(orch.getLyrics(QUERY));
        await vi.advanceTimersByTimeAsync(2000);
        expect(r1.done).toBe(true);
        await orch.getLyrics(QUERY);
        expect(p.calls).toBe(1);
    });
});
