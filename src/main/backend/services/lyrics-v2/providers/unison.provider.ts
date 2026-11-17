/**
 * Unison Lyrics Provider
 *
 * Echo-Music reference: lyrics-api.boidu.dev/qq/endpoints
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts queryUnison()
 *
 * Uses the official Unison API at https://unison.boidu.dev/
 * with alternate at https://unison.betterlyrics.org/lyrics
 *
 * Supports both video ID and metadata (title, artist, album, duration) searches.
 * Converts TTML to LRC format.
 */

import type { TrackQuery } from '../types';
import { parseTtml, parseAnyLrc, linesToLrc } from '../index';

const BASE_URL = 'https://unison.boidu.dev/';
const ALTERNATE_BASE_URL = 'https://unison.betterlyrics.org/lyrics';

async function fetchFromUrl(url: URL, signal?: AbortSignal): Promise<string | null> {
  const controller = new AbortController();
  if (signal) {
    signal.addEventListener('abort', () => controller.abort());
  }
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) return null;
    const body: any = await res.json();

    const raw = body?.data?.lyrics || body?.lyrics;
    if (!raw || typeof raw !== 'string') return null;

    if (raw.includes('<tt')) {
      const parsed = parseTtml(raw);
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
  } finally {
    clearTimeout(timeoutId);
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

    // Try both official and alternate endpoints
    const endpoints = [
      new URL('lyrics', BASE_URL),
      new URL(ALTERNATE_BASE_URL),
    ];

    for (const baseUrl of endpoints) {
      try {
        if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
          const vUrl = new URL(baseUrl.toString());
          vUrl.searchParams.set('v', videoId);
          const result = await fetchFromUrl(vUrl, signal);
          if (result) return result;
        }

        const metaUrl = new URL(baseUrl.toString());
        metaUrl.searchParams.set('song', title);
        metaUrl.searchParams.set('artist', artist);
        if (album) metaUrl.searchParams.set('album', album);
        if (durationSec && durationSec > 0) {
          metaUrl.searchParams.set('duration', Math.round(durationSec).toString());
        }

        const result = await fetchFromUrl(metaUrl, signal);
        if (result) return result;
      } catch (e) {
        // Skip and try next
      }
    }

    return null;
  },
};

export default UnisonProvider;