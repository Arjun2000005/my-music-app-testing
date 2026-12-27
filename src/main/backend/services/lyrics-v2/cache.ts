import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

import type { HealthPersistence } from './health';
import type { Candidate, LyricsLogger, SyncLevel } from './types';

import {
    calibrateLyricsSyncLevel,
    hasUsableLyrics,
    stripCandidateLeadingMetadata,
} from './parsers/model-utils';
import { sortCandidates } from './scoring';

export const LYRICS_CACHE_SCHEMA_VERSION = 5;
export const LYRICS_DB_MIGRATION_VERSION = 1;
export const L1_LRU_MAX_ENTRIES = 250;
const MEM_PREFS_MAX_ENTRIES = 500;
const GZIP_MAGIC_0 = 0x1f;
const GZIP_MAGIC_1 = 0x8b;
const DEFAULT_MIGRATION_BATCH_SIZE = 250;

export function decodeCandidatePayload(raw: unknown): null | string {
    if (typeof raw === 'string') {
        return raw;
    }
    if (raw instanceof Uint8Array) {
        if (raw.length >= 2 && raw[0] === GZIP_MAGIC_0 && raw[1] === GZIP_MAGIC_1) {
            return gunzipSync(raw).toString('utf8');
        }
        return Buffer.from(raw).toString('utf8');
    }
    return null;
}

export function encodeCandidatePayload(json: string): Buffer {
    return gzipSync(Buffer.from(json, 'utf8'), { level: 6 });
}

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
    private dbVersion = 0;
    private l1 = new Map<string, CacheEntry>();
    private logger?: LyricsLogger;
    private memHealth = new Map<string, { consecutive_failures: number; open_until: number }>();
    private memPrefs = new Map<string, TrackPrefs>();
    private readOnlyDueToNewerSchema = false;
    private statements = new Map<string, SqliteStatement>();

    constructor(dbPath?: string, logger?: LyricsLogger) {
        this.logger = logger;
        if (dbPath) {
            this.db = openSqlite(dbPath, logger);
            if (this.db) {
                const verRow = this.db.prepare('PRAGMA user_version').get() as
                    | undefined
                    | { user_version?: number };
                this.dbVersion = Number(verRow?.user_version) || 0;
                if (this.dbVersion > LYRICS_DB_MIGRATION_VERSION) {
                    this.readOnlyDueToNewerSchema = true;
                    this.logger?.warn(
                        `Lyrics SQLite user_version ${this.dbVersion} is newer than supported ${LYRICS_DB_MIGRATION_VERSION}; disabling writes to avoid corruption.`,
                    );
                }
            }
        }
    }

    public checkpointWal(): void {
        if (!this.db || this.readOnlyDueToNewerSchema) return;
        try {
            this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
        } catch (err) {
            this.logger?.warn('Failed to checkpoint lyrics SQLite WAL', err);
        }
    }

    public clearAllCacheKeepingPrefs(): void {
        this.l1.clear();
        if (this.db && !this.readOnlyDueToNewerSchema) {
            this.db.exec('DELETE FROM lyrics_cache; DELETE FROM lyrics_candidates;');
            this.checkpointWal();
        }
    }

    public clearTrack(trackKey: string): void {
        this.l1.delete(trackKey);
        if (this.db && !this.readOnlyDueToNewerSchema) {
            this.stmt('DELETE FROM lyrics_cache WHERE track_key = ?').run(trackKey);
            this.stmt('DELETE FROM lyrics_candidates WHERE track_key = ?').run(trackKey);
        }
    }

    public close(): void {
        this.checkpointWal();
        this.statements.clear();
        try {
            this.db?.close?.();
        } catch {
            // ignore close failures
        }
        this.db = null;
    }

    public decompressAllPayloads(options?: { batchSize?: number; vacuum?: boolean }): {
        decompressed: number;
        skippedAlreadyText: number;
    } {
        if (!this.db || this.readOnlyDueToNewerSchema) {
            return { decompressed: 0, skippedAlreadyText: 0 };
        }
        const batchSize = Math.max(1, options?.batchSize ?? DEFAULT_MIGRATION_BATCH_SIZE);
        const alreadyTextRow = this.stmt(
            "SELECT COUNT(*) AS cnt FROM lyrics_candidates WHERE typeof(payload) = 'text'",
        ).get() as undefined | { cnt?: number };
        const skippedAlreadyText = Number(alreadyTextRow?.cnt) || 0;
        const selectBatch = this.stmt(
            "SELECT track_key, provider, payload FROM lyrics_candidates WHERE typeof(payload) = 'blob' LIMIT ?",
        );
        const updateRow = this.stmt(
            'UPDATE lyrics_candidates SET payload = ? WHERE track_key = ? AND provider = ?',
        );

        let decompressed = 0;
        while (true) {
            const rows = selectBatch.all(batchSize) as Array<{
                payload: unknown;
                provider: string;
                track_key: string;
            }>;
            if (rows.length === 0) break;

            this.db.exec('BEGIN');
            try {
                for (const row of rows) {
                    const decoded = decodeCandidatePayload(row.payload);
                    if (decoded === null) {
                        throw new Error(
                            `Failed to decode lyrics candidate payload for ${row.track_key}/${row.provider}`,
                        );
                    }
                    updateRow.run(decoded, row.track_key, row.provider);
                    decompressed += 1;
                }
                this.db.exec('COMMIT');
            } catch (err) {
                try {
                    this.db.exec('ROLLBACK');
                } catch {
                    // ignore rollback failure
                }
                throw err;
            }
        }

        this.db.exec('PRAGMA user_version = 0;');
        this.dbVersion = 0;
        if (options?.vacuum !== false) {
            this.db.exec('VACUUM;');
        }
        return { decompressed, skippedAlreadyText };
    }

    public getDbVersion(): number {
        return this.dbVersion;
    }

    public getFreshness(trackKey: string, now: number = Date.now()): 'fresh' | 'none' | 'stale' {
        const l1Hit = this.l1.get(trackKey);
        if (l1Hit) {
            const freshness = this.classifyFreshness(l1Hit, now);
            if (freshness !== 'none') {
                return freshness;
            }
        }
        if (!this.db) {
            return 'none';
        }
        const row = this.stmt(
            'SELECT state, expires_at, schema_version FROM lyrics_cache WHERE track_key = ?',
        ).get(trackKey) as
            | undefined
            | {
                  expires_at: number;
                  schema_version: number;
                  state: CachedStateKind;
              };
        if (!row) {
            return 'none';
        }
        const schemaValid = row.schema_version === LYRICS_CACHE_SCHEMA_VERSION;
        const unexpired = row.expires_at > now;
        if (row.state === 'miss' || row.state === 'error') {
            return schemaValid && unexpired ? 'fresh' : 'none';
        }
        if (row.state === 'found') {
            const hasCand = this.stmt(
                'SELECT 1 AS ok FROM lyrics_candidates WHERE track_key = ? LIMIT 1',
            ).get(trackKey) as undefined | { ok?: number };
            if (!hasCand) {
                return 'none';
            }
        }
        if (schemaValid && unexpired) {
            return 'fresh';
        }
        return row.state === 'found' || row.state === 'instrumental' ? 'stale' : 'none';
    }

    public getL1Size(): number {
        return this.l1.size;
    }

    public getPrefs(trackKey: string): TrackPrefs {
        const cached = this.memPrefs.get(trackKey);
        if (cached) {
            this.touchMemPrefs(trackKey, cached);
            return cached;
        }
        if (this.db) {
            const row = this.stmt(
                'SELECT track_key, preferred_provider, offset_ms FROM track_prefs WHERE track_key = ?',
            ).get(trackKey) as
                | undefined
                | { offset_ms: number; preferred_provider: null | string; track_key: string };
            if (row) {
                const prefs: TrackPrefs = {
                    offsetMs: Number(row.offset_ms) || 0,
                    preferredProvider: row.preferred_provider ?? null,
                    trackKey: row.track_key,
                };
                this.touchMemPrefs(trackKey, prefs);
                return prefs;
            }
        }
        const defaults: TrackPrefs = {
            offsetMs: 0,
            preferredProvider: null,
            trackKey,
        };
        if (this.db) {
            this.touchMemPrefs(trackKey, defaults);
        }
        return defaults;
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
                const c1 = this.stmt('SELECT COUNT(*) as cnt FROM lyrics_cache').get() as
                    | undefined
                    | { cnt?: number };
                const c2 = this.stmt('SELECT COUNT(*) as cnt FROM lyrics_candidates').get() as
                    | undefined
                    | { cnt?: number };
                const c3 = this.stmt('SELECT COUNT(*) as cnt FROM track_prefs').get() as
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
        if (this.db && !this.readOnlyDueToNewerSchema) {
            this.db.exec("DELETE FROM lyrics_cache WHERE state IN ('miss', 'error');");
        }
    }

    public isReadOnlyDueToNewerSchema(): boolean {
        return this.readOnlyDueToNewerSchema;
    }

    public loadAllHealth(): Array<{
        consecutive_failures: number;
        open_until: number;
        provider: string;
    }> {
        if (this.db) {
            return this.stmt(
                'SELECT provider, consecutive_failures, open_until FROM provider_health',
            ).all() as Array<{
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

        const cacheRow = this.stmt(
            'SELECT track_key, state, best_provider, fetched_at, expires_at, schema_version, attempts_json FROM lyrics_cache WHERE track_key = ?',
        ).get(trackKey) as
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

        const candRows = this.stmt(
            'SELECT payload FROM lyrics_candidates WHERE track_key = ? ORDER BY score DESC',
        ).all(trackKey) as Array<{ payload: unknown }>;

        const candidates: Candidate[] = [];
        for (const r of candRows) {
            try {
                const json = decodeCandidatePayload(r.payload);
                if (!json) continue;
                const parsed = JSON.parse(json) as Candidate;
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

    public migrateCompressPayloads(options?: { batchSize?: number; vacuum?: boolean }): {
        compressed: number;
        compressedBytes: number;
        rawBytes: number;
        skippedAlreadyCompressed: number;
    } {
        if (!this.db || this.readOnlyDueToNewerSchema) {
            return { compressed: 0, compressedBytes: 0, rawBytes: 0, skippedAlreadyCompressed: 0 };
        }
        const batchSize = Math.max(1, options?.batchSize ?? DEFAULT_MIGRATION_BATCH_SIZE);
        const alreadyBlobRow = this.stmt(
            "SELECT COUNT(*) AS cnt FROM lyrics_candidates WHERE typeof(payload) = 'blob'",
        ).get() as undefined | { cnt?: number };
        const skippedAlreadyCompressed = Number(alreadyBlobRow?.cnt) || 0;
        const selectBatch = this.stmt(
            "SELECT track_key, provider, payload FROM lyrics_candidates WHERE typeof(payload) = 'text' LIMIT ?",
        );
        const updateRow = this.stmt(
            'UPDATE lyrics_candidates SET payload = ? WHERE track_key = ? AND provider = ?',
        );

        let compressed = 0;
        let rawBytes = 0;
        let compressedBytes = 0;
        while (true) {
            const rows = selectBatch.all(batchSize) as Array<{
                payload: string;
                provider: string;
                track_key: string;
            }>;
            if (rows.length === 0) break;

            this.db.exec('BEGIN');
            try {
                for (const row of rows) {
                    const encoded = encodeCandidatePayload(row.payload);
                    rawBytes += Buffer.byteLength(row.payload, 'utf8');
                    compressedBytes += encoded.length;
                    updateRow.run(encoded, row.track_key, row.provider);
                    compressed += 1;
                }
                this.db.exec('COMMIT');
            } catch (err) {
                try {
                    this.db.exec('ROLLBACK');
                } catch {
                    // ignore rollback failure
                }
                throw err;
            }
        }

        this.db.exec(`PRAGMA user_version = ${LYRICS_DB_MIGRATION_VERSION};`);
        this.dbVersion = LYRICS_DB_MIGRATION_VERSION;
        if (options?.vacuum !== false) {
            this.db.exec('VACUUM;');
        }
        return { compressed, compressedBytes, rawBytes, skippedAlreadyCompressed };
    }

    public save(params: {
        attempts?: Record<string, string>;
        bestProvider: null | string;
        candidates: Candidate[];
        now?: number;
        skipProviders?: ReadonlySet<string>;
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

        if (!this.db || this.readOnlyDueToNewerSchema) return;

        try {
            this.db.exec('BEGIN');
            const attemptsJson = params.attempts ? JSON.stringify(params.attempts) : null;
            this.stmt(
                `INSERT INTO lyrics_cache (track_key, state, best_provider, fetched_at, expires_at, schema_version, attempts_json)
                 VALUES (?, ?, ?, ?, ?, ?, ?)
                 ON CONFLICT(track_key) DO UPDATE SET
                    state = excluded.state,
                    best_provider = excluded.best_provider,
                    fetched_at = excluded.fetched_at,
                    expires_at = excluded.expires_at,
                    schema_version = excluded.schema_version,
                    attempts_json = excluded.attempts_json`,
            ).run(
                params.trackKey,
                params.state,
                bestProvider,
                now,
                now + ttl,
                LYRICS_CACHE_SCHEMA_VERSION,
                attemptsJson,
            );

            if (sorted.length > 0) {
                const writeCompressed = this.dbVersion >= LYRICS_DB_MIGRATION_VERSION;
                const upsertCand = this.stmt(
                    `INSERT INTO lyrics_candidates (track_key, provider, sync_level, score, payload, fetched_at)
                     VALUES (?, ?, ?, ?, ?, ?)
                     ON CONFLICT(track_key, provider) DO UPDATE SET
                        sync_level = excluded.sync_level,
                        score = excluded.score,
                        payload = excluded.payload,
                        fetched_at = excluded.fetched_at`,
                );
                for (const c of sorted) {
                    if (params.skipProviders?.has(c.provider)) {
                        continue;
                    }
                    const json = JSON.stringify(c);
                    const stored = writeCompressed ? encodeCandidatePayload(json) : json;
                    upsertCand.run(
                        params.trackKey,
                        c.provider,
                        c.lyrics.syncLevel,
                        c.score.total,
                        stored,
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
        this.touchMemPrefs(trackKey, updated);
        if (this.db && !this.readOnlyDueToNewerSchema) {
            this.stmt(
                `INSERT INTO track_prefs (track_key, preferred_provider, offset_ms)
                 VALUES (?, ?, ?)
                 ON CONFLICT(track_key) DO UPDATE SET offset_ms = excluded.offset_ms`,
            ).run(trackKey, updated.preferredProvider, cleanOffset);
        }
    }

    public setPreferredProvider(trackKey: string, provider: null | string): void {
        const cur = this.getPrefs(trackKey);
        const updated: TrackPrefs = {
            offsetMs: cur.offsetMs,
            preferredProvider: provider,
            trackKey,
        };
        this.touchMemPrefs(trackKey, updated);
        if (this.db && !this.readOnlyDueToNewerSchema) {
            this.stmt(
                `INSERT INTO track_prefs (track_key, preferred_provider, offset_ms)
                 VALUES (?, ?, ?)
                 ON CONFLICT(track_key) DO UPDATE SET preferred_provider = excluded.preferred_provider`,
            ).run(trackKey, provider, updated.offsetMs);
        }
    }

    public upsertHealth(provider: string, consecutiveFailures: number, openUntil: number): void {
        this.memHealth.set(provider, {
            consecutive_failures: consecutiveFailures,
            open_until: openUntil,
        });
        if (this.db && !this.readOnlyDueToNewerSchema) {
            this.stmt(
                `INSERT INTO provider_health (provider, consecutive_failures, open_until)
                 VALUES (?, ?, ?)
                 ON CONFLICT(provider) DO UPDATE SET
                    consecutive_failures = excluded.consecutive_failures,
                    open_until = excluded.open_until`,
            ).run(provider, consecutiveFailures, openUntil);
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

    private stmt(sql: string): SqliteStatement {
        let prepared = this.statements.get(sql);
        if (!prepared) {
            prepared = this.db!.prepare(sql);
            this.statements.set(sql, prepared);
        }
        return prepared;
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

    private touchMemPrefs(key: string, prefs: TrackPrefs): void {
        if (this.memPrefs.has(key)) {
            this.memPrefs.delete(key);
        }
        this.memPrefs.set(key, prefs);
        if (this.memPrefs.size > MEM_PREFS_MAX_ENTRIES) {
            const oldestKey = this.memPrefs.keys().next().value;
            if (oldestKey !== undefined) {
                this.memPrefs.delete(oldestKey);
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
        db.exec('PRAGMA busy_timeout = 5000;');
        db.exec('PRAGMA temp_store = MEMORY;');
        db.exec('PRAGMA cache_size = -16000;');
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
            CREATE INDEX IF NOT EXISTS idx_lyrics_candidates_track_score
                ON lyrics_candidates(track_key, score DESC);
            CREATE INDEX IF NOT EXISTS idx_lyrics_cache_state_expires
                ON lyrics_cache(state, expires_at);
            CREATE INDEX IF NOT EXISTS idx_lyrics_cache_fetched_at
                ON lyrics_cache(fetched_at DESC);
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
