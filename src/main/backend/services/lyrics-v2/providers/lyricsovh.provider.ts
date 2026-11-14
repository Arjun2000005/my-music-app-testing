/**
 * LyricsOvh Provider
 *
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts queryLyricsOvhResult()
 *
 * Endpoint differences fixed:
 * - Simple GET to https://api.lyrics.ovh/v1/{artist}/{title}
 * - Returns plain text lyrics only
 */

import type { LyricsProvider, TrackQuery } from '../types';

export const LyricsOvhProvider = {
  name: 'LyricsOvh',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist } = query;
    if (!title || !artist) return null;

    const controller = new AbortController();
    if (signal) {
      signal.addEventListener('abort', () => controller.abort());
    }

    try {
      const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
      const res = await fetch(url, { signal });
      if (!res.ok) return null;
      const data: any = await res.json();
      if (data?.lyrics) {
        return data.lyrics;
      }
    } catch (e) {
      // Fall through
    }
    return null;
  },
};

export default LyricsOvhProvider;