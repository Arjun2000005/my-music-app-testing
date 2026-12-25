import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

import type { HealthPersistence } from './health';
import type { Candidate, LyricsLogger, SyncLevel } from './types';

import {
    calibrateLyricsSyncLevel,
    hasUsableLyrics,
    stripCandidateLeadingMetadata,
} from './parsers/model-utils';
import { sortCandidates } from './scoring';

export const LYRICS_CACHE_SCHEMA_VERSION = 5;
export const L1_LRU_MAX_ENTRIES = 250;

const DAY_MS = 24 * 60 * 60 * 1000;
const MIN_MS = 60 * 1000;

export const CACHE_TTL_MS = {
    error: MIN_MS,
    instrumental: 90 * DAY_MS,
    line: 7 * DAY_MS,
    miss: 5 * MIN_MS,
    syllable: 30 * DAY_MS,
    word: 30 * DAY_MS,
} as const;

export type CachedStateKind = 'error' | 'found' | 'instrumental' | 'miss';

export interface CacheEntry {
    attempts?: Record<string, string>;
    bestProvider: null | string;
    candidates: Candidate[];
    expiresAt: number;
    fetchedAt: number;
    schemaVersion: number;
    state: CachedStateKind;
    trackKey: string;
}

export interface CacheLookupResult {
    entry?: CacheEntry;
    freshness: 'fresh' | 'none' | 'stale';
    layer?: 'L1' | 'L2';
    prefs: TrackPrefs;
}

export interface TrackPrefs {
    offsetMs: number;
    preferredProvider: null | string;
    trackKey: string;
}

interface SqliteDatabaseLike {
    close?(): void;
    exec(sql: string): void;
    prepare(sql: string): SqliteStatement;
}

interface SqliteStatement {
    all(...params: unknown[]): unknown[];
    get(...params: unknown[]): unknown;
    run(...params: unknown[]): unknown;
}

export class LyricsCache implements HealthPersistence {
    private db: null | SqliteDatabaseLike = null;
    private l1 = new Map<string, CacheEntry>();
    private logger?: LyricsLogger;
    private memHealth = new Map<string, { consecutive_failures: number; open_until: number }>();
    private memPrefs = new Map<string, TrackPrefs>();

    constructor(dbPath?: string, logger?: LyricsLogger) {
        this.logger = logger;
        if (dbPath) {
            this.db = openSqlite(dbPath, logger);
        }
    }

    public checkpointWal(): void {
        if (!this.db) return;
        try {
            this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        } catch (err) {
            this.logger?.warn('Failed to checkpoint lyrics SQLite WAL', err);
        }
    }

    public clearAllCacheKeepingPrefs(): void {
        this.l1.clear();
        if (this.db) {
            this.db.exec('DELETE FROM lyrics_cache; DELETE FROM lyrics_candidates;');
            this.checkpointWal();
        }
    }

    public clearTrack(trackKey: string): void {
        this.l1.delete(trackKey);
        if (this.db) {
            this.db.prepare('DELETE FROM lyrics_cache WHERE track_key = ?').run(trackKey);
            this.db.prepare('DELETE FROM lyrics_candidates WHERE track_key = ?').run(trackKey);
        }
    }

    public close(): void {
        this.checkpointWal();
        try {
            this.db?.close?.();
        } catch {
            // ignore close failures
        }
        this.db = null;
    }

    public getL1Size(): number {
        return this.l1.size;
    }

    public getPrefs(trackKey: string): TrackPrefs {
        if (this.db) {
            const row = this.db
                .prepare(
                    'SELECT track_key, preferred_provider, offset_ms FROM track_prefs WHERE track_key = ?',
                )
                .get(trackKey) as
                | undefined
                | { offset_ms: number; preferred_provider: null | string; track_key: string };
            if (row) {
                return {
                    offsetMs: Number(row.offset_ms) || 0,
                    preferredProvider: row.preferred_provider ?? null,
                    trackKey: row.track_key,
                };
            }
        }
        return (
            this.memPrefs.get(trackKey) ?? {
                offsetMs: 0,
                preferredProvider: null,
                trackKey,
            }
        );
    }

    public getStats(): {
        candidatesCount: number;
        l1Count: number;
        l1MaxEntries: number;
        prefsCount: number;
        tracksCount: number;
    } {
        let tracksCount = 0;
        let candidatesCount = 0;
        let prefsCount = 0;
        if (this.db) {
            try {
                const c1 = this.db.prepare('SELECT COUNT(*) as cnt FROM lyrics_cache').get() as
                    | undefined
                    | { cnt?: number };
                const c2 = this.db
                    .prepare('SELECT COUNT(*) as cnt FROM lyrics_candidates')
                    .get() as undefined | { cnt?: number };
                const c3 = this.db.prepare('SELECT COUNT(*) as cnt FROM track_prefs').get() as
                    | undefined
                    | { cnt?: number };
                tracksCount = Number(c1?.cnt) || 0;
                candidatesCount = Number(c2?.cnt) || 0;
                prefsCount = Number(c3?.cnt) || 0;
            } catch {
                // Ignore read failure
            }
        }
        return {
            candidatesCount,
            l1Count: this.l1.size,
            l1MaxEntries: L1_LRU_MAX_ENTRIES,
            prefsCount,
            tracksCount,
        };
    }

    public invalidateNegativeAndErrors(): void {
        for (const [k, v] of this.l1.entries()) {
            if (v.state === 'miss' || v.state === 'error') {
                this.l1.delete(k);
            }
        }
        if (this.db) {
            this.db.exec("DELETE FROM lyrics_cache WHERE state IN ('miss', 'error');");
        }
    }

    public loadAllHealth(): Array<{
        consecutive_failures: number;
        open_until: number;
        provider: string;
    }> {
        if (this.db) {
            return this.db
                .prepare('SELECT provider, consecutive_failures, open_until FROM provider_health')
                .all() as Array<{
                consecutive_failures: number;
                open_until: number;
                provider: string;
            }>;
        }
        return Array.from(this.memHealth.entries()).map(([provider, v]) => ({
            consecutive_failures: v.consecutive_failures,
            open_until: v.open_until,
            provider,
        }));
    }

    public lookup(trackKey: string, now: number = Date.now()): CacheLookupResult {
        const prefs = this.getPrefs(trackKey);

        const l1Hit = this.l1.get(trackKey);
        if (l1Hit) {
            this.touchL1(trackKey, l1Hit);
            const freshness = this.classifyFreshness(l1Hit, now);
            if (freshness !== 'none') {
                return { entry: l1Hit, freshness, layer: 'L1', prefs };
            }
        }

        if (!this.db) {
            return { freshness: 'none', prefs };
        }

        const cacheRow = this.db
            .prepare(
                'SELECT track_key, state, best_provider, fetched_at, expires_at, schema_version, attempts_json FROM lyrics_cache WHERE track_key = ?',
            )
            .get(trackKey) as
            | undefined
            | {
                  attempts_json?: null | string;
                  best_provider: null | string;
                  expires_at: number;
                  fetched_at: number;
                  schema_version: number;
                  state: CachedStateKind;
                  track_key: string;
              };

        if (!cacheRow) {
            return { freshness: 'none', prefs };
        }

        let attempts: Record<string, string> | undefined;
        if (cacheRow.attempts_json) {
            try {
                attempts = JSON.parse(cacheRow.attempts_json) as Record<string, string>;
            } catch {
                // Skip malformed stored attempts JSON
            }
        }

        const candRows = this.db
            .prepare(
                'SELECT payload FROM lyrics_candidates WHERE track_key = ? ORDER BY score DESC',
            )
            .all(trackKey) as Array<{ payload: string }>;

        const candidates: Candidate[] = [];
        for (const r of candRows) {
            try {
                const parsed = JSON.parse(r.payload) as Candidate;
                if (parsed?.lyrics && parsed.provider) {
                    if (
                        (parsed.lyrics.syncLevel as string) === 'plain' ||
                        !hasUsableLyrics(
                            parsed.lyrics.lines,
                            parsed.lyrics.plainText,
                            parsed.lyrics.isInstrumental,
                        )
                    ) {
                        continue;
                    }
                    const cleanedLyrics = calibrateLyricsSyncLevel(
                        stripCandidateLeadingMetadata(
                            parsed.lyrics,
                            parsed.matched,
                            parsed.provider,
                        ),
                    );
                    candidates.push(
                        cleanedLyrics === parsed.lyrics
                            ? parsed
                            : { ...parsed, lyrics: cleanedLyrics },
                    );
                }
            } catch {
                // Skip malformed stored candidate JSON
            }
        }

        const entry: CacheEntry = {
            attempts,
            bestProvider: cacheRow.best_provider,
            candidates: sortCandidates(candidates),
            expiresAt: cacheRow.expires_at,
            fetchedAt: cacheRow.fetched_at,
            schemaVersion: cacheRow.schema_version,
            state: cacheRow.state,
            trackKey: cacheRow.track_key,
        };

        this.touchL1(trackKey, entry);
        const freshness = this.classifyFreshness(entry, now);
        if (freshness === 'none') {
            return { freshness: 'none', prefs };
        }

        return { entry, freshness, layer: 'L2', prefs };
    }

    public save(params: {
        attempts?: Record<string, string>;
        bestProvider: null | string;
        candidates: Candidate[];
        now?: number;
        state: CachedStateKind;
        trackKey: string;
    }): void {
        const now = params.now ?? Date.now();
        const sorted = sortCandidates(params.candidates);
        const bestCand = sorted[0];
        const bestProvider = params.bestProvider ?? bestCand?.provider ?? null;
        const ttl = ttlForState(params.state, bestCand?.lyrics.syncLevel);

        const entry: CacheEntry = {
            attempts: params.attempts,
            bestProvider,
            candidates: sorted,
            expiresAt: now + ttl,
            fetchedAt: now,
            schemaVersion: LYRICS_CACHE_SCHEMA_VERSION,
            state: params.state,
            trackKey: params.trackKey,
        };

        this.touchL1(params.trackKey, entry);

        if (!this.db) return;

        try {
            this.db.exec('BEGIN');
            const attemptsJson = params.attempts ? JSON.stringify(params.attempts) : null;
            this.db
                .prepare(
                    `INSERT INTO lyrics_cache (track_key, state, best_provider, fetched_at, expires_at, schema_version, attempts_json)
                     VALUES (?, ?, ?, ?, ?, ?, ?)
                     ON CONFLICT(track_key) DO UPDATE SET
                        state = excluded.state,
                        best_provider = excluded.best_provider,
                        fetched_at = excluded.fetched_at,
                        expires_at = excluded.expires_at,
                        schema_version = excluded.schema_version,
                        attempts_json = excluded.attempts_json`,
                )
                .run(
                    params.trackKey,
                    params.state,
                    bestProvider,
                    now,
                    now + ttl,
                    LYRICS_CACHE_SCHEMA_VERSION,
                    attemptsJson,
                );

            if (sorted.length > 0) {
                const upsertCand = this.db.prepare(
                    `INSERT INTO lyrics_candidates (track_key, provider, sync_level, score, payload, fetched_at)
                     VALUES (?, ?, ?, ?, ?, ?)
                     ON CONFLICT(track_key, provider) DO UPDATE SET
                        sync_level = excluded.sync_level,
                        score = excluded.score,
                        payload = excluded.payload,
                        fetched_at = excluded.fetched_at`,
                );
                for (const c of sorted) {
                    upsertCand.run(
                        params.trackKey,
                        c.provider,
                        c.lyrics.syncLevel,
                        c.score.total,
                        JSON.stringify(c),
                        now,
                    );
                }
            }
            this.db.exec('COMMIT');
        } catch (err) {
            try {
                this.db.exec('ROLLBACK');
            } catch {
                // ignore
            }
            this.logger?.error('Failed to persist lyrics cache entry', err);
        }
    }

    public setOffsetMs(trackKey: string, offsetMs: number): void {
        const cleanOffset = Math.round(Number(offsetMs) || 0);
        const cur = this.getPrefs(trackKey);
        const updated: TrackPrefs = {
            offsetMs: cleanOffset,
            preferredProvider: cur.preferredProvider,
            trackKey,
        };
        this.memPrefs.set(trackKey, updated);
        if (this.db) {
            this.db
                .prepare(
                    `INSERT INTO track_prefs (track_key, preferred_provider, offset_ms)
                     VALUES (?, ?, ?)
                     ON CONFLICT(track_key) DO UPDATE SET offset_ms = excluded.offset_ms`,
                )
                .run(trackKey, updated.preferredProvider, cleanOffset);
        }
    }

    public setPreferredProvider(trackKey: string, provider: null | string): void {
        const cur = this.getPrefs(trackKey);
        const updated: TrackPrefs = {
            offsetMs: cur.offsetMs,
            preferredProvider: provider,
            trackKey,
        };
        this.memPrefs.set(trackKey, updated);
        if (this.db) {
            this.db
                .prepare(
                    `INSERT INTO track_prefs (track_key, preferred_provider, offset_ms)
                     VALUES (?, ?, ?)
                     ON CONFLICT(track_key) DO UPDATE SET preferred_provider = excluded.preferred_provider`,
                )
                .run(trackKey, provider, updated.offsetMs);
        }
    }

    public upsertHealth(provider: string, consecutiveFailures: number, openUntil: number): void {
        this.memHealth.set(provider, {
            consecutive_failures: consecutiveFailures,
            open_until: openUntil,
        });
        if (this.db) {
            this.db
                .prepare(
                    `INSERT INTO provider_health (provider, consecutive_failures, open_until)
                     VALUES (?, ?, ?)
                     ON CONFLICT(provider) DO UPDATE SET
                        consecutive_failures = excluded.consecutive_failures,
                        open_until = excluded.open_until`,
                )
                .run(provider, consecutiveFailures, openUntil);
        }
    }

    private classifyFreshness(entry: CacheEntry, now: number): 'fresh' | 'none' | 'stale' {
        const schemaValid = entry.schemaVersion === LYRICS_CACHE_SCHEMA_VERSION;
        const unexpired = entry.expiresAt > now;

        if (entry.state === 'miss' || entry.state === 'error') {
            return schemaValid && unexpired ? 'fresh' : 'none';
        }

        if (
            (entry.state === 'found' || entry.state === 'instrumental') &&
            entry.candidates.length === 0 &&
            entry.state === 'found'
        ) {
            return 'none';
        }

        if (schemaValid && unexpired) {
            return 'fresh';
        }

        // Stale-while-revalidate only for valid cached hits (not misses or errors)
        return entry.state === 'found' || entry.state === 'instrumental' ? 'stale' : 'none';
    }

    private touchL1(key: string, entry: CacheEntry): void {
        if (this.l1.has(key)) {
            this.l1.delete(key);
        }
        this.l1.set(key, entry);
        if (this.l1.size > L1_LRU_MAX_ENTRIES) {
            const oldestKey = this.l1.keys().next().value;
            if (oldestKey !== undefined) {
                this.l1.delete(oldestKey);
            }
        }
    }
}

export function ttlForState(state: CachedStateKind, syncLevel?: SyncLevel): number {
    if (state === 'instrumental') return CACHE_TTL_MS.instrumental;
    if (state === 'miss') return CACHE_TTL_MS.miss;
    if (state === 'error') return CACHE_TTL_MS.error;
    switch (syncLevel) {
        case 'syllable':
            return CACHE_TTL_MS.syllable;
        case 'word':
            return CACHE_TTL_MS.word;
        case 'line':
        default:
            return CACHE_TTL_MS.line;
    }
}

function openSqlite(dbPath: string, logger?: LyricsLogger): null | SqliteDatabaseLike {
    try {
        if (dbPath !== ':memory:') {
            mkdirSync(path.dirname(dbPath), { recursive: true });
        }
        const req = createRequire(import.meta.url);
        const mod = req('node:sqlite') as { DatabaseSync: new (p: string) => SqliteDatabaseLike };
        const db = new mod.DatabaseSync(dbPath);
        db.exec('PRAGMA journal_mode = WAL;');
        db.exec('PRAGMA synchronous = NORMAL;');
        db.exec(`
            CREATE TABLE IF NOT EXISTS lyrics_cache (
                track_key TEXT PRIMARY KEY,
                state TEXT NOT NULL CHECK (state IN ('found','miss','instrumental','error')),
                best_provider TEXT,
                fetched_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL,
                schema_version INTEGER NOT NULL,
                attempts_json TEXT
            );
            CREATE TABLE IF NOT EXISTS lyrics_candidates (
                track_key TEXT NOT NULL,
                provider TEXT NOT NULL,
                sync_level TEXT NOT NULL,
                score REAL NOT NULL,
                payload TEXT NOT NULL,
                fetched_at INTEGER NOT NULL,
                PRIMARY KEY (track_key, provider)
            );
            CREATE TABLE IF NOT EXISTS track_prefs (
                track_key TEXT PRIMARY KEY,
                preferred_provider TEXT,
                offset_ms INTEGER NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS provider_health (
                provider TEXT PRIMARY KEY,
                consecutive_failures INTEGER NOT NULL DEFAULT 0,
                open_until INTEGER NOT NULL DEFAULT 0
            );
        `);
        try {
            db.exec('ALTER TABLE lyrics_cache ADD COLUMN attempts_json TEXT;');
        } catch {
            // Column already exists
        }
        return db;
    } catch (err) {
        logger?.warn('SQLite lyrics cache unavailable, falling back to L1 memory LRU', err);
        return null;
    }
}
