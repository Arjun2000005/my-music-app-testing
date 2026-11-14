/**
 * KuGou Lyrics Provider
 *
 * Echo-Music reference: /home/arjun/Documents/Projects/Reference For MyMusic/Echo-Music/kugou/src/main/kotlin/com/music/kugou/KuGou.kt
 * Current app: src/main/backend/services/lyrics/lyrics.service.ts queryKuGou()
 *
 * Endpoint differences fixed:
 * - Search: https://songsearch.kugou.com/song_search_v2 (both)
 * - Download: https://lyrics.kugou.com/download (both)
 * - Hash lookup: https://krcs.kugou.com/search (both)
 * - Response parsing: Both decode base64 LRC content
 */

import type { LyricsProvider, TrackQuery } from '../types';
import { parseAnyLrc } from '../parsers/lrc.parser';
import { linesToLrc } from '../parsers/lrc.parser';

export const KuGouProvider = {
  name: 'KuGou',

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
      const cleanTitle = title.trim().replace(/[(（].*?[)）]/g, '');
      const searchUrl = new URL('https://songsearch.kugou.com/song_search_v2');
      searchUrl.searchParams.set('keyword', `${artist} ${cleanTitle}`.trim());
      searchUrl.searchParams.set('page', '1');
      searchUrl.searchParams.set('pagesize', '5');

      const searchRes = await fetch(searchUrl.toString(), {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal,
      });

      if (!searchRes.ok) return null;
      const searchJson: any = await searchRes.json();
      const songs: any[] = searchJson?.data?.lists || [];
      if (songs.length === 0) return null;

      // Find best match by duration
      let bestSong = songs[0];
      if (durationSec && durationSec > 0) {
        const validSongs = songs.filter(s =>
          Math.abs((s.Duration ? Number(s.Duration) : 0) - durationSec * 1000) <= 10000
        );
        if (validSongs.length > 0) {
          bestSong = validSongs.reduce((prev, curr) =>
            Math.abs((curr.Duration || 0) - durationSec * 1000) < Math.abs((prev.Duration || 0) - durationSec * 1000) ? curr : prev
          );
        }
      }

      if (!bestSong?.FileHash) return null;

      // Get lyrics by hash
      const lyrics = await this.queryKuGouByHash(bestSong.FileHash, signal);
      return lyrics;
    } catch (e) {
      return null;
    }
  },

  async queryKuGouByHash(hash: string, signal?: AbortSignal): Promise<string | null> {
    try {
      const hashUrl = new URL('https://krcs.kugou.com/search');
      hashUrl.searchParams.set('ver', '1');
      hashUrl.searchParams.set('man', 'yes');
      hashUrl.searchParams.set('client', 'mobi');
      hashUrl.searchParams.set('hash', hash);

      const hashRes = await fetch(hashUrl.toString(), { signal });
      if (!hashRes.ok) return null;
      const hashJson: any = await hashRes.json();
      const candidate = hashJson?.candidates?.[0];
      if (!candidate?.id || !candidate?.accesskey) return null;

      const downloadUrl = new URL('https://lyrics.kugou.com/download');
      downloadUrl.searchParams.set('fmt', 'lrc');
      downloadUrl.searchParams.set('charset', 'utf8');
      downloadUrl.searchParams.set('client', 'pc');
      downloadUrl.searchParams.set('ver', '1');
      downloadUrl.searchParams.set('id', String(candidate.id));
      downloadUrl.searchParams.set('accesskey', String(candidate.accesskey));

      const dlRes = await fetch(downloadUrl.toString(), { signal });
      if (!dlRes.ok) return null;
      const dlJson: any = await dlRes.json();
      if (!dlJson?.content) return null;

      const lrcDecoded = Buffer.from(dlJson.content, 'base64').toString('utf8');
      const { parseAnyLrc } = await import('../parsers/lrc.parser');
      const { linesToLrc } = await import('../parsers/lrc.parser');
      const parsed = parseAnyLrc(lrcDecoded);
      return linesToLrc(parsed.lines);
    } catch (e) {
      return null;
    }
  },
};

export default KuGouProvider;