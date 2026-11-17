/**
 * Lyrics Orchestrator
 *
 * Matches Echo-Music's LyricsHelper behavior:
 * - all enabled providers start at once (concurrent)
 * - 5s timeout per provider (timer cleared on settle, request aborted on timeout)
 * - SYNCED result wins immediately (cancels remaining)
 * - UNSYNCED used as fallback if no SYNCED found
 * - the fetch owns its AbortController; callers only attach to the shared promise
 * - LRU cache for results (not "not found")
 * - Deduplication: concurrent requests for same query share the same fetch
 */

import type { LyricsProvider, LyricsResult, TrackQuery } from './types';
import { hasSyncedLyrics, parseAnyLrc } from './parsers/lrc.parser';
import { ProviderRegistry } from './registry';
import { ProviderOutcome } from './types';

const LYRICS_DEBUG = process.env.LYRICS_DEBUG === '1';

function logDebug(message: string, data?: Record<string, unknown>) {
    if (LYRICS_DEBUG) {
        console.log(`[LYRICS-TIMING] ${message}`, data ? JSON.stringify(data) : '');
    }
}

type Tier = 'synced' | 'unsynced';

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

function classify(lyrics: string): Tier {
    const parsed = parseAnyLrc(lyrics);
    return hasSyncedLyrics(parsed.lines) ? 'synced' : 'unsynced';
}

function buildResult(name: string, lyrics: string, tier: Tier): LyricsResult {
    const parsed = parseAnyLrc(lyrics);
    if (tier === 'unsynced') {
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
        syncedLyrics: parsed.lines,
        wordSynced: parsed.isEnhanced,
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
                    tier: result.wordSynced ? 'word' : result.synced ? 'synced' : 'unsynced',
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

    async getByProvider(query: TrackQuery): Promise<LyricsResult> {
        const { providerName } = query as any;
        const provider = this.registry.getProviderByName(providerName);
        if (!provider || !provider.isEnabled()) {
            return emptyResult();
        }

        const controller = new AbortController();
        const lyrics = await this.runProvider(provider, query, controller.signal);
        if (!lyrics) {
            return {
                lyrics: '',
                plainLyrics: '',
                provider: providerName,
                synced: false,
                wordSynced: false,
            };
        }

        const tier = classify(lyrics);
        return buildResult(providerName, lyrics, tier);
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
            const order: string[] = [];
            const outcomes = new Map<string, ProviderOutcome>();
            const lyricsByProvider = new Map<string, string>();

            const finish = (result: LyricsResult) => {
                if (finished) return;
                finished = true;
                abortController.abort(); // stop the losers
                resolve(result);
            };

            const onSettled = (name: string, lyrics: null | string, latency: number) => {
                if (finished) return;
                settledCount++;

                order.push(name);

                if (lyrics) {
                    const tier = classify(lyrics);
                    logDebug('Provider settled', { latency, provider: name, tier });

                    lyricsByProvider.set(name, lyrics);
                    outcomes.set(name, tier === 'synced' ? ProviderOutcome.SYNCED : ProviderOutcome.UNSYNCED);
                } else {
                    logDebug('Provider failed', { latency, provider: name });
                    outcomes.set(name, ProviderOutcome.FAILED);
                }

                // Echo-Music: check provider choice after each settlement
                // Select best available result: SYNCED > UNSYNCED > first resolved provider
                let selectedName: string | undefined;

                // First try to find a SYNCED result
                for (const name of order) {
                    const outcome = outcomes.get(name);
                    if (outcome === ProviderOutcome.SYNCED && lyricsByProvider.has(name)) {
                        selectedName = name;
                        break;
                    }
                }

                // If no SYNCED, try UNSYNCED
                if (!selectedName) {
                    for (const name of order) {
                        const outcome = outcomes.get(name);
                        if (outcome === ProviderOutcome.UNSYNCED && lyricsByProvider.has(name)) {
                            selectedName = name;
                            break;
                        }
                    }
                }

                // Still no match - use simple heuristics based on lyrics presence
                if (!selectedName) {
                    for (const name of order) {
                        const lyrics = lyricsByProvider.get(name);
                        if (lyrics && lyrics !== '') {
                            const parsed = parseAnyLrc(lyrics);
                            if (parsed.isEnhanced || parsed.lines.some((l) => l.timeMs > 0)) {
                                selectedName = name;
                                break;
                            }
                        }
                    }
                }

                // Still no match - use first resolved provider
                if (!selectedName) {
                    for (const name of order) {
                        if (lyricsByProvider.has(name)) {
                            selectedName = name;
                            break;
                        }
                    }
                }

                if (selectedName) {
                    const lyrics = lyricsByProvider.get(selectedName);
                    if (lyrics) {
                        finish(buildResult(selectedName, lyrics, classify(lyrics)));
                        return;
                    }
                } else {
                    finish(emptyResult());
                    return;
                }

                // If all settled and no winner yet, return best available
                if (settledCount >= providers.length) {
                    // Try to return unsynced if available
                    for (const name of order) {
                        const lyrics = lyricsByProvider.get(name);
                        const outcome = outcomes.get(name);
                        if (lyrics && outcome && (outcome === ProviderOutcome.UNSYNCED || outcome === ProviderOutcome.SYNCED)) {
                            finish(buildResult(name, lyrics, classify(lyrics)));
                            return;
                        }
                    }
                    finish(emptyResult());
                }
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