import { load } from 'cheerio';

import type { LyricsLine, LyricsResult, LyricsWord } from '../../types/music.types';
import { MetadataCleaner } from '../cleaner/metadata.cleaner';
import { innertubeService } from '../innertube/innertube.service';
import { linesToEnhancedLrc, parseAnyLrc } from './lrc.parser';
import { parseTTML } from './ttml.parser';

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

export class LyricsService {
  private inFlightRequests = new Map<string, Promise<LyricsResult>>();
  private lruCache = new Map<string, LyricsResult>();
  private readonly MAX_CACHE_SIZE = 100;

  // YouLyPlus mirrors (KPoe API) + local/custom self-hosted instance
  private readonly YOULY_SERVERS = [
    ...(process.env.YOULYPLUS_URL ? [process.env.YOULYPLUS_URL.trim()] : []),
    'http://127.0.0.1:8080',
    'https://lyricsplus.binimum.org',
    'https://lyricsplus.prjktla.my.id',
    'https://lyricsplus.atomix.one',
    'https://lyricsplus.prjktla.workers.dev',
    'https://lyricsplus-seven.vercel.app',
    'https://lyrics-plus-backend.vercel.app'
  ];
  private lastWorkingYouLyServer: string | null = null;

  /**
   * Main entry point for lyrics retrieval.
   * Manages in-flight deduplication and parallel multi-provider racing matching Echo-Music.
   */
  async getLyrics(
    title: string,
    artist = '',
    duration?: number,
    videoId?: string,
    enabledSources?: string[]
  ): Promise<LyricsResult> {
    const sourcesKey = enabledSources && enabledSources.length > 0 ? enabledSources.join(',') : 'default';
    const cacheKey = `${title.trim().toLowerCase()}:${artist.trim().toLowerCase()}:${duration ? Math.round(duration) : 0}:${videoId || ''}:${sourcesKey}`;
    const cached = this.lruCache.get(cacheKey);
    if (cached) return cached;

    const existing = this.inFlightRequests.get(cacheKey);
    if (existing) return existing;

    const requestPromise = this.resolveLyrics(title, artist, duration, videoId, enabledSources)
      .then((res) => {
        if (res && (res.synced || res.plainLyrics)) {
          if (this.lruCache.size >= this.MAX_CACHE_SIZE) {
            const first = this.lruCache.keys().next().value;
            if (first) this.lruCache.delete(first);
          }
          this.lruCache.set(cacheKey, res);
        }
        return res;
      })
      .finally(() => {
        this.inFlightRequests.delete(cacheKey);
      });

    this.inFlightRequests.set(cacheKey, requestPromise);
    return requestPromise;
  }

  private async resolveLyrics(
    title: string,
    artist = '',
    duration?: number,
    videoId?: string,
    enabledSources?: string[]
  ): Promise<LyricsResult> {
    let resolvedTitle = title.trim();
    let resolvedArtist = artist.trim();
    let nextData: any = null;

    // Resolve missing metadata from YouTube Music if videoId is provided
    if ((!resolvedTitle || !resolvedArtist) && videoId) {
      try {
        nextData = await innertubeService.next(videoId);
        const item =
          nextData?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
            ?.watchNextTabbedResultsRenderer?.tabs?.[0]?.tabRenderer?.content
            ?.musicQueueRenderer?.content?.playlistPanelRenderer?.contents?.[0]
            ?.playlistPanelVideoRenderer;

        if (item) {
          if (!resolvedTitle) {
            resolvedTitle = item.title?.runs?.[0]?.text || '';
          }
          if (!resolvedArtist) {
            resolvedArtist = item.longBylineText?.runs?.[0]?.text || '';
          }
        }
      } catch {
        // Continue with whatever info we have
      }
    }

    const cleaned = MetadataCleaner.clean(resolvedTitle, resolvedArtist);
    const searchTitle = cleaned.cleanTitle || resolvedTitle;
    const searchArtist = cleaned.primaryArtist || resolvedArtist;

    // Concurrently race providers matching Echo-Music LyricsHelper
    return this.fetchFirstSyncedLyrics(searchTitle, searchArtist, duration, videoId, nextData, enabledSources);
  }

  private async fetchFirstSyncedLyrics(
    title: string,
    artist: string,
    duration?: number,
    videoId?: string,
    nextData?: any,
    enabledSources?: string[]
  ): Promise<LyricsResult> {
    const allProviders: { name: string; run: () => Promise<LyricsResult | null> }[] = [
      { name: 'YouLyPlus', run: () => this.queryYouLyPlus(title, artist, duration, videoId) },
      { name: 'Paxsenix', run: () => this.queryPaxsenix(title, artist, duration) },
      { name: 'Unison', run: () => this.queryUnison(title, artist, duration, videoId) },
      { name: 'BetterLyrics', run: () => this.queryBetterLyrics(title, artist, duration) },
      { name: 'SimpMusic', run: () => this.querySimpMusic(videoId, duration, title, artist) },
      { name: 'LrcLib', run: () => this.queryLrcLib(title, artist, duration) },
      { name: 'KuGou', run: () => this.queryKuGou(title, artist, duration) },
      ...(videoId ? [{ name: 'YouTubeSubtitle', run: () => this.queryYouTubeTranscript(videoId) }] : []),
      ...(videoId ? [{ name: 'YouTubeMusic', run: () => this.queryYouTubeOfficial(videoId, nextData) }] : []),
      { name: 'Genius', run: () => this.queryGeniusResult(title, artist) },
      { name: 'LyricsOvh', run: () => this.queryLyricsOvhResult(title, artist) },
    ];

    let providers = allProviders;
    if (enabledSources && enabledSources.length > 0) {
      const normalizedSources = enabledSources.map((s) => s.toLowerCase().replace(/[^a-z0-9]/g, ''));
      const filtered = allProviders.filter((p) => {
        const normName = p.name.toLowerCase().replace(/[^a-z0-9]/g, '');
        return normalizedSources.some((s) => s.includes(normName) || normName.includes(s));
      });
      if (filtered.length > 0) {
        providers = filtered.sort((a, b) => {
          const normA = a.name.toLowerCase().replace(/[^a-z0-9]/g, '');
          const normB = b.name.toLowerCase().replace(/[^a-z0-9]/g, '');
          const idxA = normalizedSources.findIndex((s) => s.includes(normA) || normA.includes(s));
          const idxB = normalizedSources.findIndex((s) => s.includes(normB) || normB.includes(s));
          return (idxA >= 0 ? idxA : 999) - (idxB >= 0 ? idxB : 999);
        });
      }
    }

    return new Promise<LyricsResult>((resolve) => {
      let settledCount = 0;
      let isResolved = false;
      const receivedUnsynced: LyricsResult[] = [];

      providers.forEach(async (p) => {
        try {
          const res = await Promise.race([
            p.run(),
            new Promise<null>((r) => setTimeout(() => r(null), 5500))
          ]);

          if (isResolved) return;

          if (res && res.synced && res.syncedLyrics && res.syncedLyrics.length > 0) {
            isResolved = true;
            resolve(res);
            return;
          }

          if (res && (res.plainLyrics || (res.rawLrc && res.rawLrc.trim()))) {
            receivedUnsynced.push(res);
          }
        } catch {
          // Provider failure ignored
        } finally {
          settledCount++;
          if (!isResolved && settledCount >= providers.length) {
            isResolved = true;
            if (receivedUnsynced.length > 0) {
              resolve(receivedUnsynced[0]);
            } else {
              resolve({
                source: 'none',
                synced: false,
                plainLyrics: null,
                syncedLyrics: null,
                rawLrc: null,
                wordSynced: false
              });
            }
          }
        }
      });
    });
  }

  // === Provider 1: YouLyPlus (KPoe Multi-Mirror Racing) ===

  public async queryYouLyPlus(
    title: string,
    artist: string,
    duration?: number,
    videoId?: string
  ): Promise<LyricsResult | null> {
    const servers = this.lastWorkingYouLyServer
      ? [this.lastWorkingYouLyServer, ...this.YOULY_SERVERS.filter((s) => s !== this.lastWorkingYouLyServer)]
      : [...this.YOULY_SERVERS];

    const fetchServer = async (server: string): Promise<{ server: string; data: any } | null> => {
      try {
        const url = new URL(`${server.replace(/\/+$/, '')}/v2/lyrics/get`);
        url.searchParams.set('title', title);
        if (artist) url.searchParams.set('artist', artist);
        if (duration) url.searchParams.set('duration', Math.round(duration).toString());
        if (videoId) url.searchParams.set('id', videoId);

        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 4000);
        const res = await fetch(url.toString(), {
          headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
          signal: ctrl.signal
        });
        clearTimeout(tid);

        if (!res.ok) return null;
        const data = await res.json();
        return { server, data };
      } catch {
        return null;
      }
    };

    // Race all servers in parallel
    const promises = servers.map(fetchServer);
    const results = await Promise.allSettled(promises);

    for (const r of results) {
      if (r.status !== 'fulfilled' || !r.value) continue;
      const { server, data } = r.value;
      if (!data) continue;

      let lrcStr: string | null = null;
      let hasWordCues = false;

      if (data.syncedLyrics && typeof data.syncedLyrics === 'string' && data.syncedLyrics.trim()) {
        lrcStr = data.syncedLyrics;
      } else if (Array.isArray(data.lyrics) && data.lyrics.length > 0) {
        const converted = this.convertYouLyItemsToLrc(data.lyrics);
        lrcStr = converted.lrc;
        hasWordCues = converted.hasWordCues;
      } else if (data.plainLyrics && typeof data.plainLyrics === 'string') {
        lrcStr = data.plainLyrics;
      }

      if (lrcStr && lrcStr.trim()) {
        this.lastWorkingYouLyServer = server;
        const parsed = parseAnyLrc(lrcStr);
        if (parsed.lines.length > 0) {
          return {
            source: 'YouLyPlus',
            synced: true,
            wordSynced: hasWordCues || parsed.isEnhanced,
            plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
            syncedLyrics: parsed.lines,
            rawLrc: lrcStr
          };
        }
        return {
          source: 'YouLyPlus',
          synced: false,
          wordSynced: false,
          plainLyrics: lrcStr.trim(),
          syncedLyrics: null,
          rawLrc: lrcStr.trim()
        };
      }
    }
    return null;
  }

  private convertYouLyItemsToLrc(items: any[]): { lrc: string; hasWordCues: boolean } {
    let hasWordCues = false;
    const lines = items.map((item) => {
      const lineTime = item.time || 0;
      const isBg = Array.isArray(item.syllabus) && item.syllabus.some((s: any) => s.isBackground);
      const bgMarker = isBg ? '{bg}' : '';
      const min = Math.floor(lineTime / 60000);
      const sec = Math.floor((lineTime % 60000) / 1000);
      const ms = lineTime % 1000;
      const lineTimestamp = `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(3, '0')}]`;

      if (Array.isArray(item.syllabus) && item.syllabus.length > 0) {
        hasWordCues = true;
        let lineBody = `${lineTimestamp}${bgMarker}`;
        for (const syl of item.syllabus) {
          const sMin = Math.floor((syl.time || 0) / 60000);
          const sSec = Math.floor(((syl.time || 0) % 60000) / 1000);
          const sMs = (syl.time || 0) % 1000;
          lineBody += `<${String(sMin).padStart(2, '0')}:${String(sSec).padStart(2, '0')}.${String(sMs).padStart(3, '0')}>${syl.text || ''} `;
        }
        return lineBody.trim();
      }
      return `${lineTimestamp}${bgMarker}${item.text || ''}`;
    });
    return { lrc: lines.join('\n'), hasWordCues };
  }

  // === Provider 2: Paxsenix (Apple Music Search & Lyrics) ===

  public async queryPaxsenix(
    title: string,
    artist: string,
    duration?: number
  ): Promise<LyricsResult | null> {
    try {
      const searchUrl = new URL('https://lyrics.paxsenix.org/apple-music/search');
      searchUrl.searchParams.set('q', `${title} ${artist}`.trim());

      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 4000);
      const res = await fetch(searchUrl.toString(), {
        headers: { 'User-Agent': 'echomusic/1.0' },
        signal: ctrl.signal
      });
      clearTimeout(tid);

      if (!res.ok) return null;
      const results: any[] = await res.json();
      if (!Array.isArray(results) || results.length === 0) return null;

      const durationMs = duration ? duration * 1000 : 0;
      const cleanTargetTitle = title.replace(/\s*\(.*?\)|\s*\[.*?\]/g, '').toLowerCase().trim();

      const scored = results.map((item) => {
        let score = 0;
        if (durationMs > 0 && item.duration) {
          const diff = Math.abs(item.duration - durationMs);
          if (diff <= 2000) score += 100;
          else if (diff <= 5000) score += 50;
          else if (diff <= 10000) score += 10;
          else score -= 50;
        }

        const itemTitle = (item.displayName || '').replace(/\s*\(.*?\)|\s*\[.*?\]/g, '').toLowerCase().trim();
        if (itemTitle === cleanTargetTitle) score += 80;
        else if (itemTitle.includes(cleanTargetTitle) || cleanTargetTitle.includes(itemTitle)) score += 40;

        return { item, score };
      });

      scored.sort((a, b) => b.score - a.score);
      const topCandidates = scored.slice(0, 3).map((s) => s.item);

      for (const cand of topCandidates) {
        if (!cand?.id) continue;
        const res = await this.queryPaxsenixById(cand.id);
        if (res) return res;
      }
    } catch {
      // Fall through
    }
    return null;
  }

  public async queryPaxsenixById(id: string): Promise<LyricsResult | null> {
    try {
      const lyricsUrl = `https://lyrics.paxsenix.org/apple-music/lyrics?id=${encodeURIComponent(id)}`;
      const lyricRes = await fetch(lyricsUrl, {
        headers: { 'User-Agent': 'echomusic/1.0' }
      });
      if (!lyricRes.ok) return null;

      const lyricData: any = await lyricRes.json();
      if (!lyricData) return null;

      if (lyricData.ttmlContent && typeof lyricData.ttmlContent === 'string' && lyricData.ttmlContent.includes('<tt')) {
        const parsed = parseTTML(lyricData.ttmlContent);
        if (parsed && parsed.lines.length > 0) {
          return {
            source: 'Paxsenix',
            synced: true,
            wordSynced: parsed.hasWordCues,
            plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
            syncedLyrics: parsed.lines,
            rawLrc: linesToEnhancedLrc(parsed.lines)
          };
        }
      }

      const elrc = lyricData.elrcMultiPerson || lyricData.elrc;
      if (elrc && typeof elrc === 'string' && elrc.trim()) {
        const parsed = parseAnyLrc(elrc);
        if (parsed.lines.length > 0) {
          return {
            source: 'Paxsenix',
            synced: true,
            wordSynced: parsed.isEnhanced,
            plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
            syncedLyrics: parsed.lines,
            rawLrc: elrc
          };
        }
      }

      if (Array.isArray(lyricData.content) && lyricData.content.length > 0) {
        const lines: LyricsLine[] = [];
        for (const line of lyricData.content) {
          const timeMs = line.timestamp || 0;
          const wordsList: LyricsWord[] = [];
          const textParts: string[] = [];

          if (Array.isArray(line.text)) {
            for (const w of line.text) {
              const wText = w.text || '';
              textParts.push(wText);
              wordsList.push({
                word: wText,
                timeMs: w.timestamp || timeMs,
                endMs: w.endtime || (w.timestamp ? w.timestamp + 300 : timeMs + 300)
              });
            }
          }

          const lineText = textParts.join(' ').trim();
          if (lineText) {
            const minutes = Math.floor(timeMs / 60000);
            const seconds = Math.floor((timeMs % 60000) / 1000);
            const millis = Math.floor((timeMs % 1000) / 10);
            const timestamp = `[${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(2, '0')}]`;

            lines.push({
              timeMs,
              timestamp,
              text: lineText,
              words: wordsList.length > 0 ? wordsList : undefined
            });
          }
        }

        if (lines.length > 0) {
          return {
            source: 'Paxsenix',
            synced: true,
            wordSynced: lyricData.type === 'Syllable',
            plainLyrics: lines.map((l) => l.text).join('\n'),
            syncedLyrics: lines,
            rawLrc: linesToEnhancedLrc(lines)
          };
        }
      }
    } catch {
      // Fall through
    }
    return null;
  }

  // === Provider 3: Unison (Community Portato & TTML) ===

  public async queryUnison(
    title: string,
    artist: string,
    duration?: number,
    videoId?: string
  ): Promise<LyricsResult | null> {
    const fetchFromUrl = async (url: URL): Promise<LyricsResult | null> => {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 4000);
        const res = await fetch(url.toString(), { signal: ctrl.signal });
        clearTimeout(tid);

        if (!res.ok) return null;
        const body: any = await res.json();
        const raw = body?.data?.lyrics;
        if (!raw || typeof raw !== 'string') return null;

        if (raw.includes('<tt')) {
          const parsed = parseTTML(raw);
          if (parsed && parsed.lines.length > 0) {
            return {
              source: 'Unison',
              synced: true,
              wordSynced: parsed.hasWordCues,
              plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
              syncedLyrics: parsed.lines,
              rawLrc: linesToEnhancedLrc(parsed.lines)
            };
          }
        }

        const lrcParsed = parseAnyLrc(raw);
        if (lrcParsed.lines.length > 0) {
          return {
            source: 'Unison',
            synced: true,
            wordSynced: lrcParsed.isEnhanced,
            plainLyrics: lrcParsed.lines.map((l) => l.text).join('\n'),
            syncedLyrics: lrcParsed.lines,
            rawLrc: raw
          };
        }
      } catch {
        // Fall through
      }
      return null;
    };

    if (videoId) {
      const vUrl = new URL('https://unison.boidu.dev/lyrics');
      vUrl.searchParams.set('v', videoId);
      const vRes = await fetchFromUrl(vUrl);
      if (vRes) return vRes;
    }

    const metaUrl = new URL('https://unison.boidu.dev/lyrics');
    metaUrl.searchParams.set('song', title);
    if (artist) metaUrl.searchParams.set('artist', artist);
    if (duration) metaUrl.searchParams.set('duration', Math.round(duration).toString());
    return fetchFromUrl(metaUrl);
  }

  // === Provider 4: BetterLyrics (Portato TTML) ===

  public async queryBetterLyrics(
    title: string,
    artist: string,
    duration?: number
  ): Promise<LyricsResult | null> {
    try {
      const url = new URL('https://lyrics-api.boidu.dev/getLyrics');
      url.searchParams.set('s', title);
      if (artist) url.searchParams.set('a', artist);
      if (duration) url.searchParams.set('d', Math.round(duration).toString());

      const ctrl = new AbortController();
      const tid = setTimeout(() => ctrl.abort(), 4000);
      const res = await fetch(url.toString(), {
        headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: ctrl.signal
      });
      clearTimeout(tid);

      if (!res.ok) return null;
      const body = await res.text();
      if (!body || /"error"\s*:/.test(body.slice(0, 100))) return null;

      let ttmlStr = body;
      try {
        const json = JSON.parse(body);
        if (json.ttml) ttmlStr = json.ttml;
        else if (json.lyrics) ttmlStr = json.lyrics;
      } catch {}

      if (ttmlStr.includes('<tt')) {
        const parsed = parseTTML(ttmlStr);
        if (parsed && parsed.lines.length > 0) {
          return {
            source: 'BetterLyrics',
            synced: true,
            wordSynced: parsed.hasWordCues,
            plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
            syncedLyrics: parsed.lines,
            rawLrc: linesToEnhancedLrc(parsed.lines)
          };
        }
      }

      const lrcParsed = parseAnyLrc(ttmlStr);
      if (lrcParsed.lines.length > 0) {
        return {
          source: 'BetterLyrics',
          synced: true,
          wordSynced: lrcParsed.isEnhanced,
          plainLyrics: lrcParsed.lines.map((l) => l.text).join('\n'),
          syncedLyrics: lrcParsed.lines,
          rawLrc: ttmlStr
        };
      }
    } catch {
      // Fall through
    }
    return null;
  }

  // === Provider 5: SimpMusic (YouTube Music Lyrics API) ===

  public async querySimpMusic(
    videoId?: string,
    duration?: number,
    title?: string,
    artist?: string
  ): Promise<LyricsResult | null> {
    const urls: string[] = [];
    if (videoId) {
      urls.push(`https://api-lyrics.simpmusic.org/v1/${videoId}`);
      urls.push(`https://vivi-yt-music-server.onrender.com/v1/${videoId}`);
    } else if (title) {
      const q = encodeURIComponent(`${title} ${artist || ''}`.trim());
      urls.push(`https://api-lyrics.simpmusic.org/v1/search?q=${q}`);
      urls.push(`https://vivi-yt-music-server.onrender.com/v1/search?q=${q}`);
    }

    for (const u of urls) {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 4000);
        const res = await fetch(u, {
          headers: {
            Accept: 'application/json',
            'User-Agent': 'SimpMusicLyrics/1.0'
          },
          signal: ctrl.signal
        });
        clearTimeout(tid);

        if (!res.ok) continue;
        const apiRes: any = await res.json();
        if (!apiRes || !apiRes.success || !Array.isArray(apiRes.data) || apiRes.data.length === 0) {
          continue;
        }

        const tracks: any[] = apiRes.data;
        let bestTrack = tracks[0];
        if (duration && duration > 0) {
          const validTracks = tracks.filter((t) => Math.abs((t.duration || t.durationSeconds || 0) - duration) <= 10);
          if (validTracks.length > 0) {
            bestTrack = validTracks.reduce((prev, curr) =>
              Math.abs((curr.duration || curr.durationSeconds || 0) - duration) < Math.abs((prev.duration || prev.durationSeconds || 0) - duration) ? curr : prev
            );
          }
        }

        const rawLrc = bestTrack?.richSyncLyrics || bestTrack?.syncedLyrics || bestTrack?.plainLyrics || bestTrack?.plainLyric;
        if (rawLrc && typeof rawLrc === 'string' && rawLrc.trim()) {
          const parsed = parseAnyLrc(rawLrc);
          if (parsed.lines.length > 0) {
            return {
              source: 'SimpMusic',
              synced: true,
              wordSynced: !!bestTrack.richSyncLyrics || parsed.isEnhanced,
              plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
              syncedLyrics: parsed.lines,
              rawLrc
            };
          }
          return {
            source: 'SimpMusic',
            synced: false,
            wordSynced: false,
            plainLyrics: rawLrc.trim(),
            syncedLyrics: null,
            rawLrc: rawLrc.trim()
          };
        }
      } catch {
        // Try fallback
      }
    }
    return null;
  }

  // === Provider 6: LRCLIB (Exact & Fuzzy Search) ===

  public async queryLrcLib(
    title: string,
    artist: string,
    duration?: number
  ): Promise<LyricsResult | null> {
    const queryParams: Record<string, string> = {
      track_name: title,
      artist_name: artist
    };
    if (duration) queryParams.duration = Math.round(duration).toString();

    // 1. Try exact get
    try {
      const exactUrl = new URL('https://lrclib.net/api/get');
      for (const [k, v] of Object.entries(queryParams)) {
        exactUrl.searchParams.set(k, v);
      }

      const exactRes = await fetch(exactUrl.toString(), {
        headers: { 'User-Agent': 'EchoMusic/1.0' }
      });

      if (exactRes.ok) {
        const exactData: LrcLibTrack = await exactRes.json();
        if (exactData.syncedLyrics) {
          const parsed = parseAnyLrc(exactData.syncedLyrics);
          return {
            source: 'lrclib.net',
            synced: true,
            wordSynced: parsed.isEnhanced,
            plainLyrics: exactData.plainLyrics || parsed.lines.map((l) => l.text).join('\n'),
            syncedLyrics: parsed.lines,
            rawLrc: exactData.syncedLyrics
          };
        }
      }
    } catch {
      // Fall through to search
    }

    // 2. Try search
    try {
      const searchUrl = new URL('https://lrclib.net/api/search');
      searchUrl.searchParams.set('track_name', title);
      if (artist) searchUrl.searchParams.set('artist_name', artist);

      const searchRes = await fetch(searchUrl.toString(), {
        headers: { 'User-Agent': 'EchoMusic/1.0' }
      });

      if (searchRes.ok) {
        const searchData: LrcLibTrack[] = await searchRes.json();
        if (Array.isArray(searchData) && searchData.length > 0) {
          const synced = searchData.filter((t) => t.syncedLyrics);
          if (synced.length > 0) {
            let bestTrack = synced[0];
            if (duration && duration > 0) {
              bestTrack = synced.reduce((prev, curr) => {
                const prevDiff = Math.abs((prev.duration || 0) - duration);
                const currDiff = Math.abs((curr.duration || 0) - duration);
                return currDiff < prevDiff ? curr : prev;
              }, synced[0]);
            }

            if (bestTrack.syncedLyrics) {
              const parsed = parseAnyLrc(bestTrack.syncedLyrics);
              return {
                source: 'lrclib.net',
                synced: true,
                wordSynced: parsed.isEnhanced,
                plainLyrics: bestTrack.plainLyrics || parsed.lines.map((l) => l.text).join('\n'),
                syncedLyrics: parsed.lines,
                rawLrc: bestTrack.syncedLyrics
              };
            }
          }
        }
      }
    } catch {
      // Ignore
    }
    return null;
  }

  // === Provider 7: KuGou (CJK LRC) ===

  public async queryKuGou(
    title: string,
    artist: string,
    duration?: number
  ): Promise<LyricsResult | null> {
    const cleanTitle = title.replace(/[(（].*?[)）]/g, '').trim() || title;
    const durationTol = 8;

    try {
      const searchUrl = new URL('https://mobileservice.kugou.com/api/v3/search/song');
      searchUrl.searchParams.set('version', '9108');
      searchUrl.searchParams.set('plat', '0');
      searchUrl.searchParams.set('pagesize', '8');
      searchUrl.searchParams.set('showtype', '0');
      searchUrl.searchParams.set('keyword', `${artist} ${cleanTitle}`.trim());

      const searchRes = await fetch(searchUrl.toString());
      if (!searchRes.ok) return null;
      const searchJson: any = await searchRes.json();
      const songs: any[] = searchJson?.data?.info || [];
      if (songs.length === 0) return null;

      const song = songs.find(
        (s) => !duration || Math.abs((s.duration || 0) - duration) <= durationTol
      );
      if (!song?.hash) return null;

      const lrcDecoded = await this.queryKuGouByHash(song.hash, duration);
      if (!lrcDecoded) return null;
      const parsed = parseAnyLrc(lrcDecoded);

      if (parsed.lines.length > 0) {
        return {
          source: 'KuGou',
          synced: true,
          wordSynced: parsed.isEnhanced,
          plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
          syncedLyrics: parsed.lines,
          rawLrc: lrcDecoded
        };
      }
    } catch {
      // Ignore
    }
    return null;
  }

  public async queryKuGouByHash(hash: string, duration?: number): Promise<string | null> {
    try {
      const durationTol = 8;
      const hashUrl = new URL('https://lyrics.kugou.com/search');
      hashUrl.searchParams.set('ver', '1');
      hashUrl.searchParams.set('man', 'yes');
      hashUrl.searchParams.set('client', 'pc');
      hashUrl.searchParams.set('hash', hash);

      const hashRes = await fetch(hashUrl.toString());
      if (!hashRes.ok) return null;
      const hashJson: any = await hashRes.json();
      const candidates: any[] = hashJson?.candidates || [];
      const candidate = candidates.find(
        (c) =>
          !duration ||
          !c.duration ||
          Math.abs(c.duration / 1000 - duration) <= durationTol
      ) || candidates[0];
      if (!candidate?.id || !candidate?.accesskey) return null;

      const downloadUrl = new URL('https://lyrics.kugou.com/download');
      downloadUrl.searchParams.set('fmt', 'lrc');
      downloadUrl.searchParams.set('charset', 'utf8');
      downloadUrl.searchParams.set('client', 'pc');
      downloadUrl.searchParams.set('ver', '1');
      downloadUrl.searchParams.set('id', candidate.id);
      downloadUrl.searchParams.set('accesskey', candidate.accesskey);

      const dlRes = await fetch(downloadUrl.toString());
      if (!dlRes.ok) return null;
      const dlJson: any = await dlRes.json();
      if (!dlJson?.content) return null;

      return Buffer.from(dlJson.content, 'base64').toString('utf8');
    } catch {
      return null;
    }
  }

  // === Provider 8: YouTube Transcript / Captions ===

  public async queryYouTubeTranscript(videoId: string): Promise<LyricsResult | null> {
    try {
      const transcriptData = await innertubeService.getTranscript(videoId);
      const cues =
        transcriptData?.actions?.[0]?.updateEngagementPanelAction?.content
          ?.transcriptRenderer?.content?.transcriptSearchPanelRenderer?.body
          ?.transcriptSegmentListRenderer?.initialSegments;

      if (Array.isArray(cues) && cues.length > 0) {
        const lines: LyricsLine[] = [];
        const plainTextList: string[] = [];

        for (const cue of cues) {
          const segment = cue.transcriptSegmentRenderer;
          if (!segment) continue;

          const text = segment.snippet?.runs?.map((r: any) => r.text).join('') || '';
          const startMs = parseInt(segment.startMs || '0', 10);
          const totalSec = Math.floor(startMs / 1000);
          const min = Math.floor(totalSec / 60);
          const sec = totalSec % 60;
          const ms = Math.floor((startMs % 1000) / 10);

          const timestamp = `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}]`;

          lines.push({
            timeMs: startMs,
            timestamp,
            text
          });
          plainTextList.push(text);
        }

        if (lines.length > 0) {
          return {
            source: 'YouTubeSubtitle',
            synced: true,
            plainLyrics: plainTextList.join('\n'),
            syncedLyrics: lines,
            rawLrc: lines.map((l) => `${l.timestamp}${l.text}`).join('\n'),
            wordSynced: false
          };
        }
      }
    } catch {
      // Transcript unavailable
    }
    return null;
  }

  // === Provider 9: YouTube Music Official Lyrics ===

  public async queryYouTubeOfficial(
    videoId: string,
    existingNextData?: any
  ): Promise<LyricsResult | null> {
    try {
      const nextData = existingNextData || (await innertubeService.next(videoId));
      const tabs =
        nextData?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
          ?.watchNextTabbedResultsRenderer?.tabs;
      const lyricsEndpoint = tabs?.[1]?.tabRenderer?.endpoint?.browseEndpoint;

      if (lyricsEndpoint?.browseId) {
        const browseLyrics = await innertubeService.browse(
          lyricsEndpoint.browseId,
          lyricsEndpoint.params
        );
        const runs =
          browseLyrics?.contents?.sectionListRenderer?.contents?.[0]
            ?.musicDescriptionShelfRenderer?.description?.runs;
        const officialText = runs?.map((r: any) => r.text).join('') || '';

        if (officialText.trim()) {
          return {
            source: 'YouTubeMusic',
            synced: false,
            plainLyrics: officialText.trim(),
            syncedLyrics: null,
            rawLrc: officialText.trim(),
            wordSynced: false
          };
        }
      }
    } catch {
      // Fall through
    }
    return null;
  }

  // === Fallbacks: Lyrics.ovh & Genius ===

  public async queryLyricsOvhResult(title: string, artist: string): Promise<LyricsResult | null> {
    if (!title || !artist) return null;
    try {
      const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const data: any = await res.json();
      if (data?.lyrics) {
        return {
          source: 'LyricsOvh',
          synced: false,
          plainLyrics: data.lyrics,
          syncedLyrics: null,
          rawLrc: data.lyrics,
          wordSynced: false
        };
      }
    } catch {
      // Fall through
    }
    return null;
  }

  public async queryGeniusResult(title: string, artist = ''): Promise<LyricsResult | null> {
    const searchQuery = `${artist} ${title}`.trim();
    if (!searchQuery) return null;

    try {
      const searchRes = await fetch(
        `https://genius.com/api/search/song?q=${encodeURIComponent(searchQuery)}&per_page=5`,
        {
          headers: {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
          }
        }
      );

      if (!searchRes.ok) return null;
      const data: any = await searchRes.json();
      const hits = data?.response?.sections?.[0]?.hits;
      if (!Array.isArray(hits) || hits.length === 0) return null;

      const songUrl = hits[0]?.result?.url;
      if (!songUrl) return null;

      const pageRes = await fetch(songUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
        }
      });

      if (!pageRes.ok) return null;
      const html = await pageRes.text();
      const $ = load(html.split('<br/>').join('\n'));

      const lyricsDiv = $('div.lyrics');
      if (lyricsDiv.length > 0) {
        const text = lyricsDiv.text().trim();
        if (text) {
          return {
            source: 'Genius',
            synced: false,
            plainLyrics: text,
            syncedLyrics: null,
            rawLrc: text,
            wordSynced: false
          };
        }
      }

      const containers = $('div[data-lyrics-container="true"]');
      if (containers.length > 0) {
        const sections: string[] = [];
        containers.each((_, el) => {
          $(el).find('[data-exclude-from-selection="true"]').remove();
          const t = $(el).text().trim();
          if (t) sections.push(t);
        });
        const combined = sections.join('\n\n').trim();
        if (combined) {
          return {
            source: 'Genius',
            synced: false,
            plainLyrics: combined,
            syncedLyrics: null,
            rawLrc: combined,
            wordSynced: false
          };
        }
      }
    } catch {
      // Ignore
    }
    return null;
  }
}

export const lyricsService = new LyricsService();
