/**
 * Lyrics v2 - New Architecture Entry Point
 */

export * from './orchestrator';
export {
    findCurrentLineIndex,
    hasSyncedLyrics,
    isEnhancedLrc,
    linesToLrc,
    parseAnyLrc,
    parseEnhancedLrc,
    parseStandardLrc,
} from './parsers/lrc.parser';
export {
    clockToMs,
    parseTtml,
    formatTimeMs as ttmlFormatTimeMs,
    ttmlToLrc,
} from './parsers/ttml.parser';

export * from './registry';

export * from './types';

// Provider implementations will be added in Phase 3
// export * from './providers/lrclib.provider';
// export * from './providers/betterlyrics.provider';
// etc.
