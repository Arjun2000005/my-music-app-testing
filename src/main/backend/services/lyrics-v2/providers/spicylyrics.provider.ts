/**
 * SpicyLyrics Provider
 *
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts querySpicyLyrics()
 *
 * Endpoint differences fixed:
 * - Search via Deezer -> Song.link -> Spotify ID
 * - Lyrics: https://api.spicylyrics.org/v1/lyrics/{spotifyId}
 * - Response parsing: handles Syllable and Line type responses
 */

import type { LyricsProvider, TrackQuery } from '../types';
import { linesToLrc, formatTimeMs } from '../index';

export const SpicyLyricsProvider = {
  name: 'SpicyLyrics',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec, isrc } = query;
    if (!title || !artist) return null;

    const controller = new AbortController();
    if (signal) {
      signal.addEventListener('abort', () => controller.abort());
    }

    try {
      let durSec = durationSec;
      if (durSec && durSec > 10000) {
        durSec = Math.round(durSec / 1000);
      }

      let spotifyId: string | null = null;

      if (isrc) {
        const dzRes = await fetch(
          `https://api.deezer.com/track/isrc:${encodeURIComponent(isrc)}`,
          { signal }
        );
        if (dzRes.ok) {
          const dzData: any = await dzRes.json();
          if (dzData?.id) {
            const linkRes = await fetch(
              `https://api.song.link/v1-alpha.1/links?url=https://www.deezer.com/track/${dzData.id}`,
              { signal }
            );
            if (linkRes.ok) {
              const linkData: any = await linkRes.json();
              spotifyId =
                linkData?.linksByPlatform?.spotify?.url?.match(
                  /\/track\/([A-Za-z0-9]{22})(?:[/?#]|$)/,
                )?.[1] || null;
            }
          }
        }
      }

      if (!spotifyId) {
        const dzSearch = await fetch(
          `https://api.deezer.com/search?q=${encodeURIComponent(`artist:"${artist}" track:"${title}"`)}&limit=5`,
          { signal }
        );
        if (dzSearch.ok) {
          const searchData: any = await dzSearch.json();
          const items: any[] = searchData?.data || [];
          const matched =
            items.find(
              (item) => !durSec || Math.abs((item.duration || 0) - durSec) <= 5,
            ) || items[0];
          if (matched?.id) {
            const linkRes = await fetch(
              `https://api.song.link/v1-alpha.1/links?url=https://www.deezer.com/track/${matched.id}`,
              { signal }
            );
            if (linkRes.ok) {
              const linkData: any = await linkRes.json();
              spotifyId =
                linkData?.linksByPlatform?.spotify?.url?.match(
                  /\/track\/([A-Za-z0-9]{22})(?:[/?#]|$)/,
                )?.[1] || null;
            }
          }
        }
      }

      if (!spotifyId) return null;

      const spicyUrl = `https://api.spicylyrics.org/v1/lyrics/${encodeURIComponent(spotifyId)}`;
      const res = await fetch(spicyUrl, { signal });
      if (!res.ok) return null;
      const body: any = await res.json();
      const lyrics = body?.Body;
      if (!lyrics) return null;

      if (lyrics.Type === 'Syllable' && Array.isArray(lyrics.Content)) {
        const lines = [];
        for (const line of lyrics.Content) {
          const syllables = line?.Lead?.Syllables || [];
          const startMs = Math.round(
            Number(line?.Lead?.StartTime ?? syllables[0]?.StartTime ?? 0),
          );
          const words = syllables.map((s: any) => ({
            endMs: Math.round(Number(s.EndTime ?? s.StartTime ?? 0)),
            timeMs: Math.round(Number(s.StartTime || 0)),
            word: String(s.Text || ''),
          }));

          const text = words.map((w) => w.word).join('');
          if (!text.trim()) continue;

          lines.push({
            text: text.trim(),
            timeMs: startMs,
            timestamp: formatTimeMs(startMs),
            words,
          });
        }

        if (lines.length > 0) {
          return linesToLrc(lines);
        }
      }

      if (lyrics.Type === 'Line' && Array.isArray(lyrics.Content)) {
        const lines = lyrics.Content.map((l: any) => {
          const startMs = Math.round(Number(l.StartTime || 0));
          return {
            text: String(l.Text || '').trim(),
            timeMs: startMs,
            timestamp: formatTimeMs(startMs),
          };
        }).filter((l: any) => l.text);

        if (lines.length > 0) {
          return linesToLrc(lines);
        }
      }
    } catch (e) {
      return null;
    }
    return null;
  },

  formatTimeMs(timeMs: number): string {
    const totalSec = Math.floor(timeMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    const ms = Math.floor((timeMs % 1000) / 10);
    return `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}]`;
  },
};

export default SpicyLyricsProvider;