import { describe, expect, it } from 'vitest';

import {
    findCurrentLineIndex,
    hasSyncedLyrics,
    parseAnyLrc,
} from '../../src/main/backend/services/lyrics-v2/parsers/lrc.parser';

describe('Result Shape', () => {
    it('line-synced: synced=true, wordSynced=false, plainLyrics=null', () => {
        const lyrics = '[00:12.00]First line\n[00:15.50]Second line';
        const parsed = parseAnyLrc(lyrics);

        expect(hasSyncedLyrics(parsed.lines)).toBe(true);
        expect(parsed.isEnhanced).toBe(false);

        const result = {
            lyrics,
            plainLyrics: null,
            synced: true,
            syncedLyrics: parsed.lines,
            wordSynced: false,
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
            plainLyrics: null,
            synced: true,
            syncedLyrics: parsed.lines,
            wordSynced: true,
        };

        expect(result.synced).toBe(true);
        expect(result.wordSynced).toBe(true);
        expect(result.plainLyrics).toBeNull();
    });

    it('plain-only: rejected with empty lines and hasSyncedLyrics=false', () => {
        const lyrics = 'Plain lyrics without timestamps';
        const parsed = parseAnyLrc(lyrics);

        expect(hasSyncedLyrics(parsed.lines)).toBe(false);
        expect(parsed.isEnhanced).toBe(false);
        expect(parsed.lines).toEqual([]);
        expect(parsed.type).toBeUndefined();
    });

    it('findCurrentLineIndex returns correct index', () => {
        const lines = [
            { text: 'Line 1', timeMs: 0 },
            { text: 'Line 2', timeMs: 12000 },
            { text: 'Line 3', timeMs: 24000 },
        ];

        expect(findCurrentLineIndex(lines, 5000)).toBe(0);
        expect(findCurrentLineIndex(lines, 18000)).toBe(1);
        expect(findCurrentLineIndex(lines, 30000)).toBe(2);
        expect(findCurrentLineIndex(lines, -1000)).toBe(-1);
    });
});
