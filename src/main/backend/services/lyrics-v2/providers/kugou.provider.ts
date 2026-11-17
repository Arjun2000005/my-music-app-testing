/**
 * KuGou Lyrics Provider
 *
 * Echo-Music reference: /home/arjun/Documents/Projects/Reference For MyMusic/Echo-Music/kugou/src/main/kotlin/com/music/kugou/KuGou.kt
 * Matches Echo-Music's KuGou implementation
 *
 * Endpoints:
 * - Search: https://mobileservice.kugou.com/api/v3/search/song
 * - Lyrics Search: https://lyrics.kugou.com/search
 * - Download: https://lyrics.kugou.com/download
 */

import type { TrackQuery } from '../types';
import { parseAnyLrc, linesToLrc } from '../index';

const PAGE_SIZE = 8;
const HEAD_CUT_LIMIT = 30;
const DURATION_TOLERANCE = 8;

interface KuGouSearchSong {
  hash: string;
  duration: number;
  [key: string]: any;
}

interface KuGouSearchResponse {
  data: {
    info: KuGouSearchSong[];
  };
}

interface KuGouLyricsSearchResponse {
  candidates: Array<{
    id: number;
    accesskey: string;
  }>;
}

interface KuGouDownloadResponse {
  content: string;
}

function normalizeTitle(title: string): string {
  return title
    .replace(/\(.*\)/g, '')
    .replace(/（.*）/g, '')
    .replace(/「.*」/g, '')
    .replace(/『.*』/g, '')
    .replace(/<.*>/g, '')
    .replace(/《.*》/g, '')
    .replace(/〈.*〉/g, '')
    .replace(/＜.*＞/g, '');
}

function normalizeArtist(artist: string): string {
  return artist
    .replace(/, /g, '、')
    .replace(/ & /g, '、')
    .replace(/\./g, '')
    .replace(/和/g, '、')
    .replace(/\(.*\)/g, '')
    .replace(/（.*）/g, '');
}

function generateKeyword(title: string, artist: string, album?: string): { title: string; artist: string; album?: string } {
  return {
    title: normalizeTitle(title),
    artist: normalizeArtist(artist),
    album,
  };
}

async function fetchJson<T>(url: URL, signal: AbortSignal | undefined): Promise<T | null> {
  const controller = new AbortController();
  if (signal) {
    signal.addEventListener('abort', () => controller.abort());
  }
  const timeoutId = setTimeout(() => controller.abort(), 5000);

  try {
    const res = await fetch(url.toString(), {
      headers: { 'User-Agent': 'Mozilla/5.0' },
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

function normalizeLrc(content: string): string {
  const lines = content.split('\n');
  const ACCEPTED_REGEX = /\[(\d\d):(\d\d)\.(\d{2,3})\].*/;
  const BANNED_REGEX = /.+].+[:：].+/;

  // Remove useless information such as singer, writer, composer, guitar, etc.
  let headCutLine = 0;
  for (let i = Math.min(HEAD_CUT_LIMIT, lines.length - 1); i >= 0; i--) {
    if (BANNED_REGEX.test(lines[i])) {
      headCutLine = i + 1;
      break;
    }
  }
  const filteredLines = lines.slice(headCutLine);

  var tailCutLine = 0;
  for (let i = Math.min(lines.length - HEAD_CUT_LIMIT, lines.length - 1); i >= 0; i--) {
    if (BANNED_REGEX.test(lines[lines.length - 1 - i])) {
      tailCutLine = i + 1;
      break;
    }
  }
  const finalLines = filteredLines.slice(0, filteredLines.length - tailCutLine);

  return finalLines
    .filter((line) => ACCEPTED_REGEX.test(line))
    .join('\n');
}

export const KuGouProvider = {
  name: 'KuGou',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { title, artist, durationSec, album } = query;
    if (!title || !artist) return null;

    try {
      const keyword = generateKeyword(title, artist, album ?? undefined);
      const searchQuery = `${keyword.title} - ${keyword.artist}${keyword.album ? ' ' + keyword.album : ''}`;

      // Search songs
      const songSearchUrl = new URL('https://mobileservice.kugou.com/api/v3/search/song');
      songSearchUrl.searchParams.set('version', '9108');
      songSearchUrl.searchParams.set('plat', '0');
      songSearchUrl.searchParams.set('pagesize', String(PAGE_SIZE));
      songSearchUrl.searchParams.set('showtype', '0');
      songSearchUrl.searchParams.set('keyword', searchQuery);

      const songSearchRes = await fetchJson<KuGouSearchResponse>(songSearchUrl, signal ?? undefined);
      if (!songSearchRes?.data?.info?.length) return null;

      // Find best match by duration
      let bestSong: KuGouSearchSong | null = null;
      for (const song of songSearchRes.data.info) {
        if (durationSec === undefined || durationSec === 0 || Math.abs(song.duration / 1000 - durationSec) <= DURATION_TOLERANCE) {
          bestSong = song;
          break;
        }
      }

      if (!bestSong) return null;

      // Search lyrics by hash
      const lyricsSearchUrl = new URL('https://lyrics.kugou.com/search');
      lyricsSearchUrl.searchParams.set('ver', '1');
      lyricsSearchUrl.searchParams.set('man', 'yes');
      lyricsSearchUrl.searchParams.set('client', 'pc');
      lyricsSearchUrl.searchParams.set('hash', bestSong.hash);

      const lyricsSearchRes = await fetchJson<KuGouLyricsSearchResponse>(lyricsSearchUrl, signal ?? undefined);
      const candidate = lyricsSearchRes?.candidates?.[0];
      if (!candidate?.id || !candidate?.accesskey) return null;

      // Download lyrics
      const downloadUrl = new URL('https://lyrics.kugou.com/download');
      downloadUrl.searchParams.set('fmt', 'lrc');
      downloadUrl.searchParams.set('charset', 'utf8');
      downloadUrl.searchParams.set('client', 'pc');
      downloadUrl.searchParams.set('ver', '1');
      downloadUrl.searchParams.set('id', String(candidate.id));
      downloadUrl.searchParams.set('accesskey', String(candidate.accesskey));

      const downloadRes = await fetchJson<KuGouDownloadResponse>(downloadUrl, signal ?? undefined);
      if (!downloadRes?.content) return null;

      const lrcDecoded = Buffer.from(downloadRes.content, 'base64').toString('utf8');
      const normalizedLrc = normalizeLrc(lrcDecoded);
      const parsed = parseAnyLrc(normalizedLrc);
      return linesToLrc(parsed.lines);
    } catch (e) {
      return null;
    }
  },
};

export default KuGouProvider;