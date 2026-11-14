/**
 * Lyrics Orchestrator
 *
 * Fetches lyrics from multiple providers concurrently with:
 * - 5s timeout per provider
 * - Immediate abort when word-synced result found
 * - 1s grace period after first line-synced for word-synced
 * - Shared AbortController so one caller canceling doesn't kill others
 */

import type { LyricsResult, TrackQuery } from './types';

import { hasSyncedLyrics, parseAnyLrc } from './parsers/lrc.parser';
import { ProviderRegistry } from './registry';
import { ProviderOutcome } from './types';

const LYRICS_DEBUG = process.env.LYRICS_DEBUG === '1';

interface CacheEntry {
    result: LyricsResult;
    timestamp: number;
}

interface InFlightRequest {
    abortController: AbortController;
    callers: Set<string>;
    promise: Promise<LyricsResult>;
}

function logDebug(message: string, data?: Record<string, unknown>) {
    if (LYRICS_DEBUG) {
        console.log(`[LYRICS-TIMING] ${message}`, data ? JSON.stringify(data) : '');
    }
}

const MAX_CACHE_SIZE = 20;
const PROVIDER_TIMEOUT_MS = 5000;
const GRACE_PERIOD_MS = 1000;

export class LyricsOrchestrator {
    private inFlightRequests: Map<string, InFlightRequest> = new Map();
    private lruCache: Map<string, CacheEntry> = new Map();
    private registry: ProviderRegistry;

    constructor(registry: ProviderRegistry) {
        this.registry = registry;
    }

    clearCache() {
        this.lruCache.clear();
    }

    async getAllLyrics(
        query: TrackQuery,
        callback: (result: LyricsResult, providerName: string) => void,
    ): Promise<void> {
        const savedOrder = '';
        const enabledProviders = this.registry.getOrderedProviders(savedOrder);

        const controller = new AbortController();

        const promises = enabledProviders.map(async ([name, provider]) => {
            if (!provider.isEnabled()) return;

            try {
                const start = Date.now();
                const lyrics = await Promise.race([
                    provider.getLyrics(query, controller.signal),
                    new Promise<null | string>((resolve) =>
                        setTimeout(() => resolve(null), PROVIDER_TIMEOUT_MS),
                    ),
                ]);

                if (controller.signal.aborted) return;

                if (lyrics) {
                    const parsed = parseAnyLrc(lyrics);
                    const result: LyricsResult = {
                        lyrics: parsed.lines.map((l) => l.text).join('\n'),
                        provider: name,
                        synced: parsed.isEnhanced || hasSyncedLyrics(parsed.lines),
                        syncedLyrics: parsed.lines,
                        wordSynced: parsed.isEnhanced,
                    };
                    callback(result, name);
                }
            } catch (e) {
                logDebug('Provider failed', { error: String(e), provider: name });
            }
        });

        await Promise.allSettled(promises);
    }

    getCacheSize(): number {
        return this.lruCache.size;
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
        }

        const abortController = new AbortController();

        const requestPromise = this.fetchFirstSynced(query, abortController)
            .then((result) => {
                if (this.lruCache.size >= MAX_CACHE_SIZE) {
                    const firstKey = this.lruCache.keys().next().value;
                    if (firstKey) this.lruCache.delete(firstKey);
                }
                this.lruCache.set(cacheKey, { result, timestamp: Date.now() });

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

    private cacheKey(query: TrackQuery): string {
        return `${query.title}:${query.artist}:${query.album || ''}:${query.durationSec}:${query.videoId || ''}`;
    }

    private async fetchFirstSynced(
        query: TrackQuery,
        abortController: AbortController,
    ): Promise<LyricsResult> {
        const savedOrder = '';
        const enabledProviders = this.registry.getOrderedProviders(savedOrder);

        const outcomes = new Map<string, ProviderOutcome>();
        const results = new Map<string, string>();
        const channel = new Set<string>();

        logDebug('Starting concurrent fetch', {
            providers: enabledProviders.length,
            query: query.title,
        });

        const providerPromises = enabledProviders.map(async ([name, provider]) => {
            if (!provider.isEnabled()) {
                outcomes.set(name, ProviderOutcome.FAILED);
                return;
            }

            try {
                logDebug('Provider starting', { provider: name });

                const start = Date.now();
                const lyrics = await Promise.race([
                    provider.getLyrics(query, abortController.signal),
                    new Promise<null | string>((resolve) =>
                        setTimeout(() => resolve(null), PROVIDER_TIMEOUT_MS),
                    ),
                ]);

                const latency = Date.now() - start;

                if (abortController.signal.aborted) {
                    outcomes.set(name, ProviderOutcome.FAILED);
                    return;
                }

                if (!lyrics || !lyrics.trim()) {
                    outcomes.set(name, ProviderOutcome.FAILED);
                    logDebug('Provider failed', { provider: name, reason: 'no lyrics' });
                    return;
                }

                const parsed = parseAnyLrc(lyrics);
                const isSynced = parsed.isEnhanced || hasSyncedLyrics(parsed.lines);

                const tier = isSynced ? (parsed.isEnhanced ? 'word' : 'line') : 'plain';

                outcomes.set(
                    name,
                    tier === 'word'
                        ? ProviderOutcome.SYNCED
                        : tier === 'line'
                          ? ProviderOutcome.UNSYNCED
                          : ProviderOutcome.FAILED, // plain text treated as "not synced"
                );
                results.set(name, lyrics);

                channel.add(name);

                logDebug('Provider settled', {
                    latency,
                    provider: name,
                    synced: isSynced,
                    tier,
                });
            } catch (e) {
                outcomes.set(name, ProviderOutcome.FAILED);
                channel.add(name);
                logDebug('Provider failed', { error: String(e), provider: name });
            }
        });

        let bestLineSynced: null | { lyrics: string; name: string; timeMs: number } = null;
        let firstPlain: null | { lyrics: string; name: string; timeMs: number } = null;
        let lineSyncedTime: null | number = null;
        const startTime = Date.now();

        while (channel.size < enabledProviders.length) {
            await new Promise((resolve) => setTimeout(resolve, 50));

            const currentNow = Date.now();

            if (lineSyncedTime !== null && currentNow - lineSyncedTime > GRACE_PERIOD_MS) {
                if (bestLineSynced) {
                    abortController.abort();
                    return {
                        lyrics: bestLineSynced.lyrics,
                        plainLyrics: null,
                        provider: bestLineSynced.name,
                        synced: true,
                        syncedLyrics: parseAnyLrc(bestLineSynced.lyrics).lines,
                        wordSynced: false,
                    };
                }
                if (firstPlain) {
                    abortController.abort();
                    return {
                        lyrics: firstPlain.lyrics,
                        plainLyrics: firstPlain.lyrics,
                        provider: firstPlain.name,
                        synced: false,
                        syncedLyrics: null,
                        wordSynced: false,
                    };
                }
            }

            for (const [name, outcome] of Array.from(outcomes.entries())) {
                if (outcome === ProviderOutcome.SYNCED) {
                    const lyrics = results.get(name);
                    if (lyrics) {
                        abortController.abort();
                        return {
                            lyrics,
                            plainLyrics: null,
                            provider: name,
                            synced: true,
                            syncedLyrics: parseAnyLrc(lyrics).lines,
                            wordSynced: true,
                        };
                    }
                }
            }

            for (const [name, outcome] of Array.from(outcomes.entries())) {
                if (outcome === ProviderOutcome.UNSYNCED) {
                    const lyrics = results.get(name);
                    if (lyrics && !bestLineSynced) {
                        bestLineSynced = { lyrics, name, timeMs: Date.now() };
                        lineSyncedTime = Date.now();
                    }
                }
                if (outcome !== ProviderOutcome.FAILED) {
                    const lyrics = results.get(name);
                    if (lyrics && !firstPlain) {
                        firstPlain = { lyrics, name, timeMs: Date.now() };
                    }
                }
            }
        }

        if (bestLineSynced) {
            const lyrics = bestLineSynced.lyrics;
            return {
                lyrics,
                plainLyrics: null,
                provider: bestLineSynced.name,
                synced: true,
                syncedLyrics: parseAnyLrc(lyrics).lines,
                wordSynced: false,
            };
        }

        if (firstPlain) {
            const lyrics = firstPlain.lyrics;
            return {
                lyrics,
                plainLyrics: lyrics,
                provider: firstPlain.name,
                synced: false,
                syncedLyrics: null,
                wordSynced: false,
            };
        }

        return {
            lyrics: '',
            plainLyrics: '',
            provider: 'none',
            synced: false,
            syncedLyrics: null,
            wordSynced: false,
        };
    }
}
