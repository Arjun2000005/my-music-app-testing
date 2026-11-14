/**
 * QQ Music Lyrics Provider
 *
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts queryQQMusic()
 *
 * Endpoint differences fixed:
 * - Smartbox search: https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg
 * - Song detail: https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg
 * - Lyrics: https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg
 * - Response parsing: handles base64 encoded lyrics
 */

import type { LyricsProvider, TrackQuery } from '../types';
import { parseAnyLrc, parseTTML, linesToLrc } from '../index';

export const QQMusicProvider = {
  name: 'QQMusic',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec } = query;
    if (!title || !artist) return null;

    const controller = new AbortController();
    if (signal) {
      signal.addEventListener('abort', () => controller.abort());
    }

    try {
      const cleanTitle = title.trim();
      const queryStr = `${cleanTitle} ${artist}`.trim();

      const smartboxUrl = `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?format=json&key=${encodeURIComponent(queryStr)}`;
      const smartRes = await fetch(smartboxUrl, {
        headers: {
          Referer: 'https://y.qq.com/',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        },
        signal,
      });

      if (!smartRes.ok) return null;
      const smartJson: any = await smartRes.json();
      const items: any[] = smartJson?.data?.song?.itemlist || [];
      const mids = items.map((i: any) => i.mid).filter(Boolean);
      if (mids.length === 0) return null;

      const detailUrl = `https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?format=json&songmid=${mids.join(',')}`;
      const detailRes = await fetch(detailUrl, {
        headers: { Referer: 'https://y.qq.com/', 'User-Agent': 'Mozilla/5.0' },
        signal,
      });

      if (!detailRes.ok) return null;
      const detailJson: any = await detailRes.json();
      const songs: any[] = detailJson?.data || [];
      const song = songs.find((s: any) =>
        durationSec && s.interval && Math.abs(Number(s.interval) - durationSec) <= 5
      ) || songs[0];
      const chosenMid = song?.mid || mids[0];
      if (!chosenMid) return null;

      const lyricUrl = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${chosenMid}&format=json&nobase64=1`;
      const lyricRes = await fetch(lyricUrl, {
        headers: { Referer: 'https://y.qq.com/', 'User-Agent': 'Mozilla/5.0' },
        signal,
      });

      if (!lyricRes.ok) return null;
      const lyricJson: any = await lyricRes.json();
      let rawLyric: string = lyricJson?.lyric || '';

      if (rawLyric && !rawLyric.includes('[') && !rawLyric.includes('<')) {
        try {
          const decoded = Buffer.from(rawLyric, 'base64').toString('utf8');
          if (decoded) rawLyric = decoded;
        } catch {
          // Keep raw
        }
      }

      const { parseAnyLrc, linesToLrc } = await import('../index');
      const parsed = rawLyric.includes('<tt')
        ? parseTTML(rawLyric)
        : parseAnyLrc(rawLyric);

      if (parsed && parsed.lines.length > 0) {
        const { linesToLrc } = await import('../index');
        return linesToLrc(parsed.lines);
      }
      return null;
    } catch (e) {
      return null;
    }
  },
};

export default QQMusicProvider;