/**
 * Lyrics v2 - New Architecture Entry Point
 */

export * from './types';
export * from './registry';
export * from './orchestrator';
export * from './parsers/lrc.parser';
export * from './parsers/ttml.parser';

// Provider implementations will be added in Phase 3
// export * from './providers/lrclib.provider';
// export * from './providers/betterlyrics.provider';
// etc.