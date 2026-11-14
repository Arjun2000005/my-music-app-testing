/**
 * BiniLyrics Provider
 *
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts queryBiniLyrics()
 *
 * Endpoint differences fixed:
 * - Search: https://lyrics-api.binimum.org/ (GET with isrc or track/artist/duration)
 * - Response parsing: handles TTML -> LRC conversion
 */

import type { LyricsProvider, TrackQuery } from '../types';
import { parseTTML, linesToLrc } from '../index';

export const BiniLyricsProvider = {
  name: 'BiniLyrics',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec, isrc, album } = query;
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

      const cleanTitleCore = title.replace(/[(（].*?[)）]/g, '').trim();
      const cleanTitleStandard = title.replace(/[(\[].*?[)\]]/g, '').trim();
      const cleanArtist = artist.trim();

      const searchQueries: { artist: string; title: string }[] = isrc
        ? [{ artist: cleanArtist, title: cleanTitleCore }]
        : [
              { artist: cleanArtist, title: cleanTitleCore },
              ...(cleanTitleCore !== cleanTitleStandard
                  ? [{ artist: cleanArtist, title: cleanTitleStandard }]
                  : []),
              { artist: cleanArtist, title: title },
          ];

      for (const q of searchQueries) {
        const url = new URL('https://lyrics-api.binimum.org/');
        if (isrc) {
          url.searchParams.set('isrc', isrc);
        } else {
          url.searchParams.set('track', q.title);
          if (q.artist) url.searchParams.set('artist', q.artist);
          if (durSec) url.searchParams.set('duration', Math.round(durSec).toString());
        }

        const res = await fetch(url.toString(), {
          headers: {
            Accept: 'application/json, text/plain, */*',
            'User-Agent': 'Feishin/1.0',
          },
          redirect: 'follow',
          signal,
        });

        if (!res.ok) continue;
        const data: any = await res.json();
        const items: any[] = Array.isArray(data) ? data : data?.results || [];
        if (items.length === 0) continue;

        const norm = (s: string) =>
          s
            .toLowerCase()
            .normalize('NFKD')
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
        const targetTitle = norm(q.title);
        const targetArtist = norm(q.artist);

        const isArtistMatch = (hitArtist: string, wantArtist: string) => {
          if (!hitArtist || !wantArtist) return false;
          if (hitArtist === wantArtist || hitArtist.includes(wantArtist) || wantArtist.includes(hitArtist)) return true;
          if ((wantArtist.includes('the weeknd') || wantArtist.includes('weeknd')) && hitArtist.includes('abel tesfaye')) return true;
          if (wantArtist.includes('abel tesfaye') && (hitArtist.includes('the weeknd') || hitArtist.includes('weeknd'))) return true;
          return false;
        };

        const currentDuration = durationSec;
        const hasDurationMatch = currentDuration && currentDuration > 0
          ? items.some((h) => h.duration && Math.abs(h.duration - currentDuration) <= 8)
          : false;

        let bestHit: any = null;
        let bestScore = -999;

        for (const hit of items) {
          let score = 0;
          const hitTitle = norm(hit.track_name || '');
          const hitArtist = norm(hit.artist_name || '');

          if (hitTitle === targetTitle) score += 40;
          else if (hitTitle.startsWith(targetTitle) || targetTitle.startsWith(hitTitle)) score += 20;
          else if (hitTitle.includes(targetTitle) || targetTitle.includes(hitTitle)) score += 10;
          else score -= 20;

          if (isArtistMatch(hitArtist, targetArtist)) score += 25;

          if (durationSec && hit.duration) {
            const diff = Math.abs(hit.duration - durationSec);
            if (diff <= 3) score += 50;
            else if (diff <= 6) score += 30;
            else if (diff <= 10) score += 10;
            else if (diff > 15) score -= hasDurationMatch ? 120 : 50;
          }

          if (hit.timing_type === 'word') score += 15;
          else if (hit.timing_type === 'line') score += 5;
          else if (hit.timing_type === 'none') score -= 10;

          const hasNonLatin = (str: string) => /[^\x00-\x7F]/.test(str);
          if (hasNonLatin(hit.track_name || '') || hasNonLatin(hit.artist_name || '')) {
            score += 20;
          }

          if (score > bestScore) {
            bestScore = score;
            bestHit = hit;
          }
        }

        const ttmlUrl = bestHit?.lyricsUrl || bestHit?.ttml_url || bestHit?.url;
        if (!bestHit || bestScore < 0 || !ttmlUrl) continue;

        const ttmlRes = await fetch(ttmlUrl, { signal });
        if (!ttmlRes.ok) continue;
        const ttml = await ttmlRes.text();
        if (!ttml || !ttml.includes('<tt')) continue;

        const { parseTTML, linesToLrc } = await import('../index');
        const parsed = parseTTML(ttml);
        if (parsed && parsed.lines.length > 0) {
          if (durationSec && durationSec > 45) {
            const lastLineSec = parsed.lines[parsed.lines.length - 1].timeMs / 1000;
            if (lastLineSec < durationSec * 0.4 && parsed.lines.length < 20) {
              continue;
            }
          }
          const { linesToLrc } = await import('../index');
          return linesToLrc(parsed.lines);
        }
      }
    } catch (e) {
      return null;
    }
    return null;
  },
};

export default BiniLyricsProvider;