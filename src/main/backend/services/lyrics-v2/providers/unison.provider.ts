/**
 * Unison Lyrics Provider
 *
 * Echo-Music reference: /home/arjun/Documents/Projects/Reference For MyMusic/Echo-Music/unison/src/main/kotlin/com/music/echo/unison/Unison.kt
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts queryUnison()
 *
 * Endpoint differences fixed:
 * - Base URL: https://unison.boidu.dev/ (Echo-Music) vs https://unison.betterlyrics.org/lyrics (current app)
 * - Params: song, artist, album, duration (Echo-Music) vs song, artist, duration (current app - no album param)
 * - Video ID param: v=... (both)
 * - Response parsing: Echo-Music uses Ktor with UnisonResponse model, current app manually parses JSON
 */

import type { LyricsProvider, TrackQuery } from '../types';
import { parseTTML, parseAnyLrc } from '../parsers/ttml.parser';
import { linesToLrc } from '../parsers/lrc.parser';

const BASE_URL = 'https://unison.boidu.dev/';

async function fetchFromUrl(url: URL, signal?: AbortSignal): Promise<string | null> {
  const controller = new AbortController();
  const tid = setTimeout(() => controller.abort(), 5000);

  try {
    if (signal) {
      signal.addEventListener('abort', () => controller.abort());
    }

    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: controller.signal,
    });
    clearTimeout(tid);

    if (!res.ok) return null;
    const body: any = await res.json();

    // Echo-Music response format: { success: true, data: { lyrics, format, syncType } }
    const raw = body?.data?.lyrics || body?.lyrics;
    if (!raw || typeof raw !== 'string') return null;

    // Parse TTML or LRC
    if (raw.includes('<tt')) {
      const parsed = parseTTML(raw);
      if (parsed && parsed.lines.length > 0) {
        return linesToLrc(parsed.lines);
      }
    }

    const lrcParsed = parseAnyLrc(raw);
    if (lrcParsed.lines.length > 0) {
      return linesToLrc(lrcParsed.lines);
    }

    return null;
  } catch (e) {
    return null;
  }
}

export const UnisonProvider = {
  name: 'Unison',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec, album, videoId } = query;

    if (!title || !artist) return null;

    const controller = new AbortController();
    if (signal) {
      signal.addEventListener('abort', () => controller.abort());
    }

    try {
      // Try video ID first if available
      if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
        const vUrl = new URL(BASE_URL + 'lyrics');
        vUrl.searchParams.set('v', videoId);
        const result = await fetchFromUrl(vUrl, controller.signal);
        if (result) return result;
      }

      // Fallback to metadata search
      const metaUrl = new URL(BASE_URL + 'lyrics');
      const cleanTitle = title.trim();
      metaUrl.searchParams.set('song', title);
      metaUrl.searchParams.set('artist', artist);
      if (album) metaUrl.searchParams.set('album', album);
      if (durationSec && durationSec > 0) {
        metaUrl.searchParams.set('duration', Math.round(durationSec).toString());
      }

      return await fetchFromUrl(metaUrl, controller.signal);
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') throw e;
      return null;
    }
  },
};

export default UnisonProvider;