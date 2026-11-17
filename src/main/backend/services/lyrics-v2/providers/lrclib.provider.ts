/**
 * LRCLIB Lyrics Provider
 *
 * Echo-Music reference: /home/arjun/Documents/Projects/Reference For MyMusic/Echo-Music/lrclib/src/main/kotlin/com/music/lrclib/LrcLib.kt
 * Matches Echo-Music's LrcLib implementation
 *
 * Endpoints:
 * - Search: https://lrclib.net/api/search
 * - Exact get: https://lrclib.net/api/get
 * - Query params: track_name, artist_name, album_name, duration
 * - Duration matching: ±2s strict, ±5s relaxed
 * - Response parsing: LRC format from syncedLyrics/plainLyrics fields
 */

import type { TrackQuery } from '../types';
import { parseAnyLrc, linesToLrc } from '../index';

const BASE_URL = 'https://lrclib.net/api/';

interface LrcLibTrack {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration: number;
  instrumental: boolean;
  plainLyrics?: string;
  syncedLyrics?: string;
}

function cleanTitle(title: string): string {
  return title.replace(/[(（].*?[)）]/g, '').trim();
}

function cleanArtist(artist: string): string {
  return artist.replace(/, /g, '、').replace(/ & /g, '、').trim();
}

async function fetchJson<T>(url: URL, signal?: AbortSignal): Promise<T | null> {
  const controller = new AbortController();
  if (signal) {
    signal.addEventListener('abort', () => controller.abort());
  }
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'Feishin/1.0' },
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

function toLrcString(track: LrcLibTrack): string | null {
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
}

function stringSimilarity(str1: string, str2: string): number {
  const s1 = str1.trim().toLowerCase();
  const s2 = str2.trim().toLowerCase();

  if (s1 === s2) return 1.0;
  if (s1.length === 0 || s2.length === 0) return 0.0;
  if (s1.includes(s2) || s2.includes(s1)) return 0.8;

  // Levenshtein distance
  const len1 = s1.length;
  const len2 = s2.length;
  const matrix: number[][] = Array(len1 + 1).fill(null).map(() => Array(len2 + 1).fill(0));

  for (let i = 0; i <= len1; i++) matrix[i][0] = i;
  for (let j = 0; j <= len2; j++) matrix[0][j] = j;

  for (let i = 1; i <= len1; i++) {
    for (let j = 1; j <= len2; j++) {
      const cost = s1[i - 1] === s2[j - 1] ? 0 : 1;
      matrix[i][j] = Math.min(
        matrix[i - 1][j] + 1,     // deletion
        matrix[i][j - 1] + 1,     // insertion
        matrix[i - 1][j - 1] + cost // substitution
      );
    }
  }

  return 1.0 - matrix[len1][len2] / Math.max(len1, len2);
}

function bestMatchingFor(tracks: LrcLibTrack[], duration: number, cleanedTitle: string, cleanedArtist: string): LrcLibTrack | null {
  if (!duration || duration === -1) {
    // No duration provided, score by title/artist similarity
    return tracks
      .filter((t) => t.syncedLyrics || t.plainLyrics)
      .sort((a, b) => {
        const scoreA = (stringSimilarity(cleanedTitle, a.trackName) + stringSimilarity(cleanedArtist, a.artistName)) / 2;
        const scoreB = (stringSimilarity(cleanedTitle, b.trackName) + stringSimilarity(cleanedArtist, b.artistName)) / 2;
        return scoreB - scoreA;
      })[0] || null;
  }

  // Try strict matching (±2 seconds)
  let candidates = tracks.filter((t) =>
    t.duration && Math.abs(t.duration - duration) <= 2 && (t.syncedLyrics || t.plainLyrics)
  );

  if (candidates.length > 0) {
    return candidates
      .sort((a, b) => Math.abs(a.duration - duration) - Math.abs(b.duration - duration))[0];
  }

  // Try relaxed matching (±5 seconds)
  candidates = tracks.filter((t) =>
    t.duration && Math.abs(t.duration - duration) <= 5 && (t.syncedLyrics || t.plainLyrics)
  );

  if (candidates.length > 0) {
    return candidates
      .sort((a, b) => Math.abs(a.duration - duration) - Math.abs(b.duration - duration))[0];
  }

  return null;
}

export const LrclibProvider = {
  name: 'Lrclib',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec, album } = query;
    if (!title || !artist) return null;

    try {
      const cleanedTitle = cleanTitle(title);
      const cleanedArtist = cleanArtist(artist);
      const primaryArtist = cleanedArtist; // Simplified - would need full MetadataCleaner

      // Strategy 1: Exact match via /api/get with album
      if (album) {
        const exactUrl = new URL(BASE_URL + 'get');
        exactUrl.searchParams.set('track_name', cleanedTitle);
        exactUrl.searchParams.set('artist_name', primaryArtist);
        exactUrl.searchParams.set('album_name', album.trim());
        if (durationSec && durationSec > 0) exactUrl.searchParams.set('duration', Math.round(durationSec).toString());

        const exactData = await fetchJson<LrcLibTrack>(exactUrl, signal);
        if (exactData) {
          const result = toLrcString(exactData);
          if (result !== null) return result;
        }
      }

      // Strategy 2: Exact match via /api/get without album
      const exactUrlNoAlbum = new URL(BASE_URL + 'get');
      exactUrlNoAlbum.searchParams.set('track_name', cleanedTitle);
      exactUrlNoAlbum.searchParams.set('artist_name', primaryArtist);
      if (durationSec && durationSec > 0) exactUrlNoAlbum.searchParams.set('duration', Math.round(durationSec).toString());

      const exactDataNoAlbum = await fetchJson<LrcLibTrack>(exactUrlNoAlbum, signal);
      if (exactDataNoAlbum) {
        const result = toLrcString(exactDataNoAlbum);
        if (result !== null) return result;
      }

      // Strategy 3: Search with cleaned title and primary artist
      let searchUrl = new URL(BASE_URL + 'search');
      searchUrl.searchParams.set('track_name', cleanedTitle);
      searchUrl.searchParams.set('artist_name', primaryArtist);
      if (album) searchUrl.searchParams.set('album_name', album.trim());

      let tracks = await fetchJson<LrcLibTrack[]>(searchUrl, signal);
      if (Array.isArray(tracks) && tracks.length > 0) {
        const best = bestMatchingFor(tracks, durationSec || -1, cleanedTitle, primaryArtist);
        if (best) return toLrcString(best);
      }

      // Strategy 4: Fallback to full cleaned artist if different
      if (primaryArtist !== cleanedArtist) {
        searchUrl = new URL(BASE_URL + 'search');
        searchUrl.searchParams.set('track_name', cleanedTitle);
        searchUrl.searchParams.set('artist_name', cleanedArtist);
        if (album) searchUrl.searchParams.set('album_name', album.trim());

        tracks = await fetchJson<LrcLibTrack[]>(searchUrl, signal);
        if (Array.isArray(tracks) && tracks.length > 0) {
          const best = bestMatchingFor(tracks, durationSec || -1, cleanedTitle, cleanedArtist);
          if (best) return toLrcString(best);
        }
      }

      // Strategy 5: Search with cleaned title only
      searchUrl = new URL(BASE_URL + 'search');
      searchUrl.searchParams.set('track_name', cleanedTitle);

      tracks = await fetchJson<LrcLibTrack[]>(searchUrl, signal);
      if (Array.isArray(tracks) && tracks.length > 0) {
        const best = bestMatchingFor(tracks, durationSec || -1, cleanedTitle, '');
        if (best) return toLrcString(best);
      }

      // Strategy 6: Use q parameter with combined search
      searchUrl = new URL(BASE_URL + 'search');
      searchUrl.searchParams.set('q', `${cleanedArtist} ${cleanedTitle}`.trim());

      tracks = await fetchJson<LrcLibTrack[]>(searchUrl, signal);
      if (Array.isArray(tracks) && tracks.length > 0) {
        const best = bestMatchingFor(tracks, durationSec || -1, cleanedTitle, cleanedArtist);
        if (best) return toLrcString(best);
      }

      // Strategy 7: Use q parameter with just title
      searchUrl = new URL(BASE_URL + 'search');
      searchUrl.searchParams.set('q', cleanedTitle);

      tracks = await fetchJson<LrcLibTrack[]>(searchUrl, signal);
      if (Array.isArray(tracks) && tracks.length > 0) {
        const best = bestMatchingFor(tracks, durationSec || -1, cleanedTitle, '');
        if (best) return toLrcString(best);
      }

      // Strategy 8: Try original title if different
      if (cleanedTitle !== title.trim()) {
        searchUrl = new URL(BASE_URL + 'search');
        searchUrl.searchParams.set('track_name', title.trim());
        searchUrl.searchParams.set('artist_name', artist.trim());

        tracks = await fetchJson<LrcLibTrack[]>(searchUrl, signal);
        if (Array.isArray(tracks) && tracks.length > 0) {
          const best = bestMatchingFor(tracks, durationSec || -1, title.trim(), artist.trim());
          if (best) return toLrcString(best);
        }
      }

      return null;
    } catch (e) {
      return null;
    }
  },
};

export default LrclibProvider;