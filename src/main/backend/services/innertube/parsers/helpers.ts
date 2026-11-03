import type { Album, Artist } from '../../../types/music.types';

export const cleanText = (text: string | null | undefined): string => {
  if (!text) return '';
  return text.trim();
};

export const runsToText = (runs: any[] | undefined): string => {
  if (!Array.isArray(runs)) return '';
  return runs.map((r) => r?.text || '').join('');
};

export const upgradeThumbnailUrl = (url: string | null | undefined): string => {
  if (!url || typeof url !== 'string') return '';
  let upgraded = url.trim();
  if (upgraded.startsWith('//')) {
    upgraded = `https:${upgraded}`;
  }

  // Google User Content & GGPHT (YouTube Music artwork CDN)
  if (upgraded.includes('googleusercontent.com') || upgraded.includes('ggpht.com')) {
    // Replace width/height or size constraints with 1200x1200 high quality
    if (/=w\d+(-h\d+)?(-[a-z0-9-]+)*/i.test(upgraded)) {
      upgraded = upgraded.replace(/=w\d+(-h\d+)?(-[a-z0-9-]+)*/i, '=w1200-h1200-l90-rj');
    } else if (/=s\d+(-[a-z0-9-]+)*/i.test(upgraded)) {
      upgraded = upgraded.replace(/=s\d+(-[a-z0-9-]+)*/i, '=s1200-l90-rj');
    } else if (!upgraded.includes('=')) {
      upgraded = `${upgraded}=w1200-h1200-l90-rj`;
    }
  } else if (upgraded.includes('ytimg.com')) {
    // If it's a low-res YouTube thumbnail (mqdefault or default), upgrade to hqdefault
    if (upgraded.includes('/mqdefault.jpg') || upgraded.includes('/default.jpg')) {
      upgraded = upgraded.replace(/\/(mqdefault|default)\.jpg/, '/hqdefault.jpg');
    }
  }

  return upgraded;
};

export const extractThumbnail = (item: any): string => {
  const thumbnails =
    item?.musicThumbnailRenderer?.thumbnail?.thumbnails ||
    item?.thumbnail?.thumbnails ||
    item?.thumbnails ||
    item?.croppedSquareThumbnailRenderer?.thumbnail?.thumbnails;

  if (Array.isArray(thumbnails) && thumbnails.length > 0) {
    // Pick the largest/last thumbnail
    const thumb = thumbnails[thumbnails.length - 1];
    return upgradeThumbnailUrl(thumb?.url || '');
  }
  return '';
};

export const parseDurationSeconds = (
  timeStr: string | null | undefined
): number | null => {
  if (!timeStr) return null;
  const parts = timeStr.trim().split(':').map((p) => parseInt(p, 10));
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

  for (const run of runs) {
    const text = cleanText(run?.text);
    if (!text || text === '&' || text === ',' || text === '/') continue;

    const browseId = run?.navigationEndpoint?.browseEndpoint?.browseId;
    artists.push({
      name: text,
      id: browseId || null
    });
  }

  return artists;
};

export const extractAlbum = (run: any): Album | null => {
  if (!run) return null;
  const name = cleanText(run?.text);
  const id = run?.navigationEndpoint?.browseEndpoint?.browseId;
  if (!name || !id) return null;

  return { name, id };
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
