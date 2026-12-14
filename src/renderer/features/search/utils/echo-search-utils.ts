export type FilterKey =
    | 'albums'
    | 'all'
    | 'artists'
    | 'community_playlists'
    | 'featured_playlists'
    | 'songs';

export interface SearchFilterOption {
    id: FilterKey;
    label: string;
}

export interface SearchSummaryShelf {
    items: any[];
    title: string;
}

export const SEARCH_FILTER_OPTIONS: SearchFilterOption[] = [
    { id: 'all', label: 'All' },
    { id: 'songs', label: 'Songs' },
    { id: 'albums', label: 'Albums' },
    { id: 'artists', label: 'Artists' },
    { id: 'community_playlists', label: 'Community Playlists' },
    { id: 'featured_playlists', label: 'Featured Playlists' },
];

const VALID_FILTERS = new Set<FilterKey>(SEARCH_FILTER_OPTIONS.map((opt) => opt.id));

export function formatSearchDuration(
    durationSec?: null | number,
    durationText?: null | string,
): string {
    if (durationText && durationText.trim()) return durationText.trim();
    if (!durationSec || durationSec <= 0) return '';
    const min = Math.floor(durationSec / 60);
    const sec = Math.floor(durationSec % 60);
    return `${min}:${sec < 10 ? '0' : ''}${sec}`;
}

export function isNonVideoSearchItem(item: any): boolean {
    if (!item || typeof item !== 'object') return false;
    if (item.type === 'video') return false;
    if (item.type === 'song' && Boolean(item.isVideoSong)) return false;
    return true;
}

export function normalizeSearchFilter(raw?: null | string): FilterKey {
    if (!raw) return 'all';
    const candidate = raw as FilterKey;
    return VALID_FILTERS.has(candidate) ? candidate : 'all';
}

export function sanitizeSearchSummaries(
    rawSummaries: SearchSummaryShelf[],
    rawTopResult: any,
): {
    companionSongs: any[];
    summaries: SearchSummaryShelf[];
    topResult: any;
} {
    const cleanShelves: SearchSummaryShelf[] = [];

    for (const shelf of rawSummaries || []) {
        const lowerTitle = (shelf?.title || '').toLowerCase();
        if (lowerTitle.includes('video')) continue;

        const cleanItems = (shelf?.items || []).filter(isNonVideoSearchItem);
        if (cleanItems.length > 0) {
            cleanShelves.push({
                items: cleanItems,
                title: shelf.title,
            });
        }
    }

    const topShelf = cleanShelves.find((s) => s.title.toLowerCase().includes('top'));

    let topResult = isNonVideoSearchItem(rawTopResult) ? rawTopResult : null;
    if (!topResult && topShelf?.items?.length) {
        topResult = topShelf.items[0];
    }

    const fallbackArtists =
        topResult?.type === 'artist' && topResult?.title
            ? [{ id: topResult.id || null, name: topResult.title }]
            : Array.isArray(topResult?.artists) && topResult.artists.length > 0
              ? topResult.artists
              : null;

    const enrichArtists = (item: any) => {
        if (
            item?.type === 'song' &&
            (!Array.isArray(item.artists) || item.artists.length === 0) &&
            fallbackArtists
        ) {
            return { ...item, artists: fallbackArtists };
        }
        return item;
    };

    const enrichedShelves = cleanShelves.map((shelf) => ({
        ...shelf,
        items: shelf.items.map(enrichArtists),
    }));

    const enrichedTopShelf = enrichedShelves.find((s) => s.title.toLowerCase().includes('top'));
    const companionFromTop = (enrichedTopShelf?.items || []).filter(
        (item) => item.id !== topResult?.id && item.type === 'song' && isNonVideoSearchItem(item),
    );

    return {
        companionSongs: companionFromTop,
        summaries: enrichedShelves,
        topResult,
    };
}
