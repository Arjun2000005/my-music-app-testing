import type { EngineMetricsSnapshot, ProviderHealthState, ProviderMetricsSnapshot } from './types';

export const CIRCUIT_FAILURE_THRESHOLD = 3;
export const CIRCUIT_OPEN_MS = 60_000;
export const PERMANENT_CIRCUIT_OPEN_MS = 10 * 60_000;
const MAX_LATENCY_SAMPLES = 200;

export interface HealthPersistence {
    loadAllHealth(): Array<{
        consecutive_failures: number;
        open_until: number;
        provider: string;
    }>;
    upsertHealth(provider: string, consecutiveFailures: number, openUntil: number): void;
}

interface ProviderRuntimeMetrics {
    attempts: number;
    consecutiveFailures: number;
    errors: number;
    found: number;
    halfOpenProbeActive: boolean;
    latenciesMs: number[];
    notFound: number;
    openUntil: number;
    rateLimitedUntil: number;
    wins: number;
}

export class ProviderHealthTracker {
    private cacheHitsL1 = 0;
    private cacheHitsL2 = 0;
    private cacheMisses = 0;
    private firstLyricsLatenciesMs: number[] = [];
    private persistence?: HealthPersistence;
    private requests = 0;
    private states = new Map<string, ProviderRuntimeMetrics>();

    constructor(persistence?: HealthPersistence) {
        this.persistence = persistence;
        if (persistence) {
            try {
                for (const row of persistence.loadAllHealth()) {
                    this.states.set(row.provider, {
                        attempts: 0,
                        consecutiveFailures: row.consecutive_failures,
                        errors: 0,
                        found: 0,
                        halfOpenProbeActive: false,
                        latenciesMs: [],
                        notFound: 0,
                        openUntil: row.open_until,
                        rateLimitedUntil: 0,
                        wins: 0,
                    });
                }
            } catch {
                // Ignore persistence errors on startup
            }
        }
    }

    public canAttempt(provider: string, now: number = Date.now()): boolean {
        const s = this.states.get(provider);
        if (!s) return true;
        if (s.rateLimitedUntil > now) return false;
        if (s.openUntil > now) return false;
        if (s.openUntil > 0 && s.openUntil <= now) {
            // Half-open state: allow exactly 1 concurrent probe
            if (s.halfOpenProbeActive) return false;
            return true;
        }
        return true;
    }

    public getHealthState(provider: string, now: number = Date.now()): ProviderHealthState {
        const s = this.states.get(provider);
        if (!s) {
            return {
                circuitState: 'closed',
                consecutiveFailures: 0,
                openUntil: 0,
                provider,
                rateLimitedUntil: 0,
            };
        }
        let circuitState: 'closed' | 'half-open' | 'open' = 'closed';
        if (s.openUntil > now) {
            circuitState = 'open';
        } else if (s.openUntil > 0 && s.openUntil <= now) {
            circuitState = 'half-open';
        }
        return {
            circuitState,
            consecutiveFailures: s.consecutiveFailures,
            openUntil: s.openUntil,
            provider,
            rateLimitedUntil: s.rateLimitedUntil,
        };
    }

    public getMetrics(now: number = Date.now()): EngineMetricsSnapshot {
        const providers: ProviderMetricsSnapshot[] = [];
        for (const [provider, s] of this.states.entries()) {
            const h = this.getHealthState(provider, now);
            const attempts = s.attempts;
            providers.push({
                attempts,
                circuitState: h.circuitState,
                consecutiveFailures: s.consecutiveFailures,
                errorRate: attempts ? s.errors / attempts : 0,
                errors: s.errors,
                found: s.found,
                foundRate: attempts ? s.found / attempts : 0,
                notFound: s.notFound,
                openUntil: s.openUntil,
                p50Ms: percentile(s.latenciesMs, 50),
                p95Ms: percentile(s.latenciesMs, 95),
                provider,
                rateLimitedUntil: s.rateLimitedUntil,
                winRate: attempts ? s.wins / attempts : 0,
                wins: s.wins,
            });
        }

        const totalLookups = this.cacheHitsL1 + this.cacheHitsL2 + this.cacheMisses;
        const avgFirst = this.firstLyricsLatenciesMs.length
            ? Math.round(
                  this.firstLyricsLatenciesMs.reduce((a, b) => a + b, 0) /
                      this.firstLyricsLatenciesMs.length,
              )
            : 0;

        return {
            averageFirstLyricsMs: avgFirst,
            cacheHitRate: totalLookups ? (this.cacheHitsL1 + this.cacheHitsL2) / totalLookups : 0,
            cacheHitsL1: this.cacheHitsL1,
            cacheHitsL2: this.cacheHitsL2,
            cacheMisses: this.cacheMisses,
            firstLyricsP50Ms: percentile(this.firstLyricsLatenciesMs, 50),
            firstLyricsP95Ms: percentile(this.firstLyricsLatenciesMs, 95),
            providers,
            requests: this.requests,
        };
    }

    public getSuccessRate(provider: string): number {
        const s = this.states.get(provider);
        if (!s || s.attempts === 0) return 0.7;
        return (s.found + s.notFound) / s.attempts;
    }

    public markAttemptStarted(provider: string, now: number = Date.now()): void {
        const s = this.ensure(provider);
        if (s.openUntil > 0 && s.openUntil <= now) {
            s.halfOpenProbeActive = true;
        }
    }

    public recordCacheHit(level: 'L1' | 'L2'): void {
        if (level === 'L1') this.cacheHitsL1++;
        else this.cacheHitsL2++;
    }

    public recordCacheMiss(): void {
        this.cacheMisses++;
    }

    public recordFirstLyricsLatency(ms: number): void {
        pushSample(this.firstLyricsLatenciesMs, ms);
    }

    public recordOutcome(
        provider: string,
        outcome: 'error' | 'found' | 'not_found',
        latencyMs: number,
        opts: { now?: number; retryable?: boolean; retryAfterMs?: number } = {},
    ): void {
        const now = opts.now ?? Date.now();
        const s = this.ensure(provider);
        s.attempts++;
        s.halfOpenProbeActive = false;
        pushSample(s.latenciesMs, latencyMs);

        if (outcome === 'found' || outcome === 'not_found') {
            if (outcome === 'found') s.found++;
            else s.notFound++;

            const changed = s.consecutiveFailures !== 0 || s.openUntil !== 0;
            s.consecutiveFailures = 0;
            s.openUntil = 0;
            if (changed) {
                this.persistence?.upsertHealth(provider, 0, 0);
            }
            return;
        }

        s.errors++;
        if (opts.retryAfterMs && opts.retryAfterMs > 0) {
            s.rateLimitedUntil = Math.max(s.rateLimitedUntil, now + opts.retryAfterMs);
        }

        s.consecutiveFailures++;
        if (opts.retryable === false) {
            // Permanent errors (HTTP 401/403, Cloudflare challenges) trip circuit immediately
            s.consecutiveFailures = Math.max(s.consecutiveFailures, CIRCUIT_FAILURE_THRESHOLD);
            s.openUntil = Math.max(s.openUntil, now + PERMANENT_CIRCUIT_OPEN_MS);
        } else if (s.consecutiveFailures >= CIRCUIT_FAILURE_THRESHOLD) {
            s.openUntil = now + CIRCUIT_OPEN_MS;
        }
        this.persistence?.upsertHealth(provider, s.consecutiveFailures, s.openUntil);
    }

    public recordRequest(): void {
        this.requests++;
    }

    public recordWin(provider: string): void {
        const s = this.ensure(provider);
        s.wins++;
    }

    public releaseProbe(provider: string): void {
        const s = this.states.get(provider);
        if (s) {
            s.halfOpenProbeActive = false;
        }
    }

    public resetProvider(provider: string): void {
        const s = this.states.get(provider);
        if (s) {
            s.consecutiveFailures = 0;
            s.openUntil = 0;
            s.rateLimitedUntil = 0;
            s.halfOpenProbeActive = false;
        }
        this.persistence?.upsertHealth(provider, 0, 0);
    }

    public setPersistence(persistence?: HealthPersistence): void {
        this.persistence = persistence;
    }

    private ensure(provider: string): ProviderRuntimeMetrics {
        let s = this.states.get(provider);
        if (!s) {
            s = {
                attempts: 0,
                consecutiveFailures: 0,
                errors: 0,
                found: 0,
                halfOpenProbeActive: false,
                latenciesMs: [],
                notFound: 0,
                openUntil: 0,
                rateLimitedUntil: 0,
                wins: 0,
            };
            this.states.set(provider, s);
        }
        return s;
    }
}

function percentile(samples: number[], p: number): number {
    if (!samples.length) return 0;
    const sorted = [...samples].sort((a, b) => a - b);
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return Math.round(sorted[idx]);
}

function pushSample(list: number[], val: number): void {
    if (!Number.isFinite(val) || val < 0) return;
    list.push(val);
    if (list.length > MAX_LATENCY_SAMPLES) {
        list.shift();
    }
}
