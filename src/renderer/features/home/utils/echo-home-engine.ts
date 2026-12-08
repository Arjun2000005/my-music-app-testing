import { EchoPlayHistoryEntry } from '/@/renderer/api/echo/echo-controller';
import { EchoArtistItem, EchoYTItem } from '/@/renderer/api/echo/echo-data-adapter';
import { Song } from '/@/shared/types/domain-types';

export interface HomeLanguageOption {
    chartMatch: string;
    exploreCategories: string[];
    id: string;
    label: string;
}

export const HOME_LANGUAGE_OPTIONS: HomeLanguageOption[] = [
    { chartMatch: 'tamil', exploreCategories: ['Tamil'], id: 'tamil', label: 'Tamil' },
    { chartMatch: 'hindi', exploreCategories: ['Hindi'], id: 'hindi', label: 'Hindi' },
    {
        chartMatch: 'international',
        exploreCategories: ['Pop', 'Indie & alternative', 'Hip-hop'],
        id: 'english',
        label: 'English',
    },
    { chartMatch: 'telugu', exploreCategories: ['Telugu'], id: 'telugu', label: 'Telugu' },
    {
        chartMatch: 'malayalam',
        exploreCategories: ['Malayalam'],
        id: 'malayalam',
        label: 'Malayalam',
    },
    { chartMatch: 'kannada', exploreCategories: ['Kannada'], id: 'kannada', label: 'Kannada' },
    { chartMatch: 'punjabi', exploreCategories: ['Punjabi'], id: 'punjabi', label: 'Punjabi' },
    { chartMatch: 'bengali', exploreCategories: ['Bengali'], id: 'bengali', label: 'Bengali' },
    { chartMatch: 'marathi', exploreCategories: ['Marathi'], id: 'marathi', label: 'Marathi' },
    { chartMatch: 'gujarati', exploreCategories: ['Gujarati'], id: 'gujarati', label: 'Gujarati' },
    { chartMatch: 'haryanvi', exploreCategories: ['Haryanvi'], id: 'haryanvi', label: 'Haryanvi' },
    { chartMatch: 'bhojpuri', exploreCategories: ['Bhojpuri'], id: 'bhojpuri', label: 'Bhojpuri' },
    { chartMatch: 'k-pop', exploreCategories: ['K-Pop'], id: 'kpop', label: 'K-Pop' },
    { chartMatch: 'j-pop', exploreCategories: ['J-Pop'], id: 'jpop', label: 'J-Pop' },
    { chartMatch: 'arabic', exploreCategories: ['Arabic'], id: 'arabic', label: 'Arabic' },
    { chartMatch: 'latin', exploreCategories: ['Latin'], id: 'latin', label: 'Latin' },
];

export interface HeroSpotlightItem {
    badge: 'Featured Pick' | 'From Your Library' | 'Picked For You' | 'Recently Played';
    song: Song;
}

export interface LanguageBrowseTarget {
    browseId: string;
    languageId: string;
    params: string;
    title: string;
}

export type TimeOfDay = 'afternoon' | 'evening' | 'morning' | 'night';

const SEVEN_DAYS_MS = 7 * 86_400_000;
const THREE_DAYS_MS = 3 * 86_400_000;

export function buildQuickPicksList(args: {
    editorialSongs: Song[];
    excludedIds?: Set<string>;
    favorites: Song[];
    history: EchoPlayHistoryEntry[];
    limit?: number;
    playlistSongs: Song[];
    relatedSongs: Song[];
}): Song[] {
    const {
        editorialSongs,
        excludedIds = new Set<string>(),
        favorites,
        history,
        limit = 12,
        playlistSongs,
        relatedSongs,
    } = args;

    const historySongs = history.map((h) => h.song);
    const merged = interleaveLists([
        relatedSongs,
        favorites,
        historySongs,
        playlistSongs,
        editorialSongs,
    ]);

    const seen = new Set<string>();
    const picks: Song[] = [];
    for (const song of merged) {
        if (!song.id || excludedIds.has(song.id) || seen.has(song.id)) continue;
        seen.add(song.id);
        picks.push(song);
        if (picks.length >= limit) break;
    }

    return picks;
}

export function extractArtistsFromSongs(songs: Song[], limit = 12): EchoArtistItem[] {
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    const artists: EchoArtistItem[] = [];

    for (const song of songs) {
        for (const artist of song.artists || []) {
            const cleanName = artist.name?.trim();
            const artistId = artist.id?.trim();
            if (!cleanName || !artistId || !artistId.startsWith('UC')) continue;

            const nameKey = cleanName.toLowerCase();
            if (seenIds.has(artistId) || seenNames.has(nameKey)) continue;

            seenIds.add(artistId);
            seenNames.add(nameKey);
            artists.push({
                id: artistId,
                shareLink: `https://music.youtube.com/channel/${artistId}`,
                subscriberCountText: null,
                thumbnail: artist.imageUrl || null,
                title: cleanName,
                type: 'artist',
            });

            if (artists.length >= limit) {
                return artists;
            }
        }
    }

    return artists;
}

export function getTimeContext(hour = new Date().getHours()): {
    greeting: string;
    timeOfDay: TimeOfDay;
} {
    if (hour >= 6 && hour <= 11) {
        return { greeting: 'Good morning', timeOfDay: 'morning' };
    }
    if (hour >= 12 && hour <= 17) {
        return { greeting: 'Good afternoon', timeOfDay: 'afternoon' };
    }
    if (hour >= 18 && hour <= 21) {
        return { greeting: 'Good evening', timeOfDay: 'evening' };
    }
    return { greeting: 'Late night vibes', timeOfDay: 'night' };
}

export function interleaveLists<T>(sources: T[][]): T[] {
    const maxLen = sources.reduce((max, arr) => Math.max(max, arr.length), 0);
    const out: T[] = [];
    for (let i = 0; i < maxLen; i += 1) {
        for (const source of sources) {
            if (i < source.length) {
                out.push(source[i]);
            }
        }
    }
    return out;
}

export function isAllLanguagesSelection(selectedIds: string[]): boolean {
    return selectedIds.length === 0 || selectedIds.includes('all');
}

export function pickSurpriseItem(args: {
    editorialItems: EchoYTItem[];
    personalSongs: Song[];
    randomFn?: () => number;
}): null | { item: EchoYTItem; kind: 'yt' } | { kind: 'song'; song: Song } {
    const { editorialItems, personalSongs, randomFn = Math.random } = args;

    if (personalSongs.length > 0 && (editorialItems.length === 0 || randomFn() < 0.8)) {
        const idx = Math.floor(randomFn() * personalSongs.length);
        return { kind: 'song', song: personalSongs[idx] };
    }

    if (editorialItems.length > 0) {
        const idx = Math.floor(randomFn() * editorialItems.length);
        return { item: editorialItems[idx], kind: 'yt' };
    }

    if (personalSongs.length > 0) {
        return { kind: 'song', song: personalSongs[0] };
    }

    return null;
}

export function resolveExploreTargetsForLanguages(
    selectedIds: string[],
    moodItems: Array<{ browseId?: null | string; params?: null | string; title: string }>,
): LanguageBrowseTarget[] {
    if (isAllLanguagesSelection(selectedIds)) return [];

    const lookup = new Map<
        string,
        { browseId?: null | string; params?: null | string; title: string }
    >();
    for (const item of moodItems) {
        lookup.set(item.title.trim().toLowerCase(), item);
    }

    const targets: LanguageBrowseTarget[] = [];
    const seenParams = new Set<string>();

    for (const langId of selectedIds) {
        const option = HOME_LANGUAGE_OPTIONS.find((opt) => opt.id === langId);
        if (!option) continue;

        for (const catName of option.exploreCategories) {
            const match = lookup.get(catName.toLowerCase());
            if (match?.browseId && match?.params && !seenParams.has(match.params)) {
                seenParams.add(match.params);
                targets.push({
                    browseId: match.browseId,
                    languageId: option.id,
                    params: match.params,
                    title: match.title,
                });
            }
        }
    }

    return targets;
}

export function scoreTasteEntry(
    entry: EchoPlayHistoryEntry,
    likedIds: Set<string>,
    timeOfDay: TimeOfDay,
    now = Date.now(),
): number {
    const isLiked = likedIds.has(entry.song.id);
    const isRecent = now - entry.lastPlayedAt < SEVEN_DAYS_MS;

    const playMinutes = Math.max(0, entry.totalPlayMs) / 60_000;
    let score = Math.log(1 + playMinutes) * 2.0 + entry.playCount * 0.65;
    if (isLiked) score += 5.0;
    if (isRecent) score += 1.5;

    if (timeOfDay === 'morning' && isRecent) {
        score *= 1.3;
    } else if (timeOfDay === 'night' && isLiked) {
        score *= 1.3;
    }

    return Math.max(0, score);
}

export function selectForgottenFavorites(args: {
    excludeIds?: Set<string>;
    favorites: Song[];
    history: EchoPlayHistoryEntry[];
    limit?: number;
    now?: number;
}): Song[] {
    const {
        excludeIds = new Set<string>(),
        favorites,
        history,
        limit = 12,
        now = Date.now(),
    } = args;

    if (favorites.length === 0) return [];

    const lastPlayedMap = new Map<string, number>();
    for (const entry of history) {
        lastPlayedMap.set(entry.song.id, entry.lastPlayedAt);
    }

    const recentTopIds = new Set(history.slice(0, 3).map((e) => e.song.id));

    const forgotten = favorites
        .filter((song) => {
            if (!song.id || excludeIds.has(song.id)) return false;
            const lastPlayed = lastPlayedMap.get(song.id);
            if (lastPlayed === undefined) {
                return !recentTopIds.has(song.id);
            }
            return now - lastPlayed >= THREE_DAYS_MS;
        })
        .sort((a, b) => (lastPlayedMap.get(a.id) ?? 0) - (lastPlayedMap.get(b.id) ?? 0));

    if (forgotten.length > 0) {
        return forgotten.slice(0, limit);
    }

    // Fallback: older saved favorites beyond newest 2
    return favorites.length > 3
        ? favorites.filter((s) => !recentTopIds.has(s.id) && !excludeIds.has(s.id)).slice(-limit)
        : [];
}

export function selectHeroSpotlightSongs(args: {
    discoveredSongs: Song[];
    excludedIds?: Set<string>;
    librarySongs: Song[];
    limit?: number;
    recentSongs: Song[];
}): HeroSpotlightItem[] {
    const {
        discoveredSongs,
        excludedIds = new Set<string>(),
        librarySongs,
        limit = 10,
        recentSongs,
    } = args;

    if (limit <= 0) return [];

    const dedupe = (songs: Song[], badge: HeroSpotlightItem['badge']): HeroSpotlightItem[] => {
        const seen = new Set<string>();
        const list: HeroSpotlightItem[] = [];
        for (const song of songs) {
            if (!song.id || excludedIds.has(song.id) || seen.has(song.id)) continue;
            seen.add(song.id);
            list.push({ badge, song });
        }
        return list;
    };

    const candidates = interleaveLists([
        dedupe(recentSongs, 'Recently Played'),
        dedupe(librarySongs, 'From Your Library'),
        dedupe(discoveredSongs, 'Picked For You'),
    ]);

    const seenSongIds = new Set<string>();
    const seenArt = new Set<string>();
    const selected: HeroSpotlightItem[] = [];
    const fallback: HeroSpotlightItem[] = [];

    for (const candidate of candidates) {
        const { song } = candidate;
        if (seenSongIds.has(song.id)) continue;
        seenSongIds.add(song.id);

        const artKeys: string[] = [];
        if (song.albumId) artKeys.push(`album:${song.albumId}`);
        const imgKey = normalizeArtworkKey(song.imageUrl);
        if (imgKey) artKeys.push(`art:${imgKey}`);

        if (artKeys.length === 0 || artKeys.every((k) => !seenArt.has(k))) {
            artKeys.forEach((k) => seenArt.add(k));
            selected.push(candidate);
            if (selected.length >= limit) return selected;
        } else {
            fallback.push(candidate);
        }
    }

    return [...selected, ...fallback].slice(0, limit);
}

export function selectKeepListening(args: {
    favorites?: Song[];
    history: EchoPlayHistoryEntry[];
    limit?: number;
}): Song[] {
    const { favorites = [], history, limit = 12 } = args;
    const seen = new Set<string>();
    const result: Song[] = [];

    const sortedHistory = [...history].sort(
        (a, b) =>
            b.playCount - a.playCount ||
            b.totalPlayMs - a.totalPlayMs ||
            b.lastPlayedAt - a.lastPlayedAt,
    );

    for (const entry of sortedHistory) {
        if (!entry.song.id || seen.has(entry.song.id)) continue;
        seen.add(entry.song.id);
        result.push(entry.song);
        if (result.length >= limit) return result;
    }

    for (const fav of favorites) {
        if (!fav.id || seen.has(fav.id)) continue;
        seen.add(fav.id);
        result.push(fav);
        if (result.length >= limit) return result;
    }

    return result;
}

export function selectTasteSeeds(args: {
    excludeIds?: Set<string>;
    favorites: Song[];
    history: EchoPlayHistoryEntry[];
    limit?: number;
    now?: number;
    playlistSongs?: Song[];
    timeOfDay?: TimeOfDay;
}): Song[] {
    const {
        excludeIds = new Set<string>(),
        favorites,
        history,
        limit = 4,
        now = Date.now(),
        playlistSongs = [],
        timeOfDay = getTimeContext().timeOfDay,
    } = args;

    const likedIds = new Set(favorites.map((s) => s.id));
    const scored = new Map<string, { score: number; song: Song }>();

    for (const entry of history) {
        if (!entry.song.id || excludeIds.has(entry.song.id)) continue;
        scored.set(entry.song.id, {
            score: scoreTasteEntry(entry, likedIds, timeOfDay, now),
            song: entry.song,
        });
    }

    for (const fav of favorites) {
        if (!fav.id || excludeIds.has(fav.id)) continue;
        if (!scored.has(fav.id)) {
            scored.set(fav.id, { score: 4.5, song: fav });
        }
    }

    for (const plSong of playlistSongs) {
        if (!plSong.id || excludeIds.has(plSong.id)) continue;
        if (!scored.has(plSong.id)) {
            scored.set(plSong.id, { score: 2.5, song: plSong });
        }
    }

    return Array.from(scored.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((item) => item.song);
}

function normalizeArtworkKey(url: null | string | undefined): null | string {
    if (!url || typeof url !== 'string') return null;
    const stripped = url.split('?')[0].split('=')[0].trim();
    return stripped || null;
}
