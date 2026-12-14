import type { Album, Artist } from '../../../types/music.types';

export const cleanText = (text: null | string | undefined): string => {
    if (!text) return '';
    return text.trim();
};

export const runsToText = (runs: any[] | undefined): string => {
    if (!Array.isArray(runs)) return '';
    return runs.map((r) => r?.text || '').join('');
};

export type ThumbnailVariant = 'banner' | 'square';

export const upgradeThumbnailUrl = (
    url: null | string | undefined,
    variant: ThumbnailVariant = 'square',
): string => {
    if (!url || typeof url !== 'string') return '';
    let upgraded = url.trim();
    if (!upgraded) return '';

    if (upgraded.startsWith('//')) {
        upgraded = `https:${upgraded}`;
    }

    // Preserve any URL query parameters (e.g. ?sqp=... or &rs=...)
    const queryIndex = upgraded.indexOf('?');
    const queryParams = queryIndex !== -1 ? upgraded.slice(queryIndex) : '';
    const pathWithoutQuery = queryIndex !== -1 ? upgraded.slice(0, queryIndex) : upgraded;

    // Google User Content CDN (YouTube Music album artwork & track covers)
    if (pathWithoutQuery.includes('googleusercontent.com')) {
        // If the URL already has signed HMAC parameters (sqp/rs), changing dimensions invalidates
        // the cryptographic signature and returns 403 Forbidden. Keep signed URLs intact!
        if (queryParams.includes('sqp=') || queryParams.includes('rs=')) {
            return upgraded;
        }

        const isAvatarOrChannel =
            pathWithoutQuery.includes('/a/') ||
            pathWithoutQuery.includes('/a-/') ||
            pathWithoutQuery.includes('/ytc/');
        const baseUrl = pathWithoutQuery.split('=')[0];

        const sizeParam = isAvatarOrChannel
            ? variant === 'banner'
                ? '=s1200-c-k-no'
                : '=s544-c-k-no'
            : variant === 'banner'
              ? '=w1600-l90-rj'
              : '=w544-h544-l90-rj';
        return `${baseUrl}${sizeParam}${queryParams}`;
    }

    // GGPHT (YouTube avatars, artist pictures & playlist covers)
    if (pathWithoutQuery.includes('ggpht.com')) {
        if (queryParams.includes('sqp=') || queryParams.includes('rs=')) {
            return upgraded;
        }
        const baseUrl = pathWithoutQuery.split('=')[0];
        const sizeParam = variant === 'banner' ? '=s1200-c-k-no' : '=s544-c-k-no';
        return `${baseUrl}${sizeParam}${queryParams}`;
    }

    // YouTube video thumbnails (ytimg.com)
    if (pathWithoutQuery.includes('ytimg.com')) {
        // Map any variant (default, mqdefault, sddefault, maxresdefault) in .jpg or .webp to hqdefault.jpg
        // because hqdefault.jpg is guaranteed to exist for 100% of YouTube videos without 404s
        const cleaned = pathWithoutQuery.replace(
            /\/(default|mqdefault|sddefault|maxresdefault|hqdefault)\.(jpg|webp)/i,
            '/hqdefault.jpg',
        );
        return `${cleaned}${queryParams}`;
    }

    return upgraded;
};

export const extractThumbnail = (item: any, variant: ThumbnailVariant = 'square'): string => {
    if (typeof item === 'string') {
        return upgradeThumbnailUrl(item, variant);
    }

    const thumbnails =
        item?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
        item?.thumbnail?.thumbnails ||
        item?.thumbnails ||
        item?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails ||
        item?.musicAnimatedThumbnailRenderer?.backupRenderer?.thumbnail?.thumbnails ||
        item?.musicResponsiveListItemRenderer?.thumbnail?.musicThumbnailRenderer?.thumbnail
            ?.thumbnails;

    if (Array.isArray(thumbnails) && thumbnails.length > 0) {
        // Pick the largest/last thumbnail
        const thumb = thumbnails[thumbnails.length - 1];
        return upgradeThumbnailUrl(thumb?.url || '', variant);
    }

    if (typeof item?.url === 'string') {
        return upgradeThumbnailUrl(item.url, variant);
    }

    return '';
};

export const parseDurationSeconds = (timeStr: null | string | undefined): null | number => {
    if (!timeStr) return null;
    const parts = timeStr
        .trim()
        .split(':')
        .map((p) => parseInt(p, 10));
    if (parts.some(isNaN)) return null;

    if (parts.length === 2) {
        const [min = 0, sec = 0] = parts;
        return min * 60 + sec;
    } else if (parts.length === 3) {
        const [hr = 0, min = 0, sec = 0] = parts;
        return hr * 3600 + min * 60 + sec;
    }
    return null;
};

export const splitRunsBySeparator = (runs: any[] | undefined): any[][] => {
    if (!Array.isArray(runs)) return [];
    const result: any[][] = [];
    let currentGroup: any[] = [];

    for (const run of runs) {
        const text = run?.text || '';
        if (text.includes('•') || text.includes('·')) {
            if (currentGroup.length > 0) {
                result.push(currentGroup);
                currentGroup = [];
            }
        } else {
            currentGroup.push(run);
        }
    }

    if (currentGroup.length > 0) {
        result.push(currentGroup);
    }

    return result;
};

export const extractArtists = (runs: any[] | undefined): Artist[] => {
    if (!Array.isArray(runs)) return [];
    const artists: Artist[] = [];
    const nonArtistLabels = new Set([
        'album',
        'artist',
        'ep',
        'episode',
        'live performance',
        'playlist',
        'podcast',
        'single',
        'song',
        'track',
        'video',
    ]);

    for (const run of runs) {
        const text = cleanText(run?.text);
        if (!text || text === '&' || text === ',' || text === '/') continue;
        if (parseDurationSeconds(text) !== null) continue;
        if (
            /^[\d.,]+\s*[kmb]?\s*(views|plays|listeners|monthly listeners|subscribers)$/i.test(text)
        ) {
            continue;
        }
        if (/^\d{4}$/.test(text) && !run?.navigationEndpoint) continue;

        const browseId = run?.navigationEndpoint?.browseEndpoint?.browseId;
        if (!browseId && nonArtistLabels.has(text.toLowerCase())) continue;

        artists.push({
            id: browseId || null,
            name: text,
        });
    }

    return artists;
};

export const extractAlbum = (run: any): Album | null => {
    if (!run) return null;
    const name = cleanText(run?.text);
    const browseEndpoint = run?.navigationEndpoint?.browseEndpoint;
    const id = browseEndpoint?.browseId;
    if (!name || !id) return null;

    const pageType =
        browseEndpoint?.browseEndpointContextSupportedConfigs?.browseEndpointContextMusicConfig
            ?.pageType;
    const isAlbum =
        id.startsWith('MPREb_') ||
        id.startsWith('OLAK5uy_') ||
        pageType === 'MUSIC_PAGE_TYPE_ALBUM' ||
        pageType === 'MUSIC_PAGE_TYPE_AUDIOBOOK';

    if (!isAlbum && id.startsWith('UC')) {
        return null;
    }

    return { id, name };
};

export const isExplicit = (badges: any[] | undefined): boolean => {
    if (!Array.isArray(badges)) return false;
    return badges.some((b) => {
        const iconType =
            b?.musicInlineBadgeRenderer?.icon?.iconType ||
            b?.inlinePlaybackBadgeRenderer?.icon?.iconType;
        return iconType === 'MUSIC_EXPLICIT_BADGE';
    });
};
