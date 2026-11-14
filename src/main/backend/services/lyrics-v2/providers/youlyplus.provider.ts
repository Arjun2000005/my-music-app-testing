/**
 * YouLyPlus Provider
 *
 * Echo-Music reference: /home/arjun/Documents/Projects/Reference For MyMusic/Echo-Music/youlyplus/src/main/kotlin/com/music/youlyplus/YouLyPlus.kt
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts queryYouLyPlus()
 *
 * Endpoint differences fixed:
 * - Multi-mirror racing against KPoe API mirrors
 * - Params: title, artist, album, duration, id (videoId)
 * - Response parsing: handles word timing (Type: "Word") and plain/synced LRC
 */

import type { LyricsProvider, TrackQuery } from '../types';
import { parseAnyLrc, linesToLrc } from '../index';

const BASE_URL = 'https://lyrics-api.boidu.dev'; // Same as BetterLyrics - KPoe mirrors

export const YouLyPlusProvider = {
  name: 'YouLyPlus',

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
      const sTitle = title.trim();
      const servers = [
        'https://lyricsplus.binimum.org',
        'https://lyricsplus.prjktla.my.id',
        'https://lyricsplus.atomix.one',
        'https://lyricsplus.prjktla.workers.dev',
        'https://lyricsplus-seven.vercel.app',
        'https://lyrics-plus-backend.vercel.app',
        'http://127.0.0.1:8080',
      ];

      const fetchServer = async (server: string): Promise<{ data: any; server: string } | null> => {
        try {
          const url = new URL(`${server.replace(/\/+$/, '')}/v2/lyrics/get`);
          url.searchParams.set('title', sTitle);
          if (artist) url.searchParams.set('artist', artist);
          if (album) url.searchParams.set('album', album);
          if (durationSec) url.searchParams.set('duration', Math.round(durationSec).toString());
          if (videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId))
            url.searchParams.set('id', videoId);

          const ctrl = new AbortController();
          const tid = setTimeout(() => ctrl.abort(), 4000);
          const res = await fetch(url.toString(), {
            headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
            signal: ctrl.signal,
          });
          clearTimeout(tid);

          if (!res.ok) return null;
          const data = await res.json();
          return { data, server };
        } catch {
          return null;
        }
      };

      // Race all servers in parallel
      const promises = servers.map(fetchServer);
      const results = await Promise.allSettled(promises);

      for (const r of results) {
        if (r.status !== 'fulfilled' || !r.value) continue;
        const { data, server } = r.value;
        if (!data) continue;

        // Reject hit if totalDuration disagrees beyond tolerance
        if (data.metadata?.totalDuration && durationSec && durationSec > 0) {
          const theirsMs = this.clockToMs(data.metadata.totalDuration);
          if (theirsMs) {
            const diff = Math.abs(theirsMs / 1000 - durationSec);
            if (diff > 5) { // 5 second tolerance
              continue;
            }
          }
        }

        if (Array.isArray(data.lyrics) && data.lyrics.length > 0) {
          const isWord = data.type === 'Word';
          const lines = data.lyrics.map((l: any) => {
            const timeMs = Math.round(l.time || 0);
            const min = Math.floor(timeMs / 60000);
            const sec = Math.floor((timeMs % 60000) / 1000);
            const cs = Math.floor((timeMs % 1000) / 10);
            const timestamp = `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`;

            let words;
            if (isWord && Array.isArray(l.syllabus) && l.syllabus.length > 0) {
              words = l.syllabus.map((s: any) => ({
                endMs: Math.round((s.time || 0) + (s.duration || 0)),
                timeMs: Math.round(s.time || 0),
                word: s.text || '',
              }));
            }

            return {
              text: l.text || '',
              timeMs,
              timestamp,
              words,
            };
          });

          const hasWords = lines.some((l) => l.words && l.words.length > 0);
          return linesToLrc(lines);
        }

        let lrcStr: string | null = null;
        if (data.syncedLyrics && typeof data.syncedLyrics === 'string' && data.syncedLyrics.trim()) {
          lrcStr = data.syncedLyrics;
        } else if (data.plainLyrics && typeof data.plainLyrics === 'string') {
          lrcStr = data.plainLyrics;
        }

        if (lrcStr && lrcStr.trim()) {
          const { parseAnyLrc, linesToLrc } = await import('../index');
          const parsed = parseAnyLrc(lrcStr);
          if (parsed.lines.length > 0) {
            return linesToLrc(parsed.lines);
          }
          return lrcStr;
        }
      }
      return null;
    } catch (e) {
      return null;
    }
  },

  clockToMs(value: null | string | undefined): null | number {
    if (value === undefined || value === null) return null;
    const v = String(value).trim();
    if (!v) return null;
    if (/^[\d.]+ms$/.test(v)) return Math.round(parseFloat(v));
    if (/^[\d.]+s$/.test(v)) return Math.round(parseFloat(v) * 1000);
    const parts = v.split(':');
    let seconds = 0;
    for (const part of parts) {
      const n = parseFloat(part);
      if (!Number.isFinite(n)) return null;
      seconds = seconds * 60 + n;
    }
    return Math.round(seconds * 1000);
  },
};

export default YouLyPlusProvider;