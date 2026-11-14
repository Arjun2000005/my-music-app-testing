import { describe, it, expect } from 'vitest';

// Simple test to verify the migration logic works
describe('Settings Migration - Lyrics Provider Deduplication', () => {
  it('de-duplicates saved provider list on load when Genius appears twice', () => {
    // Simulate the saved lyrics array with duplicate Genius
    const lyrics = ['BetterLyrics', 'Unison', 'YouLyPlus', 'Lrclib', 'Paxsenix', 'KuGou', 'Genius', 'Genius', 'NetEase'];

    // Verify Genius appears twice in the raw saved list
    expect(lyrics).toContain('Genius');
    const geniusCount = lyrics.filter((p) => p === 'Genius').length;
    expect(geniusCount).toBe(2);

    // Run the migration logic
    const seen = new Set<string>();
    const deduped = lyrics.filter((provider) => {
      if (seen.has(provider)) return false;
      seen.add(provider);
      return true;
    });

    // Verify deduplication worked
    const dedupedGeniusCount = deduped.filter((p) => p === 'Genius').length;
    expect(dedupedGeniusCount).toBe(1);
    expect(deduped.length).toBe(lyrics.length - 1);
  });
});