import type { SongItem } from '../../types/music.types';

import { cache } from '../cache/cache.service';
import { artistForSearch, forLyricsSearch } from '../cleaner/metadata.cleaner';
import { innertubeService } from '../innertube/innertube.service';
import { parseSearchResult } from '../innertube/parsers/search.parser';
import { cleanArtistName, cleanSearchTitle, normalizeCompareString } from '../lyrics-v2/normalize';

export interface SongCreditsResult {
    copyright: null | string;
    label: null | string;
    participants: Record<string, string[]>;
    releaseDate: null | string;
    source: 'mixed' | 'musicbrainz' | 'none' | 'youtube';
}

interface MusicBrainzRecording {
    'artist-credit'?: Array<{ artist?: { name?: string }; name?: string }>;
    id?: string;
    relations?: MusicBrainzRelation[];
    score?: number;
    title?: string;
}

interface MusicBrainzRelation {
    artist?: { id?: string; name?: string };
    'target-credit'?: string;
    type?: string;
    work?: { id?: string; title?: string };
}

const YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const YTM_SONGS_FILTER = 'EgWKAQIIAWoKEAkQBRAKEAMQBA==';
const MB_USER_AGENT = 'FeishinMusicApp/1.0 (https://github.com/jeffvli/feishin)';
const MB_MIN_INTERVAL_MS = 1100;
const REQUEST_TIMEOUT_MS = 5000;

const KNOWN_ROLE_MAP: Record<string, string> = {
    arranger: 'Arranger',
    'associated performer': 'Performer',
    author: 'Writer',
    'background vocals': 'Background Vocals',
    bass: 'Bass',
    'co-producer': 'Co-Producer',
    composer: 'Composer',
    'composer lyricist': 'Composer & Lyricist',
    conductor: 'Conductor',
    drums: 'Drums',
    engineer: 'Engineer',
    'executive producer': 'Executive Producer',
    'featured artist': 'Featured Artist',
    guitar: 'Guitar',
    instrumentation: 'Instrumentation',
    keyboards: 'Keyboards',
    lyricist: 'Lyricist',
    lyrics: 'Lyricist',
    'mastering engineer': 'Mastering Engineer',
    mix: 'Mixing Engineer',
    mixer: 'Mixing Engineer',
    'mixing engineer': 'Mixing Engineer',
    music: 'Composer',
    'music director': 'Music Director',
    'music publisher': 'Music Publisher',
    piano: 'Piano',
    producer: 'Producer',
    programmer: 'Programmer',
    programming: 'Programmer',
    'recording engineer': 'Recording Engineer',
    remixer: 'Remixer',
    songwriter: 'Songwriter',
    'sound engineer': 'Sound Engineer',
    strings: 'Strings',
    'studio personnel': 'Studio Personnel',
    translator: 'Translator',
    vocal: 'Vocals',
    vocalist: 'Vocals',
    vocals: 'Vocals',
    words: 'Lyricist',
    writer: 'Writer',
};

const STRICT_CREDIT_KEY_RE =
    /^(?:composer|lyricist|writer|songwriter|producer|co-producer|executive producer|arranger|programmer|mixing engineer|mastering engineer|recording engineer|sound engineer|engineer|music director|music publisher|associated performer|vocals|background vocals|guitar|piano|keyboards|drums|bass|strings|conductor|remixer|music|lyrics)$/i;

const PROMO_VALUE_RE =
    /https?:\/\/|www\.|lnk\.to|smarturl|spotify\.com|music\.apple|instagram\.com|twitter\.com|facebook\.com|tiktok\.com|subscribe|follow us|stream now|available now/i;

const inflightCredits = new Map<string, Promise<SongCreditsResult>>();
let lastMusicBrainzAt = 0;
let musicBrainzQueue: Promise<unknown> = Promise.resolve();

export async function fetchSongCredits(params: {
    artist?: string;
    id?: string;
    title?: string;
}): Promise<SongCreditsResult> {
    const id = (params.id || '').trim();
    const title = (params.title || '').trim();
    const artist = (params.artist || '').trim();

    if (!id && !title) {
        return createEmptyCredits();
    }

    const cacheKey = `credits:v1:${YOUTUBE_ID_RE.test(id) ? id : ''}:${normalizeCompareString(title)}:${normalizeCompareString(artist)}`;
    const cached = cache.get<SongCreditsResult>(cacheKey);
    if (cached) {
        return cached;
    }

    const existing = inflightCredits.get(cacheKey);
    if (existing) {
        return existing;
    }

    const promise = (async (): Promise<SongCreditsResult> => {
        let combined = createEmptyCredits();

        if (YOUTUBE_ID_RE.test(id)) {
            const directDesc = await fetchYouTubeWebDescription(id);
            if (directDesc) {
                combined = mergeCredits(combined, parseYouTubeDescriptionCredits(directDesc));
            }
        }

        if (Object.keys(combined.participants).length === 0 && title) {
            const artTrackCredits = await findArtTrackCredits(
                title,
                artist,
                YOUTUBE_ID_RE.test(id) ? id : undefined,
            );
            combined = mergeCredits(combined, artTrackCredits);
        }

        if (Object.keys(combined.participants).length === 0 && title) {
            const mbCredits = await fetchMusicBrainzCredits(title, artist);
            combined = mergeCredits(combined, mbCredits);
        }

        const hasCredits =
            Object.keys(combined.participants).length > 0 ||
            Boolean(combined.copyright) ||
            Boolean(combined.label);
        cache.set(cacheKey, combined, hasCredits ? 21600 : 900);

        return combined;
    })().finally(() => {
        inflightCredits.delete(cacheKey);
    });

    inflightCredits.set(cacheKey, promise);
    return promise;
}

/**
 * Parses structured music credits, release date, label, and copyright lines
 * from YouTube Art Track (`Provided to YouTube by ...`) or official video descriptions.
 */
export function parseYouTubeDescriptionCredits(description: string): SongCreditsResult {
    const result = createEmptyCredits();
    if (!description || !description.trim()) {
        return result;
    }

    const isArtTrack =
        /Provided to YouTube by/i.test(description) ||
        /Auto-generated by YouTube/i.test(description);

    const lines = description.split(/\r?\n/);

    for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;

        const providedMatch = line.match(/^Provided to YouTube by\s+(.+)$/i);
        if (providedMatch) {
            if (!result.label) {
                result.label = providedMatch[1].trim();
            }
            continue;
        }

        if (/^Auto-generated by YouTube\.?$/i.test(line)) {
            continue;
        }

        const releaseMatch = line.match(/^Released on:\s*(.+)$/i);
        if (releaseMatch) {
            result.releaseDate = releaseMatch[1].trim();
            continue;
        }

        if (/^(?:℗|©|\(P\)|\(C\))/.test(line)) {
            if (!result.copyright) {
                result.copyright = line;
            }
            continue;
        }

        const inlineCopyright = line.match(
            /(?:℗|©)\s*\d{4}[^.\n]+(?:,\s*[^.\n]+)*(?:\.[^.\n]*(?:Inc|LLC|Ltd|Records|Music|Group|Entertainment)[^.\n]*)?/i,
        );
        if (inlineCopyright && !result.copyright) {
            result.copyright = inlineCopyright[0].trim();
        }

        const colonIdx = line.indexOf(':');
        if (colonIdx <= 1 || colonIdx >= 80) continue;

        const rawKey = line.slice(0, colonIdx).trim();
        const rawValue = line.slice(colonIdx + 1).trim();
        if (!rawValue || rawValue.length > 140 || PROMO_VALUE_RE.test(rawValue)) continue;
        if (/^(?:released on|listen|watch|stream|follow|download|music video)/i.test(rawKey)) {
            continue;
        }

        const roleTokens = rawKey
            .split(',')
            .map((token) => normalizeRoleToken(token, isArtTrack))
            .filter((token): token is string => Boolean(token));

        if (!roleTokens.length) continue;

        const uniqueRoles = [...new Set(roleTokens)];
        const names = isArtTrack
            ? [rawValue]
            : rawValue
                  .split(/\s*,\s*/)
                  .map((n) => n.trim())
                  .filter(Boolean);

        for (const role of uniqueRoles) {
            for (const personName of names) {
                addParticipant(result.participants, role, personName);
            }
        }
    }

    const hasMetadata =
        Object.keys(result.participants).length > 0 ||
        Boolean(result.copyright) ||
        Boolean(result.label) ||
        Boolean(result.releaseDate);

    if (hasMetadata) {
        result.source = 'youtube';
    }

    return result;
}

function addParticipant(target: Record<string, string[]>, role: string, rawName: string) {
    const cleanName = rawName.trim();
    if (!role || !cleanName || cleanName.length > 120) return;

    if (!target[role]) {
        target[role] = [];
    }

    const exists = target[role].some(
        (existing) => existing.toLowerCase() === cleanName.toLowerCase(),
    );
    if (!exists) {
        target[role].push(cleanName);
    }
}

function artistsMatch(queryArtist: string, candidateArtists: string[]): boolean {
    const normQuery = normalizeCompareString(cleanArtistName(artistForSearch(queryArtist)));
    if (!normQuery) return true;
    const normAll = normalizeCompareString(queryArtist);
    return candidateArtists.some((cand) => {
        const c = normalizeCompareString(cleanArtistName(cand));
        if (!c) return false;
        return (
            c === normQuery || normQuery.includes(c) || c.includes(normQuery) || normAll.includes(c)
        );
    });
}

function createEmptyCredits(): SongCreditsResult {
    return {
        copyright: null,
        label: null,
        participants: {},
        releaseDate: null,
        source: 'none',
    };
}

async function fetchMusicBrainzCredits(
    title: string,
    artist: string,
    signal?: AbortSignal,
): Promise<SongCreditsResult> {
    const result = createEmptyCredits();
    const cleanTitle = forLyricsSearch(cleanSearchTitle(title), { stripSoundtrack: true }) || title;
    const cleanArtist = artistForSearch(cleanArtistName(artist)) || artist;
    if (!cleanTitle) return result;

    const queryText = cleanArtist
        ? `recording:"${cleanTitle.replace(/"/g, '')}" AND artist:"${cleanArtist.replace(/"/g, '')}"`
        : `recording:"${cleanTitle.replace(/"/g, '')}"`;
    const searchUrl = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(queryText)}&limit=5&fmt=json`;

    let searchData = await fetchMusicBrainzJson<{ recordings?: MusicBrainzRecording[] }>(
        searchUrl,
        signal,
    );

    if (!searchData?.recordings?.length && cleanArtist) {
        const fallbackUrl = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(`${cleanTitle} ${cleanArtist}`)}&limit=5&fmt=json`;
        searchData = await fetchMusicBrainzJson<{ recordings?: MusicBrainzRecording[] }>(
            fallbackUrl,
            signal,
        );
    }

    const bestRec = (searchData?.recordings || []).find((rec) => {
        if ((rec.score ?? 0) < 80 || !rec.id || !rec.title) return false;
        if (!titlesMatch(cleanTitle, rec.title)) return false;
        const recArtists = (rec['artist-credit'] || [])
            .map((ac) => ac.artist?.name || ac.name || '')
            .filter(Boolean);
        return !cleanArtist || artistsMatch(cleanArtist, recArtists);
    });

    if (!bestRec?.id) return result;

    const recDetail = await fetchMusicBrainzJson<{ relations?: MusicBrainzRelation[] }>(
        `https://musicbrainz.org/ws/2/recording/${bestRec.id}?inc=artist-rels+work-rels&fmt=json`,
        signal,
    );
    mapMusicBrainzRelations(recDetail?.relations, result.participants);

    const workId = recDetail?.relations?.find((r) => r.work?.id)?.work?.id;
    if (workId) {
        const workDetail = await fetchMusicBrainzJson<{ relations?: MusicBrainzRelation[] }>(
            `https://musicbrainz.org/ws/2/work/${workId}?inc=artist-rels&fmt=json`,
            signal,
        );
        mapMusicBrainzRelations(workDetail?.relations, result.participants);
    }

    if (Object.keys(result.participants).length > 0) {
        result.source = 'musicbrainz';
    }

    return result;
}

async function fetchMusicBrainzJson<T>(url: string, signal?: AbortSignal): Promise<null | T> {
    if (signal?.aborted) return null;
    return scheduleMusicBrainz(async () => {
        if (signal?.aborted) return null;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
        const onOuterAbort = () => controller.abort();
        signal?.addEventListener('abort', onOuterAbort, { once: true });

        try {
            const res = await fetch(url, {
                headers: {
                    Accept: 'application/json',
                    'User-Agent': MB_USER_AGENT,
                },
                signal: controller.signal,
            });
            if (!res.ok) return null;
            return (await res.json()) as T;
        } catch {
            return null;
        } finally {
            clearTimeout(timer);
            signal?.removeEventListener('abort', onOuterAbort);
        }
    });
}

async function fetchYouTubeWebDescription(
    videoId: string,
    signal?: AbortSignal,
): Promise<null | string> {
    if (!YOUTUBE_ID_RE.test(videoId)) return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    const onOuterAbort = () => controller.abort();
    signal?.addEventListener('abort', onOuterAbort, { once: true });

    try {
        const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
            body: JSON.stringify({
                context: {
                    client: {
                        clientName: 'WEB',
                        clientVersion: '2.20241106.01.00',
                        gl: 'US',
                        hl: 'en',
                    },
                },
                videoId,
            }),
            headers: { 'Content-Type': 'application/json' },
            method: 'POST',
            signal: controller.signal,
        });
        if (!res.ok) return null;
        const json = (await res.json()) as {
            videoDetails?: { shortDescription?: string };
        };
        return json?.videoDetails?.shortDescription || null;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onOuterAbort);
    }
}

async function findArtTrackCredits(
    title: string,
    artist: string,
    excludeVideoId?: string,
): Promise<SongCreditsResult> {
    if (!title) return createEmptyCredits();
    const cleanedTitle =
        forLyricsSearch(cleanSearchTitle(title), { stripSoundtrack: true }) || title;
    const primaryArtist = artistForSearch(cleanArtistName(artist)) || artist;
    const searchQuery = `${cleanedTitle} ${primaryArtist}`.trim();

    try {
        const raw = await innertubeService.search(searchQuery, YTM_SONGS_FILTER);
        const parsed = parseSearchResult(raw);
        const candidates = parsed.items.filter(
            (item): item is SongItem =>
                item.type === 'song' &&
                Boolean(item.id) &&
                item.id !== excludeVideoId &&
                titlesMatch(cleanedTitle, item.title) &&
                artistsMatch(
                    artist,
                    (item.artists || []).map((a) => a.name),
                ),
        );

        let bestFallback: null | SongCreditsResult = null;
        for (const candidate of candidates.slice(0, 5)) {
            const desc = await fetchYouTubeWebDescription(candidate.id);
            if (!desc) continue;
            const credits = parseYouTubeDescriptionCredits(desc);
            if (Object.keys(credits.participants).length > 0) {
                return credits;
            }
            if (!bestFallback && (credits.copyright || credits.label)) {
                bestFallback = credits;
            }
        }
        if (bestFallback) {
            return bestFallback;
        }
    } catch {
        // Fallback smoothly to MusicBrainz
    }

    return createEmptyCredits();
}

function mapMusicBrainzRelations(
    relations: MusicBrainzRelation[] | undefined,
    target: Record<string, string[]>,
) {
    if (!relations?.length) return;
    for (const rel of relations) {
        const rawType = (rel.type || '').toLowerCase();
        const personName = rel['target-credit'] || rel.artist?.name || '';
        if (!personName) continue;

        const mapped = KNOWN_ROLE_MAP[rawType];
        if (mapped) {
            addParticipant(target, mapped, personName);
        }
    }
}

function mergeCredits(primary: SongCreditsResult, secondary: SongCreditsResult): SongCreditsResult {
    const mergedParticipants: Record<string, string[]> = {};
    for (const [role, names] of Object.entries(primary.participants)) {
        for (const name of names) {
            addParticipant(mergedParticipants, role, name);
        }
    }
    for (const [role, names] of Object.entries(secondary.participants)) {
        for (const name of names) {
            addParticipant(mergedParticipants, role, name);
        }
    }

    const hasPrimary = primary.source !== 'none';
    const hasSecondary = secondary.source !== 'none';

    return {
        copyright: primary.copyright || secondary.copyright,
        label: primary.label || secondary.label,
        participants: mergedParticipants,
        releaseDate: primary.releaseDate || secondary.releaseDate,
        source:
            hasPrimary && hasSecondary && primary.source !== secondary.source
                ? 'mixed'
                : hasPrimary
                  ? primary.source
                  : secondary.source,
    };
}

function normalizeRoleToken(rawRole: string, isArtTrack: boolean): null | string {
    const compact = rawRole
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[_/]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!compact) return null;

    const lower = compact.toLowerCase();
    // Distributor Art Track tags occasionally join words like "Bassvocalist" cleanly without a useful distinction
    if (lower === 'bassvocalist' || lower === 'bass vocalist' || lower === 'backgroundvocalist') {
        return 'Vocals';
    }

    const mapped = KNOWN_ROLE_MAP[lower];
    if (mapped) return mapped;

    if (!isArtTrack && !STRICT_CREDIT_KEY_RE.test(lower)) {
        return null;
    }

    if (compact.length > 40 || /^\d+$/.test(compact)) {
        return null;
    }

    return compact.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function scheduleMusicBrainz<T>(task: () => Promise<T>): Promise<T> {
    const run = musicBrainzQueue.then(async () => {
        const waitMs = Math.max(0, lastMusicBrainzAt + MB_MIN_INTERVAL_MS - Date.now());
        if (waitMs > 0) {
            await new Promise((resolve) => setTimeout(resolve, waitMs));
        }
        lastMusicBrainzAt = Date.now();
        return task();
    });
    musicBrainzQueue = run.catch(() => {});
    return run;
}

function titlesMatch(queryTitle: string, candidateTitle: string): boolean {
    const a = normalizeCompareString(cleanSearchTitle(queryTitle) || queryTitle);
    const b = normalizeCompareString(cleanSearchTitle(candidateTitle) || candidateTitle);
    if (!a || !b) return false;
    return a === b || a.includes(b) || b.includes(a);
}
