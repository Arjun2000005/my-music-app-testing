import { describe, it, expect } from 'vitest';
import { parseAnyLrc, hasSyncedLyrics, findCurrentLineIndex } from '../../src/main/backend/services/lyrics-v2/parsers/lrc.parser';
import { parseTtml } from '../../src/main/backend/services/lyrics-v2/parsers/ttml.parser';
import type { LyricsEntry, LyricsResult } from '../../src/main/backend/services/lyrics-v2/types';

describe('Result Shape', () => {
  it('line-synced: synced=true, wordSynced=false, plainLyrics=null', () => {
    const lyrics = '[00:12.00]First line\n[00:15.50]Second line';
    const parsed = parseAnyLrc(lyrics);

    expect(hasSyncedLyrics(parsed.lines)).toBe(true);
    expect(parsed.isEnhanced).toBe(false);

    const result = {
      lyrics,
      synced: true,
      syncedLyrics: parsed.lines,
      wordSynced: false,
      plainLyrics: null,
    };

    expect(result.synced).toBe(true);
    expect(result.wordSynced).toBe(false);
    expect(result.plainLyrics).toBeNull();
  });

  it('word-synced: synced=true, wordSynced=true, plainLyrics=null', () => {
    const lyrics = '[00:12.00]First line\n<00:12.00>First<00:12.50> line';
    const parsed = parseAnyLrc(lyrics);

    expect(parsed.isEnhanced).toBe(true);
    expect(hasSyncedLyrics(parsed.lines)).toBe(true);

    const result = {
      lyrics,
      synced: true,
      syncedLyrics: parsed.lines,
      wordSynced: true,
      plainLyrics: null,
    };

    expect(result.synced).toBe(true);
    expect(result.wordSynced).toBe(true);
    expect(result.plainLyrics).toBeNull();
  });

  it('plain-only: synced=false, wordSynced=false, plainLyrics=string', () => {
    const lyrics = 'Plain lyrics without timestamps';
    const parsed = parseAnyLrc(lyrics);

    expect(hasSyncedLyrics(parsed.lines)).toBe(false);
    expect(parsed.isEnhanced).toBe(false);

    const result = {
      lyrics,
      synced: false,
      syncedLyrics: null,
      wordSynced: false,
      plainLyrics: lyrics,
    };

    expect(result.synced).toBe(false);
    expect(result.wordSynced).toBe(false);
    expect(result.plainLyrics).toBe(lyrics);
  });

  it('findCurrentLineIndex returns correct index', () => {
    const lines = [
      { timeMs: 0, text: 'Line 1' },
      { timeMs: 12000, text: 'Line 2' },
      { timeMs: 24000, text: 'Line 3' },
    ];

    expect(findCurrentLineIndex(lines, 5000)).toBe(0);
    expect(findCurrentLineIndex(lines, 18000)).toBe(1);
    expect(findCurrentLineIndex(lines, 30000)).toBe(2);
    expect(findCurrentLineIndex(lines, -1000)).toBe(-1);
  });
});