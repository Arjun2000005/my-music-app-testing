/**
 * Lyrics v2 - New Architecture Entry Point
 */

export * from './orchestrator';
export {
    findCurrentLineIndex,
    formatTimeMs,
    hasSyncedLyrics,
    isEnhancedLrc,
    linesToLrc,
    lrcMux,
    parseAnyLrc,
    parseEnhancedLrc,
    parseStandardLrc,
} from './parsers/lrc.parser';
export {
    clockToMs,
    parseTtml,
    parseTtml as parseTTML,
    formatTimeMs as ttmlFormatTimeMs,
    ttmlToLrc,
} from './parsers/ttml.parser';

export * from './registry';
export { ProviderOutcome } from './types';

export * from './types';

export * from './providers';