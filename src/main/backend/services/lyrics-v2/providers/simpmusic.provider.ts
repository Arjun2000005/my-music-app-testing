/**
 * SimpMusic Lyrics Provider (YouTube Music Lyrics API)
 *
 * Echo-Music reference: lyrics-api.simpmusic.org
 * Matches Echo-Music's SimpMusicLyrics implementation
 *
 * Endpoints:
 * - Primary: https://api-lyrics.simpmusic.org/v1/
 * - Fallback: https://vivi-yt-music-server.onrender.com/v1/
 *
 * Request logic:
 * 1. Try videoId first if valid (11 chars)
 * 2. Try primary endpoint, then fallback on failure
 * 3. Filter by duration within 10 seconds tolerance
 * 4. Prioritize richSyncLyrics > syncedLyrics > plainLyrics
 */

import type { TrackQuery } from '../types';
import { parseAnyLrc, linesToLrc } from '../index';

const BASE_URL = 'https://api-lyrics.simpmusic.org/v1';
const FALLBACK_URL = 'https://vivi-yt-music-server.onrender.com/v1';

interface SimpMusicTrack {
  videoId: string;
  title: string;
  artist: string;
  duration?: number;
  durationSeconds?: number;
  richSyncLyrics?: string;
  syncedLyrics?: string;
  plainLyrics?: string;
  plainLyric?: string;
}

interface SimpMusicApiResponse {
  success: boolean;
  data: SimpMusicTrack[];
  track?: SimpMusicTrack;
}

async function fetchWithFallback(url: string, signal?: AbortSignal): Promise<SimpMusicApiResponse | null> {
  const controller = new AbortController();
  if (signal) {
    signal.addEventListener('abort', () => controller.abort());
  }
  const timeoutId = setTimeout(() => controller.abort(), 15000);

  try {
    const res = await fetch(url, {
      headers: {
        Accept: 'application/json',
        'User-Agent': 'SimpMusicLyrics/1.0',
        'Content-Type': 'application/json',
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) return null;

    const apiRes: any = await res.json();
    if (!apiRes?.success) return null;

    return apiRes;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

function selectBestTrack(tracks: SimpMusicTrack[], duration: number): SimpMusicTrack | null {
  if (tracks.length === 0) return null;

  // Filter tracks that match duration within tolerance (10 seconds)
  let validTracks = tracks;
  if (duration > 0) {
    validTracks = tracks.filter((t) => Math.abs((t.duration || t.durationSeconds || 0) - duration) <= 10);
    if (validTracks.length === 0) {
      // Relaxed: use all tracks if no duration match
      validTracks = tracks;
    }
  }

  if (validTracks.length === 0) return null;

  // Find best match by duration
  let bestTrack = validTracks[0];
  if (duration > 0 && validTracks.length > 1) {
    bestTrack = validTracks.reduce((prev, curr) =>
      Math.abs((curr.duration || curr.durationSeconds || 0) - duration) <
      Math.abs((prev.duration || prev.durationSeconds || 0) - duration)
        ? curr
        : prev,
    );
  }

  return bestTrack;
}

function extractLyrics(track: SimpMusicTrack): string | null {
  // Prioritize richSyncLyrics for word-by-word sync, then syncedLyrics, then plainLyrics
  return (
    track.richSyncLyrics?.trim() ||
    track.syncedLyrics?.trim() ||
    track.plainLyrics?.trim() ||
    track.plainLyric?.trim() ||
    null
  );
}

export const SimpMusicProvider = {
  name: 'SimpMusic',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec, videoId } = query;

    if (!title) return null;

    const urls: string[] = [];

    // Try video ID first if valid (11 chars base64url)
    if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
      urls.push(`${BASE_URL}/${videoId}`);
      urls.push(`${FALLBACK_URL}/${videoId}`);
    }

    // Fallback to search
    if (urls.length === 0 || !videoId) {
      const q = encodeURIComponent(`${title} ${artist || ''}`.trim());
      urls.push(`${BASE_URL}/search?q=${q}`);
      urls.push(`${FALLBACK_URL}/search?q=${q}`);
    }

    for (const u of urls) {
      try {
        const apiRes = await fetchWithFallback(u, signal);
        if (!apiRes) continue;

        let tracks: SimpMusicTrack[] = apiRes.data;
        if (!Array.isArray(tracks)) {
          tracks = apiRes.track ? [apiRes.track] : [];
        }

        if (tracks.length === 0) continue;

        const bestTrack = selectBestTrack(tracks, durationSec);
        if (!bestTrack) continue;

        const rawLrc = extractLyrics(bestTrack);
        if (!rawLrc) continue;

        const parsed = parseAnyLrc(rawLrc);
        if (parsed.lines.length > 0) {
          return linesToLrc(parsed.lines);
        }
        return rawLrc;
      } catch {
        continue;
      }
    }

    return null;
  },
};

export default SimpMusicProvider;