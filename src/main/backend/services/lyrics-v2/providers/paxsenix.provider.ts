/**
 * Paxsenix Lyrics Provider
 *
 * Echo-Music reference: /home/arjun/Documents/Projects/Reference For MyMusic/Echo-Music/paxsenixlyrics/src/main/kotlin/com/music/paxsenix/Paxsenix.kt
 * Matches Echo-Music's Paxsenix implementation
 *
 * Endpoints:
 * - Search: https://lyrics.paxsenix.org/apple-music/search?q=...
 * - Get lyrics: https://lyrics.paxsenix.org/apple-music/lyrics?id=...
 * - Response parsing: handles TTML, eLRC, content array formats
 */

import type { TrackQuery } from '../types';
import { parseTTML, linesToLrc } from '../index';

const BASE_URL = 'https://lyrics.paxsenix.org/apple-music';

function cleanTitle(title: string): string {
  return title.replace(/\s*\(.*?\)|\s*\[.*?\]/g, '').toLowerCase().trim();
}

function cleanArtist(artist: string): string {
  return artist.toLowerCase().trim();
}

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T | null> {
  const controller = new AbortController();
  if (signal) {
    signal.addEventListener('abort', () => controller.abort());
  }
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'echomusic/1.0' },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

function scoreAndFilterResults(
  results: any[],
  title: string,
  artist: string,
  durationSec: number | undefined
): Array<{ item: any; score: number }> {
  const durationMs = durationSec ? durationSec * 1000 : 0;
  const cleanupRegex = /\s*\(.*?\)|\s*\[.*?\]/g;

  const targetTitle = cleanTitle(title);
  const targetArtist = cleanArtist(artist);
  const targetIsMixed = title.toLowerCase().includes('mixed');
  const targetIsRemix = title.toLowerCase().includes('remix');

  return results
    .map((result) => {
      let score = 0;

      result.duration?.let((d: number) => {
        const diff = Math.abs(d - durationMs);
        if (diff <= 2000) score += 100;
        else if (diff <= 5000) score += 50;
        else if (diff <= 10000) score += 10;
        else score -= 50;
      });

      const resultTitleCleaned = (result.displayName || '').replace(cleanupRegex, '').toLowerCase().trim();
      if (resultTitleCleaned === targetTitle) score += 80;
      else if (resultTitleCleaned.includes(targetTitle) || targetTitle.includes(resultTitleCleaned)) score += 40;

      const resultIsMixed = (result.displayName || '').toLowerCase().includes('mixed');
      const resultIsRemix = (result.displayName || '').toLowerCase().includes('remix');
      if (resultIsMixed && !targetIsMixed) score -= 60;
      if (resultIsRemix && !targetIsRemix) score -= 40;

      const resultArtistLower = (result.displayArtist || '').toLowerCase();
      if (resultArtistLower.includes(targetArtist)) score += 50;
      else {
        const artistWords = targetArtist.split(/\s+/).filter((w) => w.length > 2);
        if (artistWords.some((w) => resultArtistLower.includes(w))) score += 25;
      }

      return { item: result, score };
    })
    .sort((a, b) => b.score - a.score)
    .filter((r) => r.score > 0)
    .slice(0, 10);
}

async function fetchLyricsForTrack(id: string): Promise<{ lrc: string; hasWordTimings: boolean }> {
  try {
    const lyricsUrl = `${BASE_URL}/lyrics?id=${encodeURIComponent(id)}`;
    const lyricData = await fetchJson<any>(lyricsUrl);
    if (!lyricData) return { lrc: '', hasWordTimings: false };

    // TTML content
    if (lyricData.ttmlContent && typeof lyricData.ttmlContent === 'string' && lyricData.ttmlContent.includes('<tt')) {
      const parsed = parseTTML(lyricData.ttmlContent);
      if (parsed && parsed.lines.length > 0) {
        const lrc = linesToLrc(parsed.lines);
        return { lrc, hasWordTimings: lrc.includes('<') && lrc.includes('>') };
      }
    }

    // eLRC multi-person
    if (lyricData.elrcMultiPerson && typeof lyricData.elrcMultiPerson === 'string' && lyricData.elrcMultiPerson.trim()) {
      const lrc = lyricData.elrcMultiPerson;
      return { lrc, hasWordTimings: lrc.includes('<') && lrc.includes('>') };
    }

    // eLRC
    if (lyricData.elrc && typeof lyricData.elrc === 'string' && lyricData.elrc.trim()) {
      const lrc = lyricData.elrc;
      return { lrc, hasWordTimings: lrc.includes('<') && lrc.includes('>') };
    }

    // Plain lyrics
    if (lyricData.plain && typeof lyricData.plain === 'string' && lyricData.plain.trim()) {
      return { lrc: lyricData.plain, hasWordTimings: false };
    }

    // Content array
    if (Array.isArray(lyricData.content) && lyricData.content.length > 0) {
      const hasWordLevel = lyricData.type === 'Syllable';

      if (!hasWordLevel) {
        const plain = lyricData.content
          .map((line: any) => line.text?.join(' ') || '')
          .filter((t: string) => t.trim())
          .join('\n');
        return { lrc: plain, hasWordTimings: false };
      }

      // Build LRC with word timings
      let lrc = '';
      for (const line of lyricData.content) {
        const timeMs = line.timestamp || 0;
        const minutes = Math.floor(timeMs / 60000);
        const seconds = Math.floor((timeMs / 1000) % 60);
        const centiseconds = Math.floor((timeMs % 1000) / 10);

        const agent = line.background ? '{bg}' : line.oppositeTurn ? '{agent:v2}' : '{agent:v1}';

        const lineText = line.text?.join(' ') || '';
        if (!lineText.trim()) continue;

        lrc += `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}]${agent}${lineText}\n`;

        if (line.text?.length) {
          const wordsData = line.text
            .map((w: any) => `${w.text}:${w.timestamp / 1000}:${w.endtime / 1000}`)
            .join('|');
          if (wordsData) {
            lrc += `<${wordsData}>\n`;
          }
        }
      }

      return { lrc: lrc.trim(), hasWordTimings: true };
    }

    return { lrc: '', hasWordTimings: false };
  } catch {
    return { lrc: '', hasWordTimings: false };
  }
}

export const PaxsenixProvider = {
  name: 'Paxsenix',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec, album } = query;
    if (!title || !artist) return null;

    try {
      // Build search queries (same as Echo-Music)
      const searchQueries = [
        `${title} ${artist}`.trim(),
        title,
        album ? `${title} ${artist} ${album}` : '',
      ].filter(Boolean);

      let allResults: Array<{ item: any; score: number }> = [];

      for (const query of searchQueries) {
        if (allResults.length === 0) {
          const searchUrl = `${BASE_URL}/search?q=${encodeURIComponent(query)}`;
          const results = await fetchJson<any[]>(searchUrl, signal);
          if (Array.isArray(results) && results.length > 0) {
            allResults = scoreAndFilterResults(results, title, artist, durationSec);
          }
        }
      }

      if (allResults.length === 0) return null;

      // Fetch top 5 candidates in parallel; return first word-timed result
      const candidates = allResults.slice(0, 5);
      let plainFallback: string | null = null;

      for (const { item } of candidates) {
        if (!item?.id) continue;

        const { lrc, hasWordTimings } = await fetchLyricsForTrack(item.id);

        if (lrc && lrc.trim()) {
          if (hasWordTimings) {
            return lrc;
          } else if (plainFallback === null) {
            plainFallback = lrc;
          }
        }
      }

      if (plainFallback) return plainFallback;

      return null;
    } catch (e) {
      return null;
    }
  },
};

export default PaxsenixProvider;