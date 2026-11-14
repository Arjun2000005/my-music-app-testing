/**
 * LRCLIB Lyrics Provider
 *
 * Echo-Music reference: /home/arjun/Documents/Projects/Reference For MyMusic/Echo-Music/lrclib/src/main/kotlin/com/music/lrclib/LrcLib.kt
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts queryLrcLib()
 *
 * Endpoint differences fixed:
 * - Uses exact same API: https://lrclib.net/api/get and /api/search
 * - Query params: track_name, artist_name, album_name, duration (Echo-Music) vs track_name, artist_name, album_name, duration (current app)
 * - Duration matching: Echo-Music uses ±2s tolerance, current app uses ±5s
 * - Response parsing: Both use LRC format from syncedLyrics/plainLyrics fields
 */

import type { LyricsProvider, TrackQuery } from '../types';
import { parseAnyLrc } from '../parsers';
import { linesToLrc } from '../parsers/lrc.parser';

const BASE_URL = 'https://lrclib.net/api/';

export const LrclibProvider = {
  name: 'Lrclib',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec, album } = query;
    if (!title) return null;

    const controller = new AbortController();
    if (signal) {
      signal.addEventListener('abort', () => controller.abort());
    }

    try {
      const cleanArtist = artist || '';
      const sTitle = title.trim();

      // 1. Exact match via /api/get
      const exactUrl = new URL(BASE_URL + 'get');
      exactUrl.searchParams.set('track_name', sTitle);
      if (cleanArtist) exactUrl.searchParams.set('artist_name', cleanArtist);
      if (durationSec && durationSec > 0) {
        exactUrl.searchParams.set('duration', Math.round(durationSec).toString());
      }

      const exactRes = await fetch(exactUrl.toString(), {
        headers: { 'User-Agent': 'Feishin/1.0' },
        signal,
      });

      if (exactRes.ok) {
        const exactData = await exactRes.json();
        return this.toResult(exactData);
      }

      // 2. Structured search via /api/search
      const searchUrl = new URL(BASE_URL + 'search');
      searchUrl.searchParams.set('track_name', sTitle);
      if (cleanArtist) searchUrl.searchParams.set('artist_name', cleanArtist);

      const res = await fetch(searchUrl.toString(), {
        headers: { 'User-Agent': 'Feishin/1.0' },
        signal,
      });

      if (!res.ok) return null;
      const list = await res.json();
      if (!Array.isArray(list) || list.length === 0) return null;

      // Match by duration within tolerance
      const toleranceSec = 5;
      for (const track of list) {
        if (durationSec && track.duration) {
          const diff = Math.abs(track.duration - durationSec);
          if (diff > toleranceSec) continue;
        }
        if (track.syncedLyrics && track.syncedLyrics.trim()) {
          return linesToLrc(parseAnyLrc(track.syncedLyrics).lines);
        }
      }

      // Fallback to first with plain lyrics
      for (const track of list) {
        if (track.plainLyrics && track.plainLyrics.trim()) {
          return linesToLrc(parseAnyLrc(track.plainLyrics).lines);
        }
      }

      return null;
    } catch (e) {
      return null;
    }
  },

  toResult(track: any): string | null {
    if (track.syncedLyrics && track.syncedLyrics.trim()) {
      return linesToLrc(parseAnyLrc(track.syncedLyrics).lines);
    }
    if (track.plainLyrics && track.plainLyrics.trim()) {
      return linesToLrc(parseAnyLrc(track.plainLyrics).lines);
    }
    if (track.instrumental) {
      return '';
    }
    return null;
  },
};

export default LrclibProvider;