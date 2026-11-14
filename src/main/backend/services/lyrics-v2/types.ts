/**
 * Lyrics v2 - Core Types
 *
 * Types for the new lyrics architecture, compatible with Echo-Music's patterns.
 */

export interface TrackQuery {
  id?: string;
  title: string;
  artist: string;
  album?: string | null;
  durationSec: number;
  videoId?: string | null;
}

export interface WordTimestamp {
  text: string;
  start: number; // seconds (can be fractional)
  end: number;   // seconds (can be fractional)
}

export interface LyricsEntry {
  timeMs: number;
  text: string;
  words?: WordTimestamp[];
  agent?: string | null;
  isBackground?: boolean;
  romanized?: string | null;
  translation?: string | null;
}

export enum ProviderOutcome {
  SYNCED = 'SYNCED',
  UNSYNCED = 'UNSYNCED',
  FAILED = 'FAILED',
}

export interface ProviderChoice {
  type: 'pending' | 'selected' | 'none';
  name?: string;
}

/**
 * LyricsProvider interface - matches Echo-Music's pattern
 * Each provider implements this to fetch lyrics from its source.
 */
export interface LyricsProvider {
  readonly name: string;

  /**
   * Check if this provider is enabled in user settings
   */
  isEnabled(): boolean;

  /**
   * Fetch lyrics for the given track query.
   * @param query - Track metadata to search
   * @param signal - Optional AbortSignal for cancellation
   * @returns Promise resolving to lyrics string, or null if not found
   */
  getLyrics(
    query: TrackQuery,
    signal?: AbortSignal
  ): Promise<string | null>;
}

/**
 * Result from a lyrics provider call
 */
export interface LyricsResult {
  provider: string;
  lyrics: string;
  synced: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: LyricsEntry[] | null;
  wordSynced?: boolean;
  attempts?: Record<string, string>;
}