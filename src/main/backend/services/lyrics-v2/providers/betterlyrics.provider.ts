/**
 * BetterLyrics Provider
 *
 * Echo-Music reference: lyrics-api.boidu.dev
 * Matches Echo-Music's BetterLyrics implementation
 *
 * Endpoint: https://lyrics-api.boidu.dev/getLyrics
 * Params: s (title), a (artist), d (duration), al (album)
 */

import type { TrackQuery } from '../types';
import { parseTTML as parseTtml, parseAnyLrc, linesToLrc } from '../index';

const BASE_URL = 'https://lyrics-api.boidu.dev/getLyrics';

async function fetchFromUrl(url: URL, signal?: AbortSignal): Promise<string | null> {
  const controller = new AbortController();
  if (signal) {
    signal.addEventListener('abort', () => controller.abort());
  }
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) return null;
    const body: any = await res.json();

    let ttmlStr = body;
    if (body.ttml) ttmlStr = body.ttml;
    else if (body.syncedLyrics) ttmlStr = body.syncedLyrics;
    else if (body.lyrics) ttmlStr = body.lyrics;
    else if (body.lrc) ttmlStr = body.lrc;

    if (ttmlStr.includes('<tt')) {
      const parsed = parseTtml(ttmlStr);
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
  } finally {
    clearTimeout(timeoutId);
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

    try {
      const cleanTitle = title.trim();
      const cleanArtist = artist.trim();

      // Try with album first
      if (album) {
        const url = new URL(BASE_URL);
        url.searchParams.set('s', cleanTitle);
        url.searchParams.set('a', cleanArtist);
        url.searchParams.set('al', album.trim());
        if (durationSec) url.searchParams.set('d', Math.round(durationSec).toString());

        const result = await fetchFromUrl(url, signal);
        if (result) return result;
      }

      // Retry without album
      const url = new URL(BASE_URL);
      url.searchParams.set('s', cleanTitle);
      url.searchParams.set('a', cleanArtist);
      if (durationSec) url.searchParams.set('d', Math.round(durationSec).toString());

      return fetchFromUrl(url, signal);
    } catch (e) {
      return null;
    }
  },
};

export default BetterLyricsProvider;