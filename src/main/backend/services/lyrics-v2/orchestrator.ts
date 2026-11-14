/**
 * Lyrics Orchestrator
 *
 * - all enabled providers start at once
 * - 5s timeout per provider (timer cleared on settle, request aborted on timeout)
 * - word-synced result wins immediately
 * - after the first line-synced result, wait at most GRACE_PERIOD_MS for word-synced
 * - plain text only wins when nothing synced exists
 * - the fetch owns its AbortController; callers only attach to the shared promise
 */

import type { LyricsProvider, LyricsResult, TrackQuery } from './types';
import { hasSyncedLyrics, parseAnyLrc } from './parsers/lrc.parser';
import { ProviderRegistry } from './registry';

const LYRICS_DEBUG = process.env.LYRICS_DEBUG === '1';

function logDebug(message: string, data?: Record<string, unknown>) {
    if (LYRICS_DEBUG) {
        console.log(`[LYRICS-TIMING] ${message}`, data ? JSON.stringify(data) : '');
    }
}

type Tier = 'line' | 'plain' | 'word';

interface CacheEntry {
    result: LyricsResult;
    timestamp: number;
}

interface InFlightRequest {
    abortController: AbortController;
    callers: Set<string>;
    promise: Promise<LyricsResult>;
}

const MAX_CACHE_SIZE = 20;
const PROVIDER_TIMEOUT_MS = 5000;
const GRACE_PERIOD_MS = 1000;

function classify(lyrics: string): Tier {
    const parsed = parseAnyLrc(lyrics);
    if (parsed.isEnhanced) return 'word';
    return hasSyncedLyrics(parsed.lines) ? 'line' : 'plain';
}

function buildResult(name: string, lyrics: string, tier: Tier): LyricsResult {
    if (tier === 'plain') {
        return {
            lyrics,
            plainLyrics: lyrics,
            provider: name,
            synced: false,
            syncedLyrics: null,
            wordSynced: false,
        } as LyricsResult;
    }
    return {
        lyrics,
        plainLyrics: null,
        provider: name,
        synced: true,
        syncedLyrics: parseAnyLrc(lyrics).lines,
        wordSynced: tier === 'word',
    } as LyricsResult;
}

function emptyResult(): LyricsResult {
    return {
        lyrics: '',
        plainLyrics: '',
        provider: 'none',
        synced: false,
        syncedLyrics: null,
        wordSynced: false,
    } as LyricsResult;
}

export class LyricsOrchestrator {
    private inFlightRequests: Map<string, InFlightRequest> = new Map();
    private lruCache: Map<string, CacheEntry> = new Map();
    private registry: ProviderRegistry;

    constructor(registry: ProviderRegistry) {
        this.registry = registry;
    }

    async getLyrics(query: TrackQuery, callId: string = 'default'): Promise<LyricsResult> {
        const cacheKey = this.cacheKey(query);
        const start = Date.now();

        const cached = this.lruCache.get(cacheKey);
        if (cached) {
            logDebug('Cache hit', { provider: cached.result.provider, query: query.title });
            return cached.result;
        }

        const existing = this.inFlightRequests.get(cacheKey);
        if (existing) {
            existing.callers.add(callId);
            logDebug('Attaching to in-flight request', {
                callers: existing.callers.size,
                query: query.title,
            });
            return existing.promise;
        }

        // Owned by the fetch itself. A caller leaving never aborts it.
        const abortController = new AbortController();

        const requestPromise = this.fetchFirstSynced(query, abortController)
            .then((result) => {
                // Don't cache "not found" in memory, so a retry can succeed later.
                if (result.provider !== 'none') {
                    if (this.lruCache.size >= MAX_CACHE_SIZE) {
                        const firstKey = this.lruCache.keys().next().value;
                        if (firstKey) this.lruCache.delete(firstKey);
                    }
                    this.lruCache.set(cacheKey, { result, timestamp: Date.now() });
                }

                logDebug('Fetch complete', {
                    latency: Date.now() - start,
                    provider: result.provider,
                    query: query.title,
                    tier: result.wordSynced ? 'word' : result.synced ? 'line' : 'plain',
                });
                return result;
            })
            .finally(() => {
                this.inFlightRequests.delete(cacheKey);
            });

        this.inFlightRequests.set(cacheKey, {
            abortController,
            callers: new Set([callId]),
            promise: requestPromise,
        });

        return requestPromise;
    }

    async getAllLyrics(query: TrackQuery): Promise<LyricsResult[]> {
        const providers = this.registry.getOrderedProvidersFromSettings();
        const controller = new AbortController();

        const results = await Promise.all(
            providers.map(async ([name, provider]) => {
                if (!provider.isEnabled()) return null;
                const lyrics = await this.runProvider(provider, query, controller.signal);
                if (!lyrics) return null;
                const tier = classify(lyrics);
                return { ...buildResult(name, lyrics, tier), rawLrc: lyrics } as LyricsResult;
            }),
        );

        return results.filter((r): r is LyricsResult => r !== null);
    }

    clearCache() {
        this.lruCache.clear();
    }

    getCacheSize(): number {
        return this.lruCache.size;
    }

    private cacheKey(query: TrackQuery): string {
        return `${query.title}:${query.artist}:${query.album || ''}:${query.durationSec}:${query.videoId || ''}`;
    }

    private fetchFirstSynced(
        query: TrackQuery,
        abortController: AbortController,
    ): Promise<LyricsResult> {
        const providers = this.registry.getOrderedProvidersFromSettings();

        logDebug('Starting concurrent fetch', { providers: providers.length, query: query.title });

        return new Promise<LyricsResult>((resolve) => {
            let finished = false;
            let settledCount = 0;
            let bestLine: null | { lyrics: string; name: string } = null;
            let firstPlain: null | { lyrics: string; name: string } = null;
            let graceTimer: ReturnType<typeof setTimeout> | undefined;

            const best = (): LyricsResult => {
                if (bestLine) return buildResult(bestLine.name, bestLine.lyrics, 'line');
                if (firstPlain) return buildResult(firstPlain.name, firstPlain.lyrics, 'plain');
                return emptyResult();
            };

            const finish = (result: LyricsResult) => {
                if (finished) return;
                finished = true;
                if (graceTimer) clearTimeout(graceTimer);
                abortController.abort(); // stop the losers
                resolve(result);
            };

            const onSettled = (name: string, lyrics: null | string, latency: number) => {
                if (finished) return;
                settledCount++;

                if (lyrics) {
                    const tier = classify(lyrics);
                    logDebug('Provider settled', { latency, provider: name, tier });

                    if (tier === 'word') {
                        finish(buildResult(name, lyrics, 'word'));
                        return;
                    }
                    if (tier === 'line' && !bestLine) {
                        bestLine = { lyrics, name };
                        // real timer: wait at most GRACE_PERIOD_MS for a word-synced result
                        graceTimer = setTimeout(() => finish(best()), GRACE_PERIOD_MS);
                    }
                    if (tier === 'plain' && !firstPlain) {
                        firstPlain = { lyrics, name };
                    }
                } else {
                    logDebug('Provider failed', { latency, provider: name });
                }

                if (settledCount >= providers.length) finish(best());
            };

            if (providers.length === 0) {
                finish(emptyResult());
                return;
            }

            for (const [name, provider] of providers) {
                if (!provider.isEnabled()) {
                    onSettled(name, null, 0);
                    continue;
                }
                logDebug('Provider starting', { provider: name });
                const started = Date.now();
                void this.runProvider(provider, query, abortController.signal).then((lyrics) =>
                    onSettled(name, lyrics, Date.now() - started),
                );
            }
        });
    }

    /** Runs one provider with its own timeout. Never throws. Returns lyrics or null. */
    private async runProvider(
        provider: LyricsProvider,
        query: TrackQuery,
        parent: AbortSignal,
    ): Promise<null | string> {
        if (parent.aborted) return null;

        const ctrl = new AbortController();
        const onParentAbort = () => ctrl.abort();
        parent.addEventListener('abort', onParentAbort, { once: true });

        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
            const timeout = new Promise<null>((resolve) => {
                timer = setTimeout(() => {
                    ctrl.abort(); // cancel the provider's own request
                    resolve(null);
                }, PROVIDER_TIMEOUT_MS);
            });
            const lyrics = await Promise.race([provider.getLyrics(query, ctrl.signal), timeout]);
            return lyrics && lyrics.trim() ? lyrics : null;
        } catch (e) {
            logDebug('Provider failed', { error: String(e), provider: provider.name });
            return null;
        } finally {
            if (timer) clearTimeout(timer);
            parent.removeEventListener('abort', onParentAbort);
        }
    }
}
