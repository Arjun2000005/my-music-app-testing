/**
 * YouLyPlus Provider
 *
 * Echo-Music reference: /home/arjun/Documents/Projects/Reference For MyMusic/Echo-Music/youlyplus/src/main/kotlin/com/music/youlyplus/YouLyPlus.kt
 * Matches Echo-Music's YouLyPlus implementation
 *
 * Multi-mirror racing against KPoe API mirrors.
 * Remembers the last working server for fast path on repeated fetches.
 */

import type { TrackQuery } from '../types';

interface YouLyPlusResponse {
  metadata?: {
    totalDuration?: string;
  };
  type?: string;
  syncedLyrics?: string;
  plainLyrics?: string;
  lyrics?: Array<{
    time?: number;
    text?: string;
    syllabus?: Array<{
      time?: number;
      duration?: number;
      text?: string;
      isBackground?: boolean;
    }>;
  }>;
}


function formatTime(timeMs: number, isSyllable: boolean = false): string {
  const minutes = Math.floor(timeMs / 60000);
  const seconds = Math.floor((timeMs / 1000) % 60);
  const millis = timeMs % 1000;
  const prefix = isSyllable ? '<' : '[';
  const suffix = isSyllable ? '>' : ']';
  return `${prefix}${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}${suffix}`;
}

function convertToLrc(lyrics: YouLyPlusResponse['lyrics']): string | null {
  if (!lyrics || lyrics.length === 0) return null;

  return lyrics
    .map((item) => {
      const lineTime = item.time || 0;
      const isBg = item.syllabus?.some((s) => s.isBackground === true) === true;
      const lineTimestamp = formatTime(lineTime);
      const bgMarker = isBg ? '{bg}' : '';

      const syllabus = item.syllabus;
      if (syllabus && syllabus.length > 0) {
        let sb = `${lineTimestamp}${bgMarker}`;
        let word = '';
        let wordTime = 0;

        const flushWord = () => {
          const wordText = word.trim();
          if (wordText) {
            sb += formatTime(wordTime, true) + wordText + ' ';
          }
          word = '';
        };

        for (const syl of syllabus) {
          const text = syl.text || '';
          if (text.startsWith(' ')) flushWord();
          if (!word) wordTime = syl.time || 0;
          word += text;
          if (text.endsWith(' ')) flushWord();
        }
        flushWord();
        return sb.trim();
      } else {
        return `${lineTimestamp}${bgMarker}${item.text || ''}`;
      }
    })
    .join('\n');
}

function fetchFromServer(
  server: string,
  title: string,
  artist: string,
  durationSec: number | undefined,
  album: string | undefined,
  videoId: string | undefined,
  signal: AbortSignal | undefined
): Promise<YouLyPlusResponse | null> {
  return new Promise((resolve) => {
    const controller = new AbortController();
    if (signal) {
      signal.addEventListener('abort', () => controller.abort());
    }
    const timeoutId = setTimeout(() => controller.abort(), 8000);

    const url = new URL(`${server.replace(/\/+$/, '')}/v2/lyrics/get`);
    url.searchParams.set('title', title);
    url.searchParams.set('artist', artist);
    if (durationSec) url.searchParams.set('duration', Math.round(durationSec).toString());
    if (album) url.searchParams.set('album', album);
    if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId)) url.searchParams.set('id', videoId);

    fetch(url.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
      signal: controller.signal,
    })
      .then(async (res) => {
        clearTimeout(timeoutId);
        if (!res.ok) return resolve(null);
        const data = await res.json();
        return resolve(data);
      })
      .catch(() => {
        clearTimeout(timeoutId);
        resolve(null);
      });
  });
}

let lastWorkingServer: string | null = null;

const BASE_SERVERS = [
  'https://lyricsplus.prjktla.my.id',
  'https://lyricsplus.atomix.one',
  'https://lyricsplus.binimum.org',
  'https://lyricsplus.prjktla.workers.dev',
  'https://lyricsplus-seven.vercel.app',
  'https://lyrics-plus-backend.vercel.app',
  'http://127.0.0.1:8080',
];

function getServers(): string[] {
  const lws = lastWorkingServer;
  if (!lws) return BASE_SERVERS;
  return [lws, ...BASE_SERVERS.filter((s) => s !== lws)];
}

export const YouLyPlusProvider = {
  name: 'YouLyPlus',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec, album, videoId } = query;
    if (!title || !artist) return null;

    try {
      const servers = getServers();
      const jobs = servers.map((server) => ({
        server,
        promise: fetchFromServer(server, title, artist, durationSec, album ?? undefined, videoId ?? undefined, signal),
      }));

      // Poll until one server returns a usable result
      const remaining = [...jobs];
      while (remaining.length > 0) {
        // Wait for the first to complete
        const winner = await Promise.race(remaining.map((j) => j.promise.then((r) => ({ ...j, result: r }))));
        const idx = remaining.findIndex((j) => j.server === winner.server);
        if (idx >= 0) remaining.splice(idx, 1);

        const lrc =
          winner.result?.syncedLyrics?.trim() ||
          (winner.result?.lyrics && convertToLrc(winner.result.lyrics)) ||
          winner.result?.plainLyrics?.trim();

        if (lrc && lrc.trim()) {
          lastWorkingServer = winner.server;
          return lrc;
        }
      }

      return null;
    } catch (e) {
      return null;
    }
  },
};

export default YouLyPlusProvider;