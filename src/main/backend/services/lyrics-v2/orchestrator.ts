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

function logDebug(message: string, data?: Record<string, unknown>) {
  if (LYRICS_DEBUG) {
    console.log(`[LYRICS-TIMING] ${message}`, data ? JSON.stringify(data) : '');
  }
}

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

export class LyricsOrchestrator {
  private inFlightRequests: Map<string, InFlightRequest> = new Map();
  private lruCache: Map<string, CacheEntry> = new Map();
  private registry: ProviderRegistry;

  constructor(registry: ProviderRegistry) {
    this.registry = registry;
  }

  async getLyrics(
    query: TrackQuery,
    callId: string = 'default'
  ): Promise<LyricsResult> {
    const cacheKey = this.cacheKey(query);
    const start = Date.now();

    const cached = this.lruCache.get(cacheKey);
    if (cached) {
      logDebug('Cache hit', { query: query.title, provider: cached.result.provider });
      return cached.result;
    }

    const existing = this.inFlightRequests.get(cacheKey);
    if (existing) {
      existing.callers.add(callId);
      logDebug('Attaching to in-flight request', { query: query.title, callers: existing.callers.size });
      return existing.promise;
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
          query: query.title,
          provider: result.provider,
          tier: result.wordSynced ? 'word' : (result.synced ? 'line' : 'plain'),
          latency: Date.now() - start,
        });

        return result;
      })
      .finally(() => {
        this.inFlightRequests.delete(cacheKey);
      });

    this.inFlightRequests.set(cacheKey, {
      promise: requestPromise,
      abortController,
      callers: new Set([callId]),
    });

    return requestPromise;
  }

  async getAllLyrics(
    query: TrackQuery
  ): Promise<LyricsResult[]> {
    const enabledProviders = this.registry.getOrderedProvidersFromSettings();

    const controller = new AbortController();

    const promises = enabledProviders.map(async ([name, provider]) => {
      if (!provider.isEnabled()) return null;

      try {
        const start = Date.now();
        const lyrics = await Promise.race([
          provider.getLyrics(query, controller.signal),
          new Promise<string | null>((resolve) => setTimeout(() => resolve(null), PROVIDER_TIMEOUT_MS)),
        ]);

        if (controller.signal.aborted) return null;

        if (!lyrics || !lyrics.trim()) return null;

        const parsed = parseAnyLrc(lyrics);
        const isSynced = parsed.isEnhanced || hasSyncedLyrics(parsed.lines);

        const tier = isSynced
          ? (parsed.isEnhanced ? 'word' : 'line')
          : 'plain';

        return {
          lyrics: parsed.lines.map((l) => l.text).join('\n'),
          provider: name,
          synced: isSynced,
          syncedLyrics: parsed.lines,
          wordSynced: parsed.isEnhanced,
          plainLyrics: tier === 'plain' ? lyrics : null,
          rawLrc: lyrics,
        };
      } catch (e) {
        logDebug('Provider failed', { provider: name, error: String(e) });
        return null;
      }
    });

    const results = await Promise.allSettled(promises);
    return results
      .filter((r): r is PromiseFulfilledResult<LyricsResult> => r.status === 'fulfilled' && r.value !== null)
      .map((r) => r.value);
  }

  private async fetchFirstSynced(
    query: TrackQuery,
    abortController: AbortController
  ): Promise<LyricsResult> {
    // Use settings-based provider order
    const enabledProviders = this.registry.getOrderedProvidersFromSettings();

    const outcomes = new Map<string, ProviderOutcome>();
    const results = new Map<string, string>();
    const channel = new Set<string>();

    logDebug('Starting concurrent fetch', {
      query: query.title,
      providers: enabledProviders.length,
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
          new Promise<string | null>((resolve) => setTimeout(() => resolve(null), PROVIDER_TIMEOUT_MS)),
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

        const tier = isSynced
          ? (parsed.isEnhanced ? 'word' : 'line')
          : 'plain';

        outcomes.set(name, tier === 'word' ? ProviderOutcome.SYNCED
                          : tier === 'line'
                            ? ProviderOutcome.LINE_SYNCED
                            : ProviderOutcome.UNSYNCED); // plain text (no timestamps)
        results.set(name, lyrics);

        channel.add(name);

        logDebug('Provider settled', {
          provider: name,
          tier,
          latency,
          synced: isSynced,
        });
      } catch (e) {
        outcomes.set(name, ProviderOutcome.FAILED);
        channel.add(name);
        logDebug('Provider failed', { provider: name, error: String(e) });
      }
    });

    let bestLineSynced: { lyrics: string; name: string; timeMs: number } | null = null;
    let firstPlain: { lyrics: string; name: string; timeMs: number } | null = null;
    let lineSyncedTime: number | null = null;
    const startTime = Date.now();

    while (channel.size < enabledProviders.length) {
      await new Promise((resolve) => setTimeout(resolve, 50));

      const currentNow = Date.now();

      if (lineSyncedTime !== null && currentNow - lineSyncedTime > GRACE_PERIOD_MS) {
        if (bestLineSynced) {
          abortController.abort();
          return {
            lyrics: bestLineSynced.lyrics,
            provider: bestLineSynced.name,
            synced: true,
            syncedLyrics: parseAnyLrc(bestLineSynced.lyrics).lines,
            wordSynced: false,
            plainLyrics: null,
          };
        }
        if (firstPlain) {
          abortController.abort();
          return {
            lyrics: firstPlain.lyrics,
            provider: firstPlain.name,
            synced: false,
            syncedLyrics: null,
            wordSynced: false,
            plainLyrics: firstPlain.lyrics,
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
              provider: name,
              synced: true,
              syncedLyrics: parseAnyLrc(lyrics).lines,
              wordSynced: true,
              plainLyrics: null,
            };
          }
        }
      }

      for (const [name, outcome] of Array.from(outcomes.entries())) {
        if (outcome === ProviderOutcome.LINE_SYNCED) {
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
        provider: bestLineSynced.name,
        synced: true,
        syncedLyrics: parseAnyLrc(lyrics).lines,
        wordSynced: false,
        plainLyrics: null,
      };
    }

    if (firstPlain) {
      const lyrics = firstPlain.lyrics;
      return {
        lyrics,
        provider: firstPlain.name,
        synced: false,
        syncedLyrics: null,
        wordSynced: false,
        plainLyrics: lyrics,
      };
    }

    return {
      lyrics: '',
      provider: 'none',
      synced: false,
      syncedLyrics: null,
      wordSynced: false,
      plainLyrics: '',
    };
  }

  private cacheKey(query: TrackQuery): string {
    return `${query.title}:${query.artist}:${query.album || ''}:${query.durationSec}:${query.videoId || ''}`;
  }

  clearCache() {
    this.lruCache.clear();
  }

  getCacheSize(): number {
    return this.lruCache.size;
  }
}