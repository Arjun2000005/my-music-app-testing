/**
 * Lyrics v2 - New Architecture Entry Point
 */

export * from './types';
export * from './registry';
export * from './orchestrator';

export {
  parseAnyLrc,
  parseStandardLrc,
  parseEnhancedLrc,
  isEnhancedLrc,
  hasSyncedLyrics,
  findCurrentLineIndex,
  formatTimeMs as lrcFormatTimeMs,
  linesToLrc,
} from './parsers/lrc.parser';

export {
  parseTtml,
  clockToMs,
  formatTimeMs as ttmlFormatTimeMs,
  ttmlToLrc,
} from './parsers/ttml.parser';

// Provider implementations will be added in Phase 3
// export * from './providers/lrclib.provider';
// export * from './providers/betterlyrics.provider';
// etc.