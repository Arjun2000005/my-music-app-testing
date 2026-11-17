/**
 * SpicyLyrics Provider
 *
 * Reference: src/main/backend/services/lyrics/lyrics.service.ts querySpicyLyrics()
 * Feishin-specific provider (not in Echo-Music)
 *
 * Flow: ISRC -> Deezer -> Song.link -> Spotify ID -> SpicyLyrics
 * Response parsing: handles Syllable (word timing) and Line type responses
 */

import type { TrackQuery } from '../types';
import { linesToLrc, formatTimeMs } from '../index';

export const SpicyLyricsProvider = {
  name: 'SpicyLyrics',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec, isrc } = query;
    if (!title || !artist) return null;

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
        const lines: Array<{ text: string; timeMs: number; timestamp: string; words: Array<{ start: number; end: number; text: string }> }> = [];
        for (const line of lyrics.Content) {
          const syllables = line?.Lead?.Syllables || [];
          const startMs = Math.round(
            Number(line?.Lead?.StartTime ?? syllables[0]?.StartTime ?? 0),
          );
          const words = syllables.map((s: any) => ({
            end: Math.round(Number(s.EndTime ?? s.StartTime ?? 0)),
            start: Math.round(Number(s.StartTime || 0)),
            text: String(s.Text || ''),
          }));

          const text = words.map((w) => w.text).join('');
          if (!text.trim()) continue;

          lines.push({
            text: text.trim(),
            timeMs: startMs,
            timestamp: formatTimeMs(startMs),
            words: words.map((w) => ({
              start: w.start,
              end: w.end,
              text: w.text,
            })),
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
};

export default SpicyLyricsProvider;