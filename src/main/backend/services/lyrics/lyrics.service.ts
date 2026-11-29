import { load } from 'cheerio';
import * as fs from 'fs';
import * as path from 'path';

import type { LyricsLine, LyricsResult, LyricsWord } from '../../types/music.types';

import { artistForSearch, forLyricsSearch, MetadataCleaner } from '../cleaner/metadata.cleaner';
import { innertubeService } from '../innertube/innertube.service';
import {
    bestByDuration,
    linesToEnhancedLrc,
    lrcMux,
    MATCH_TOLERANCE_SECS,
    parseAnyLrc,
    searchTitle,
    unsyncFlat,
} from './lrc.parser';
import { clockToMs, formatTimeMs, parseTTML } from './ttml.parser';

const NATIVE_SCRIPT_RE =
    /[\p{Script=Tamil}\p{Script=Telugu}\p{Script=Devanagari}\p{Script=Malayalam}\p{Script=Kannada}\p{Script=Bengali}\p{Script=Gujarati}\p{Script=Gurmukhi}\p{Script=Oriya}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Arabic}\p{Script=Cyrillic}\p{Script=Thai}]/u;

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
        'https://lyricsplus.binimum.org',
        'http://127.0.0.1:8080',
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
        album?: string,
        albumArtist?: string,
    ): Promise<LyricsResult> {
        if (duration && duration > 10000) {
            duration = Math.round(duration / 1000);
        }
        const sourcesKey =
            enabledSources && enabledSources.length > 0 ? enabledSources.join(',') : 'default';
        const cacheKey = `${title.trim().toLowerCase()}:${artist.trim().toLowerCase()}:${album ? album.trim().toLowerCase() : ''}:${albumArtist ? albumArtist.trim().toLowerCase() : ''}:${duration ? Math.round(duration) : 0}:${videoId || ''}:${filePath || ''}:${sourcesKey}`;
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
            album,
            albumArtist,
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
        album?: string,
    ): Promise<LyricsResult | null> {
        try {
            const cleanTitle = searchTitle(title) || forLyricsSearch(title);
            const cleanArtist = artistForSearch(artist);
            const forms = album ? [album, undefined] : [undefined];

            for (const al of forms) {
                const url = new URL('https://lyrics-api.boidu.dev/getLyrics');
                url.searchParams.set('s', cleanTitle);
                if (cleanArtist) url.searchParams.set('a', cleanArtist);
                if (al) url.searchParams.set('al', al);
                if (duration) url.searchParams.set('d', Math.round(duration).toString());

                const ctrl = new AbortController();
                const tid = setTimeout(() => ctrl.abort(), 5000);
                const res = await fetch(url.toString(), {
                    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
                    signal: ctrl.signal,
                });
                clearTimeout(tid);

                if (res.status === 401) {
                    continue; // Cache miss under this album key, retry without album
                }
                if (!res.ok) continue;

                const body = await res.text();
                if (!body || /"error"\s*:/.test(body.slice(0, 100))) continue;

                let ttmlStr = body;
                try {
                    const json = JSON.parse(body);
                    if (json.ttml) ttmlStr = json.ttml;
                    else if (json.syncedLyrics) ttmlStr = json.syncedLyrics;
                    else if (json.lyrics) ttmlStr = json.lyrics;
                    else if (json.lrc) ttmlStr = json.lrc;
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

            const cleanTitleCore = forLyricsSearch(title, { stripSoundtrack: true });
            const cleanTitleStandard = forLyricsSearch(title, { stripSoundtrack: false });
            const cleanArtist = artistForSearch(artist);

            const searchQueries: { artist: string; title: string }[] = isrc
                ? [{ artist: cleanArtist, title: cleanTitleCore }]
                : [
                      { artist: cleanArtist, title: cleanTitleCore },
                      ...(cleanTitleCore !== cleanTitleStandard
                          ? [{ artist: cleanArtist, title: cleanTitleStandard }]
                          : []),
                      { artist: cleanArtist, title },
                  ];

            for (const query of searchQueries) {
                const url = new URL('https://lyrics-api.binimum.org/');
                if (isrc) {
                    url.searchParams.set('isrc', isrc);
                } else {
                    url.searchParams.set('track', query.title);
                    if (query.artist) url.searchParams.set('artist', query.artist);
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

                if (!res.ok) continue;
                const data: any = await res.json();
                const items: any[] = Array.isArray(data) ? data : data?.results || [];
                if (items.length === 0) continue;

                const norm = (s: string) =>
                    s
                        .toLowerCase()
                        .normalize('NFKD')
                        .replace(/[^\p{L}\p{N}]+/gu, ' ')
                        .trim();
                const targetTitle = norm(query.title);
                const targetArtist = norm(query.artist);

                const isArtistMatch = (hitArtist: string, wantArtist: string) => {
                    if (!hitArtist || !wantArtist) return false;
                    if (
                        hitArtist === wantArtist ||
                        hitArtist.includes(wantArtist) ||
                        wantArtist.includes(hitArtist)
                    ) {
                        return true;
                    }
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

                const currentDuration = duration;
                const hasDurationMatch =
                    currentDuration && currentDuration > 0
                        ? items.some(
                              (h) => h.duration && Math.abs(h.duration - currentDuration) <= 8,
                          )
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
                        if (diff <= 3) score += 50;
                        else if (diff <= 6) score += 30;
                        else if (diff <= 10) score += 10;
                        else if (diff > 15) {
                            score -= hasDurationMatch ? 120 : 50;
                        }
                    }

                    if (hit.timing_type === 'word') score += 15;
                    else if (hit.timing_type === 'line') score += 5;
                    else if (hit.timing_type === 'none') score -= 10;

                    if (
                        NATIVE_SCRIPT_RE.test(hit.track_name || '') ||
                        NATIVE_SCRIPT_RE.test(hit.artist_name || '')
                    ) {
                        score += 20;
                    }

                    if (score > bestScore) {
                        bestScore = score;
                        bestHit = hit;
                    }
                }

                const ttmlUrl = bestHit?.lyricsUrl || bestHit?.ttml_url || bestHit?.url;
                if (!bestHit || bestScore < 0 || !ttmlUrl) continue;

                const ttmlCtrl = new AbortController();
                const ttmlTid = setTimeout(() => ttmlCtrl.abort(), 4500);
                const ttmlRes = await fetch(ttmlUrl, { signal: ttmlCtrl.signal });
                clearTimeout(ttmlTid);

                if (!ttmlRes.ok) continue;
                const ttml = await ttmlRes.text();
                if (!ttml || !ttml.includes('<tt')) continue;

                const parsed = parseTTML(ttml);
                if (parsed && parsed.lines.length > 0) {
                    if (duration && duration > 45) {
                        const lastLineSec = parsed.lines[parsed.lines.length - 1].timeMs / 1000;
                        if (lastLineSec < duration * 0.4 && parsed.lines.length < 20) {
                            continue;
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
        const cleanTitle = searchTitle(title) || title;
        try {
            const query = `${artist} ${cleanTitle}`.trim();
            const searchUrl = new URL('https://songsearch.kugou.com/song_search_v2');
            searchUrl.searchParams.set('keyword', query);
            searchUrl.searchParams.set('page', '1');
            searchUrl.searchParams.set('pagesize', '5');

            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 4000);
            const searchRes = await fetch(searchUrl.toString(), { signal: ctrl.signal });
            clearTimeout(tid);

            if (!searchRes.ok) return null;
            const searchJson: any = await searchRes.json();
            const songs: any[] = searchJson?.data?.lists || [];
            if (songs.length === 0) return null;

            const song = bestByDuration(duration, songs, (s) =>
                s.Duration ? Number(s.Duration) : undefined,
            );
            if (!song?.FileHash) return null;

            const lrcDecoded = await this.queryKuGouByHash(song.FileHash);
            if (!lrcDecoded) return null;
            const parsed = parseAnyLrc(lrcDecoded);

            if (parsed.lines.length > 0) {
                return unsyncFlat({
                    plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                    rawLrc: lrcDecoded,
                    source: 'KuGou',
                    synced: true,
                    syncedLyrics: parsed.lines,
                    wordSynced: parsed.isEnhanced,
                });
            }
        } catch {
            // Ignore
        }
        return null;
    }

    public async queryKuGouByHash(hash: string): Promise<null | string> {
        try {
            const hashUrl = new URL('https://krcs.kugou.com/search');
            hashUrl.searchParams.set('ver', '1');
            hashUrl.searchParams.set('man', 'yes');
            hashUrl.searchParams.set('client', 'mobi');
            hashUrl.searchParams.set('hash', hash);

            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 4000);
            const hashRes = await fetch(hashUrl.toString(), { signal: ctrl.signal });
            clearTimeout(tid);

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

            const ctrl2 = new AbortController();
            const tid2 = setTimeout(() => ctrl2.abort(), 4000);
            const dlRes = await fetch(downloadUrl.toString(), { signal: ctrl2.signal });
            clearTimeout(tid2);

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

    public async queryLrcLib(
        title: string,
        artist: string,
        duration?: number,
        album?: string,
        albumArtist?: string,
    ): Promise<LyricsResult | null> {
        if (!title) return null;
        if (duration && duration > 10000) {
            duration = Math.round(duration / 1000);
        }

        const cleanArtist = artistForSearch(artist) || artist;
        const sTitle = searchTitle(title) || forLyricsSearch(title);
        const headers = { 'User-Agent': 'Limusic/1.0 (Feishin)' };

        const toResult = (t: LrcLibTrack): LyricsResult | null => {
            if (t.syncedLyrics && t.syncedLyrics.trim()) {
                const parsed = parseAnyLrc(t.syncedLyrics);
                return {
                    plainLyrics: t.plainLyrics || parsed.lines.map((l) => l.text).join('\n'),
                    rawLrc: t.syncedLyrics,
                    source: 'lrclib.net',
                    synced: true,
                    syncedLyrics: parsed.lines,
                    wordSynced: parsed.isEnhanced,
                };
            }
            if (t.plainLyrics && t.plainLyrics.trim()) {
                return {
                    plainLyrics: t.plainLyrics.trim(),
                    rawLrc: t.plainLyrics.trim(),
                    source: 'lrclib.net',
                    synced: false,
                    syncedLyrics: null,
                    wordSynced: false,
                };
            }
            if (t.instrumental) {
                return {
                    instrumental: true,
                    plainLyrics: '',
                    rawLrc: '',
                    source: 'lrclib.net',
                    synced: true,
                    syncedLyrics: [],
                    wordSynced: false,
                };
            }
            return null;
        };

        // 1. Exact match via /api/get (tries with album, without album, and with albumArtist if available)
        try {
            const tryExactGet = async (art: string, alb?: string): Promise<LyricsResult | null> => {
                const exactUrl = new URL('https://lrclib.net/api/get');
                exactUrl.searchParams.set('track_name', sTitle || title);
                if (art) exactUrl.searchParams.set('artist_name', art);
                if (alb) exactUrl.searchParams.set('album_name', alb);
                if (duration && duration > 0) {
                    exactUrl.searchParams.set('duration', Math.round(duration).toString());
                }

                const exactRes = await fetch(exactUrl.toString(), { headers });
                if (exactRes.ok) {
                    const exactData: LrcLibTrack = await exactRes.json();
                    return toResult(exactData);
                }
                return null;
            };

            const artistsToTry = [cleanArtist, albumArtist].filter(
                (a, idx, arr): a is string => Boolean(a) && arr.indexOf(a) === idx,
            );

            for (const art of artistsToTry) {
                // Try with album first when available
                if (album) {
                    const hit = await tryExactGet(art, album);
                    if (hit && (hit.synced || hit.instrumental)) return hit;
                }
                // Retry without album
                const hitNoAlbum = await tryExactGet(art);
                if (hitNoAlbum && (hitNoAlbum.synced || hitNoAlbum.instrumental)) return hitNoAlbum;
            }
        } catch {
            // Fall through to search
        }

        // 2. Structured search via /api/search
        let bestPlain: LyricsResult | null = null;
        const searchByParams = async (
            params: Record<string, string>,
        ): Promise<LyricsResult | null> => {
            try {
                const searchUrl = new URL('https://lrclib.net/api/search');
                for (const [k, v] of Object.entries(params)) {
                    if (v) searchUrl.searchParams.set(k, v);
                }
                const res = await fetch(searchUrl.toString(), { headers });
                if (!res.ok) return null;
                const list: LrcLibTrack[] = await res.json();
                if (!Array.isArray(list) || list.length === 0) return null;

                // Match Limusic: find the candidate with synced lyrics closest to our duration within MATCH_TOLERANCE_SECS
                let bestSynced: undefined | { dist: number; track: LrcLibTrack };
                let candidatePlain: LrcLibTrack | undefined;
                for (const t of list) {
                    const dist =
                        duration && t.duration ? Math.abs(t.duration - duration) : Infinity;
                    if (duration && dist > MATCH_TOLERANCE_SECS) continue;

                    if (t.syncedLyrics && t.syncedLyrics.trim()) {
                        if (!bestSynced || dist < bestSynced.dist) {
                            bestSynced = { dist, track: t };
                        }
                    } else if (!candidatePlain && t.plainLyrics && t.plainLyrics.trim()) {
                        candidatePlain = t;
                    }
                }

                if (bestSynced) {
                    const r = toResult(bestSynced.track);
                    if (r?.synced) return r;
                }
                if (!bestPlain && candidatePlain) {
                    bestPlain = toResult(candidatePlain);
                }
            } catch {
                // Ignore search error
            }
            return null;
        };

        const structuredHit = await searchByParams({
            artist_name: cleanArtist,
            track_name: sTitle || title,
        });
        if (structuredHit) return structuredHit;

        if (albumArtist && albumArtist.toLowerCase() !== cleanArtist.toLowerCase()) {
            const albumArtistHit = await searchByParams({
                artist_name: albumArtist,
                track_name: sTitle || title,
            });
            if (albumArtistHit) return albumArtistHit;
        }

        // 3. Fuzzy free-text search fallback (Limusic searchTitle + artist, then searchTitle)
        if (sTitle) {
            const freeQueries = [
                `${sTitle} ${cleanArtist}`.trim(),
                albumArtist && albumArtist.toLowerCase() !== cleanArtist.toLowerCase()
                    ? `${sTitle} ${albumArtist}`.trim()
                    : null,
                sTitle,
            ].filter(Boolean) as string[];

            for (const q of freeQueries) {
                const freeHit = await searchByParams({ q });
                if (freeHit) return freeHit;
            }
        }

        return bestPlain;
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

    // === Provider 1: YouLyPlus (KPoe Multi-Mirror Racing) ===

    public async queryNetease(
        title: string,
        artist: string,
        duration?: number,
    ): Promise<LyricsResult | null> {
        const cleanTitle = searchTitle(title) || title;
        const query = `${cleanTitle} ${artist}`.trim();
        try {
            const searchUrl = 'https://music.163.com/api/search/get';
            const bodyParams = new URLSearchParams({
                limit: '5',
                offset: '0',
                s: query,
                type: '1',
            });

            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 4000);
            const searchRes = await fetch(searchUrl, {
                body: bodyParams.toString(),
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                    Referer: 'https://music.163.com/',
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
                },
                method: 'POST',
                signal: ctrl.signal,
            });
            clearTimeout(tid);

            if (!searchRes.ok) return null;
            const searchJson: any = await searchRes.json();
            const songs: any[] = searchJson?.result?.songs || [];
            if (songs.length === 0) return null;

            const song = bestByDuration(duration, songs, (s) =>
                s.duration ? s.duration / 1000 : undefined,
            );
            if (!song?.id) return null;

            const lyricUrl = `https://music.163.com/api/song/lyric?id=${song.id}&lv=1&kv=1&tv=-1`;
            const ctrl2 = new AbortController();
            const tid2 = setTimeout(() => ctrl2.abort(), 4000);
            const lyricRes = await fetch(lyricUrl, {
                headers: {
                    Referer: 'https://music.163.com/',
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
                },
                signal: ctrl2.signal,
            });
            clearTimeout(tid2);

            if (!lyricRes.ok) return null;
            const lyricJson: any = await lyricRes.json();
            const lrcStr = lyricJson?.lrc?.lyric;
            const klyricStr = lyricJson?.klyric?.lyric;
            const tlyricStr = lyricJson?.tlyric?.lyric;

            if (lrcStr && typeof lrcStr === 'string' && lrcStr.trim()) {
                const parsedLrc = parseAnyLrc(lrcStr);
                let lines = parsedLrc.lines;

                if (klyricStr && typeof klyricStr === 'string' && klyricStr.trim()) {
                    const parsedKlrc = parseAnyLrc(klyricStr);
                    if (parsedKlrc.lines.length > 0) {
                        lines = lrcMux(lines, parsedKlrc.lines);
                    }
                }

                if (tlyricStr && typeof tlyricStr === 'string' && tlyricStr.trim()) {
                    const parsedTlrc = parseAnyLrc(tlyricStr);
                    if (parsedTlrc.lines.length > 0) {
                        lines = lines.map((l) => {
                            if (l.timeMs === undefined) return l;
                            const match = parsedTlrc.lines.find(
                                (tl) =>
                                    tl.timeMs !== undefined &&
                                    Math.abs(tl.timeMs - l.timeMs) <= 800,
                            );
                            if (match && match.text.trim()) {
                                return {
                                    ...l,
                                    text: `${l.text}_BREAK_${match.text.trim()}`,
                                    translation: match.text.trim(),
                                };
                            }
                            return l;
                        });
                    }
                }

                if (lines.length > 0) {
                    const hasWords = lines.some((l) => l.words && l.words.length > 0);
                    return unsyncFlat({
                        plainLyrics: lines.map((l) => l.text).join('\n'),
                        rawLrc: linesToEnhancedLrc(lines),
                        source: 'NetEase',
                        synced: true,
                        syncedLyrics: lines,
                        wordSynced: hasWords,
                    });
                }
            }
        } catch {
            // Ignore
        }
        return null;
    }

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

    // === Provider 2: Paxsenix (Apple Music Search & Lyrics) ===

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

    public async queryQQMusic(
        title: string,
        artist: string,
        duration?: number,
    ): Promise<LyricsResult | null> {
        const cleanTitle = searchTitle(title) || title;
        const query = `${cleanTitle} ${artist}`.trim();
        try {
            const smartboxUrl = `https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?format=json&key=${encodeURIComponent(query)}`;
            const ctrl = new AbortController();
            const tid = setTimeout(() => ctrl.abort(), 4000);
            const smartRes = await fetch(smartboxUrl, {
                headers: {
                    Referer: 'https://y.qq.com/',
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
                },
                signal: ctrl.signal,
            });
            clearTimeout(tid);

            if (!smartRes.ok) return null;
            const smartJson: any = await smartRes.json();
            const items: any[] = smartJson?.data?.song?.itemlist || [];
            const mids = items.map((i) => i.mid).filter(Boolean);
            if (mids.length === 0) return null;

            const detailUrl = `https://c.y.qq.com/v8/fcg-bin/fcg_play_single_song.fcg?format=json&songmid=${mids.join(',')}`;
            const ctrl2 = new AbortController();
            const tid2 = setTimeout(() => ctrl2.abort(), 4000);
            const detailRes = await fetch(detailUrl, {
                headers: {
                    Referer: 'https://y.qq.com/',
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
                },
                signal: ctrl2.signal,
            });
            clearTimeout(tid2);

            if (!detailRes.ok) return null;
            const detailJson: any = await detailRes.json();
            const songs: any[] = detailJson?.data || [];
            const song = bestByDuration(duration, songs, (s) =>
                s.interval ? Number(s.interval) : undefined,
            );
            const chosenMid = song?.mid || mids[0];
            if (!chosenMid) return null;

            const lyricUrl = `https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid=${chosenMid}&format=json&nobase64=1`;
            const ctrl3 = new AbortController();
            const tid3 = setTimeout(() => ctrl3.abort(), 4000);
            const lyricRes = await fetch(lyricUrl, {
                headers: {
                    Referer: 'https://y.qq.com/',
                    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
                },
                signal: ctrl3.signal,
            });
            clearTimeout(tid3);

            if (!lyricRes.ok) return null;
            const lyricJson: any = await lyricRes.json();
            let rawLyric: string = lyricJson?.lyric || '';
            if (rawLyric) {
                if (!rawLyric.includes('[') && !rawLyric.includes('<')) {
                    try {
                        const decoded = Buffer.from(rawLyric, 'base64').toString('utf8');
                        if (decoded) rawLyric = decoded;
                    } catch {
                        // Keep raw
                    }
                }
                const parsed = rawLyric.includes('<tt')
                    ? parseTTML(rawLyric)
                    : parseAnyLrc(rawLyric);
                if (parsed && parsed.lines.length > 0) {
                    const hasWords = parsed.lines.some((l) => l.words && l.words.length > 0);
                    return unsyncFlat({
                        plainLyrics: parsed.lines.map((l) => l.text).join('\n'),
                        rawLrc: linesToEnhancedLrc(parsed.lines),
                        source: 'QQMusic',
                        synced: true,
                        syncedLyrics: parsed.lines,
                        wordSynced: hasWords,
                    });
                }
            }
        } catch {
            // Ignore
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
                const res = await fetch(url.toString(), {
                    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
                    signal: ctrl.signal,
                });
                clearTimeout(tid);

                if (!res.ok) return null;
                const body: any = await res.json();
                const raw = body?.data?.lyrics || body?.lyrics;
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

        const baseUrl = 'https://unison.betterlyrics.org/lyrics';
        const isYouTubeId = videoId && /^[a-zA-Z0-9_-]{11}$/.test(videoId);
        if (isYouTubeId) {
            const vUrl = new URL(baseUrl);
            vUrl.searchParams.set('v', videoId);
            const vRes = await fetchFromUrl(vUrl);
            if (vRes) return vRes;
        }

        const metaUrl = new URL(baseUrl);
        const cleanTitle = searchTitle(title) || title;
        metaUrl.searchParams.set('song', cleanTitle);
        if (artist) metaUrl.searchParams.set('artist', artist);
        if (duration && duration > 0) {
            metaUrl.searchParams.set('duration', Math.round(duration).toString());
        }
        return fetchFromUrl(metaUrl);
    }

    // === Provider 6: LRCLIB (Exact & Fuzzy Search) ===

    public async queryYouLyPlus(
        title: string,
        artist: string,
        duration?: number,
        videoId?: string,
        album?: string,
    ): Promise<LyricsResult | null> {
        const sTitle = searchTitle(title) || title;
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
                url.searchParams.set('title', sTitle);
                if (artist) url.searchParams.set('artist', artist);
                if (album) url.searchParams.set('album', album);
                if (duration) url.searchParams.set('duration', Math.round(duration).toString());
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

            // Reject hit if totalDuration disagrees beyond MATCH_TOLERANCE_SECS
            if (data.metadata?.totalDuration && duration && duration > 0) {
                const theirsMs = clockToMs(data.metadata.totalDuration);
                if (theirsMs) {
                    const diff = Math.abs(theirsMs / 1000 - duration);
                    if (diff > MATCH_TOLERANCE_SECS) {
                        continue;
                    }
                }
            }

            if (Array.isArray(data.lyrics) && data.lyrics.length > 0) {
                this.lastWorkingYouLyServer = server;
                const isWord = data.type === 'Word';
                const lines: LyricsLine[] = data.lyrics.map((l: any) => {
                    const timeMs = Math.round(l.time || 0);
                    const min = Math.floor(timeMs / 60000);
                    const sec = Math.floor((timeMs % 60000) / 1000);
                    const cs = Math.floor((timeMs % 1000) / 10);
                    const timestamp = `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}]`;

                    let words: LyricsWord[] | undefined;
                    if (isWord && Array.isArray(l.syllabus) && l.syllabus.length > 0) {
                        words = l.syllabus.map((s: any) => ({
                            endMs: Math.round((s.time || 0) + (s.duration || 0)),
                            timeMs: Math.round(s.time || 0),
                            word: s.text || '',
                        }));
                    }

                    let romanized: string | undefined;
                    let romanizedWords: LyricsWord[] | undefined;
                    if (
                        l.transliteration?.text &&
                        l.transliteration.text.trim() !== (l.text || '').trim()
                    ) {
                        romanized = l.transliteration.text.trim();
                        if (Array.isArray(l.transliteration.syllabus)) {
                            romanizedWords = l.transliteration.syllabus.map((s: any) => ({
                                endMs: Math.round((s.time || 0) + (s.duration || 0)),
                                timeMs: Math.round(s.time || 0),
                                word: s.text || '',
                            }));
                        }
                    }

                    return {
                        romanized,
                        romanizedWords,
                        text: l.text || '',
                        timeMs,
                        timestamp,
                        words,
                    };
                });

                const hasWords = lines.some((l) => l.words && l.words.length > 0);
                return {
                    plainLyrics: lines.map((l) => l.text).join('\n'),
                    rawLrc: linesToEnhancedLrc(lines),
                    source: 'YouLyPlus',
                    synced: true,
                    syncedLyrics: lines,
                    wordSynced: isWord || hasWords,
                };
            }

            let lrcStr: null | string = null;
            if (
                data.syncedLyrics &&
                typeof data.syncedLyrics === 'string' &&
                data.syncedLyrics.trim()
            ) {
                lrcStr = data.syncedLyrics;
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
                        wordSynced: parsed.isEnhanced,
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

            // Find lyrics tab by title (more robust than fixed index)
            // Mirrors limusic/Echo-Music approach of using index 1, but title search handles UI changes
            let lyricsEndpoint = tabs?.[1]?.tabRenderer?.endpoint?.browseEndpoint;
            if (!lyricsEndpoint?.browseId && Array.isArray(tabs)) {
                const lyricsTab = tabs.find((tab) =>
                    tab?.tabRenderer?.title?.toLowerCase().includes('lyric'),
                );
                lyricsEndpoint = lyricsTab?.tabRenderer?.endpoint?.browseEndpoint;
            }

            if (lyricsEndpoint?.browseId) {
                // 1. Try mobile client (IOS_MUSIC) for real-time timed lyrics
                try {
                    const timedLines = await innertubeService.getTimedLyrics(
                        lyricsEndpoint.browseId,
                        lyricsEndpoint.params,
                    );
                    if (timedLines.length > 0) {
                        return {
                            plainLyrics: timedLines.map((l) => l.text).join('\n'),
                            rawLrc: linesToEnhancedLrc(timedLines),
                            source: 'YouTubeMusic',
                            synced: true,
                            syncedLyrics: timedLines,
                            wordSynced: false,
                        };
                    }
                } catch {
                    // Fall back to plain lyrics
                }

                // 2. Fall back to WEB_REMIX plain text lyrics
                const plainResult = await innertubeService.getPlainLyrics(
                    lyricsEndpoint.browseId,
                    lyricsEndpoint.params,
                );

                if (plainResult?.text?.trim()) {
                    return {
                        plainLyrics: plainResult.text.trim(),
                        rawLrc: plainResult.text.trim(),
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

    // === Provider 9: YouTube Music Official Lyrics ===

    private async fetchFirstSyncedLyrics(
        title: string,
        artist: string,
        duration?: number,
        videoId?: string,
        nextData?: any,
        enabledSources?: string[],
        isrc?: string,
        album?: string,
        albumArtist?: string,
    ): Promise<LyricsResult> {
        if (duration && duration > 10000) {
            duration = Math.round(duration / 1000);
        }
        const allProviders: { name: string; run: () => Promise<LyricsResult | null> }[] = [
            {
                name: 'BetterLyrics',
                run: () => this.queryBetterLyrics(title, artist, duration, album),
            },
            {
                name: 'Unison',
                run: () => this.queryUnison(title, artist, duration, videoId),
            },
            {
                name: 'YouLyPlus',
                run: () => this.queryYouLyPlus(title, artist, duration, videoId, album),
            },
            {
                name: 'lrclib.net',
                run: () => this.queryLrcLib(title, artist, duration, album, albumArtist),
            },
            ...(videoId
                ? [
                      {
                          name: 'YouTubeMusic',
                          run: () => this.queryYouTubeOfficial(videoId, nextData),
                      },
                  ]
                : []),
            { name: 'NetEase', run: () => this.queryNetease(title, artist, duration) },
            { name: 'QQMusic', run: () => this.queryQQMusic(title, artist, duration) },
            { name: 'KuGou', run: () => this.queryKuGou(title, artist, duration) },
            {
                name: 'BetterLyricsQQ',
                run: () => this.queryBetterLyricsQQ(title, artist, duration),
            },
            { name: 'BiniLyrics', run: () => this.queryBiniLyrics(title, artist, duration, isrc) },
            {
                name: 'SpicyLyrics',
                run: () => this.querySpicyLyrics(title, artist, duration, isrc),
            },
            { name: 'LyricsOvh', run: () => this.queryLyricsOvhResult(title, artist) },
            { name: 'Paxsenix', run: () => this.queryPaxsenix(title, artist, duration) },
            { name: 'SimpMusic', run: () => this.querySimpMusic(videoId, duration, title, artist) },
            ...(videoId
                ? [{ name: 'YouTubeSubtitle', run: () => this.queryYouTubeTranscript(videoId) }]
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
            if ((a === 'netease' || a === '163') && (b === 'netease' || b === '163')) return true;
            if ((a === 'qqmusic' || a === 'qq') && (b === 'qqmusic' || b === 'qq')) return true;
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
                // LocalFile removed - not using local lyrics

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

        const getQualityRank = (res: LyricsResult | null | undefined): number => {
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

            if (name === 'BiniLyrics') {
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
            } else if (name === 'NetEase') {
                attempts['netease'] = status;
                attempts['NetEase'] = status;
            } else if (name === 'QQMusic') {
                attempts['qqmusic'] = status;
                attempts['QQ Music'] = status;
                attempts['qq'] = status;
            } else if (name === 'KuGou') {
                attempts['kugou'] = status;
                attempts['KuGou'] = status;
            } else if (name === 'LyricsOvh') {
                attempts['lyricsovh'] = status;
                attempts['lyrics.ovh'] = status;
            }
        };

        // Staggered execution matching Limusic:
        // Launch providers in order staggered by 300ms. Settle immediately when word-synced lyrics arrive.
        const STAGGER_MS = enabledSources?.length === 1 ? 0 : 300;
        const PROVIDER_BUDGET_MS = 6000;
        const jobs = new Map<string, Promise<LyricsResult | null>>();

        providers.forEach((p, idx) => {
            const job = (async () => {
                if (idx > 0 && STAGGER_MS > 0) {
                    await new Promise((r) => setTimeout(r, idx * STAGGER_MS));
                }
                try {
                    const res = await Promise.race([
                        p.run(),
                        new Promise<null>((r) => setTimeout(() => r(null), PROVIDER_BUDGET_MS)),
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
        });

        // Settling loop: check answers in provider priority order as they resolve
        // Only return immediately for syllable/word-synced (rank 3).
        // For line-synced (rank 2), keep checking other providers that might return syllable-synced.
        let bestLineSynced: LyricsResult | null = null;
        let firstPlain: LyricsResult | null = null;

        // Providers that CAN return syllable/word-synced lyrics (rank 3)
        const syllableCapableProviders = new Set([
            'BetterLyrics',
            'BiniLyrics',
            'NetEase',
            'Paxsenix',
            'QQMusic',
            'SimpMusic',
            'SpicyLyrics',
            'Unison',
            'YouLyPlus',
        ]);

        for (const p of providers) {
            try {
                const res = await jobs.get(p.name);
                const rank = getQualityRank(res);
                if (rank === 3 && res) {
                    // Syllable/word-synced found - return immediately (best possible quality)
                    return this.postProcessLyrics({ ...res, attempts });
                }
                if (rank === 2 && res) {
                    // Line-synced found - keep as fallback, but continue checking syllable-capable providers
                    if (!bestLineSynced || syllableCapableProviders.has(p.name)) {
                        bestLineSynced = res;
                    }
                }
                if (rank === 1 && !firstPlain && res) {
                    firstPlain = res;
                }
            } catch {
                // Ignore
            }
        }

        // Return best line-synced if found
        if (bestLineSynced) {
            return this.postProcessLyrics({ ...bestLineSynced, attempts });
        }

        if (firstPlain) {
            return this.postProcessLyrics({ ...firstPlain, attempts });
        }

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
        album?: string,
        albumArtist?: string,
    ): Promise<LyricsResult> {
        // 1. Check local lyrics first.
        if (filePath) {
            const localLyrics = await this.queryLocalFile(filePath);

            if (localLyrics) {
                return this.postProcessLyrics(localLyrics);
            }
        }

        let resolvedTitle = title.trim();
        let resolvedArtist = artist.trim();
        let nextData: any = null;

        // 2. Resolve missing metadata from YouTube Music if videoId is provided.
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
                // Continue with whatever metadata is available.
            }
        }

        // 3. Clean metadata.
        const cleaned = MetadataCleaner.clean(resolvedTitle, resolvedArtist);
        const searchTitle = cleaned.cleanTitle || resolvedTitle;
        const searchArtist = cleaned.primaryArtist || resolvedArtist;

        const cleanAlbumArtist = albumArtist
            ? MetadataCleaner.clean('', albumArtist).cleanArtist || albumArtist
            : undefined;

        // 4. Search internet providers.
        const res = await this.fetchFirstSyncedLyrics(
            searchTitle,
            searchArtist,
            duration,
            videoId,
            nextData,
            enabledSources,
            isrc,
            album,
            cleanAlbumArtist || albumArtist,
        );

        // 5. Retry with album artist if the first search fails.
        if (
            (!res || (!res.synced && !res.plainLyrics)) &&
            cleanAlbumArtist &&
            cleanAlbumArtist.toLowerCase() !== searchArtist.toLowerCase()
        ) {
            const fallbackRes = await this.fetchFirstSyncedLyrics(
                searchTitle,
                cleanAlbumArtist,
                duration,
                videoId,
                nextData,
                enabledSources,
                isrc,
                album,
                searchArtist,
            );

            if (fallbackRes && (fallbackRes.synced || fallbackRes.plainLyrics)) {
                return fallbackRes;
            }
        }

        return res;
    }
}

export const lyricsService = new LyricsService();
