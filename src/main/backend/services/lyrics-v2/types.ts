/**
 * Lyrics v2 - Core Types
 *
 * Types for the new lyrics architecture, compatible with Echo-Music's patterns.
 */

export enum ProviderOutcome {
    FAILED = 'FAILED',
    SYNCED = 'SYNCED',           // word-synced (enhanced LRC with word timing)
    LINE_SYNCED = 'LINE_SYNCED', // line-synced (standard LRC with timestamps > 0)
    UNSYNCED = 'UNSYNCED',       // plain text (no timestamps or all timestamps = 0)
}

export interface LyricsEntry {
    agent?: null | string;
    isBackground?: boolean;
    romanized?: null | string;
    text: string;
    timeMs: number;
    translation?: null | string;
    words?: WordTimestamp[];
}

/**
 * LyricsProvider interface - matches Echo-Music's pattern
 * Each provider implements this to fetch lyrics from its source.
 */
export interface LyricsProvider {
    /**
     * Fetch lyrics for the given track query.
     * @param query - Track metadata to search
     * @param signal - Optional AbortSignal for cancellation
     * @returns Promise resolving to lyrics string, or null if not found
     */
    getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<null | string>;

    /**
     * Check if this provider is enabled in user settings
     */
    isEnabled(): boolean;

    readonly name: string;
}

/**
 * Result from a lyrics provider call
 */
export interface LyricsResult {
    attempts?: Record<string, string>;
    lyrics: string;
    plainLyrics?: null | string;
    provider: string;
    synced: boolean;
    syncedLyrics?: LyricsEntry[] | null;
    wordSynced?: boolean;
}

export interface ProviderChoice {
    name?: string;
    type: 'none' | 'pending' | 'selected';
}

export interface TrackQuery {
    album?: null | string;
    artist: string;
    durationSec: number;
    id?: string;
    isrc?: null | string;
    title: string;
    videoId?: null | string;
}

export interface WordTimestamp {
    end: number; // seconds (can be fractional)
    start: number; // seconds (can be fractional)
    text: string;
}
