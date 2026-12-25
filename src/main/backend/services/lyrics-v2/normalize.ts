import { createHash } from 'node:crypto';

import type { NormalizedTrackQuery, TrackQuery } from './types';

const FEAT_BRACKET_RE = /\s*[([](?:feat\.?|ft\.?|featuring|with|prod\.?\s*by)\s+[^)\]]+[)\]]/gi;
const FEAT_INLINE_RE = /\s+(?:-\s+)?(?:feat\.?|ft\.?|featuring)\s+[^([-]+(?=\s*(?:[-([]|$))/gi;
const VERSION_BRACKET_RE =
    /\s*[([](?:(?:super\s+)?deluxe(?:\s+edition)?|expanded(?:\s+edition)?|anniversary(?:\s+edition)?|special\s+edition|remaster(?:ed)?(?:\s*\d{4})?|\d{4}\s+remaster(?:ed)?|official\s*(?:music\s*)?(?:video|audio|lyric\s*video|visualizer)|hd|hq|explicit|clean|bonus\s+track|radio\s+edit|album\s+version|single\s+version|mono|stereo)[)\]]/gi;
const FROM_MOVIE_BRACKET_RE =
    /\s*[([](?:from\s+["'“][^)\]]+["'”]|original\s+(?:motion\s+picture\s+)?soundtrack)[)\]]/gi;
const MEDIA_TAG_BRACKET_RE =
    /\s*[([](?:tamil|hindi|telugu|malayalam|kannada|punjabi|bengali|marathi|english|korean|japanese|lyrical(?:\s+video)?|full\s+(?:video|audio)(?:\s+song)?|video\s+song|audio\s+song)[)\]]/gi;
const DASH_SUFFIX_RE =
    /\s+-\s+(?:remaster(?:ed)?(?:\s*\d{4})?|\d{4}\s+remaster(?:ed)?|live(?:\s+at\s+.+)?|acoustic(?:\s+version)?|radio\s+edit|single\s+version|album\s+version|deluxe(?:\s+edition)?|explicit|clean|bonus\s+track|mono|stereo|from\s+["'“].+["'”])\s*$/i;
const TOPIC_SUFFIX_RE = /\s*-\s*topic\s*$/i;
const BRACKET_JUNK_RE = /\s*[([](?:official|lyrics?|audio|video|hd|4k|explicit|clean)[)\]]/gi;
const INSTRUMENTAL_TITLE_RE = /instrument|\bbgm\b|\bbackground\s+score\b|\boriginal\s+score\b/i;
const INSTRUMENTAL_ALBUM_RE = /\b(?:original\s+(?:background\s+)?score|background\s+score)\b/i;

export function cleanArtistName(rawArtist: string): string {
    let artist = collapseSpaces(rawArtist || '');
    if (!artist) return '';
    artist = artist.replace(TOPIC_SUFFIX_RE, '');
    artist = artist.replace(/\s*\((?:official|vevo)\)\s*$/i, '');
    return collapseSpaces(artist) || collapseSpaces(rawArtist);
}

export function cleanSearchTitle(rawTitle: string): string {
    let title = collapseSpaces(rawTitle || '');
    if (!title) return '';
    // Keep display string untouched; produce clean form for upstream queries
    title = title.replace(FEAT_BRACKET_RE, '');
    title = title.replace(FEAT_INLINE_RE, '');
    title = title.replace(FROM_MOVIE_BRACKET_RE, '');
    title = title.replace(MEDIA_TAG_BRACKET_RE, '');
    title = title.replace(VERSION_BRACKET_RE, '');
    title = title.replace(BRACKET_JUNK_RE, '');
    title = title.replace(DASH_SUFFIX_RE, '');
    title = collapseSpaces(title);
    // Avoid stripping everything if a song was literally named e.g. "(Live)"
    return title || collapseSpaces(rawTitle);
}

export function collapseSpaces(value: string): string {
    return value.normalize('NFKC').replace(/\s+/g, ' ').trim();
}

export function computeTrackKey(params: {
    album?: string;
    id?: string;
    isrc?: string;
    primaryArtist: string;
    searchTitle: string;
    title: string;
    videoId?: string;
}): string {
    const cleanIsrc = params.isrc
        ?.trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
    if (cleanIsrc && cleanIsrc.length >= 10) {
        return `isrc:${cleanIsrc}`;
    }
    const cleanId = params.id?.trim();
    if (cleanId) {
        return `id:${cleanId}`;
    }
    const cleanVideoId = params.videoId?.trim();
    if (cleanVideoId) {
        return `yt:${cleanVideoId}`;
    }
    // Duration intentionally excluded from TrackKey so small tag variances share one cache entry
    const normTitle = normalizeCompareString(params.searchTitle || params.title);
    const normArtist = normalizeCompareString(params.primaryArtist);
    const normAlbum = normalizeCompareString(params.album || '');
    const digest = createHash('sha256')
        .update(`${normTitle}\0${normArtist}\0${normAlbum}`)
        .digest('hex')
        .slice(0, 32);
    return `hash:${digest}`;
}

export function isInstrumentalTitle(rawTitle?: null | string, rawAlbum?: null | string): boolean {
    const title = collapseSpaces(rawTitle || '');
    const album = collapseSpaces(rawAlbum || '');
    return (
        (Boolean(title) && INSTRUMENTAL_TITLE_RE.test(title)) ||
        (Boolean(album) && INSTRUMENTAL_ALBUM_RE.test(album))
    );
}

export function normalizeCompareString(value: string): string {
    return value
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]+/g, '')
        .normalize('NFKC')
        .toLowerCase()
        .replace(/['’`]/g, '')
        .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

export function normalizeDurationMs(durationMs?: number, durationSec?: number): number | undefined {
    if (typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0) {
        return Math.round(durationMs);
    }
    if (typeof durationSec === 'number' && Number.isFinite(durationSec) && durationSec > 0) {
        return Math.round(durationSec * 1000);
    }
    return undefined;
}

export function normalizeTrackQuery(input: TrackQuery): NormalizedTrackQuery {
    const title = collapseSpaces(input.title || '');
    const artists = splitArtists(input.artists, input.artist);
    const primaryArtist = artists[0] || cleanArtistName(input.artist || '');
    const searchTitle = cleanSearchTitle(title);
    const searchArtist = cleanArtistName(primaryArtist);
    const album = input.album ? collapseSpaces(input.album) : undefined;
    const searchAlbum = album ? cleanSearchTitle(album) : undefined;
    const durationMs = normalizeDurationMs(input.durationMs, input.durationSec);
    const id = (input.id || input.songId)?.trim() || undefined;
    const isrc = input.isrc?.trim() || undefined;
    const videoId = input.videoId?.trim() || undefined;
    const filePath = input.filePath?.trim() || undefined;

    const trackKey = computeTrackKey({
        album: searchAlbum || album,
        id,
        isrc,
        primaryArtist: searchArtist || primaryArtist,
        searchTitle,
        title,
        videoId,
    });

    return {
        album,
        artists: artists.length ? artists : primaryArtist ? [primaryArtist] : [],
        durationMs,
        filePath,
        id,
        isrc,
        original: input,
        primaryArtist,
        searchAlbum,
        searchArtist,
        searchTitle,
        title,
        trackKey,
        videoId,
    };
}

export function splitArtists(artists?: string[], artist?: string): string[] {
    const rawList: string[] = [];
    if (Array.isArray(artists)) {
        for (const a of artists) {
            if (typeof a === 'string' && a.trim()) rawList.push(a);
        }
    }
    if (typeof artist === 'string' && artist.trim()) {
        rawList.push(artist);
    }

    const out: string[] = [];
    const seen = new Set<string>();
    for (const item of rawList) {
        const cleaned = cleanArtistName(item);
        if (!cleaned) continue;
        // Preserve comma-delimited entries first, then append &, x, /, "with" parts
        // so both band names ("Simon & Garfunkel") and collabs ("A & B") match.
        const parts = cleaned
            .split(/\s*(?:,|;|、|\s+feat\.?\s+|\s+ft\.?\s+|\s+featuring\s+)\s*/i)
            .map(cleanArtistName)
            .filter(Boolean);
        for (const p of parts) {
            const key = normalizeCompareString(p);
            if (key && !seen.has(key)) {
                seen.add(key);
                out.push(p);
            }
            const subParts = p
                .split(/\s*(?:&|×|•|\/|\s+\bx\b\s+|\s+\bwith\b\s+)\s*/i)
                .map(cleanArtistName)
                .filter(Boolean);
            for (const sub of subParts) {
                const subKey = normalizeCompareString(sub);
                if (subKey && !seen.has(subKey)) {
                    seen.add(subKey);
                    out.push(sub);
                }
            }
        }
    }
    return out;
}
