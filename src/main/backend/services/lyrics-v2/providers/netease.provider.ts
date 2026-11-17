/**
 * NetEase Lyrics Provider
 *
 * Reference: src/main/backend/services/lyrics/lyrics.service.ts queryNetease()
 * Feishin-specific provider (not in Echo-Music)
 *
 * Endpoints:
 * - Search: https://music.163.com/api/search/get (POST)
 * - Lyrics: https://music.163.com/api/song/lyric?id={id}&lv=1&kv=1&tv=-1
 * - Response parsing: handles lrc, klyric (word timing), tlyric (translation)
 */

import type { TrackQuery } from '../types';
import { parseAnyLrc, linesToLrc, lrcMux } from '../index';

const MATCH_TOLERANCE_SECS = 5;

export const NetEaseProvider = {
  name: 'NetEase',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec } = query;
    if (!title || !artist) return null;

    try {
      const cleanTitle = title.trim();
      const queryStr = `${cleanTitle} ${artist}`.trim();

      const searchUrl = 'https://music.163.com/api/search/get';
      const bodyParams = new URLSearchParams({
        limit: '5',
        offset: '0',
        s: queryStr,
        type: '1',
      });

      const controller = new AbortController();
      if (signal) {
        signal.addEventListener('abort', () => controller.abort());
      }
      const timeoutId = setTimeout(() => controller.abort(), 5000);

      const searchRes = await fetch(searchUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: 'https://music.163.com/',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        },
        body: bodyParams.toString(),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!searchRes.ok) return null;
      const searchJson: any = await searchRes.json();
      const songs: any[] = searchJson?.result?.songs || [];
      if (songs.length === 0) return null;

      // Find best match by duration
      let bestSong = songs[0];
      if (durationSec && durationSec > 0) {
        const validSongs = songs.filter((s) =>
          s.duration && Math.abs(s.duration / 1000 - durationSec) <= MATCH_TOLERANCE_SECS
        );
        if (validSongs.length > 0) {
          bestSong = validSongs.reduce((prev, curr) =>
            Math.abs((curr.duration || 0) / 1000 - durationSec) <
            Math.abs((prev.duration || 0) / 1000 - durationSec)
              ? curr
              : prev
          );
        }
      }

      if (!bestSong?.id) return null;

      const lyricUrl = `https://music.163.com/api/song/lyric?id=${bestSong.id}&lv=1&kv=1&tv=-1`;
      const lyricRes = await fetch(lyricUrl, {
        headers: {
          Referer: 'https://music.163.com/',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        },
        signal,
      });

      if (!lyricRes.ok) return null;
      const lyricJson: any = await lyricRes.json();
      const lrcStr = lyricJson?.lrc?.lyric;
      const klyricStr = lyricJson?.klyric?.lyric;
      const tlyricStr = lyricJson?.tlyric?.lyric;

      if (!lrcStr) return null;

      const parsedLrc = parseAnyLrc(lrcStr);
      let lines = parsedLrc.lines;

      // Merge klyric (word timing)
      if (klyricStr && typeof klyricStr === 'string' && klyricStr.trim()) {
        const parsedKlrc = parseAnyLrc(klyricStr);
        if (parsedKlrc.lines.length > 0) {
          lines = lrcMux(lines, parsedKlrc.lines);
        }
      }

      // Merge tlyric (translation)
      if (tlyricStr && typeof tlyricStr === 'string' && tlyricStr.trim()) {
        const parsedTlrc = parseAnyLrc(tlyricStr);
        if (parsedTlrc.lines.length > 0) {
          lines = lines.map((l) => {
            if (l.timeMs === undefined) return l;
            const match = parsedTlrc.lines.find(
              (tl) => tl.timeMs !== undefined && Math.abs(tl.timeMs - l.timeMs) <= 800,
            );
            if (match && match.text.trim()) {
              return { ...l, translation: match.text.trim() };
            }
            return l;
          });
        }
      }

      if (lines.length > 0) {
        return linesToLrc(lines);
      }

      return null;
    } catch (e) {
      return null;
    }
  },
};

export default NetEaseProvider;