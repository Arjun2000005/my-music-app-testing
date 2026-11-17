/**
 * LyricsOvh Provider
 *
 * Reference: src/main/backend/services/lyrics/lyrics.service.ts queryLyricsOvhResult()
 * Feishin-specific provider (not in Echo-Music)
 *
 * Simple GET to https://api.lyrics.ovh/v1/{artist}/{title}
 * Returns plain text lyrics only
 */

import type { TrackQuery } from '../types';

export const LyricsOvhProvider = {
  name: 'LyricsOvh',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist } = query;
    if (!title || !artist) return null;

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