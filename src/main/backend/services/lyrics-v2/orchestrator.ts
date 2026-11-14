/**
 * Lyrics Orchestrator
 *
 * Fetches lyrics from multiple providers concurrently with:
 * - 5s timeout per provider
 * - Immediate abort when word-synced result found
 * - 1s grace period after first line-synced for word-synced
 * - Shared AbortController so one caller canceling doesn't kill others
 */

import type { LyricsEntry, LyricsResult, ProviderChoice, TrackQuery } from './types';
import { ProviderOutcome } from './types';
import { ProviderRegistry } from './registry';
import { hasSyncedLyrics } from './parsers/lrc.parser';
import { parseAnyLrc } from './parsers/lrc.parser';

const MAX_CACHE_SIZE = 20;
const PROVIDER_TIMEOUT_MS = 5000;
const GRACE_PERIOD_MS = 1000;

const LYRICS_DEBUG = process.env.LYRICS_DEBUG === '1';

function logDebug(message: string, data?: Record<string, unknown>) {
  if (LYRICS_DEBUG) {
    console.log(`[LYRICS-TIMING] ${message}`, data ? JSON.stringify(data) : '');
  }
}

/**
 * In-flight request tracking for dedup
 */
interface InFlightRequest {
  promise: Promise<LyricsResult>;
  abortController: AbortController;
  callers: Set<string>;
}

/**
 * Cache entry
 */
interface CacheEntry {
  result: LyricsResult;
  timestamp: number;
}

/**
 * Lyrics Orchestrator - fetches lyrics concurrently
 */
export class LyricsOrchestrator {
  private registry: ProviderRegistry;
  private inFlightRequests: Map<string, InFlightRequest> = new Map();
  private lruCache: Map<string, CacheEntry> = new Map();

  constructor(registry: ProviderRegistry) {
    this.registry = registry;
  }

  /**
   * Get lyrics for a track, using cached results or concurrent provider fetch
   */
  async getLyrics(
    query: TrackQuery,
    callId: string = 'default'
  ): Promise<LyricsResult> {
    const cacheKey = this.cacheKey(query);
    const start = Date.now();

    // Check LRU cache
    const cached = this.lruCache.get(cacheKey);
    if (cached) {
      logDebug('Cache hit', { query: query.title, provider: cached.result.provider });
      return cached.result;
    }

    // Check in-flight and attach caller
    const existing = this.inFlightRequests.get(cacheKey);
    if (existing) {
      existing.callers.add(callId);
      logDebug('Attaching to in-flight request', { query: query.title, callers: existing.callers.size });
    }

    let abortController = new AbortController();

    const requestPromise = this.fetchFirstSynced(query, abortController)
      .then(result => {
        // Add to cache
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

  /**
   * Get lyrics from all enabled providers concurrently
   * Returns results as they arrive
   */
  async getAllLyrics(
    query: TrackQuery,
    callback: (result: LyricsResult, providerName: string) => void
  ): Promise<void> {
    const savedOrder = ''; // Should be loaded from settings
    const enabledProviders = this.registry.getOrderedProviders(savedOrder);

    const controller = new AbortController();

    const promises = enabledProviders.map(async ([name, provider]) => {
      if (!provider.isEnabled()) return;

      try {
        const start = Date.now();
        const lyrics = await Promise.race([
          provider.getLyrics(query, controller.signal),
          new Promise<string | null>(resolve => setTimeout(() => resolve(null), PROVIDER_TIMEOUT_MS)),
        ]);

        if (controller.signal.aborted) return;

        if (lyrics) {
          const parsed = parseAnyLrc(lyrics);
          const result: LyricsResult = {
            provider: name,
            lyrics: parsed.lines.map(l => l.text).join('\n'),
            synced: parsed.isEnhanced || hasSyncedLyrics(parsed.lines),
            syncedLyrics: parsed.lines,
            wordSynced: parsed.isEnhanced,
          };
          callback(result, name);
        }
      } catch (e) {
        logDebug('Provider failed', { provider: name, error: String(e) });
      }
    });

    await Promise.allSettled(promises);
  }

  /**
   * Fetch first synced lyrics using concurrent launch
   */
  private async fetchFirstSynced(
    query: TrackQuery,
    abortController: AbortController
  ): Promise<LyricsResult> {
    const savedOrder = ''; // Should be loaded from settings
    const enabledProviders = this.registry.getOrderedProviders(savedOrder);

    const outcomes = new Map<string, ProviderOutcome>();
    const results = new Map<string, string>();
    const channel = new Set<string>(); // Track settled providers

    logDebug('Starting concurrent fetch', {
      query: query.title,
      providers: enabledProviders.length,
    });

    // Launch all providers concurrently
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
          new Promise<string | null>(resolve => setTimeout(() => resolve(null), PROVIDER_TIMEOUT_MS)),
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
                          : tier === 'line' ? ProviderOutcome.UNSYNCED
                          : ProviderOutcome.UNSYNCED);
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

    // Wait for providers to settle and check for winner
    let bestLineSynced: { name: string; lyrics: string; timeMs: number } | null = null;
    let firstPlain: { name: string; lyrics: string; timeMs: number } | null = null;
    let lineSyncedTime: number | null = null;
    const startTime = Date.now();

    while (channel.size < enabledProviders.length) {
      await new Promise(resolve => setTimeout(resolve, 50));

      // Check for winner
      const currentNow = Date.now();

      // Grace period logic
      if (lineSyncedTime !== null && currentNow - lineSyncedTime > GRACE_PERIOD_MS) {
        // Grace period expired, return best line-synced if any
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

      // Check for word-synced (immediate return)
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

      // Track best line-synced
      for (const [name, outcome] of Array.from(outcomes.entries())) {
        if (outcome === ProviderOutcome.UNSYNCED) {
          const lyrics = results.get(name);
          if (lyrics && !bestLineSynced) {
            bestLineSynced = { name, lyrics, timeMs: Date.now() };
            lineSyncedTime = Date.now();
          }
        }
        if (outcome !== ProviderOutcome.FAILED) {
          const lyrics = results.get(name);
          if (lyrics && !firstPlain) {
            firstPlain = { name, lyrics, timeMs: Date.now() };
          }
        }
      }
    }

    // All providers done, return best available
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

  /**
   * Clear the LRU cache
   */
  clearCache() {
    this.lruCache.clear();
  }

  /**
   * Get cache size
   */
  getCacheSize(): number {
    return this.lruCache.size;
  }
}