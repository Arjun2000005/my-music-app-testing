/**
 * BetterLyrics Provider
 *
 * Echo-Music reference: /home/arjun/Documents/Projects/Reference For MyMusic/Echo-Music/betterlyrics/src/main/kotlin/com/music/echo/betterlyrics/BetterLyrics.kt
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts queryBetterLyrics()
 *
 * Endpoint differences fixed:
 * - Base URL: https://lyrics-api.boidu.dev (both)
 * - Params: s, a, d, al (both)
 * - Echo-Music uses Ktor client with 15s timeout, current app uses fetch with 5s timeout
 * - Response: Both handle TTML -> LRC conversion
 */

import type { LyricsProvider, TrackQuery } from '../types';
import { parseTTML, parseAnyLrc } from '../parsers';
import { linesToLrc } from '../parsers/lrc.parser';

const BASE_URL = 'https://lyrics-api.boidu.dev';

async function fetchFromUrl(url: URL, signal?: AbortSignal): Promise<string | null> {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: controller.signal,
    });
    clearTimeout(tid);

    if (!res.ok) return null;
    const body: any = await res.json();

    let ttmlStr = body;
    if (body.ttml) ttmlStr = body.ttml;
    else if (body.syncedLyrics) ttmlStr = body.syncedLyrics;
    else if (body.lyrics) ttmlStr = body.lyrics;
    else if (body.lrc) ttmlStr = body.lrc;

    if (ttmlStr.includes('<tt')) {
      const parsed = parseTTML(ttmlStr);
      if (parsed && parsed.lines.length > 0) {
        return linesToLrc(parsed.lines);
      }
    }

    const lrcParsed = parseAnyLrc(ttmlStr);
    if (lrcParsed.lines.length > 0) {
      return linesToLrc(lrcParsed.lines);
    }

    return null;
  } catch (e) {
    return null;
  }
}

export const BetterLyricsProvider = {
  name: 'BetterLyrics',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec, album } = query;
    if (!title || !artist) return null;

    const controller = new AbortController();
    if (signal) {
      signal.addEventListener('abort', () => controller.abort());
    }

    try {
      const cleanTitle = title.trim();
      const cleanArtist = artist.trim();

      // Try with album first
      if (album) {
        const url = new URL('https://lyrics-api.boidu.dev/getLyrics');
        url.searchParams.set('s', cleanTitle);
        url.searchParams.set('a', cleanArtist);
        url.searchParams.set('al', album.trim());
        if (durationSec) url.searchParams.set('d', Math.round(durationSec).toString());

        const result = await fetchFromUrl(url, signal);
        if (result) return result;
      }

      // Retry without album
      const url = new URL('https://lyrics-api.boidu.dev/getLyrics');
      url.searchParams.set('s', cleanTitle);
      url.searchParams.set('a', artist.trim());
      if (durationSec) url.searchParams.set('d', Math.round(durationSec).toString());

      return fetchFromUrl(url, signal);
    } catch (e) {
      return null;
    }
  },
};

export default BetterLyricsProvider;