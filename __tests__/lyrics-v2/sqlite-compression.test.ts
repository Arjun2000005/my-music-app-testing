import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';

import type { Candidate } from '../../src/main/backend/services/lyrics-v2/types';

import {
    decodeCandidatePayload,
    encodeCandidatePayload,
    LYRICS_DB_MIGRATION_VERSION,
    LyricsCache,
} from '../../src/main/backend/services/lyrics-v2/cache';

const tempDirs: string[] = [];

function makeCandidate(provider: string, text: string, scoreTotal = 90): Candidate {
    return {
        lyrics: {
            fetchedAt: 1700000000000,
            isInstrumental: false,
            language: 'en',
            lines: [
                {
                    endMs: 4000,
                    startMs: 1000,
                    text,
                    words: [
                        { endMs: 2500, startMs: 1000, text: text.split(' ')[0] || text },
                        { endMs: 4000, startMs: 2500, text: text.split(' ')[1] || 'line' },
                    ],
                },
            ],
            plainText: text,
            provider,
            syncLevel: 'word',
        },
        matched: {
            artist: 'Test Artist',
            durationMs: 180000,
            title: 'Test Track',
        },
        provider,
        provisional: false,
        score: {
            reasons: ['test'],
            syncBonus: 10,
            textMatch: 80,
            timingMatch: 0,
            total: scoreTotal,
        },
    };
}

function makeTempDbPath(name: string): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'ox-lyrics-sqlite-'));
    tempDirs.push(dir);
    return path.join(dir, name);
}

describe('Lyrics SQLite gzip compression, indexes, and reversible migration', () => {
    afterEach(() => {
        while (tempDirs.length > 0) {
            const dir = tempDirs.pop();
            if (dir) rmSync(dir, { force: true, recursive: true });
        }
    });

    it('round-trips UTF-8 JSON payloads and preserves legacy plain text reads', () => {
        const original = JSON.stringify(makeCandidate('SpicyLyrics', 'Hello 世界 line'));
        const encoded = encodeCandidatePayload(original);

        expect(encoded[0]).toBe(0x1f);
        expect(encoded[1]).toBe(0x8b);
        expect(decodeCandidatePayload(encoded)).toBe(original);
        expect(decodeCandidatePayload(new Uint8Array(encoded))).toBe(original);
        expect(decodeCandidatePayload(original)).toBe(original);
        expect(decodeCandidatePayload(null)).toBeNull();
    });

    it('reads mixed legacy JSON TEXT and gzip BLOB rows, migrates losslessly, and rolls back', () => {
        const dbPath = makeTempDbPath('lyrics-v2.sqlite');
        const legacyCand = makeCandidate('LyricsOvh', 'Legacy plain text', 40);
        const localCand = makeCandidate('LocalFile', 'Local synced lyrics', 100);
        const orphanCand = makeCandidate('NetEase', 'Orphan alternate lyrics', 65);
        const now = Date.now();

        // Seed a legacy uncompressed database containing prefs, LocalFile, error, and an orphan.
        const seed = new DatabaseSync(dbPath);
        seed.exec(`
            CREATE TABLE lyrics_cache (
                track_key TEXT PRIMARY KEY,
                state TEXT NOT NULL CHECK (state IN ('found','miss','instrumental','error')),
                best_provider TEXT,
                fetched_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                schema_version INTEGER NOT NULL,
                attempts_json TEXT
            );
            CREATE TABLE lyrics_candidates (
                track_key TEXT NOT NULL,
                provider TEXT NOT NULL,
                sync_level TEXT NOT NULL,
                score REAL NOT NULL,
                payload TEXT NOT NULL,
                fetched_at INTEGER NOT NULL,
                PRIMARY KEY (track_key, provider)
            );
            CREATE TABLE track_prefs (
                track_key TEXT PRIMARY KEY,
                preferred_provider TEXT,
                offset_ms INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE provider_health (
                provider TEXT PRIMARY KEY,
                consecutive_failures INTEGER NOT NULL DEFAULT 0,
                open_until INTEGER NOT NULL DEFAULT 0
            );
        `);
        const insertCache = seed.prepare(
            'INSERT INTO lyrics_cache (track_key, state, best_provider, fetched_at, expires_at, schema_version, attempts_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
        );
        const insertCand = seed.prepare(
            'INSERT INTO lyrics_candidates (track_key, provider, sync_level, score, payload, fetched_at) VALUES (?, ?, ?, ?, ?, ?)',
        );
        insertCache.run('track:legacy', 'found', 'LyricsOvh', now, now + 60_000, 5, '{}');
        insertCache.run('track:local', 'found', 'LocalFile', now, now + 60_000, 5, '{}');
        insertCache.run('track:err', 'error', null, now - 120_000, now - 60_000, 5, '{}');
        insertCand.run('track:legacy', 'LyricsOvh', 'word', 40, JSON.stringify(legacyCand), now);
        insertCand.run('track:local', 'LocalFile', 'word', 100, JSON.stringify(localCand), now);
        insertCand.run('track:orphan', 'NetEase', 'word', 65, JSON.stringify(orphanCand), now);
        seed.prepare(
            'INSERT INTO track_prefs (track_key, preferred_provider, offset_ms) VALUES (?, ?, ?)',
        ).run('track:legacy', 'LyricsOvh', 150);
        seed.close();

        const cache = new LyricsCache(dbPath);
        try {
            // Pre-migration (user_version = 0): writes stay JSON TEXT for older-version compatibility.
            const newCand = makeCandidate('BiniLyrics', 'New compressed line', 95);
            cache.save({
                bestProvider: 'BiniLyrics',
                candidates: [newCand],
                now,
                state: 'found',
                trackKey: 'track:new',
            });

            const mixedLegacy = cache.lookup('track:legacy', now);
            expect(mixedLegacy.freshness).toBe('fresh');
            expect(mixedLegacy.prefs.preferredProvider).toBe('LyricsOvh');
            expect(mixedLegacy.prefs.offsetMs).toBe(150);
            expect(mixedLegacy.entry?.candidates[0].provider).toBe('LyricsOvh');

            // Migrate existing TEXT rows with zero deletions.
            const mig = cache.migrateCompressPayloads({ batchSize: 2, vacuum: true });
            expect(mig.compressed).toBe(4);
            expect(mig.skippedAlreadyCompressed).toBe(0);

            // Post-migration (user_version = 1): new writes are stored as gzip BLOBs.
            cache.save({
                bestProvider: 'SpicyLyrics',
                candidates: [makeCandidate('SpicyLyrics', 'Post-migration gzip row', 96)],
                now,
                state: 'found',
                trackKey: 'track:post-mig',
            });

            // Idempotent re-run does nothing.
            const mig2 = cache.migrateCompressPayloads({ batchSize: 2, vacuum: false });
            expect(mig2.compressed).toBe(0);
            expect(mig2.skippedAlreadyCompressed).toBe(5);

            // Force L2 read after compression by checking a fresh LyricsCache instance.
            cache.close();
            const reopened = new LyricsCache(dbPath);
            try {
                expect(reopened.getStats()).toMatchObject({
                    candidatesCount: 5,
                    prefsCount: 1,
                    tracksCount: 5,
                });
                expect(reopened.lookup('track:local', now).entry?.candidates[0].provider).toBe(
                    'LocalFile',
                );
                expect(reopened.lookup('track:new', now).entry?.candidates[0].provider).toBe(
                    'BiniLyrics',
                );
                expect(reopened.lookup('track:post-mig', now).entry?.candidates[0].provider).toBe(
                    'SpicyLyrics',
                );

                // Verify rollback restores all payloads to JSON TEXT and resets user_version.
                const rollback = reopened.decompressAllPayloads({ batchSize: 2, vacuum: true });
                expect(rollback.decompressed).toBe(5);
                expect(rollback.skippedAlreadyText).toBe(0);
            } finally {
                reopened.close();
            }

            const check = new DatabaseSync(dbPath, { readOnly: true });
            expect(check.prepare('PRAGMA user_version').get()).toEqual({ user_version: 0 });
            expect(check.prepare('PRAGMA integrity_check').all()).toEqual([
                { integrity_check: 'ok' },
            ]);
            expect(
                check
                    .prepare(
                        "SELECT COUNT(*) AS n FROM lyrics_candidates WHERE typeof(payload) = 'text'",
                    )
                    .get(),
            ).toEqual({ n: 5 });
            const candPlan = check
                .prepare(
                    'EXPLAIN QUERY PLAN SELECT payload FROM lyrics_candidates WHERE track_key = ? ORDER BY score DESC',
                )
                .all('track:legacy') as Array<{ detail: string }>;
            expect(
                candPlan.some((r) => r.detail.includes('idx_lyrics_candidates_track_score')),
            ).toBe(true);
            expect(candPlan.some((r) => r.detail.includes('TEMP B-TREE'))).toBe(false);
            const expPlan = check
                .prepare(
                    "EXPLAIN QUERY PLAN SELECT track_key FROM lyrics_cache WHERE state IN ('miss','error') AND expires_at <= ?",
                )
                .all(now) as Array<{ detail: string }>;
            expect(expPlan.some((r) => r.detail.includes('idx_lyrics_cache_state_expires'))).toBe(
                true,
            );
            const recPlan = check
                .prepare(
                    'EXPLAIN QUERY PLAN SELECT track_key FROM lyrics_cache ORDER BY fetched_at DESC LIMIT 10',
                )
                .all() as Array<{ detail: string }>;
            expect(recPlan.some((r) => r.detail.includes('idx_lyrics_cache_fetched_at'))).toBe(
                true,
            );
            expect(recPlan.some((r) => r.detail.includes('TEMP B-TREE'))).toBe(false);
            check.close();

            // Verify LYRICS_DB_MIGRATION_VERSION constant is set after migration.
            const reMigrate = new LyricsCache(dbPath);
            reMigrate.migrateCompressPayloads({ batchSize: 10, vacuum: false });
            reMigrate.close();
            const ver = new DatabaseSync(dbPath, { readOnly: true });
            expect(ver.prepare('PRAGMA user_version').get()).toEqual({
                user_version: LYRICS_DB_MIGRATION_VERSION,
            });
            ver.close();
        } finally {
            cache.close();
        }
    });
});
