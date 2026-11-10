import { load } from 'cheerio';
import * as fs from 'fs';
import * as path from 'path';

import type { LyricsLine, LyricsResult, LyricsWord } from '../../types/music.types';

import { artistForSearch, forLyricsSearch, MetadataCleaner } from '../cleaner/metadata.cleaner';
import { innertubeService } from '../innertube/innertube.service';
import { linesToEnhancedLrc, parseAnyLrc } from './lrc.parser';
import { formatTimeMs, parseTTML } from './ttml.parser';

interface LrcLibTrack {
    albumName?: string;
    artistName: string;
    duration: number;
    id: number;
    instrumental: boolean;
    plainLyrics?: string;
    syncedLyrics?: string;
    trackName: string;
}

export class LyricsService {
    private inFlightRequests = new Map<string, Promise<LyricsResult>>();
    private lastWorkingYouLyServer: null | string = null;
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
        'https://lyrics-plus-backend.vercel.app',
    ];

    /**
     * Main entry point for lyrics retrieval.
     * Manages in-flight deduplication and parallel multi-provider racing matching Lokal.
     */
    async getLyrics(
        title: string,
        artist = '',
        duration?: number,
        videoId?: string,
        enabledSources?: string[],
        filePath?: string,
        isrc?: string,
    ): Promise<LyricsResult> {
        if (duration && duration > 10000) {
            duration = Math.round(duration / 1000);
        }
        const sourcesKey =
            enabledSources && enabledSources.length > 0 ? enabledSources.join(',') : 'default';
        const cacheKey = `${title.trim().toLowerCase()}:${artist.trim().toLowerCase()}:${duration ? Math.round(duration) : 0}:${videoId || ''}:${filePath || ''}:${sourcesKey}`;
        const cached = this.lruCache.get(cacheKey);
        if (cached) return cached;

        const existing = this.inFlightRequests.get(cacheKey);
        if (existing) return existing;

        const requestPromise = this.resolveLyrics(
            title,
            artist,
            duration,
            videoId,
            enabledSources,
            filePath,
            isrc,
        )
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

    public async queryBetterLyrics(
        title: string,
        artist: string,
        duration?: number,
    ): Promise<LyricsResult | null> {
        try {
            const cleanTitle = forLyricsSearch(title);
            const cleanArtist = artistForSearch(artist);
            const url = new URL('https://lyrics-api.boidu.dev/getLyrics');
            url.searchParams.set('s', cleanTitle);
            if (cleanArtist) url.searchParams.set('a', cleanArtist);
            if (duration) url.searchParams.set('d', Math.round(duration).toString());

            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 4000);
            const res = await fetch(url.toString(), {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
                signal: ctrl.signal,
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
            } catch {
                // Not JSON, use raw body
            }

            if (ttmlStr.includes('<tt')) {
                const parsed = parseTTML(ttmlStr);
                if (parsed && parsed.lines.length > 0) {
                    if (duration && duration > 45) {
                        const lastLineSec = parsed.lines[parsed.lines.length - 1].timeMs / 1000;
                        if (lastLineSec < duration * 0.4 && parsed.lines.length < 20) {
                            return null;
                        }
                    }
                    return {
                        plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                        rawLrc: linesToEnhancedLrc(parsed.lines),
                        source: 'BetterLyrics',
                        synced: true,
                        syncedLyrics: parsed.lines,
                        wordSynced: parsed.hasWordCues,
                    };
                }
            }

            const lrcParsed = parseAnyLrc(ttmlStr);
            if (lrcParsed.lines.length > 0) {
                return {
                    plainLyrics: lrcParsed.lines.map((l) => l.text).join('\n'),
                    rawLrc: ttmlStr,
                    source: 'BetterLyrics',
                    synced: true,
                    syncedLyrics: lrcParsed.lines,
                    wordSynced: lrcParsed.isEnhanced,
                };
            }
        } catch {
            // Fall through
        }
        return null;
    }

    // === Provider: BetterLyrics Portato (QQ Music Karaoke) ===
    public async queryBetterLyricsQQ(
        title: string,
        artist: string,
        duration?: number,
    ): Promise<LyricsResult | null> {
        try {
            const cleanTitle = forLyricsSearch(title);
            const cleanArtist = artistForSearch(artist);
            const url = new URL('https://lyrics-api.boidu.dev/qq/getLyrics');
            url.searchParams.set('s', cleanTitle);
            if (cleanArtist) url.searchParams.set('a', cleanArtist);
            if (duration) url.searchParams.set('d', Math.round(duration).toString());

            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 4500);
            const res = await fetch(url.toString(), {
                headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
                signal: ctrl.signal,
            });
            clearTimeout(tid);

            if (!res.ok) return null;
            const body = await res.text();
            if (!body || /"error"\s*:/.test(body.slice(0, 100))) return null;

            let contentStr = body;
            try {
                const json = JSON.parse(body);
                if (json.ttml) contentStr = json.ttml;
                else if (json.lyrics) contentStr = json.lyrics;
                else if (json.data) contentStr = json.data;
            } catch {
                // Not JSON, use raw body
            }

            if (contentStr.includes('<tt')) {
                const parsed = parseTTML(contentStr);
                if (parsed && parsed.lines.length > 0) {
                    if (duration && duration > 45) {
                        const lastLineSec = parsed.lines[parsed.lines.length - 1].timeMs / 1000;
                        if (lastLineSec < duration * 0.4 && parsed.lines.length < 20) {
                            return null;
                        }
                    }
                    return {
                        plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                        rawLrc: linesToEnhancedLrc(parsed.lines),
                        source: 'BetterLyricsQQ',
                        synced: true,
                        syncedLyrics: parsed.lines,
                        wordSynced: parsed.hasWordCues,
                    };
                }
            }

            const lrcParsed = parseAnyLrc(contentStr);
            if (lrcParsed.lines.length > 0) {
                return {
                    plainLyrics: lrcParsed.lines.map((l) => l.text).join('\n'),
                    rawLrc: contentStr,
                    source: 'BetterLyricsQQ',
                    synced: true,
                    syncedLyrics: lrcParsed.lines,
                    wordSynced: lrcParsed.isEnhanced,
                };
            }
        } catch {
            // Fall through
        }
        return null;
    }

    // === Provider: BiniLyrics (Apple Music via ISRC / Catalogue) ===
    public async queryBiniLyrics(
        title: string,
        artist: string,
        duration?: number,
        isrc?: string,
    ): Promise<LyricsResult | null> {
        try {
            if (duration && duration > 10000) {
                duration = Math.round(duration / 1000);
            }
            const cleanTitle = forLyricsSearch(title);
            const cleanArtist = artistForSearch(artist);
            const url = new URL('https://lyrics-api.binimum.org/');
            if (isrc) {
                url.searchParams.set('isrc', isrc);
            } else {
                url.searchParams.set('track', cleanTitle);
                if (cleanArtist) url.searchParams.set('artist', cleanArtist);
                if (duration) url.searchParams.set('duration', Math.round(duration).toString());
            }

            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 4500);
            const res = await fetch(url.toString(), {
                headers: {
                    Accept: 'application/json, text/plain, */*',
                    'User-Agent': 'Lokal (https://github.com/lokal-music/Desktop)',
                },
                redirect: 'follow',
                signal: ctrl.signal,
            });
            clearTimeout(tid);

            if (!res.ok) return null;
            const data: any = await res.json();
            const items: any[] = Array.isArray(data) ? data : data?.results || [];
            if (items.length === 0) return null;

            const norm = (s: string) =>
                s
                    .toLowerCase()
                    .normalize('NFKD')
                    .replace(/[^\p{L}\p{N}]+/gu, ' ')
                    .trim();
            const targetTitle = norm(cleanTitle);
            const targetArtist = norm(cleanArtist);

            const isArtistMatch = (hitArtist: string, wantArtist: string) => {
                if (!hitArtist || !wantArtist) return false;
                if (
                    hitArtist === wantArtist ||
                    hitArtist.includes(wantArtist) ||
                    wantArtist.includes(hitArtist)
                ) {
                    return true;
                }
                // Known artist aliases
                if (
                    (wantArtist.includes('the weeknd') || wantArtist.includes('weeknd')) &&
                    hitArtist.includes('abel tesfaye')
                ) {
                    return true;
                }
                if (
                    wantArtist.includes('abel tesfaye') &&
                    (hitArtist.includes('the weeknd') || hitArtist.includes('weeknd'))
                ) {
                    return true;
                }
                return false;
            };

            const hasDurationMatch =
                duration && duration > 0
                    ? items.some((h) => h.duration && Math.abs(h.duration - duration) <= 8)
                    : false;

            let bestHit: any = null;
            let bestScore = -999;

            for (const hit of items) {
                let score = 0;
                const hitTitle = norm(forLyricsSearch(hit.track_name || ''));
                const hitArtist = norm(hit.artist_name || '');

                if (hitTitle === targetTitle) score += 40;
                else if (hitTitle.startsWith(targetTitle) || targetTitle.startsWith(hitTitle))
                    score += 20;
                else if (hitTitle.includes(targetTitle) || targetTitle.includes(hitTitle))
                    score += 10;
                else score -= 20;

                if (isArtistMatch(hitArtist, targetArtist)) {
                    score += 25;
                }

                if (duration && hit.duration) {
                    const diff = Math.abs(hit.duration - duration);
                    if (diff <= 3) score += 40;
                    else if (diff <= 6) score += 20;
                    else if (diff <= 10) score += 5;
                    else if (diff > 15) {
                        // Massive mismatch (e.g. 60s teaser snippet vs 204s album cut)
                        score -= hasDurationMatch ? 120 : 40;
                    }
                }

                // Balanced timing weights (matching Lokal: word=4, line=2, none=-10)
                if (hit.timing_type === 'word') score += 4;
                else if (hit.timing_type === 'line') score += 2;
                else if (hit.timing_type === 'none') score -= 10;

                if (score > bestScore) {
                    bestScore = score;
                    bestHit = hit;
                }
            }

            const ttmlUrl = bestHit?.lyricsUrl || bestHit?.ttml_url || bestHit?.url;
            if (!bestHit || bestScore < 0 || !ttmlUrl) return null;

            const ttmlCtrl = new AbortController();
            const ttmlTid = setTimeout(() => ttmlCtrl.abort(), 4500);
            const ttmlRes = await fetch(ttmlUrl, { signal: ttmlCtrl.signal });
            clearTimeout(ttmlTid);

            if (!ttmlRes.ok) return null;
            const ttml = await ttmlRes.text();
            if (!ttml || !ttml.includes('<tt')) return null;

            const parsed = parseTTML(ttml);
            if (parsed && parsed.lines.length > 0) {
                // Reject incomplete teaser snippets when full track duration is known
                if (duration && duration > 45) {
                    const lastLineSec = parsed.lines[parsed.lines.length - 1].timeMs / 1000;
                    if (lastLineSec < duration * 0.4 && parsed.lines.length < 20) {
                        return null;
                    }
                }

                return {
                    plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                    rawLrc: linesToEnhancedLrc(parsed.lines),
                    source: 'BiniLyrics',
                    synced: true,
                    syncedLyrics: parsed.lines,
                    wordSynced: parsed.hasWordCues,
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
                        'User-Agent':
                            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                    },
                },
            );

            if (!searchRes.ok) return null;
            const data: any = await searchRes.json();
            const hits = data?.response?.sections?.[0]?.hits;
            if (!Array.isArray(hits) || hits.length === 0) return null;

            const songUrl = hits[0]?.result?.url;
            if (!songUrl) return null;

            const pageRes = await fetch(songUrl, {
                headers: {
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
                },
            });

            if (!pageRes.ok) return null;
            const html = await pageRes.text();
            const $ = load(html.split('<br/>').join('\n'));

            const lyricsDiv = $('div.lyrics');
            if (lyricsDiv.length > 0) {
                const text = lyricsDiv.text().trim();
                if (text) {
                    return {
                        plainLyrics: text,
                        rawLrc: text,
                        source: 'Genius',
                        synced: false,
                        syncedLyrics: null,
                        wordSynced: false,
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
                        plainLyrics: combined,
                        rawLrc: combined,
                        source: 'Genius',
                        synced: false,
                        syncedLyrics: null,
                        wordSynced: false,
                    };
                }
            }
        } catch {
            // Ignore
        }
        return null;
    }

    public async queryKuGou(
        title: string,
        artist: string,
        duration?: number,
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
                (s) => !duration || Math.abs((s.duration || 0) - duration) <= durationTol,
            );
            if (!song?.hash) return null;

            const lrcDecoded = await this.queryKuGouByHash(song.hash, duration);
            if (!lrcDecoded) return null;
            const parsed = parseAnyLrc(lrcDecoded);

            if (parsed.lines.length > 0) {
                return {
                    plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                    rawLrc: lrcDecoded,
                    source: 'KuGou',
                    synced: true,
                    syncedLyrics: parsed.lines,
                    wordSynced: parsed.isEnhanced,
                };
            }
        } catch {
            // Ignore
        }
        return null;
    }

    public async queryKuGouByHash(hash: string, duration?: number): Promise<null | string> {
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
            const candidate =
                candidates.find(
                    (c) =>
                        !duration ||
                        !c.duration ||
                        Math.abs(c.duration / 1000 - duration) <= durationTol,
                ) ||
                (duration &&
                candidates[0]?.duration &&
                Math.abs(candidates[0].duration / 1000 - duration) > 15
                    ? null
                    : candidates[0]);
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

    // === Provider: Local File (Embedded Tags & Sidecars) ===
    public async queryLocalFile(filePath: string): Promise<LyricsResult | null> {
        if (!filePath || filePath.startsWith('http://') || filePath.startsWith('https://'))
            return null;

        try {
            if (!fs.existsSync(filePath)) return null;

            const dir = path.dirname(filePath);
            const ext = path.extname(filePath);
            const base = path.basename(filePath, ext);

            // Check sidecar files: .ttml, .elrc, .lrc, .txt
            const sidecars = ['.ttml', '.elrc', '.lrc', '.txt'];
            for (const sidecarExt of sidecars) {
                const candidate = path.join(dir, base + sidecarExt);
                if (fs.existsSync(candidate)) {
                    const text = fs.readFileSync(candidate, 'utf8');
                    if (text && text.trim()) {
                        if (sidecarExt === '.ttml') {
                            const parsed = parseTTML(text);
                            if (parsed && parsed.lines.length > 0) {
                                return {
                                    plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                                    rawLrc: linesToEnhancedLrc(parsed.lines),
                                    source: 'LocalFile',
                                    synced: true,
                                    syncedLyrics: parsed.lines,
                                    wordSynced: parsed.hasWordCues,
                                };
                            }
                        }

                        const lrcParsed = parseAnyLrc(text);
                        if (lrcParsed.lines.length > 0) {
                            return {
                                plainLyrics: lrcParsed.lines.map((l) => l.text).join('\n'),
                                rawLrc: text,
                                source: 'LocalFile',
                                synced: true,
                                syncedLyrics: lrcParsed.lines,
                                wordSynced: lrcParsed.isEnhanced,
                            };
                        }

                        return {
                            plainLyrics: text.trim(),
                            rawLrc: text.trim(),
                            source: 'LocalFile',
                            synced: false,
                            syncedLyrics: null,
                            wordSynced: false,
                        };
                    }
                }
            }
        } catch {
            // Local file access error ignored
        }
        return null;
    }

    // === Provider 1: YouLyPlus (KPoe Multi-Mirror Racing) ===

    public async queryLrcLib(
        title: string,
        artist: string,
        duration?: number,
    ): Promise<LyricsResult | null> {
        const cleanTitle = forLyricsSearch(title);
        const cleanArtist = artistForSearch(artist);
        const queryParams: Record<string, string> = {
            artist_name: cleanArtist || artist,
            track_name: cleanTitle || title,
        };
        if (duration) queryParams.duration = Math.round(duration).toString();

        // 1. Try exact get
        try {
            const exactUrl = new URL('https://lrclib.net/api/get');
            for (const [k, v] of Object.entries(queryParams)) {
                exactUrl.searchParams.set(k, v);
            }

            const exactRes = await fetch(exactUrl.toString(), {
                headers: { 'User-Agent': 'EchoMusic/1.0' },
            });

            if (exactRes.ok) {
                const exactData: LrcLibTrack = await exactRes.json();
                const durationMismatch =
                    duration && exactData.duration
                        ? Math.abs(exactData.duration - duration) > 10
                        : false;
                if (!durationMismatch && exactData.syncedLyrics) {
                    const parsed = parseAnyLrc(exactData.syncedLyrics);
                    return {
                        plainLyrics:
                            exactData.plainLyrics || parsed.lines.map((l) => l.text).join('\n'),
                        rawLrc: exactData.syncedLyrics,
                        source: 'lrclib.net',
                        synced: true,
                        syncedLyrics: parsed.lines,
                        wordSynced: parsed.isEnhanced,
                    };
                }
            }
        } catch {
            // Fall through to search
        }

        // 2. Try search
        try {
            const searchUrl = new URL('https://lrclib.net/api/search');
            searchUrl.searchParams.set('track_name', cleanTitle || title);
            if (cleanArtist || artist) {
                searchUrl.searchParams.set('artist_name', cleanArtist || artist);
            }

            const searchRes = await fetch(searchUrl.toString(), {
                headers: { 'User-Agent': 'EchoMusic/1.0' },
            });

            if (searchRes.ok) {
                const searchData: LrcLibTrack[] = await searchRes.json();
                if (Array.isArray(searchData) && searchData.length > 0) {
                    const synced = searchData.filter((t) => t.syncedLyrics);
                    if (synced.length > 0) {
                        let candidates = synced;
                        if (duration && duration > 0) {
                            const near = synced.filter(
                                (t) => Math.abs((t.duration || 0) - duration) <= 8,
                            );
                            if (near.length > 0) {
                                candidates = near;
                            }
                            candidates.sort(
                                (a, b) =>
                                    Math.abs((a.duration || 0) - duration) -
                                    Math.abs((b.duration || 0) - duration),
                            );
                        }

                        const bestTrack = candidates[0];
                        if (bestTrack && bestTrack.syncedLyrics) {
                            const parsed = parseAnyLrc(bestTrack.syncedLyrics);
                            return {
                                plainLyrics:
                                    bestTrack.plainLyrics ||
                                    parsed.lines.map((l) => l.text).join('\n'),
                                rawLrc: bestTrack.syncedLyrics,
                                source: 'lrclib.net',
                                synced: true,
                                syncedLyrics: parsed.lines,
                                wordSynced: parsed.isEnhanced,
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

    public async queryLyricsOvhResult(title: string, artist: string): Promise<LyricsResult | null> {
        if (!title || !artist) return null;
        try {
            const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
            const res = await fetch(url);
            if (!res.ok) return null;
            const data: any = await res.json();
            if (data?.lyrics) {
                return {
                    plainLyrics: data.lyrics,
                    rawLrc: data.lyrics,
                    source: 'LyricsOvh',
                    synced: false,
                    syncedLyrics: null,
                    wordSynced: false,
                };
            }
        } catch {
            // Fall through
        }
        return null;
    }

    // === Provider 2: Paxsenix (Apple Music Search & Lyrics) ===

    public async queryPaxsenix(
        title: string,
        artist: string,
        duration?: number,
    ): Promise<LyricsResult | null> {
        try {
            const searchUrl = new URL('https://lyrics.paxsenix.org/apple-music/search');
            searchUrl.searchParams.set('q', `${title} ${artist}`.trim());

            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 4000);
            const res = await fetch(searchUrl.toString(), {
                headers: { 'User-Agent': 'echomusic/1.0' },
                signal: ctrl.signal,
            });
            clearTimeout(tid);

            if (!res.ok) return null;
            const results: any[] = await res.json();
            if (!Array.isArray(results) || results.length === 0) return null;

            const durationMs = duration ? duration * 1000 : 0;
            const cleanTargetTitle = title
                .replace(/\s*\(.*?\)|\s*\[.*?\]/g, '')
                .toLowerCase()
                .trim();

            const scored = results.map((item) => {
                let score = 0;
                if (durationMs > 0 && item.duration) {
                    const diff = Math.abs(item.duration - durationMs);
                    if (diff <= 2000) score += 100;
                    else if (diff <= 5000) score += 50;
                    else if (diff <= 10000) score += 10;
                    else score -= 50;
                }

                const itemTitle = (item.displayName || '')
                    .replace(/\s*\(.*?\)|\s*\[.*?\]/g, '')
                    .toLowerCase()
                    .trim();
                if (itemTitle === cleanTargetTitle) score += 80;
                else if (
                    itemTitle.includes(cleanTargetTitle) ||
                    cleanTargetTitle.includes(itemTitle)
                )
                    score += 40;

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
                headers: { 'User-Agent': 'echomusic/1.0' },
            });
            if (!lyricRes.ok) return null;

            const lyricData: any = await lyricRes.json();
            if (!lyricData) return null;

            if (
                lyricData.ttmlContent &&
                typeof lyricData.ttmlContent === 'string' &&
                lyricData.ttmlContent.includes('<tt')
            ) {
                const parsed = parseTTML(lyricData.ttmlContent);
                if (parsed && parsed.lines.length > 0) {
                    return {
                        plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                        rawLrc: linesToEnhancedLrc(parsed.lines),
                        source: 'Paxsenix',
                        synced: true,
                        syncedLyrics: parsed.lines,
                        wordSynced: parsed.hasWordCues,
                    };
                }
            }

            const elrc = lyricData.elrcMultiPerson || lyricData.elrc;
            if (elrc && typeof elrc === 'string' && elrc.trim()) {
                const parsed = parseAnyLrc(elrc);
                if (parsed.lines.length > 0) {
                    return {
                        plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                        rawLrc: elrc,
                        source: 'Paxsenix',
                        synced: true,
                        syncedLyrics: parsed.lines,
                        wordSynced: parsed.isEnhanced,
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
                                endMs:
                                    w.endtime || (w.timestamp ? w.timestamp + 300 : timeMs + 300),
                                timeMs: w.timestamp || timeMs,
                                word: wText,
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
                            text: lineText,
                            timeMs,
                            timestamp,
                            words: wordsList.length > 0 ? wordsList : undefined,
                        });
                    }
                }

                if (lines.length > 0) {
                    return {
                        plainLyrics: lines.map((l) => l.text).join('\n'),
                        rawLrc: linesToEnhancedLrc(lines),
                        source: 'Paxsenix',
                        synced: true,
                        syncedLyrics: lines,
                        wordSynced: lyricData.type === 'Syllable',
                    };
                }
            }
        } catch {
            // Fall through
        }
        return null;
    }

    // === Provider 3: Unison (Community Portato & TTML) ===

    public async querySimpMusic(
        videoId?: string,
        duration?: number,
        title?: string,
        artist?: string,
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
                        'User-Agent': 'SimpMusicLyrics/1.0',
                    },
                    signal: ctrl.signal,
                });
                clearTimeout(tid);

                if (!res.ok) continue;
                const apiRes: any = await res.json();
                if (
                    !apiRes ||
                    !apiRes.success ||
                    !Array.isArray(apiRes.data) ||
                    apiRes.data.length === 0
                ) {
                    continue;
                }

                const tracks: any[] = apiRes.data;
                let bestTrack = tracks[0];
                if (duration && duration > 0) {
                    const validTracks = tracks.filter(
                        (t) => Math.abs((t.duration || t.durationSeconds || 0) - duration) <= 10,
                    );
                    if (validTracks.length > 0) {
                        bestTrack = validTracks.reduce((prev, curr) =>
                            Math.abs((curr.duration || curr.durationSeconds || 0) - duration) <
                            Math.abs((prev.duration || prev.durationSeconds || 0) - duration)
                                ? curr
                                : prev,
                        );
                    }
                }

                const rawLrc =
                    bestTrack?.richSyncLyrics ||
                    bestTrack?.syncedLyrics ||
                    bestTrack?.plainLyrics ||
                    bestTrack?.plainLyric;
                if (rawLrc && typeof rawLrc === 'string' && rawLrc.trim()) {
                    const parsed = parseAnyLrc(rawLrc);
                    if (parsed.lines.length > 0) {
                        return {
                            plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                            rawLrc,
                            source: 'SimpMusic',
                            synced: true,
                            syncedLyrics: parsed.lines,
                            wordSynced: !!bestTrack.richSyncLyrics || parsed.isEnhanced,
                        };
                    }
                    return {
                        plainLyrics: rawLrc.trim(),
                        rawLrc: rawLrc.trim(),
                        source: 'SimpMusic',
                        synced: false,
                        syncedLyrics: null,
                        wordSynced: false,
                    };
                }
            } catch {
                // Try fallback
            }
        }
        return null;
    }

    // === Provider 4: BetterLyrics (Portato TTML) ===

    // === Provider: Spicy Lyrics (api.spicylyrics.org) ===
    public async querySpicyLyrics(
        title: string,
        artist: string,
        duration?: number,
        isrc?: string,
    ): Promise<LyricsResult | null> {
        try {
            if (duration && duration > 10000) {
                duration = Math.round(duration / 1000);
            }
            let spotifyId: null | string = null;

            if (isrc) {
                const dzRes = await fetch(
                    `https://api.deezer.com/track/isrc:${encodeURIComponent(isrc)}`,
                );
                if (dzRes.ok) {
                    const dzData: any = await dzRes.json();
                    if (dzData?.id) {
                        const linkRes = await fetch(
                            `https://api.song.link/v1-alpha.1/links?url=https://www.deezer.com/track/${dzData.id}`,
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
                );
                if (dzSearch.ok) {
                    const searchData: any = await dzSearch.json();
                    const items: any[] = searchData?.data || [];
                    const matched =
                        items.find(
                            (item) => !duration || Math.abs((item.duration || 0) - duration) <= 5,
                        ) || items[0];
                    if (matched?.id) {
                        const linkRes = await fetch(
                            `https://api.song.link/v1-alpha.1/links?url=https://www.deezer.com/track/${matched.id}`,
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
            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 4500);
            const res = await fetch(spicyUrl, { signal: ctrl.signal });
            clearTimeout(tid);

            if (!res.ok) return null;
            const body: any = await res.json();
            const lyrics = body?.Body;
            if (!lyrics) return null;

            if (lyrics.Type === 'Syllable' && Array.isArray(lyrics.Content)) {
                const lines: LyricsLine[] = [];
                for (const line of lyrics.Content) {
                    const syllables = line?.Lead?.Syllables || [];
                    const startMs = Math.round(
                        Number(line?.Lead?.StartTime ?? syllables[0]?.StartTime ?? 0),
                    );
                    const words: LyricsWord[] = syllables.map((s: any) => ({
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
                    return {
                        plainLyrics: lines.map((l) => l.text).join('\n'),
                        rawLrc: linesToEnhancedLrc(lines),
                        source: 'SpicyLyrics',
                        synced: true,
                        syncedLyrics: lines,
                        wordSynced: true,
                    };
                }
            }

            if (lyrics.Type === 'Line' && Array.isArray(lyrics.Content)) {
                const lines: LyricsLine[] = lyrics.Content.map((l: any) => {
                    const startMs = Math.round(Number(l.StartTime || 0));
                    return {
                        text: String(l.Text || '').trim(),
                        timeMs: startMs,
                        timestamp: formatTimeMs(startMs),
                    };
                }).filter((l: any) => l.text);

                if (lines.length > 0) {
                    return {
                        plainLyrics: lines.map((l) => l.text).join('\n'),
                        rawLrc: lines.map((l) => `${l.timestamp}${l.text}`).join('\n'),
                        source: 'SpicyLyrics',
                        synced: true,
                        syncedLyrics: lines,
                        wordSynced: false,
                    };
                }
            }
        } catch {
            // Fall through
        }
        return null;
    }

    // === Provider 5: SimpMusic (YouTube Music Lyrics API) ===

    public async queryUnison(
        title: string,
        artist: string,
        duration?: number,
        videoId?: string,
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
                            plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                            rawLrc: linesToEnhancedLrc(parsed.lines),
                            source: 'Unison',
                            synced: true,
                            syncedLyrics: parsed.lines,
                            wordSynced: parsed.hasWordCues,
                        };
                    }
                }

                const lrcParsed = parseAnyLrc(raw);
                if (lrcParsed.lines.length > 0) {
                    return {
                        plainLyrics: lrcParsed.lines.map((l) => l.text).join('\n'),
                        rawLrc: raw,
                        source: 'Unison',
                        synced: true,
                        syncedLyrics: lrcParsed.lines,
                        wordSynced: lrcParsed.isEnhanced,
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

    // === Provider 6: LRCLIB (Exact & Fuzzy Search) ===

    public async queryYouLyPlus(
        title: string,
        artist: string,
        duration?: number,
        videoId?: string,
    ): Promise<LyricsResult | null> {
        const servers = this.lastWorkingYouLyServer
            ? [
                  this.lastWorkingYouLyServer,
                  ...this.YOULY_SERVERS.filter((s) => s !== this.lastWorkingYouLyServer),
              ]
            : [...this.YOULY_SERVERS];

        const fetchServer = async (
            server: string,
        ): Promise<null | { data: any; server: string }> => {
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

            let lrcStr: null | string = null;
            let hasWordCues = false;

            if (
                data.syncedLyrics &&
                typeof data.syncedLyrics === 'string' &&
                data.syncedLyrics.trim()
            ) {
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
                        plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                        rawLrc: lrcStr,
                        source: 'YouLyPlus',
                        synced: true,
                        syncedLyrics: parsed.lines,
                        wordSynced: hasWordCues || parsed.isEnhanced,
                    };
                }
                return {
                    plainLyrics: lrcStr.trim(),
                    rawLrc: lrcStr.trim(),
                    source: 'YouLyPlus',
                    synced: false,
                    syncedLyrics: null,
                    wordSynced: false,
                };
            }
        }
        return null;
    }

    // === Provider 7: KuGou (CJK LRC) ===

    public async queryYouTubeOfficial(
        videoId: string,
        existingNextData?: any,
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
                    lyricsEndpoint.params,
                );
                const runs =
                    browseLyrics?.contents?.sectionListRenderer?.contents?.[0]
                        ?.musicDescriptionShelfRenderer?.description?.runs;
                const officialText = runs?.map((r: any) => r.text).join('') || '';

                if (officialText.trim()) {
                    return {
                        plainLyrics: officialText.trim(),
                        rawLrc: officialText.trim(),
                        source: 'YouTubeMusic',
                        synced: false,
                        syncedLyrics: null,
                        wordSynced: false,
                    };
                }
            }
        } catch {
            // Fall through
        }
        return null;
    }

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
                        text,
                        timeMs: startMs,
                        timestamp,
                    });
                    plainTextList.push(text);
                }

                if (lines.length > 0) {
                    return {
                        plainLyrics: plainTextList.join('\n'),
                        rawLrc: lines.map((l) => `${l.timestamp}${l.text}`).join('\n'),
                        source: 'YouTubeSubtitle',
                        synced: true,
                        syncedLyrics: lines,
                        wordSynced: false,
                    };
                }
            }
        } catch {
            // Transcript unavailable
        }
        return null;
    }

    // === Provider 8: YouTube Transcript / Captions ===

    private convertYouLyItemsToLrc(items: any[]): { hasWordCues: boolean; lrc: string } {
        /* eslint-disable no-control-regex */
        const unprintableRe =
            /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\uFFFD\uE000-\uF8FF]/g;
        /* eslint-enable no-control-regex */
        let hasWordCues = false;
        const lines = items.map((item) => {
            const lineTime = item.time || 0;
            const isBg =
                Array.isArray(item.syllabus) && item.syllabus.some((s: any) => s.isBackground);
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
                    const cleanText = (syl.text || '').replace(unprintableRe, '');
                    const spacing = cleanText.endsWith(' ') ? '' : ' ';
                    lineBody += `<${String(sMin).padStart(2, '0')}:${String(sSec).padStart(2, '0')}.${String(sMs).padStart(3, '0')}>${cleanText}${spacing}`;
                }
                return lineBody.trim();
            }
            const cleanItemText = (item.text || '').replace(unprintableRe, '');
            return `${lineTimestamp}${bgMarker}${cleanItemText}`;
        });
        return { hasWordCues, lrc: lines.join('\n') };
    }

    // === Provider 9: YouTube Music Official Lyrics ===

    private async fetchFirstSyncedLyrics(
        title: string,
        artist: string,
        duration?: number,
        videoId?: string,
        nextData?: any,
        enabledSources?: string[],
        filePath?: string,
        isrc?: string,
    ): Promise<LyricsResult> {
        if (duration && duration > 10000) {
            duration = Math.round(duration / 1000);
        }
        const allProviders: { name: string; run: () => Promise<LyricsResult | null> }[] = [
            {
                name: 'LocalFile',
                run: () => (filePath ? this.queryLocalFile(filePath) : Promise.resolve(null)),
            },
            { name: 'BiniLyrics', run: () => this.queryBiniLyrics(title, artist, duration, isrc) },
            {
                name: 'SpicyLyrics',
                run: () => this.querySpicyLyrics(title, artist, duration, isrc),
            },
            { name: 'BetterLyrics', run: () => this.queryBetterLyrics(title, artist, duration) },
            {
                name: 'BetterLyricsQQ',
                run: () => this.queryBetterLyricsQQ(title, artist, duration),
            },
            { name: 'YouLyPlus', run: () => this.queryYouLyPlus(title, artist, duration, videoId) },
            { name: 'Unison', run: () => this.queryUnison(title, artist, duration, videoId) },
            { name: 'lrclib.net', run: () => this.queryLrcLib(title, artist, duration) },
            { name: 'KuGou', run: () => this.queryKuGou(title, artist, duration) },
            { name: 'LyricsOvh', run: () => this.queryLyricsOvhResult(title, artist) },
            { name: 'Paxsenix', run: () => this.queryPaxsenix(title, artist, duration) },
            { name: 'SimpMusic', run: () => this.querySimpMusic(videoId, duration, title, artist) },
            ...(videoId
                ? [{ name: 'YouTubeSubtitle', run: () => this.queryYouTubeTranscript(videoId) }]
                : []),
            ...(videoId
                ? [
                      {
                          name: 'YouTubeMusic',
                          run: () => this.queryYouTubeOfficial(videoId, nextData),
                      },
                  ]
                : []),
            { name: 'Genius', run: () => this.queryGeniusResult(title, artist) },
        ];

        const matchProviderAlias = (provName: string, queryStr: string) => {
            const a = provName.toLowerCase().replace(/[^a-z0-9]/g, '');
            const b = queryStr.toLowerCase().replace(/[^a-z0-9]/g, '');
            if (a === b || a.includes(b) || b.includes(a)) return true;
            if (
                (a === 'youlyplus' || a === 'lyricsplus') &&
                (b === 'youlyplus' || b === 'lyricsplus')
            )
                return true;
            if ((a === 'lrclib' || a === 'lrclibnet') && (b === 'lrclib' || b === 'lrclibnet'))
                return true;
            if ((a === 'betterlyrics' || a === 'boidu') && (b === 'betterlyrics' || b === 'boidu'))
                return true;
            if ((a === 'binilyrics' || a === 'bini') && (b === 'binilyrics' || b === 'bini'))
                return true;
            return false;
        };

        let providers = allProviders;
        if (enabledSources && enabledSources.length > 0) {
            const normalizedSources = enabledSources.map((s) =>
                s.toLowerCase().replace(/[^a-z0-9]/g, ''),
            );

            // Single-source pick (e.g. user selected a source in "Try another source")
            if (enabledSources.length === 1) {
                const requested = normalizedSources[0];
                const single = allProviders.filter((p) => matchProviderAlias(p.name, requested));
                if (single.length > 0) {
                    providers = single;
                }
            } else {
                // Multi-source race: auto-migrate missing top providers for older configs
                if (!normalizedSources.some((s) => s.includes('bini'))) {
                    normalizedSources.unshift('binilyrics');
                }
                if (!normalizedSources.some((s) => s.includes('spicy'))) {
                    normalizedSources.splice(1, 0, 'spicylyrics');
                }
                if (!normalizedSources.some((s) => s.includes('qq'))) {
                    normalizedSources.splice(4, 0, 'betterlyricsqq');
                }
                if (filePath && !normalizedSources.some((s) => s.includes('local'))) {
                    normalizedSources.unshift('localfile');
                }

                const filtered = allProviders.filter((p) =>
                    normalizedSources.some((s) => matchProviderAlias(p.name, s)),
                );
                if (filtered.length > 0) {
                    providers = filtered.sort((a, b) => {
                        const idxA = normalizedSources.findIndex((s) =>
                            matchProviderAlias(a.name, s),
                        );
                        const idxB = normalizedSources.findIndex((s) =>
                            matchProviderAlias(b.name, s),
                        );
                        return (idxA >= 0 ? idxA : 999) - (idxB >= 0 ? idxB : 999);
                    });
                }
            }
        }

        const getQualityRank = (res: LyricsResult | null): number => {
            if (!res) return 0;
            const hasWords =
                Boolean(res.wordSynced) ||
                Boolean(
                    res.syncedLyrics && res.syncedLyrics.some((l) => l.words && l.words.length > 0),
                );
            if (hasWords) return 3; // Syllable / word-by-word
            if (res.synced && res.syncedLyrics && res.syncedLyrics.length > 0) return 2; // Line-synced
            if (res.plainLyrics || res.rawLrc) return 1; // Unsynced plain text
            return 0;
        };

        const attempts: Record<string, string> = {};

        const recordAttempt = (name: string, status: 'line' | 'miss' | 'none' | 'syllable') => {
            attempts[name] = status;
            attempts[name.toLowerCase()] = status;
            const clean = name.toLowerCase().replace(/[^a-z0-9]/g, '');
            attempts[clean] = status;

            if (name === 'LocalFile') {
                attempts['local'] = status;
                attempts['Local file'] = status;
                attempts['localfile'] = status;
            } else if (name === 'BiniLyrics') {
                attempts['binilyrics'] = status;
                attempts['bini'] = status;
            } else if (name === 'SpicyLyrics') {
                attempts['spicylyrics'] = status;
                attempts['Spicy Lyrics'] = status;
                attempts['spicy'] = status;
            } else if (name === 'BetterLyrics') {
                attempts['betterlyrics'] = status;
            } else if (name === 'BetterLyricsQQ') {
                attempts['betterlyricsqq'] = status;
                attempts['betterlyrics_qq'] = status;
                attempts['BetterLyrics Portato'] = status;
            } else if (name === 'YouLyPlus') {
                attempts['youlyplus'] = status;
                attempts['LyricsPlus'] = status;
                attempts['lyricsplus'] = status;
            } else if (name === 'Unison') {
                attempts['unison'] = status;
            } else if (name === 'lrclib.net') {
                attempts['lrclib'] = status;
                attempts['lrclib.net'] = status;
                attempts['LRCLIB'] = status;
            } else if (name === 'KuGou') {
                attempts['kugou'] = status;
                attempts['KuGou'] = status;
            } else if (name === 'LyricsOvh') {
                attempts['lyricsovh'] = status;
                attempts['lyrics.ovh'] = status;
            }
        };

        // Launch all enabled sources at the same time (parallel start)
        const jobs = new Map<string, Promise<LyricsResult | null>>();
        for (const p of providers) {
            const job = (async () => {
                try {
                    const res = await Promise.race([
                        p.run(),
                        new Promise<null>((r) => setTimeout(() => r(null), 3500)),
                    ]);
                    const rank = getQualityRank(res);
                    const status =
                        res && rank > 0
                            ? rank === 3
                                ? 'syllable'
                                : rank === 2
                                  ? 'line'
                                  : 'none'
                            : 'miss';
                    recordAttempt(p.name, status);
                    return res;
                } catch {
                    recordAttempt(p.name, 'miss');
                    return null;
                }
            })();
            jobs.set(p.name, job);
        }

        // Wait for all provider jobs to settle so that attempts are fully evaluated across all sources
        await Promise.allSettled(Array.from(jobs.values()));

        const results = new Map<string, LyricsResult | null>();
        for (const p of providers) {
            try {
                results.set(p.name, (await jobs.get(p.name)) ?? null);
            } catch {
                results.set(p.name, null);
            }
        }

        // === Dual-Tier Selection Architecture (Quality Tier > Priority Order) ===
        // Quality Tier 1: Syllable / Word-synced (wordSynced === true, rank === 3)
        for (const p of providers) {
            const res = results.get(p.name);
            if (getQualityRank(res) === 3) {
                return this.postProcessLyrics({ ...res!, attempts });
            }
        }

        // Quality Tier 2: Line-synced (synced === true, rank === 2)
        for (const p of providers) {
            const res = results.get(p.name);
            if (getQualityRank(res) === 2) {
                return this.postProcessLyrics({ ...res!, attempts });
            }
        }

        // Quality Tier 3: Plain unsynced (plainLyrics or rawLrc, rank === 1)
        for (const p of providers) {
            const res = results.get(p.name);
            if (getQualityRank(res) === 1) {
                return this.postProcessLyrics({ ...res!, attempts });
            }
        }

        // Quality Tier 4: Miss (rank === 0)
        return this.postProcessLyrics({
            attempts,
            plainLyrics: null,
            rawLrc: null,
            source: 'none',
            synced: false,
            syncedLyrics: null,
            wordSynced: false,
        });
    }

    // === Fallbacks: Lyrics.ovh & Genius ===

    private postProcessLyrics(res: LyricsResult): LyricsResult {
        if (!res || !res.syncedLyrics || res.syncedLyrics.length === 0) return res;

        // Trailing bracket backing vocal split (e.g., "Wait for me (wait for me)")
        const processedLines = res.syncedLyrics.map((line) => {
            let text = line.text;
            if (text.endsWith(')') && !text.startsWith('(')) {
                const lastOpen = text.lastIndexOf('(');
                if (lastOpen > 0) {
                    const lead = text.slice(0, lastOpen).trim();
                    const backing = text.slice(lastOpen).trim();
                    if (lead && backing) {
                        text = `${lead} {bg}${backing}`;
                    }
                }
            }
            return {
                ...line,
                text,
            };
        });

        const hasWords =
            Boolean(res.wordSynced) ||
            Boolean(
                res.syncedLyrics && res.syncedLyrics.some((l) => l.words && l.words.length > 0),
            );

        return {
            ...res,
            rawLrc: hasWords && res.syncedLyrics ? linesToEnhancedLrc(processedLines) : res.rawLrc,
            syncedLyrics: processedLines,
            wordSynced: hasWords,
        };
    }

    private async resolveLyrics(
        title: string,
        artist = '',
        duration?: number,
        videoId?: string,
        enabledSources?: string[],
        filePath?: string,
        isrc?: string,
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

        // Concurrently race providers matching Lokal dual-tier priority
        return this.fetchFirstSyncedLyrics(
            searchTitle,
            searchArtist,
            duration,
            videoId,
            nextData,
            enabledSources,
            filePath,
            isrc,
        );
    }
}

export const lyricsService = new LyricsService();
