import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseAnyLrc, parseStandardLrc, parseEnhancedLrc, hasSyncedLyrics, formatTimeMs } from '../../../src/main/backend/services/lyrics-v2/parsers/lrc.parser';
import type { LyricsEntry } from '../../../src/main/backend/services/lyrics-v2/types';

describe('LRC Parser', () => {
  describe('parseStandardLrc', () => {
    it('parses standard LRC format', () => {
      const fixture = readFileSync('__tests__/fixtures/standard.lrc', 'utf-8');
      const result = parseStandardLrc(fixture);

      expect(result.length).toBe(4);
      expect(result[0].text).toBe('First line of lyrics');
      expect(result[0].timeMs).toBe(12000);
      expect(result[1].timeMs).toBe(15500);
    });

    it('handles enhanced LRC as standard', () => {
      const fixture = readFileSync('__tests__/fixtures/enhanced.lrc', 'utf-8');
      const result = parseAnyLrc(fixture);

      // Enhanced LRC should be detected and parsed as enhanced
      expect(result.isEnhanced).toBe(true);
      expect(result.lines.length).toBeGreaterThan(0);
    });
  });

  describe('parseEnhancedLrc', () => {
    it('parses word timing from enhanced LRC', () => {
      const fixture = readFileSync('__tests__/fixtures/enhanced.lrc', 'utf-8');
      const result = parseEnhancedLrc(fixture);

      expect(result.length).toBeGreaterThan(0);
      const firstLine = result[0];

      // Check word timing was parsed
      expect(firstLine.words).toBeDefined();
      expect(firstLine.words!.length).toBeGreaterThan(0);

      // Check words parsed (first word from the word line)
      const words = firstLine.words!;
      expect(words[0].text).toBe('Fi');
      expect(words[0].start).toBe(12);
      expect(words[1].text).toBe('rst');
      expect(words[1].start).toBe(12.5);
      expect(words[2].text).toBe(' line');
      expect(words[2].start).toBe(13);
    });
  });

  describe('hasSyncedLyrics', () => {
    it('returns true for lines with timing', () => {
      const lines: LyricsEntry[] = [
        { timeMs: 0, text: 'No time' },
        { timeMs: 12000, text: 'Has time' },
      ];

      expect(hasSyncedLyrics(lines)).toBe(true);
    });

    it('returns false for unsynced lyrics', () => {
      const lines: LyricsEntry[] = [
        { timeMs: 0, text: 'Line 1' },
        { timeMs: 0, text: 'Line 2' },
      ];

      expect(hasSyncedLyrics(lines)).toBe(false);
    });
  });

  describe('formatTimeMs', () => {
    it('formats milliseconds to LRC timestamp', () => {
      expect(formatTimeMs(0)).toBe('[00:00.00]');
      expect(formatTimeMs(12000)).toBe('[00:12.00]');
      expect(formatTimeMs(22550)).toBe('[00:22.55]');
      expect(formatTimeMs(360000 + 22550)).toBe('[06:22.55]');
    });
  });

  describe('parseAnyLrc', () => {
    it('detects enhanced format', () => {
      const fixture = readFileSync('__tests__/fixtures/enhanced.lrc', 'utf-8');
      const result = parseAnyLrc(fixture);

      expect(result.isEnhanced).toBe(true);
    });

    it('detects standard format', () => {
      const fixture = readFileSync('__tests__/fixtures/standard.lrc', 'utf-8');
      const result = parseAnyLrc(fixture);

      expect(result.isEnhanced).toBe(false);
      expect(result.lines.length).toBeGreaterThan(0);
    });
  });

  describe('edge cases', () => {
    it('handles empty input', () => {
      expect(parseAnyLrc('')).toEqual({ isEnhanced: false, lines: [] });
    });

    it('handles malformed input gracefully', () => {
      const fixture = readFileSync('__tests__/fixtures/malformed.lrc', 'utf-8');
      const result = parseAnyLrc(fixture);

      // Should return empty array for unparseable content
      expect(Array.isArray(result.lines)).toBe(true);
    });
  });
});