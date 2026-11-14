/**
 * YouTube Music Lyrics Parser
 * Mirrors limusic's lyrics.rs parsing logic for:
 * - IOS_MUSIC client: timedLyricsData (line-synced lyrics with cueRange)
 * - WEB_REMIX client: musicDescriptionShelfRenderer (plain text lyrics)
 */

import type { LyricsLine } from '../../types/music.types';

interface DescriptionShelf {
    description?: {
        runs?: Array<{ text?: string }>;
    };
    // Snake_case variants from API
    description_runs?: Array<{ text?: string }>;
    footer?: {
        runs?: Array<{ text?: string }>;
    };
    footer_runs?: Array<{ text?: string }>;
}

/**
 * Checks if a browse response indicates a signed-out state.
 * Mirrors limusic's browse::is_signed_out.
 */
export function isYouTubeMusicSignedOut(root: unknown): boolean {
    if (!root || typeof root !== 'object') return false;
    const obj = root as Record<string, unknown>;
    // Check for sign-in prompt or empty response
    return Boolean(obj['alertWithButtonRenderer'] || obj['signInEndpoint']);
}

/**
 * Parses plain lyrics from WEB_REMIX client response.
 * Returns plain text lyrics with optional attribution footer.
 * Mirrors limusic's parse_lyrics_plain function.
 */
export function parseYouTubeMusicPlainLyrics(
    root: unknown,
): null | { footer?: string; text: string } {
    const shelves = findAll(root, 'musicDescriptionShelfRenderer') as DescriptionShelf[];
    if (shelves.length === 0) return null;

    const shelf = shelves[0];
    // Handle both camelCase (description.runs) and snake_case (description_runs)
    const descriptionRuns = shelf?.description?.runs ?? shelf?.description_runs;
    const text = runsText(descriptionRuns);
    if (!text || !text.trim()) return null;

    // Handle both camelCase (footer.runs) and snake_case (footer_runs)
    const footerRuns = shelf?.footer?.runs ?? shelf?.footer_runs;
    const footer = runsText(footerRuns) || undefined;

    return {
        footer,
        text: text.trim(),
    };
}

/**
 * Parses timed lyrics from IOS_MUSIC client response.
 * Returns line-synced lyrics with timestamps in milliseconds.
 * Mirrors limusic's parse_lyrics_timed function.
 */
export function parseYouTubeMusicTimedLyrics(root: unknown): LyricsLine[] {
    const results: LyricsLine[] = [];

    for (const data of findAll(root, 'timedLyricsData')) {
        const entries = data as any[];
        if (!Array.isArray(entries)) continue;

        const lines: LyricsLine[] = [];

        for (const entry of entries) {
            // Credit/footer entries carry no cueRange — skip them
            // Handle both camelCase (lyricLine) and snake_case (lyric_line)
            const text = entry?.lyricLine ?? entry?.lyric_line;
            if (typeof text !== 'string' || !text.trim()) continue;

            // Handle both camelCase (cueRange.startTimeMilliseconds) and snake_case (cue_range.start_time_milliseconds)
            const cueRange = entry?.cueRange ?? entry?.cue_range;
            const startMsStr = cueRange?.startTimeMilliseconds ?? cueRange?.start_time_milliseconds;
            if (!startMsStr) continue;

            const timeMs = parseInt(startMsStr, 10);
            if (isNaN(timeMs)) continue;

            const minutes = Math.floor(timeMs / 60000);
            const seconds = Math.floor((timeMs % 60000) / 1000);
            const centiseconds = Math.floor((timeMs % 1000) / 10);
            const timestamp = `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}]`;

            lines.push({
                text: text.trim(),
                timeMs,
                timestamp,
            });
        }

        if (lines.length > 0) {
            // First populated block is the lyrics; don't merge duplicates
            results.push(...lines);
            break;
        }
    }

    return results;
}

/**
 * Recursively finds all occurrences of a key in a nested object/array.
 * Mirrors limusic's find_all function.
 */
function findAll(obj: unknown, key: string): unknown[] {
    const results: unknown[] = [];
    if (!obj || typeof obj !== 'object') return results;

    if (Array.isArray(obj)) {
        for (const item of obj) {
            results.push(...findAll(item, key));
        }
        return results;
    }

    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
        if (k === key) {
            results.push(v);
        }
        results.push(...findAll(v, key));
    }
    return results;
}

/**
 * Extracts text from runs array (e.g., description.runs or footer.runs).
 * Mirrors limusic's runs_text function.
 */
function runsText(runs: unknown): null | string {
    if (!runs || !Array.isArray(runs)) return null;
    return runs
        .map((r: any) => r?.text ?? '')
        .filter(Boolean)
        .join('');
}
