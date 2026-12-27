import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Candidate } from '../src/main/backend/services/lyrics-v2/types';

import { findMpreBrowseId } from '../src/main/backend/controllers/music.controller';
import { CacheService, streamInfoCache } from '../src/main/backend/services/cache/cache.service';
import { decodeBodyBuffer } from '../src/main/backend/services/innertube/innertube.service';
import {
    LYRICS_DB_MIGRATION_VERSION,
    LyricsCache,
} from '../src/main/backend/services/lyrics-v2/cache';

vi.mock('/@/renderer/store/network.store', () => ({
    isNetworkUnreachableError: () => false,
    isOfflineNow: () => false,
}));

vi.mock('/@/shared/components/toast/toast', () => ({
    toast: { show: vi.fn() },
}));

const tempDirs: string[] = [];

function makeCandidate(provider: string, text: string, scoreTotal = 90): Candidate {
    return {
        lyrics: {
            fetchedAt: 1700000000000,
            isInstrumental: false,
            language: 'en',
            lines: [{ endMs: 3000, startMs: 1000, text }],
            plainText: text,
            provider,
            syncLevel: 'line',
        },
        matched: { artist: 'Artist', durationMs: 180000, title: 'Title' },
        provider,
        provisional: false,
        score: {
            reasons: ['test'],
            syncBonus: 5,
            textMatch: 85,
            timingMatch: 0,
            total: scoreTotal,
        },
    };
}

function makeTempDbPath(name: string): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'ox-batch-b-'));
    tempDirs.push(dir);
    return path.join(dir, name);
}

describe('Phase 2 Batch B optimizations and SQLite compatibility', () => {
    afterEach(() => {
        streamInfoCache.clear();
        vi.unstubAllEnvs();
        while (tempDirs.length > 0) {
            const dir = tempDirs.pop();
            if (dir) rmSync(dir, { force: true, recursive: true });
        }
    });

    it('Rank 2 & SQLite compat: keeps user_version=0 as TEXT, blocks writes on newer user_version, checks freshness without blob decode, and skips persisted providers', () => {
        const legacyPath = makeTempDbPath('legacy.sqlite');
        const now = Date.now();
        const legacyCache = new LyricsCache(legacyPath);
        expect(legacyCache.getDbVersion()).toBe(0);
        legacyCache.save({
            bestProvider: 'lrclib.net',
            candidates: [makeCandidate('lrclib.net', 'Hello legacy', 80)],
            now,
            state: 'found',
            trackKey: 'track:1',
        });
        legacyCache.setOffsetMs('track:1', 200);
        expect(legacyCache.getPrefs('track:1').offsetMs).toBe(200);

        // Incremental save skips unchanged provider row.
        legacyCache.save({
            bestProvider: 'BetterLyrics',
            candidates: [
                makeCandidate('lrclib.net', 'SHOULD_NOT_OVERWRITE', 80),
                makeCandidate('BetterLyrics', 'New word sync', 95),
            ],
            now: now + 1000,
            skipProviders: new Set(['lrclib.net']),
            state: 'found',
            trackKey: 'track:1',
        });
        legacyCache.close();

        const inspect = new DatabaseSync(legacyPath, { readOnly: true });
        const rows = inspect
            .prepare('SELECT provider, typeof(payload) AS kind, payload FROM lyrics_candidates')
            .all() as Array<{ kind: string; payload: string; provider: string }>;
        expect(rows.every((r) => r.kind === 'text')).toBe(true);
        const lrclibRow = rows.find((r) => r.provider === 'lrclib.net');
        expect(lrclibRow?.payload).toContain('Hello legacy');
        expect(lrclibRow?.payload).not.toContain('SHOULD_NOT_OVERWRITE');
        inspect.close();

        // Freshness check works straight from L2 metadata without inflating L1.
        const freshCheck = new LyricsCache(legacyPath);
        expect(freshCheck.getFreshness('track:1', now + 1500)).toBe('fresh');
        expect(freshCheck.getL1Size()).toBe(0);
        expect(freshCheck.getFreshness('track:missing', now)).toBe('none');
        freshCheck.close();

        // Future user_version disables writes so older binaries cannot corrupt newer DBs.
        const futurePath = makeTempDbPath('future.sqlite');
        const seedFuture = new DatabaseSync(futurePath);
        seedFuture.exec(`PRAGMA user_version = ${LYRICS_DB_MIGRATION_VERSION + 5};`);
        seedFuture.close();
        const futureCache = new LyricsCache(futurePath);
        expect(futureCache.isReadOnlyDueToNewerSchema()).toBe(true);
        futureCache.save({
            bestProvider: 'NetEase',
            candidates: [makeCandidate('NetEase', 'Blocked write')],
            now,
            state: 'found',
            trackKey: 'track:future',
        });
        futureCache.close();
        const verifyFuture = new DatabaseSync(futurePath, { readOnly: true });
        expect(verifyFuture.prepare('SELECT COUNT(*) AS n FROM lyrics_cache').get()).toEqual({
            n: 0,
        });
        verifyFuture.close();
    });

    it('Rank 3: decodeBodyBuffer decompresses br, gzip, deflate, and plain asynchronously and rejects corrupt buffers', async () => {
        const text = '{"ok":true,"title":"Async Test 音楽"}';
        const raw = Buffer.from(text, 'utf8');

        expect((await decodeBodyBuffer(brotliCompressSync(raw), 'br')).toString('utf8')).toBe(text);
        expect((await decodeBodyBuffer(gzipSync(raw), 'gzip')).toString('utf8')).toBe(text);
        expect((await decodeBodyBuffer(deflateSync(raw), 'deflate')).toString('utf8')).toBe(text);
        expect((await decodeBodyBuffer(raw, undefined)).toString('utf8')).toBe(text);
        await expect(decodeBodyBuffer(Buffer.from('not-gzip'), 'gzip')).rejects.toThrow();
    });

    it('Rank 5: CacheService promotes hits (true LRU), sweeps expired before evicting live entries, and isolates streamInfoCache', () => {
        const c = new CacheService(2);
        c.set('a', 1, 60);
        c.set('b', 2, 60);
        expect(c.get('a')).toBe(1); // promotes 'a' over 'b'
        c.set('c', 3, 60);
        expect(c.get('b')).toBeNull();
        expect(c.get('a')).toBe(1);
        expect(c.get('c')).toBe(3);

        // Expired entry is swept before live entry is evicted.
        const c2 = new CacheService(2);
        c2.set('expired', 'old', -1);
        c2.set('live', 'keep', 60);
        c2.set('new', 'fresh', 60);
        expect(c2.get('live')).toBe('keep');
        expect(c2.get('new')).toBe('fresh');

        streamInfoCache.set('stream_info:xyz', { id: 'xyz' }, 60);
        expect(streamInfoCache.get('stream_info:xyz')).toEqual({ id: 'xyz' });
    });

    it('Rank 6: shouldRetryRequest skips permanent 4xx errors and retries transient 408/429/5xx', async () => {
        vi.stubEnv('NODE_ENV', 'production');
        const { shouldRetryRequest } = await import('../src/renderer/lib/react-query');

        expect(shouldRetryRequest(0, { response: { status: 400 } })).toBe(false);
        expect(shouldRetryRequest(0, { response: { status: 401 } })).toBe(false);
        expect(shouldRetryRequest(0, { response: { status: 403 } })).toBe(false);
        expect(shouldRetryRequest(0, { response: { status: 404 } })).toBe(false);
        expect(shouldRetryRequest(0, { response: { status: 408 } })).toBe(true);
        expect(shouldRetryRequest(0, { response: { status: 429 } })).toBe(true);
        expect(shouldRetryRequest(0, { response: { status: 500 } })).toBe(true);
        expect(shouldRetryRequest(3, { response: { status: 500 } })).toBe(false);
    });

    it('Rank 7: findMpreBrowseId traverses nested and circular objects without JSON.stringify', () => {
        const circular: Record<string, unknown> = { a: 1 };
        circular.self = circular;
        circular.nested = [
            { skip: 'hello' },
            { navigationEndpoint: { browseEndpoint: { browseId: 'MPREb_abc123_XYZ' } } },
        ];
        expect(findMpreBrowseId(circular)).toBe('MPREb_abc123_XYZ');
        expect(findMpreBrowseId({ a: [{ b: 'OLAK5uy_123' }] })).toBeNull();
        expect(findMpreBrowseId(null)).toBeNull();
    });
});
