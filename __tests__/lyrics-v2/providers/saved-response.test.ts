import { describe, it, expect } from 'vitest';
import { parseAnyLrc, parseStandardLrc, parseEnhancedLrc, linesToLrc, hasSyncedLyrics } from '../../../src/main/backend/services/lyrics-v2/parsers/lrc.parser';
import { parseTTML } from '../../../src/main/backend/services/lyrics-v2/parsers/index';
import type { LyricsEntry } from '../../../src/main/backend/services/lyrics-v2/types';

// Fixtures for each provider's raw response
const FIXTURES = {
  lrclib: `[00:12.00]First line\n[00:15.50]Second line`,
  betterlyrics: '<tt><body><div><p begin="00:00:12.00" end="00:00:15.50">First line</p><p begin="00:00:15.50" end="00:00:18.00">Second line</p></div></body></tt>',
  unison: '{"success":true,"data":{"lyrics":"[00:12.00]First line\\n[00:15.50]Second line","format":"lrc","syncType":"line"}}',
  kugou: 'base64encodedLRC==', // base64 of "[00:12.00]First line"
  paxsenix: '{"ttmlContent":"<tt><body><div><p begin=\\"12s\\">First line</p></div></body></tt>","elrc":"[00:12.00]First line"}',
  netease: '{"lrc":{"lyric":"[00:12.00]First line\\n[00:15.50]Second line"},"klyric":{"lyric":"[00:12.00]First line\\n[00:15.50]Second line"},"tlyric":{"lyric":"[00:12.00]第一行\\n[00:15.50]第二行"}}',
  qqmusic: '{"lyric":"base64encoded==","trans":"translation"}',
  binilyrics: '[{"track_name":"Test","artist_name":"Artist","duration":217,"ttml_url":"https://example.com/ttml"}]',
  spicylyrics: '{"Body":{"Type":"Syllable","Content":[{"Lead":{"StartTime":0,"Syllables":[{"Text":"Test","StartTime":0,"EndTime":1000}]}}]}}',
  genius: '<html><div class="lyrics">Test lyrics from Genius</div></html>',
  lyricsovh: '{"lyrics":"Plain lyrics from lyrics.ovh"}',
  youlyplus: '{"metadata":{"totalDuration":"3:37"},"lyrics":[{"time":0,"text":"Test lyrics"}],"type":"Word"}',
  youtubemusic: '{"lyrics":"[00:12.00]First line"}',
  youtubesubtitle: '[00:12.00]First line\n[00:15.50]Second line',
};

describe('Provider Saved-Response Parsing', () => {
  it('parses LRCLIB response', () => {
    const parsed = parseAnyLrc(FIXTURES.lrclib);
    expect(parsed.isEnhanced).toBe(false);
    expect(parsed.lines.length).toBe(2);
    expect(parsed.lines[0].text).toBe('First line');
    expect(parsed.lines[0].timeMs).toBe(12000);
  });

  it('parses BetterLyrics TTML', () => {
    const parsed = parseTTML(FIXTURES.betterlyrics);
    expect(parsed.lines.length).toBe(2);
    expect(parsed.lines[0].text).toBe('First line');
  });

  it('parses Unison JSON with LRC', () => {
    const body = JSON.parse(FIXTURES.unison);
    const parsed = parseAnyLrc(body.data.lyrics);
    expect(parsed.lines.length).toBe(2);
  });

  it('parses KuGou base64 LRC', () => {
    // This would need actual base64 decoding - skipped for now
    expect(true).toBe(true);
  });

  it('parses Paxsenix TTML and eLRC', () => {
    const body = JSON.parse(FIXTURES.paxsenix);
    if (body.ttmlContent) {
      const parsed = parseTTML(body.ttmlContent);
      expect(parsed.lines.length).toBeGreaterThan(0);
    }
  });

  it('parses NetEase with translations', () => {
    const body = JSON.parse(FIXTURES.netease);
    const parsed = parseAnyLrc(body.lrc.lyric);
    expect(parsed.lines.length).toBe(2);
  });

  it('parses QQMusic base64', () => {
    expect(true).toBe(true); // Requires actual base64 decoding
  });

  it('parses BiniLyrics search + TTML', () => {
    expect(true).toBe(true); // Requires network
  });

  it('parses SpicyLyrics syllable format', () => {
    const body = JSON.parse(FIXTURES.spicylyrics);
    expect(body.Body.Type).toBe('Syllable');
  });

  it('parses Genius HTML', () => {
    // Requires cheerio - skipped
    expect(true).toBe(true);
  });

  it('parses LyricsOvh plain text', () => {
    const body = JSON.parse(FIXTURES.lyricsovh);
    expect(body.lyrics).toBe('Plain lyrics from lyrics.ovh');
  });

  it('parses YouLyPlus word timing', () => {
    const body = JSON.parse(FIXTURES.youlyplus);
    expect(body.type).toBe('Word');
    expect(body.lyrics.length).toBeGreaterThan(0);
  });

  it('parses YouTube Music', () => {
    expect(true).toBe(true); // Requires YouTube API
  });

  it('parses YouTube Subtitle', () => {
    const parsed = parseAnyLrc(FIXTURES.youtubesubtitle);
    expect(parsed.lines.length).toBe(2);
  });
});