/**
 * Paxsenix Lyrics Provider
 *
 * Echo-Music reference: /home/arjun/Documents/Projects/Reference For MyMusic/Echo-Music/paxsenixlyrics/src/main/kotlin/com/music/paxsenix/Paxsenix.kt
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts queryPaxsenix()
 *
 * Endpoint differences fixed:
 * - Search: https://lyrics.paxsenix.org/apple-music/search?q=... (both)
 * - Get lyrics: https://lyrics.paxsenix.org/apple-music/lyrics?id=... (both)
 * - Response parsing: Both handle TTML, eLRC, and content array formats
 */

import type { LyricsProvider, TrackQuery } from '../types';
import { parseTTML, parseAnyLrc } from '../parsers';
import { linesToLrc } from '../parsers/lrc.parser';

const BASE_URL = 'https://lyrics.paxsenix.org/apple-music';

async function fetchFromUrl(url: URL, signal?: AbortSignal): Promise<string | null> {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), 5000);

  try {
    if (signal) {
      signal.addEventListener('abort', () => controller.abort());
    }

    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'echomusic/1.0' },
      signal: controller.signal,
    });
    clearTimeout(tid);

    if (!res.ok) return null;
    const body: any = await res.json();
    if (!body) return null;

    // Echo-Music's Paxsenix.kt handles multiple response formats
    if (body.ttmlContent && typeof body.ttmlContent === 'string' && body.ttmlContent.includes('<tt')) {
      const parsed = parseTTML(body.ttmlContent);
      if (parsed && parsed.lines.length > 0) {
        return linesToLrc(parsed.lines);
      }
    }

    const elrc = body.elrcMultiPerson || body.elrc;
    if (elrc && typeof elrc === 'string' && elrc.trim()) {
      const lrcParsed = parseAnyLrc(elrc);
      if (lrcParsed.lines.length > 0) {
        return linesToLrc(lrcParsed.lines);
      }
    }

    if (Array.isArray(body.content) && body.content.length > 0) {
      const lines = [];
      for (const line of body.content) {
        const timeMs = line.timestamp || 0;
        const wordsList = [];
        const textParts = [];

        if (Array.isArray(line.text)) {
          for (const w of line.text) {
            const wText = w.text || '';
            textParts.push(wText);
            wordsList.push({
              endMs: w.endtime || (w.timestamp ? w.timestamp + 300 : timeMs + 300),
              timeMs: w.timestamp || timeMs,
              word: wText,
            });
          }
        }

        const lineText = textParts.join(' ').trim();
        if (lineText) {
          const minutes = Math.floor(timeMs / 60000);
          const seconds = Math.floor((timeMs % 60000) / 1000);
          const millis = Math.floor((timeMs % 1000) / 10);
          const timestamp = `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(2, '0')}]`;

          lines.push({
            text: lineText,
            timeMs,
            timestamp,
            words: wordsList.length > 0 ? wordsList : undefined,
          });
        }
      }

      if (lines.length > 0) {
        const { linesToLrc } = await import('../parsers/lrc.parser');
        return linesToLrc(lines);
      }
    }

    return null;
  } catch (e) {
    return null;
  }
}

export const PaxsenixProvider = {
  name: 'Paxsenix',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec } = query;
    if (!title || !artist) return null;

    const controller = new AbortController();
    if (signal) {
      signal.addEventListener('abort', () => controller.abort());
    }

    try {
      // Search for lyrics
      const searchUrl = new URL(BASE_URL + '/search');
      searchUrl.searchParams.set('q', `${title} ${artist}`.trim());

      const res = await fetch(searchUrl.toString(), {
        headers: { 'User-Agent': 'echomusic/1.0' },
        signal,
      });

      if (!res.ok) return null;
      const results: any[] = await res.json();
      if (!Array.isArray(results) || results.length === 0) return null;

      // Score results by duration match
      const scored = results.map(item => {
        let score = 0;
        if (durationSec && item.duration) {
          const diff = Math.abs(item.duration - durationSec * 1000);
          if (diff <= 2000) score += 100;
          else if (diff <= 5000) score += 50;
          else if (diff <= 10000) score += 10;
          else score -= 50;
        }

        const itemTitle = (item.displayName || '')
          .replace(/\s*\(.*?\)|\s*\[.*?\]/g, '')
          .toLowerCase()
          .trim();
        const cleanTargetTitle = title.replace(/\s*\(.*?\)|\s*\[.*?\]/g, '').toLowerCase().trim();
        if (itemTitle === cleanTargetTitle) score += 80;
        else if (itemTitle.includes(cleanTargetTitle) || cleanTargetTitle.includes(itemTitle)) score += 40;

        return { item, score };
      });

      scored.sort((a, b) => b.score - a.score);
      const topCandidates = scored.slice(0, 3).map(s => s.item);

      for (const cand of topCandidates) {
        if (!cand?.id) continue;
        const lyricsUrl = `${BASE_URL}/lyrics?id=${encodeURIComponent(cand.id)}`;
        const res = await fetch(lyricsUrl, { headers: { 'User-Agent': 'echomusic/1.0' } });
        if (!res.ok) continue;

        const lyricData: any = await res.json();
        if (!lyricData) continue;

        if (lyricData.ttmlContent && typeof lyricData.ttmlContent === 'string' && lyricData.ttmlContent.includes('<tt')) {
          const parsed = parseTTML(lyricData.ttmlContent);
          if (parsed && parsed.lines.length > 0) {
            return linesToLrc(parsed.lines);
          }
        }

        const elrc = lyricData.elrcMultiPerson || lyricData.elrc;
        if (elrc && typeof elrc === 'string' && elrc.trim()) {
          const lrcParsed = parseAnyLrc(elrc);
          if (lrcParsed.lines.length > 0) {
            return linesToLrc(lrcParsed.lines);
          }
        }
      }

      return null;
    } catch (e) {
      return null;
    }
  },
};

export default PaxsenixProvider;