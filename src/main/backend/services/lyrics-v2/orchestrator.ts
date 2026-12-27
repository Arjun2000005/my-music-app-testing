import type {
    Candidate,
    EngineMetricsSnapshot,
    ExportLyricsFormat,
    LegacyOrchestratorOptions,
    Lyrics,
    LyricsEngineSettings,
    LyricsLogger,
    LyricsProvider,
    LyricsState,
    NormalizedTrackQuery,
    ProviderResult,
    ProviderRuntimeContext,
    ProviderSearchHit,
    TrackQuery,
} from './types';

import { LyricsCache, type TrackPrefs } from './cache';
import { ProviderHealthTracker } from './health';
import { isInstrumentalTitle, normalizeTrackQuery } from './normalize';
import { exportLyricsFromModel } from './parsers/export';
import { linesToLrc } from './parsers/lrc.parser';
import { calibrateLyricsSyncLevel, internalLyricsToEntries } from './parsers/model-utils';
import { canonicalProviderId, createDefaultRegistry, ProviderRegistry } from './registry';
import { compareCandidates, evaluateCandidate, sortCandidates } from './scoring';

export interface OrchestratorTimingConfig {
    hardDeadlineMs: number;
    providerTimeoutMs: number;
    softDeadlineMs: number;
    staggerMs: number;
}

export const DEFAULT_TIMING: OrchestratorTimingConfig = {
    hardDeadlineMs: 8000,
    providerTimeoutMs: 5000,
    softDeadlineMs: 3000,
    staggerMs: 30,
};

export type BackgroundUpgradeListener = (trackKey: string, state: LyricsState) => void;

export interface GetLyricsOptions {
    bypassCache?: boolean;
    isPrefetch?: boolean;
    preferredProvider?: string;
    signal?: AbortSignal;
}

export interface LegacyOrchestratedResult {
    alternates?: Candidate[];
    lyrics: string;
    provider: string;
    state?: LyricsState;
    synced: boolean;
}

export interface LyricsOrchestratorConfig extends Partial<OrchestratorTimingConfig> {
    dbPath?: string;
    logger?: LyricsLogger;
    registry?: ProviderRegistry;
    settings?: LyricsEngineSettings;
}

export class LyricsOrchestrator {
    private activeFetchesCount = 0;
    private cache: LyricsCache;
    private health: ProviderHealthTracker;
    private inFlight = new Map<string, Promise<LyricsState>>();
    private logger?: LyricsLogger;
    private prefetchQueue: Array<{ nq: NormalizedTrackQuery; q: TrackQuery }> = [];
    private prefetchRunning = false;
    private registry: ProviderRegistry;
    private timing: OrchestratorTimingConfig;
    private upgradeListeners = new Set<BackgroundUpgradeListener>();

    constructor(
        registryOrConfig?: LyricsOrchestratorConfig | ProviderRegistry,
        legacyOpts?: LegacyOrchestratorOptions & Partial<OrchestratorTimingConfig>,
    ) {
        if (isOrchestratorConfig(registryOrConfig)) {
            this.logger = registryOrConfig.logger;
            this.registry =
                registryOrConfig.registry ?? createDefaultRegistry(registryOrConfig.settings);
            if (registryOrConfig.registry && registryOrConfig.settings) {
                this.registry.updateSettings(registryOrConfig.settings);
            }
            this.cache = new LyricsCache(registryOrConfig.dbPath, this.logger);
            this.health = new ProviderHealthTracker(this.cache);
            this.timing = {
                hardDeadlineMs: registryOrConfig.hardDeadlineMs ?? DEFAULT_TIMING.hardDeadlineMs,
                providerTimeoutMs:
                    registryOrConfig.providerTimeoutMs ?? DEFAULT_TIMING.providerTimeoutMs,
                softDeadlineMs: registryOrConfig.softDeadlineMs ?? DEFAULT_TIMING.softDeadlineMs,
                staggerMs: registryOrConfig.staggerMs ?? DEFAULT_TIMING.staggerMs,
            };
        } else {
            this.registry =
                registryOrConfig ??
                createDefaultRegistry({
                    enabledProviders: legacyOpts?.enabledProviders,
                    enableTranslation: legacyOpts?.enableTranslation,
                });
            if (legacyOpts?.enabledProviders || legacyOpts?.enableTranslation !== undefined) {
                this.registry.updateSettings({
                    enabledProviders: legacyOpts.enabledProviders,
                    enableTranslation: legacyOpts.enableTranslation,
                });
            }
            this.cache = new LyricsCache(undefined, this.logger);
            this.health = new ProviderHealthTracker(this.cache);
            this.timing = {
                hardDeadlineMs: legacyOpts?.hardDeadlineMs ?? DEFAULT_TIMING.hardDeadlineMs,
                providerTimeoutMs:
                    legacyOpts?.providerTimeoutMs ??
                    legacyOpts?.timeoutMs ??
                    DEFAULT_TIMING.providerTimeoutMs,
                softDeadlineMs: legacyOpts?.softDeadlineMs ?? DEFAULT_TIMING.softDeadlineMs,
                staggerMs: legacyOpts?.staggerMs ?? DEFAULT_TIMING.staggerMs,
            };
        }
    }

    public clearAllCache(): void {
        this.cache.clearAllCacheKeepingPrefs();
    }

    public clearTrackCache(queryOrKey: string | TrackQuery): void {
        const trackKey =
            typeof queryOrKey === 'string' ? queryOrKey : normalizeTrackQuery(queryOrKey).trackKey;
        this.cache.clearTrack(trackKey);
    }

    public close(): void {
        this.cache.close();
    }

    public exportLyrics(
        lyrics: Lyrics,
        format: ExportLyricsFormat,
        meta?: { album?: string; artist?: string; title?: string },
    ): string {
        return exportLyricsFromModel(lyrics, format, meta);
    }

    public async getAllLyrics(query: TrackQuery): Promise<Candidate[]> {
        const nq = normalizeTrackQuery(query);
        if (isInstrumentalTitle(nq.title)) return [];
        const planned = this.registry.planForQuery(nq, {
            health: this.health,
            now: Date.now(),
        });

        const settled = await Promise.allSettled(
            planned.map((p, idx) =>
                this.runSingleProvider(p, nq, {
                    orderCount: planned.length,
                    orderIndex: idx,
                }),
            ),
        );

        const candidates: Candidate[] = [];
        const attempts: Record<string, string> = {};
        for (let i = 0; i < settled.length; i++) {
            const s = settled[i];
            const id = planned[i].id;
            if (s.status === 'fulfilled' && s.value.kind === 'candidate') {
                candidates.push(s.value.candidate);
                attempts[id] = `Found (${s.value.candidate.lyrics.syncLevel})`;
            }
        }

        const sorted = sortCandidates(candidates);
        if (sorted.length > 0) {
            this.cache.save({
                attempts,
                bestProvider: sorted[0].provider,
                candidates: sorted,
                now: Date.now(),
                state: sorted[0].lyrics.isInstrumental ? 'instrumental' : 'found',
                trackKey: nq.trackKey,
            });
        }
        return sorted;
    }

    public async getByProvider(
        query: TrackQuery,
        providerName: string,
        opts: {
            bypassCache?: boolean;
            bypassGates?: boolean;
            persistToCache?: boolean;
            providerId?: string;
            saveAsPreference?: boolean;
            signal?: AbortSignal;
        } = {},
    ): Promise<Candidate | null> {
        const nq = normalizeTrackQuery(query);
        const canonical = canonicalProviderId(providerName);
        const provider = this.registry.getProvider(canonical);
        if (!provider) return null;

        // Instant switch from cached alternates if present
        const lookup = this.cache.lookup(nq.trackKey);
        const cached = lookup.entry?.candidates.find((c) => c.provider === canonical);
        if (!opts.bypassCache && !opts.providerId && cached && lookup.freshness === 'fresh') {
            if (opts.saveAsPreference) {
                this.cache.setPreferredProvider(nq.trackKey, canonical);
            }
            return cached;
        }

        const res = await this.runSingleProvider(provider, nq, {
            bypassGates: opts.bypassGates,
            orderCount: 1,
            orderIndex: 0,
            providerId: opts.providerId,
            signal: opts.signal,
        });
        if (res.kind !== 'candidate') return null;

        if (opts.persistToCache !== false) {
            if (opts.saveAsPreference) {
                this.cache.setPreferredProvider(nq.trackKey, canonical);
            }

            const merged = sortCandidates([
                ...(lookup.entry?.candidates.filter((c) => c.provider !== canonical) ?? []),
                res.candidate,
            ]);
            this.cache.save({
                attempts: {
                    ...(lookup.entry?.attempts ?? {}),
                    [canonical]: `Found (${res.candidate.lyrics.syncLevel})`,
                },
                bestProvider: opts.saveAsPreference ? canonical : merged[0].provider,
                candidates: merged,
                now: Date.now(),
                state: res.candidate.lyrics.isInstrumental ? 'instrumental' : 'found',
                trackKey: nq.trackKey,
            });
        }

        return res.candidate;
    }

    public getCache(): LyricsCache {
        return this.cache;
    }

    public getCachedState(queryOrKey: string | TrackQuery): LyricsState | null {
        const trackKey =
            typeof queryOrKey === 'string' ? queryOrKey : normalizeTrackQuery(queryOrKey).trackKey;
        const lookup = this.cache.lookup(trackKey);
        if (!lookup.entry || lookup.freshness === 'none') return null;

        const prefs = lookup.prefs;
        const entry = lookup.entry;
        if (entry.state === 'miss') {
            return {
                attempts: entry.attempts ?? {},
                fromCache: true,
                kind: 'not_found',
                offsetMs: prefs.offsetMs,
                trackKey,
            };
        }
        if (entry.state === 'error') {
            return {
                attempts: entry.attempts ?? {},
                kind: 'error',
                offsetMs: prefs.offsetMs,
                reason: 'Cached transient error backoff',
                retryable: true,
                trackKey,
            };
        }

        const sorted = sortCandidates(entry.candidates);
        const selected =
            (prefs.preferredProvider &&
                sorted.find((c) => c.provider === prefs.preferredProvider)) ||
            sorted[0];

        if (!selected) return null;

        return this.buildReadyOrInstrumentalState({
            alternates: sorted,
            attempts: entry.attempts ?? {},
            fromCache: true,
            offsetMs: prefs.offsetMs,
            selected,
            stale: lookup.freshness === 'stale',
            trackKey,
        });
    }

    public getHealthTracker(): ProviderHealthTracker {
        return this.health;
    }

    /**
     * Legacy-compatible method returning stringified LRC alongside rich `state`.
     */
    public async getLyrics(
        query: TrackQuery,
        opts: GetLyricsOptions = {},
    ): Promise<LegacyOrchestratedResult | null> {
        const state = await this.getLyricsState(query, opts);
        if (state.kind === 'ready') {
            const text = linesToLrc(internalLyricsToEntries(state.lyrics));
            return {
                alternates: state.alternates,
                lyrics: text,
                provider: state.selectedProvider,
                state,
                synced: true,
            };
        }
        return null;
    }

    /**
     * Primary engine entry point implementing the full staged pipeline.
     */
    public async getLyricsState(
        query: TrackQuery,
        opts: GetLyricsOptions = {},
    ): Promise<LyricsState> {
        const reqStartedAt = Date.now();
        this.health.recordRequest();

        const nq = normalizeTrackQuery(query);
        const prefs = this.cache.getPrefs(nq.trackKey);
        const preferredProvider = opts.preferredProvider
            ? canonicalProviderId(opts.preferredProvider)
            : prefs.preferredProvider
              ? canonicalProviderId(prefs.preferredProvider)
              : null;

        if (isInstrumentalTitle(nq.title)) {
            return {
                alternates: [],
                attempts: { Title: 'Instrumental track' },
                fromCache: false,
                kind: 'instrumental',
                offsetMs: prefs.offsetMs,
                provider: 'none',
                trackKey: nq.trackKey,
            };
        }

        // Stage 2: Local source (always highest priority, completely offline)
        const localProvider = this.registry.getProvider('LocalFile');
        const settings = this.registry.getSettings();
        const localEnabled =
            localProvider &&
            nq.filePath &&
            !(settings.disabledProviders ?? []).map(canonicalProviderId).includes('LocalFile');

        if (localEnabled && localProvider) {
            const localRes = await this.runSingleProvider(localProvider, nq, {
                orderCount: 1,
                orderIndex: 0,
                signal: opts.signal,
            });
            if (localRes.kind === 'candidate') {
                const cand = { ...localRes.candidate, topPriority: true };
                const attempts: Record<string, string> = {
                    LocalFile: 'Found (local top-priority)',
                };
                this.cache.save({
                    attempts,
                    bestProvider: cand.provider,
                    candidates: [cand],
                    now: Date.now(),
                    state: cand.lyrics.isInstrumental ? 'instrumental' : 'found',
                    trackKey: nq.trackKey,
                });
                this.health.recordWin(cand.provider);
                this.health.recordFirstLyricsLatency(Date.now() - reqStartedAt);
                return this.buildReadyOrInstrumentalState({
                    alternates: [cand],
                    attempts,
                    fromCache: false,
                    offsetMs: prefs.offsetMs,
                    selected: cand,
                    trackKey: nq.trackKey,
                });
            }
        }

        if (settings.localOnly) {
            return {
                attempts: { LocalFile: nq.filePath ? 'Not found locally' : 'No file path' },
                kind: 'not_found',
                offsetMs: prefs.offsetMs,
                trackKey: nq.trackKey,
            };
        }

        // Stage 3: Two-level Cache lookup (L1 LRU -> L2 SQLite)
        if (!opts.bypassCache) {
            const lookup = this.cache.lookup(nq.trackKey, reqStartedAt);
            if (lookup.entry && lookup.freshness !== 'none') {
                if (lookup.layer) this.health.recordCacheHit(lookup.layer);

                const entry = lookup.entry;
                if (entry.state === 'miss') {
                    return {
                        attempts: entry.attempts ?? {},
                        fromCache: true,
                        kind: 'not_found',
                        offsetMs: prefs.offsetMs,
                        trackKey: nq.trackKey,
                    };
                }
                if (entry.state === 'error') {
                    return {
                        attempts: entry.attempts ?? {},
                        kind: 'error',
                        offsetMs: prefs.offsetMs,
                        reason: 'Cached transient error backoff',
                        retryable: true,
                        trackKey: nq.trackKey,
                    };
                }

                const sorted = sortCandidates(entry.candidates);
                const selected =
                    (preferredProvider && sorted.find((c) => c.provider === preferredProvider)) ||
                    sorted[0];

                const lowConfidenceCached =
                    Boolean(selected) &&
                    !selected.lyrics.isInstrumental &&
                    selected.score.total < 70 &&
                    !opts.isPrefetch;
                const shouldRevalidate = lookup.freshness === 'stale' || lowConfidenceCached;

                if (selected) {
                    if (shouldRevalidate) {
                        this.triggerStaleRefresh(nq, prefs, preferredProvider);
                    }
                    this.health.recordFirstLyricsLatency(Date.now() - reqStartedAt);
                    return this.buildReadyOrInstrumentalState({
                        alternates: sorted,
                        attempts: entry.attempts ?? {},
                        fromCache: true,
                        offsetMs: prefs.offsetMs,
                        selected,
                        stale: shouldRevalidate,
                        trackKey: nq.trackKey,
                    });
                }
            }
            this.health.recordCacheMiss();
        }

        // Stage 4: Single-flight deduplication per TrackKey
        const flightKey = `${nq.trackKey}:${opts.bypassCache ? 'fresh' : 'std'}`;
        const existingFlight = this.inFlight.get(flightKey);
        if (existingFlight) {
            const shared = await existingFlight;
            if (shared.kind === 'loading') return shared;
            // Re-apply latest offsetMs if changed while flight ran
            const latestPrefs = this.cache.getPrefs(nq.trackKey);
            return { ...shared, offsetMs: latestPrefs.offsetMs };
        }

        const flightPromise = this.executeNetworkPipeline(
            nq,
            prefs,
            preferredProvider,
            reqStartedAt,
        );
        this.inFlight.set(flightKey, flightPromise);
        try {
            if (!opts.signal) {
                return await flightPromise;
            }
            if (opts.signal.aborted) {
                return {
                    attempts: {},
                    kind: 'error',
                    offsetMs: prefs.offsetMs,
                    reason: 'Caller aborted',
                    retryable: true,
                    trackKey: nq.trackKey,
                };
            }
            return await new Promise<LyricsState>((resolve) => {
                const onAbort = () => {
                    resolve({
                        attempts: {},
                        kind: 'error',
                        offsetMs: prefs.offsetMs,
                        reason: 'Caller aborted',
                        retryable: true,
                        trackKey: nq.trackKey,
                    });
                };
                opts.signal!.addEventListener('abort', onAbort, { once: true });
                flightPromise.then(
                    (res) => {
                        opts.signal!.removeEventListener('abort', onAbort);
                        const latestPrefs = this.cache.getPrefs(nq.trackKey);
                        resolve(
                            res.kind === 'loading'
                                ? res
                                : { ...res, offsetMs: latestPrefs.offsetMs },
                        );
                    },
                    (err) => {
                        opts.signal!.removeEventListener('abort', onAbort);
                        resolve({
                            attempts: {},
                            kind: 'error',
                            offsetMs: prefs.offsetMs,
                            reason: err instanceof Error ? err.message : String(err),
                            retryable: true,
                            trackKey: nq.trackKey,
                        });
                    },
                );
            });
        } finally {
            this.inFlight.delete(flightKey);
        }
    }

    public getMetrics(): EngineMetricsSnapshot {
        return this.health.getMetrics();
    }

    public getPrefs(queryOrKey: string | TrackQuery): TrackPrefs {
        const trackKey =
            typeof queryOrKey === 'string' ? queryOrKey : normalizeTrackQuery(queryOrKey).trackKey;
        return this.cache.getPrefs(trackKey);
    }

    public getRegistry(): ProviderRegistry {
        return this.registry;
    }

    public onBackgroundUpgrade(listener: BackgroundUpgradeListener): () => void {
        this.upgradeListeners.add(listener);
        return () => this.upgradeListeners.delete(listener);
    }

    public pickProvider(queryOrKey: string | TrackQuery, providerName: null | string): void {
        const trackKey =
            typeof queryOrKey === 'string' ? queryOrKey : normalizeTrackQuery(queryOrKey).trackKey;
        this.cache.setPreferredProvider(
            trackKey,
            providerName ? canonicalProviderId(providerName) : null,
        );
    }

    public prefetch(tracks: TrackQuery[]): void {
        if (this.registry.getSettings().localOnly) return;
        const limited = tracks.slice(0, 2);
        for (const q of limited) {
            const nq = normalizeTrackQuery(q);
            if (this.cache.getFreshness(nq.trackKey) === 'fresh') continue;
            if (this.inFlight.has(`${nq.trackKey}:std`)) continue;
            if (this.prefetchQueue.some((item) => item.nq.trackKey === nq.trackKey)) continue;
            this.prefetchQueue.push({ nq, q });
        }
        this.pumpPrefetchQueue();
    }

    public async searchProviders(
        query: TrackQuery,
        providerNames?: string[],
        signal?: AbortSignal,
    ): Promise<ProviderSearchHit[]> {
        const nq = normalizeTrackQuery(query);
        const candidates = providerNames?.length
            ? providerNames
                  .map((n) => this.registry.getProvider(n))
                  .filter((p): p is LyricsProvider => Boolean(p?.search))
            : this.registry
                  .getEnabledOrder()
                  .map((id) => this.registry.getProvider(id))
                  .filter((p): p is LyricsProvider => Boolean(p?.search));

        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), this.timing.providerTimeoutMs);
        const onOuterAbort = () => ctrl.abort();
        signal?.addEventListener('abort', onOuterAbort, { once: true });

        try {
            const results = await Promise.allSettled(
                candidates.map((p) => p.search!(nq, ctrl.signal, this.runtimeContext())),
            );
            const hits: ProviderSearchHit[] = [];
            for (const r of results) {
                if (r.status === 'fulfilled' && Array.isArray(r.value)) {
                    for (const hit of r.value) {
                        if (hit.syncLevel) {
                            hits.push(hit);
                        }
                    }
                }
            }
            return hits;
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onOuterAbort);
        }
    }

    public setOffsetMs(queryOrKey: string | TrackQuery, offsetMs: number): void {
        const trackKey =
            typeof queryOrKey === 'string' ? queryOrKey : normalizeTrackQuery(queryOrKey).trackKey;
        this.cache.setOffsetMs(trackKey, offsetMs);
    }

    public updateSettings(settings: LyricsEngineSettings): void {
        const prev = this.registry.getSettings();
        this.registry.updateSettings(settings);
        const changedBetter = Boolean(
            settings.betterLyricsApiKey && settings.betterLyricsApiKey !== prev.betterLyricsApiKey,
        );
        const changedPaxsenix = Boolean(
            settings.paxsenixApiKey && settings.paxsenixApiKey !== prev.paxsenixApiKey,
        );
        const changedSpicy = Boolean(
            settings.spicyLyricsApiKey && settings.spicyLyricsApiKey !== prev.spicyLyricsApiKey,
        );

        if (changedBetter) this.health.resetProvider('BetterLyrics');
        if (changedPaxsenix) this.health.resetProvider('Paxsenix');
        if (changedSpicy) this.health.resetProvider('SpicyLyrics');

        const changedDiscovery =
            changedBetter ||
            changedPaxsenix ||
            changedSpicy ||
            JSON.stringify(settings.enabledProviders) !== JSON.stringify(prev.enabledProviders) ||
            JSON.stringify(settings.disabledProviders) !== JSON.stringify(prev.disabledProviders) ||
            settings.localOnly !== prev.localOnly;

        if (changedDiscovery) {
            // Invalidating cached negative misses lets newly added keys or providers resolve immediately
            this.cache.invalidateNegativeAndErrors();
        }
    }

    private buildReadyOrInstrumentalState(params: {
        alternates: Candidate[];
        attempts: Record<string, string>;
        fromCache: boolean;
        offsetMs: number;
        selected: Candidate;
        stale?: boolean;
        trackKey: string;
    }): LyricsState {
        if (params.selected.lyrics.isInstrumental) {
            return {
                alternates: params.alternates,
                attempts: params.attempts,
                fromCache: params.fromCache,
                kind: 'instrumental',
                offsetMs: params.offsetMs,
                provider: params.selected.provider,
                trackKey: params.trackKey,
            };
        }

        return {
            alternates: params.alternates,
            attempts: params.attempts,
            fromCache: params.fromCache,
            kind: 'ready',
            lyrics: params.selected.lyrics,
            offsetMs: params.offsetMs,
            selectedCandidate: params.selected,
            selectedProvider: params.selected.provider,
            stale: params.stale,
            trackKey: params.trackKey,
        };
    }

    private emitUpgrade(trackKey: string, state: LyricsState): void {
        for (const cb of this.upgradeListeners) {
            try {
                cb(trackKey, state);
            } catch (err) {
                this.logger?.error('Background upgrade listener threw', err);
            }
        }
    }

    private async executeNetworkPipeline(
        nq: NormalizedTrackQuery,
        prefs: TrackPrefs,
        preferredProvider: null | string,
        reqStartedAt: number,
    ): Promise<LyricsState> {
        const now = Date.now();
        const allEligible = this.registry
            .planForQuery(nq, {
                now,
                preferredProvider,
            })
            .filter((p) => p.id !== 'LocalFile');
        const planned = this.registry
            .planForQuery(nq, {
                health: this.health,
                now,
                preferredProvider,
            })
            .filter((p) => p.id !== 'LocalFile');
        const skippedByHealth = allEligible.length > planned.length;

        if (!planned.length) {
            const errState: LyricsState = {
                attempts: {},
                kind: 'error',
                offsetMs: prefs.offsetMs,
                reason: 'No capable healthy providers available',
                retryable: true,
                trackKey: nq.trackKey,
            };
            this.cache.save({
                attempts: {},
                bestProvider: null,
                candidates: [],
                now: Date.now(),
                state: 'error',
                trackKey: nq.trackKey,
            });
            return errState;
        }

        this.activeFetchesCount++;
        const globalAbort = new AbortController();

        const passingCandidates: Candidate[] = [];
        const attempts: Record<string, string> = {};
        let settledCount = 0;
        let sawError = false;
        let resolvedSoftOrEarly = false;
        let softBestAtReturn: Candidate | null = null;
        let lastEmittedWinner: Candidate | null = null;
        let lastEmittedAlternateCount = 0;

        let resolveFirst!: (state: LyricsState) => void;
        const firstPromise = new Promise<LyricsState>((resolve) => {
            resolveFirst = resolve;
        });

        let softTimer: ReturnType<typeof setTimeout> | undefined;
        let hardTimer: ReturnType<typeof setTimeout> | undefined;

        const pickWinner = (): Candidate | null => {
            if (!passingCandidates.length) return null;
            const sorted = sortCandidates(passingCandidates);
            if (preferredProvider) {
                const pinned = sorted.find((c) => c.provider === preferredProvider);
                if (pinned) return pinned;
            }
            return sorted[0];
        };

        const clearSoftTimer = () => {
            if (softTimer) {
                clearTimeout(softTimer);
                softTimer = undefined;
            }
        };

        const cleanupTimers = () => {
            clearSoftTimer();
            if (hardTimer) {
                clearTimeout(hardTimer);
                hardTimer = undefined;
            }
        };

        const buildNoCandidateTerminal = (timedOut: boolean): LyricsState => {
            if (sawError || timedOut || skippedByHealth) {
                this.cache.save({
                    attempts,
                    bestProvider: null,
                    candidates: [],
                    now: Date.now(),
                    state: 'error',
                    trackKey: nq.trackKey,
                });
                return {
                    attempts,
                    kind: 'error',
                    offsetMs: prefs.offsetMs,
                    reason: timedOut
                        ? 'Timed out waiting for providers'
                        : sawError
                          ? 'Providers returned errors'
                          : 'Some providers temporarily in cooldown',
                    retryable: true,
                    trackKey: nq.trackKey,
                };
            }

            // Every planned provider answered cleanly with not_found (or invalid candidate)
            this.cache.save({
                attempts,
                bestProvider: null,
                candidates: [],
                now: Date.now(),
                state: 'miss',
                trackKey: nq.trackKey,
            });
            return {
                attempts,
                fromCache: false,
                kind: 'not_found',
                offsetMs: prefs.offsetMs,
                trackKey: nq.trackKey,
            };
        };

        const persistedCandidateRefs = new Map<string, Candidate>();
        const persistBest = (winner: Candidate, isFinal: boolean) => {
            const sorted = sortCandidates(passingCandidates);
            const skipProviders = new Set<string>();
            for (const c of sorted) {
                if (persistedCandidateRefs.get(c.provider) === c) {
                    skipProviders.add(c.provider);
                }
            }
            this.cache.save({
                attempts: { ...attempts },
                bestProvider: winner.provider,
                candidates: sorted,
                now: Date.now(),
                skipProviders,
                state: winner.lyrics.isInstrumental ? 'instrumental' : 'found',
                trackKey: nq.trackKey,
            });
            for (const c of sorted) {
                persistedCandidateRefs.set(c.provider, c);
            }
            if (isFinal) {
                this.health.recordWin(winner.provider);
            }
        };

        const maybeEmitUpgrade = (winner: Candidate, includeEnrichedAlternates: boolean) => {
            const sorted = sortCandidates(passingCandidates);
            const hasBetterWinner =
                !lastEmittedWinner ||
                compareCandidates(winner, lastEmittedWinner) < 0 ||
                Boolean(
                    preferredProvider &&
                    winner.provider === preferredProvider &&
                    lastEmittedWinner.provider !== preferredProvider,
                );
            const hasMoreAlternates =
                includeEnrichedAlternates && sorted.length > lastEmittedAlternateCount;
            if (!hasBetterWinner && !hasMoreAlternates) return;

            const selected = hasBetterWinner ? winner : lastEmittedWinner!;
            lastEmittedWinner = selected;
            lastEmittedAlternateCount = sorted.length;
            this.emitUpgrade(
                nq.trackKey,
                this.buildReadyOrInstrumentalState({
                    alternates: sorted,
                    attempts: { ...attempts },
                    fromCache: false,
                    offsetMs: prefs.offsetMs,
                    selected,
                    trackKey: nq.trackKey,
                }),
            );
        };

        const finishEarly = (winner: Candidate) => {
            if (resolvedSoftOrEarly) return;
            resolvedSoftOrEarly = true;
            softBestAtReturn = winner;
            lastEmittedWinner = winner;
            lastEmittedAlternateCount = passingCandidates.length;
            clearSoftTimer();
            persistBest(winner, false);
            this.health.recordFirstLyricsLatency(Date.now() - reqStartedAt);
            resolveFirst(
                this.buildReadyOrInstrumentalState({
                    alternates: sortCandidates(passingCandidates),
                    attempts: { ...attempts },
                    fromCache: false,
                    offsetMs: prefs.offsetMs,
                    selected: winner,
                    trackKey: nq.trackKey,
                }),
            );
        };

        // Soft deadline: return best candidate so far WITHOUT cancelling slower word-sync providers
        if (
            this.timing.softDeadlineMs > 0 &&
            this.timing.softDeadlineMs < this.timing.hardDeadlineMs
        ) {
            softTimer = setTimeout(() => {
                if (resolvedSoftOrEarly) return;
                const best = pickWinner();
                if (!best) return;
                resolvedSoftOrEarly = true;
                softBestAtReturn = best;
                lastEmittedWinner = best;
                lastEmittedAlternateCount = passingCandidates.length;
                persistBest(best, false);
                this.health.recordFirstLyricsLatency(Date.now() - reqStartedAt);
                resolveFirst(
                    this.buildReadyOrInstrumentalState({
                        alternates: sortCandidates(passingCandidates),
                        attempts: { ...attempts },
                        fromCache: false,
                        offsetMs: prefs.offsetMs,
                        selected: best,
                        trackKey: nq.trackKey,
                    }),
                );
            }, this.timing.softDeadlineMs);
        }

        // Hard deadline: stop waiting and finalize whatever is available
        if (this.timing.hardDeadlineMs > 0) {
            hardTimer = setTimeout(() => {
                cleanupTimers();
                globalAbort.abort();
                const winner = pickWinner();
                if (!resolvedSoftOrEarly) {
                    resolvedSoftOrEarly = true;
                    if (winner) {
                        lastEmittedWinner = winner;
                        lastEmittedAlternateCount = passingCandidates.length;
                        persistBest(winner, true);
                        this.health.recordFirstLyricsLatency(Date.now() - reqStartedAt);
                        resolveFirst(
                            this.buildReadyOrInstrumentalState({
                                alternates: sortCandidates(passingCandidates),
                                attempts: { ...attempts },
                                fromCache: false,
                                offsetMs: prefs.offsetMs,
                                selected: winner,
                                trackKey: nq.trackKey,
                            }),
                        );
                    } else {
                        resolveFirst(buildNoCandidateTerminal(settledCount < planned.length));
                    }
                } else if (winner) {
                    persistBest(winner, true);
                    maybeEmitUpgrade(winner, true);
                }
            }, this.timing.hardDeadlineMs);
        }

        const providerPromises = planned.map(async (provider, idx) => {
            if (idx > 0 && this.timing.staggerMs > 0) {
                const ok = await sleepWithAbort(idx * this.timing.staggerMs, globalAbort.signal);
                if (!ok) {
                    settledCount++;
                    attempts[provider.id] = attempts[provider.id] ?? 'Cancelled';
                    return;
                }
            }

            const outcome = await this.runSingleProvider(provider, nq, {
                orderCount: planned.length,
                orderIndex: idx,
                signal: globalAbort.signal,
            });
            settledCount++;

            if (outcome.kind === 'candidate') {
                const cand = outcome.candidate;
                passingCandidates.push(cand);
                attempts[provider.id] =
                    `Found (${cand.lyrics.syncLevel}, score ${cand.score.total})`;

                if (resolvedSoftOrEarly) {
                    const winner = pickWinner();
                    if (winner) {
                        persistBest(winner, false);
                        maybeEmitUpgrade(winner, true);
                    }
                    return;
                }

                // Early exit condition 1: top-priority candidate
                if (cand.topPriority) {
                    finishEarly(cand);
                    return;
                }

                // Early exit condition 2: verified word/syllable-synced candidate with match >= 0.9
                const minMatchSim = Math.min(cand.score.titleSim, cand.score.artistSim);
                const preferredDone = !preferredProvider || Boolean(attempts[preferredProvider]);
                if (
                    !cand.provisional &&
                    (cand.lyrics.syncLevel === 'word' || cand.lyrics.syncLevel === 'syllable') &&
                    minMatchSim >= 0.9 &&
                    cand.score.total >= 88 &&
                    (preferredDone || cand.provider === preferredProvider)
                ) {
                    finishEarly(cand);
                }
            } else if (outcome.kind === 'not_found') {
                attempts[provider.id] = 'Not found';
            } else if (outcome.kind === 'rejected') {
                attempts[provider.id] = outcome.reason;
            } else {
                if (!globalAbort.signal.aborted) {
                    sawError = true;
                }
                attempts[provider.id] = `Error: ${outcome.reason}`;
            }
        });

        const allDone = Promise.allSettled(providerPromises).then(() => {
            cleanupTimers();
            const winner = pickWinner();

            if (!resolvedSoftOrEarly) {
                resolvedSoftOrEarly = true;
                if (winner) {
                    lastEmittedWinner = winner;
                    lastEmittedAlternateCount = passingCandidates.length;
                    persistBest(winner, true);
                    this.health.recordFirstLyricsLatency(Date.now() - reqStartedAt);
                    resolveFirst(
                        this.buildReadyOrInstrumentalState({
                            alternates: sortCandidates(passingCandidates),
                            attempts: { ...attempts },
                            fromCache: false,
                            offsetMs: prefs.offsetMs,
                            selected: winner,
                            trackKey: nq.trackKey,
                        }),
                    );
                } else {
                    resolveFirst(buildNoCandidateTerminal(false));
                }
            } else if (winner) {
                // Soft deadline or early resolve already returned; update cache with full alternates & emit background upgrade
                persistBest(winner, true);
                if (softBestAtReturn && compareCandidates(winner, softBestAtReturn) < 0) {
                    softBestAtReturn = winner;
                }
                maybeEmitUpgrade(winner, true);
            }
        });

        allDone
            .finally(() => {
                this.activeFetchesCount = Math.max(0, this.activeFetchesCount - 1);
                this.pumpPrefetchQueue();
            })
            .catch(() => {});

        return firstPromise;
    }

    private pumpPrefetchQueue(): void {
        if (this.prefetchRunning || this.activeFetchesCount > 0 || !this.prefetchQueue.length) {
            return;
        }
        const next = this.prefetchQueue.shift();
        if (!next) return;

        this.prefetchRunning = true;
        this.getLyricsState(next.q, { isPrefetch: true })
            .catch(() => {})
            .finally(() => {
                this.prefetchRunning = false;
                if (this.prefetchQueue.length > 0 && this.activeFetchesCount === 0) {
                    setTimeout(() => this.pumpPrefetchQueue(), 200);
                }
            });
    }

    private async runSingleProvider(
        provider: LyricsProvider,
        nq: NormalizedTrackQuery,
        opts: {
            bypassGates?: boolean;
            orderCount: number;
            orderIndex: number;
            providerId?: string;
            signal?: AbortSignal;
        },
    ): Promise<
        | { candidate: Candidate; kind: 'candidate' }
        | { kind: 'error'; reason: string; retryable: boolean; retryAfterMs?: number }
        | { kind: 'not_found' }
        | { kind: 'rejected'; reason: string }
    > {
        const startedAt = Date.now();
        this.health.markAttemptStarted(provider.id, startedAt);

        const timeoutCtrl = new AbortController();
        const timeoutId = setTimeout(() => {
            timeoutCtrl.abort(new DOMException('Provider timeout', 'TimeoutError'));
        }, this.timing.providerTimeoutMs);

        const onOuterAbort = () => timeoutCtrl.abort();
        opts.signal?.addEventListener('abort', onOuterAbort, { once: true });

        let rawRes: ProviderResult;
        try {
            rawRes =
                opts.providerId && provider.fetchById
                    ? await provider.fetchById(
                          opts.providerId,
                          nq,
                          timeoutCtrl.signal,
                          this.runtimeContext(),
                      )
                    : await provider.fetch(nq, timeoutCtrl.signal, this.runtimeContext());
        } catch (err) {
            rawRes = {
                kind: 'error',
                reason: err instanceof Error ? err.message : String(err),
                retryable: true,
            };
        } finally {
            clearTimeout(timeoutId);
            opts.signal?.removeEventListener('abort', onOuterAbort);
        }

        const latencyMs = Date.now() - startedAt;

        if (rawRes.kind === 'error') {
            // Cancelled due to winning fast candidate is NOT a provider error
            if (opts.signal?.aborted) {
                this.health.releaseProbe(provider.id);
                return { kind: 'error', reason: 'Cancelled', retryable: false };
            }
            this.health.recordOutcome(provider.id, 'error', latencyMs, {
                retryable: rawRes.retryable,
                retryAfterMs: rawRes.retryAfterMs,
            });
            return rawRes;
        }

        if (rawRes.kind === 'not_found') {
            this.health.recordOutcome(provider.id, 'not_found', latencyMs);
            return { kind: 'not_found' };
        }

        // Provider answered cleanly with candidate; record transport health as 'found'
        this.health.recordOutcome(provider.id, 'found', latencyMs);

        const evaluated = evaluateCandidate(nq, rawRes.candidate, {
            bypassGates: opts.bypassGates,
            providerOrderCount: opts.orderCount,
            providerOrderIndex: opts.orderIndex,
            providerSuccessRate: this.health.getSuccessRate(provider.id),
            trust: provider.trust,
        });

        if (!evaluated.pass) {
            this.logger?.debug(
                `Rejected candidate from ${provider.id}:`,
                evaluated.reasons.join('; '),
            );
            return { kind: 'rejected', reason: evaluated.reasons[0] || 'Failed validation gates' };
        }

        const scoredCandidate: Candidate = {
            ...rawRes.candidate,
            lyrics: calibrateLyricsSyncLevel(rawRes.candidate.lyrics),
            provisional: provider.trust === 'provisional',
            score: evaluated.score,
        };
        return { candidate: scoredCandidate, kind: 'candidate' };
    }

    private runtimeContext(): ProviderRuntimeContext {
        const s = this.registry.getSettings();
        return {
            betterLyricsApiKey: s.betterLyricsApiKey,
            customYouLyPlusUrl: s.customYouLyPlusUrl,
            enableTranslation: s.enableTranslation,
            logger: this.logger,
            paxsenixApiKey: s.paxsenixApiKey,
            spicyLyricsApiKey: s.spicyLyricsApiKey,
        };
    }

    private triggerStaleRefresh(
        nq: NormalizedTrackQuery,
        prefs: TrackPrefs,
        preferredProvider: null | string,
    ): void {
        const flightKey = `${nq.trackKey}:revalidate`;
        if (this.inFlight.has(flightKey)) return;

        const job = this.executeNetworkPipeline(nq, prefs, preferredProvider, Date.now()).then(
            (nextState) => {
                if (nextState.kind === 'ready' || nextState.kind === 'instrumental') {
                    this.emitUpgrade(nq.trackKey, nextState);
                }
                return nextState;
            },
        );

        this.inFlight.set(flightKey, job);
        job.finally(() => this.inFlight.delete(flightKey)).catch(() => {});
    }
}

function isOrchestratorConfig(arg: unknown): arg is LyricsOrchestratorConfig {
    if (!arg || typeof arg !== 'object') return false;
    return (
        !(arg instanceof ProviderRegistry) &&
        typeof (arg as ProviderRegistry).planForQuery !== 'function'
    );
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<boolean> {
    if (ms <= 0) return Promise.resolve(!signal.aborted);
    if (signal.aborted) return Promise.resolve(false);

    return new Promise((resolve) => {
        const timer = setTimeout(() => {
            signal.removeEventListener('abort', onAbort);
            resolve(true);
        }, ms);
        const onAbort = () => {
            clearTimeout(timer);
            resolve(false);
        };
        signal.addEventListener('abort', onAbort, { once: true });
    });
}
