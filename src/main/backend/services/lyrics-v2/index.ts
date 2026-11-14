/**
 * Lyrics v2 - New Architecture Entry Point
 */

export * from './orchestrator';
export * from './registry';
export * from './types';

export {
  clockToMs,
  formatTimeMs as ttmlFormatTimeMs,
  parseTtml,
  ttmlToLrc,
} from './parsers/ttml.parser';

export {
  findCurrentLineIndex,
  hasSyncedLyrics,
  isEnhancedLrc,
  linesToLrc,
  lrcFormatTimeMs,
  parseAnyLrc,
  parseEnhancedLrc,
  parseStandardLrc,
} from './parsers/lrc.parser';

// Provider implementations will be added in Phase 3
// export * from './providers/lrclib.provider';
// export * from './providers/betterlyrics.provider';
// etc.