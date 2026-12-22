import type {
    EchoAlbumHistoryEntry,
    EchoPlayHistoryEntry,
} from '/@/renderer/api/echo/echo-controller';
import type {
    PlaybackHistoryEntry,
    PlaybackHistorySnapshot,
} from '/@/renderer/features/player/engine/playback-history';

import {
    EchoAlbumItem,
    EchoArtistItem,
    EchoPlaylistItem,
    EchoYTItem,
} from '/@/renderer/api/echo/echo-data-adapter';
import {
    getSongCanonicalIds,
    getSongTrackKey,
} from '/@/renderer/features/player/engine/playback-history';
import {
    rankRecommendationCandidates,
    TaggedCandidate,
} from '/@/renderer/features/player/engine/recommendation-engine';
import { Album, AlbumArtist, Song } from '/@/shared/types/domain-types';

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

export interface ArtistAffinityEntry {
    artist: EchoArtistItem;
    canonicalId: string;
    nameKey: string;
    score: number;
}

export interface EchoHomeAlbumEntry {
    data: EchoAlbumItem;
    id: string;
    kind: 'album';
    reason?: string;
    subtitle: string;
    thumbnail: string;
    title: string;
}

export type EchoHomeCollectionEntry =
    | EchoHomeAlbumEntry
    | {
          data: EchoPlaylistItem;
          id: string;
          kind: 'playlist';
          subtitle: string;
          thumbnail: string;
          title: string;
      };

export interface EchoHomeSnapshotState {
    albumsForYou: EchoHomeAlbumEntry[];
    artists: EchoArtistItem[];
    forgottenFavorites: Song[];
    frequentSongs: Song[];
    jumpBackIn: JumpBackInAlbum[];
    madeForYou: EchoHomeCollectionEntry[];
    quickPicks: Song[];
    stage: ListenerStage;
}

export interface HeroSpotlightItem {
    badge: 'Featured Pick' | 'From Your Library' | 'Picked For You' | 'Recently Played';
    song: Song;
}

export interface JumpBackInAlbum {
    albumArtistName: string;
    id: string;
    imageUrl: null | string;
    lastPlayedAt: number;
    lastTrackId?: null | string;
    lastTrackName?: null | string;
    name: string;
    playCount: number;
    releaseYear?: null | number;
    sourceContext: 'album' | 'suggested' | 'track';
}

export interface LanguageBrowseTarget {
    browseId: string;
    languageId: string;
    params: string;
    title: string;
}

export type ListenerStage = 'established' | 'new' | 'warming';

export type TimeOfDay = 'afternoon' | 'evening' | 'morning' | 'night';

export interface UserTasteProfile {
    albumAffinity: Map<string, number>;
    artistByName: Map<string, ArtistAffinityEntry>;
    artistScores: Map<string, ArtistAffinityEntry>;
    diverseSeeds: Song[];
    favoriteIds: Set<string>;
    skippedIds: Set<string>;
    skippedKeys: Set<string>;
    stage: ListenerStage;
    topArtistIds: string[];
    topArtists: EchoArtistItem[];
}

const SEVEN_DAYS_MS = 7 * 86_400_000;
const THREE_DAYS_MS = 3 * 86_400_000;
const MIN_REWARD_PLAY_MS = 30_000;
export interface HomeShelfMeta {
    albumsForYouAt: number;
    albumsForYouDay: string;
    frequentSongsAt: number;
    frequentSongsPlays: number;
    jumpBackInAt: number;
    quickPicksAt: number;
    quickPicksDayPart: TimeOfDay;
}

export type ManagedHomeShelf = 'albumsForYou' | 'frequentSongs' | 'jumpBackIn' | 'quickPicks';

export const HOME_SHELF_TTL_MS = {
    albumsForYou: 24 * 3_600_000,
    frequentSongs: 12 * 3_600_000,
    quickPicks: 4 * 3_600_000,
} as const;

export const FREQUENT_REFRESH_PLAY_DELTA = 5;

const SNAPSHOT_STORAGE_PREFIX = 'echo_home_snapshot_v3:';
const SNAPSHOT_MAX_ITEMS = 12;

const EXCLUDED_HOME_ARTIST_NAMES = new Set([
    'album',
    'downloads',
    'favorites',
    'liked songs',
    'local',
    'local artist',
    'local files',
    'local library',
    'playlist',
    'playlists',
    'unknown artist',
    'various artists',
]);

const EXCLUDED_HOME_ALBUM_NAMES = new Set([
    'album',
    'downloads',
    'favorites',
    'liked songs',
    'local',
    'local files',
    'local library',
    'playlist',
    'playlists',
]);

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
        if (isExcludedHomeSong(song) || excludedIds.has(song.id) || seen.has(song.id)) continue;
        seen.add(song.id);
        picks.push(song);
        if (picks.length >= limit) break;
    }

    return picks;
}

export function buildSongExcludeSet(songs: Song[]): Set<string> {
    const excluded = new Set<string>();
    for (const song of songs) {
        if (!song) continue;
        if (song.id) excluded.add(song.id);
        for (const cid of getSongCanonicalIds(song)) {
            excluded.add(cid);
        }
        const trackKey = getSongTrackKey(song);
        if (trackKey !== '|') {
            excluded.add(trackKey);
        }
    }
    return excluded;
}

export function buildUserTasteProfile(args: {
    albumHistory?: EchoAlbumHistoryEntry[];
    excludedIds?: Set<string>;
    favoriteAlbums?: Album[];
    favoriteArtists?: AlbumArtist[];
    favorites: Song[];
    history: EchoPlayHistoryEntry[];
    now?: number;
    playbackSnapshot?: PlaybackHistorySnapshot;
    playlistSongs?: Song[];
    timeOfDay?: TimeOfDay;
}): UserTasteProfile {
    const {
        albumHistory = [],
        excludedIds = new Set<string>(),
        favoriteAlbums = [],
        favoriteArtists = [],
        favorites,
        history,
        now = Date.now(),
        playbackSnapshot,
        playlistSongs = [],
        timeOfDay = getTimeContext().timeOfDay,
    } = args;

    const favoriteIds = new Set<string>();
    for (const fav of favorites) {
        const key = getSongKey(fav);
        if (fav.id) favoriteIds.add(fav.id);
        if (key) favoriteIds.add(key);
    }

    const skippedIds = new Set<string>(excludedIds);
    const skippedKeys = new Set<string>();
    const artistScores = new Map<string, ArtistAffinityEntry>();
    const artistByName = new Map<string, ArtistAffinityEntry>();
    const albumAffinity = new Map<string, number>();

    const bumpArtistScore = (
        rawArtist: { id?: null | string; imageUrl?: null | string; name?: null | string },
        delta: number,
    ) => {
        const cleanName = rawArtist.name?.trim();
        if (!cleanName) return;
        const nameKey = cleanName.toLowerCase();
        if (EXCLUDED_HOME_ARTIST_NAMES.has(nameKey)) {
            return;
        }

        const rawId = rawArtist.id?.trim() || '';
        if (rawId.startsWith('local_') || rawId.startsWith('pl_')) return;
        const cleanId = rawId.startsWith('artist_') ? rawId.replace(/^artist_/, '') : rawId;
        const isChannelId = cleanId.startsWith('UC');
        const mapKey = isChannelId ? cleanId : `name:${nameKey}`;

        let existing =
            artistScores.get(mapKey) || (isChannelId ? artistByName.get(nameKey) : undefined);
        if (!existing && !isChannelId) {
            existing = artistByName.get(nameKey);
        }

        if (existing) {
            existing.score += delta;
            if (isChannelId && !existing.canonicalId.startsWith('UC')) {
                artistScores.delete(existing.canonicalId);
                existing.canonicalId = cleanId;
                existing.artist = {
                    ...existing.artist,
                    id: cleanId,
                    shareLink: `https://music.youtube.com/channel/${cleanId}`,
                    thumbnail: existing.artist.thumbnail || rawArtist.imageUrl || null,
                };
                artistScores.set(cleanId, existing);
            } else if (!existing.artist.thumbnail && rawArtist.imageUrl) {
                existing.artist.thumbnail = rawArtist.imageUrl;
            }
            return;
        }

        const canonicalId = isChannelId ? cleanId : rawId || `artist_${cleanName}`;
        const entry: ArtistAffinityEntry = {
            artist: {
                id: canonicalId,
                shareLink: isChannelId ? `https://music.youtube.com/channel/${cleanId}` : undefined,
                subscriberCountText: null,
                thumbnail: rawArtist.imageUrl || null,
                title: cleanName,
                type: 'artist',
            },
            canonicalId,
            nameKey,
            score: delta,
        };
        artistScores.set(canonicalId, entry);
        artistByName.set(nameKey, entry);
    };

    const bumpSongArtists = (song: Song, delta: number) => {
        if (song.artists?.length) {
            song.artists.forEach((a, idx) => bumpArtistScore(a, idx === 0 ? delta : delta * 0.65));
            return;
        }
        if (song.artistName) {
            for (const part of song.artistName.split(/[,&]/)) {
                bumpArtistScore({ name: part }, delta * 0.8);
            }
        }
    };

    const bumpAlbumScore = (
        albumId: null | string | undefined,
        albumName: null | string | undefined,
        artistName: null | string | undefined,
        delta: number,
    ) => {
        if (!isRealAlbumMeta(albumId, albumName)) return;
        const cleanId = albumId!.trim();
        albumAffinity.set(cleanId, (albumAffinity.get(cleanId) ?? 0) + delta);
        const sig = buildAlbumMergeSignature(albumName, artistName);
        if (sig) {
            albumAffinity.set(`sig:${sig}`, (albumAffinity.get(`sig:${sig}`) ?? 0) + delta);
        }
    };

    for (const favArtist of favoriteArtists) {
        bumpArtistScore(favArtist, 20);
    }

    for (const favAlbum of favoriteAlbums) {
        bumpAlbumScore(favAlbum.id, favAlbum.name, favAlbum.albumArtistName, 14);
        for (const a of favAlbum.albumArtists || []) {
            bumpArtistScore(a, 8);
        }
    }

    for (const fav of favorites) {
        if (isExcludedHomeSong(fav)) continue;
        bumpSongArtists(fav, 7);
        bumpAlbumScore(fav.albumId, fav.album, fav.albumArtistName || fav.artistName, 5);
    }

    for (const plSong of playlistSongs) {
        if (isExcludedHomeSong(plSong)) continue;
        bumpSongArtists(plSong, 3.5);
        bumpAlbumScore(
            plSong.albumId,
            plSong.album,
            plSong.albumArtistName || plSong.artistName,
            2.5,
        );
    }

    for (const alb of albumHistory) {
        if (!isRealAlbumMeta(alb.albumId, alb.name, alb.albumArtistName)) continue;
        const ageHours = Math.max(0, now - alb.lastPlayedAt) / 3_600_000;
        const decay = Math.exp(-ageHours / 120);
        const weight =
            (2.5 + Math.log1p(alb.playCount) * 2.2 + Math.log1p(alb.totalPlayMs / 60_000) * 1.4) *
            decay;
        bumpAlbumScore(alb.albumId, alb.name, alb.albumArtistName, weight);
        if (alb.albumArtistName) {
            bumpArtistScore({ imageUrl: alb.imageUrl, name: alb.albumArtistName }, weight * 0.75);
        }
    }

    const scoredSeedMap = new Map<string, { score: number; song: Song }>();

    for (const entry of history) {
        const song = entry.song;
        if (isExcludedHomeSong(song)) continue;
        const key = getSongKey(song);
        const sig = getNormalizedTrackSignature(song);
        const stats = lookupPlaybackStats(song, playbackSnapshot);

        const effectivePlays = Math.max(entry.playCount, stats?.playCount ?? 0);
        const effectivePlayedMs = Math.max(entry.totalPlayMs, stats?.playedMs ?? 0);
        const skipCount = stats?.skipCount ?? 0;
        const lastPlayedAt = Math.max(entry.lastPlayedAt, stats?.lastPlayedAt ?? 0);

        if (isHeavilySkipped(effectivePlays, effectivePlayedMs, skipCount, lastPlayedAt, now)) {
            skippedIds.add(song.id);
            if (key) skippedIds.add(key);
            if (sig !== '|') skippedKeys.add(sig);
            bumpSongArtists(song, -skipCount * 3);
            continue;
        }

        if (excludedIds.has(song.id) || (key && excludedIds.has(key))) continue;

        const ageHours = Math.max(0, now - lastPlayedAt) / 3_600_000;
        const recencyDecay = Math.exp(-ageHours / 96);
        const completionBonus =
            song.duration > 0
                ? Math.min(1.5, effectivePlayedMs / song.duration) * 3.0
                : effectivePlayedMs >= MIN_REWARD_PLAY_MS
                  ? 2.0
                  : 0;

        let trackScore =
            scoreTasteEntry(
                {
                    ...entry,
                    lastPlayedAt,
                    playCount: effectivePlays,
                    totalPlayMs: effectivePlayedMs,
                },
                favoriteIds,
                timeOfDay,
                now,
            ) +
            completionBonus -
            skipCount * 4.5;

        if (trackScore < 0) trackScore = 0;

        const artistDelta =
            (Math.log1p(effectivePlays) * 2.5 +
                Math.log1p(effectivePlayedMs / 60_000) * 1.8 +
                completionBonus * 0.6) *
                recencyDecay -
            skipCount * 2.5;

        bumpSongArtists(song, artistDelta);
        bumpAlbumScore(
            song.albumId,
            song.album,
            song.albumArtistName || song.artistName,
            artistDelta * 0.9,
        );

        scoredSeedMap.set(key || song.id, { score: trackScore, song });
    }

    if (playbackSnapshot) {
        for (const stats of Object.values(playbackSnapshot.statsById)) {
            if (
                isHeavilySkipped(
                    stats.playCount,
                    stats.playedMs,
                    stats.skipCount,
                    stats.lastPlayedAt,
                    now,
                )
            ) {
                skippedIds.add(stats.id);
                if (stats.videoId) skippedIds.add(stats.videoId);
                if (stats.trackKey !== '|') skippedKeys.add(stats.trackKey);
            }
        }
    }

    for (const fav of favorites) {
        if (isExcludedHomeSong(fav)) continue;
        const key = getSongKey(fav);
        if (!key || excludedIds.has(fav.id) || excludedIds.has(key)) continue;
        if (!scoredSeedMap.has(key)) {
            scoredSeedMap.set(key, { score: 5.5, song: fav });
        }
    }

    for (const plSong of playlistSongs) {
        if (isExcludedHomeSong(plSong)) continue;
        const key = getSongKey(plSong);
        if (!key || excludedIds.has(plSong.id) || excludedIds.has(key)) continue;
        if (skippedIds.has(plSong.id) || skippedIds.has(key)) continue;
        if (!scoredSeedMap.has(key)) {
            scoredSeedMap.set(key, { score: 3.0, song: plSong });
        }
    }

    // Pick diverse seeds so expansion doesn't collapse onto one single artist
    const rankedSeeds = Array.from(scoredSeedMap.values()).sort((a, b) => b.score - a.score);
    const diverseSeeds: Song[] = [];
    const seenSeedArtists = new Set<string>();
    const seenSeedIds = new Set<string>();

    for (const candidate of rankedSeeds) {
        const key = getSongKey(candidate.song);
        if (!key || seenSeedIds.has(key)) continue;
        const primaryArtist = getPrimaryArtistToken(candidate.song);
        if (primaryArtist && seenSeedArtists.has(primaryArtist)) continue;
        seenSeedIds.add(key);
        if (primaryArtist) seenSeedArtists.add(primaryArtist);
        diverseSeeds.push(candidate.song);
        if (diverseSeeds.length >= 3) break;
    }

    if (diverseSeeds.length < 3) {
        for (const candidate of rankedSeeds) {
            const key = getSongKey(candidate.song);
            if (!key || seenSeedIds.has(key)) continue;
            seenSeedIds.add(key);
            diverseSeeds.push(candidate.song);
            if (diverseSeeds.length >= 3) break;
        }
    }

    const sortedArtists = Array.from(artistScores.values())
        .filter((entry) => entry.score > 0.5)
        .sort((a, b) => b.score - a.score);

    const topArtists = sortedArtists.map((entry) => entry.artist).slice(0, 12);
    const topArtistIds = sortedArtists
        .map((entry) => entry.canonicalId)
        .filter((id) => id.startsWith('UC'))
        .slice(0, 4);

    const totalSignals =
        history.length + favorites.length + playlistSongs.length + albumHistory.length;
    const stage: ListenerStage =
        history.length >= 6 || totalSignals >= 10
            ? 'established'
            : totalSignals > 0
              ? 'warming'
              : 'new';

    return {
        albumAffinity,
        artistByName,
        artistScores,
        diverseSeeds,
        favoriteIds,
        skippedIds,
        skippedKeys,
        stage,
        topArtistIds,
        topArtists,
    };
}

export function countQualifyingPlays(history: EchoPlayHistoryEntry[]): number {
    let total = 0;
    for (const entry of history) {
        if (!entry?.song) continue;
        if (entry.totalPlayMs >= MIN_REWARD_PLAY_MS || entry.playCount >= 2) {
            total += Math.max(1, entry.playCount || 0);
        }
    }
    return total;
}

export function createDefaultHomeShelfMeta(now = 0, dayPart: TimeOfDay = 'evening'): HomeShelfMeta {
    return {
        albumsForYouAt: now,
        albumsForYouDay: now > 0 ? getLocalDayKey(now) : '',
        frequentSongsAt: now,
        frequentSongsPlays: 0,
        jumpBackInAt: now,
        quickPicksAt: now,
        quickPicksDayPart: dayPart,
    };
}

export function extractArtistsFromSongs(songs: Song[], limit = 12): EchoArtistItem[] {
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    const artists: EchoArtistItem[] = [];

    for (const song of songs) {
        if (isExcludedHomeSong(song)) continue;
        for (const artist of song.artists || []) {
            const cleanName = artist.name?.trim();
            const artistId = artist.id?.trim();
            if (
                !cleanName ||
                !artistId ||
                !artistId.startsWith('UC') ||
                isExcludedHomeArtist({ id: artistId, name: cleanName })
            ) {
                continue;
            }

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

export function getLocalDayKey(now = Date.now()): string {
    const d = new Date(now);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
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

export function isExcludedHomeArtist(
    artist?: null | { id?: null | string; name?: null | string; title?: null | string },
): boolean {
    if (!artist) return true;
    const rawId = artist.id?.trim() || '';
    if (rawId.startsWith('local_') || rawId.startsWith('pl_')) {
        return true;
    }
    const label = (artist.title ?? artist.name ?? '').trim().toLowerCase();
    return !label || EXCLUDED_HOME_ARTIST_NAMES.has(label);
}

export function isExcludedHomeSong(song?: null | Partial<Song>): boolean {
    if (!song?.id) return true;
    const id = song.id.trim();
    const albumId = song.albumId?.trim() || '';
    if (
        !id ||
        id.startsWith('local_') ||
        albumId.startsWith('local_') ||
        albumId.startsWith('pl_')
    ) {
        return true;
    }
    const artistLabel = song.artistName?.trim().toLowerCase() || '';
    if (artistLabel === 'local artist') {
        return true;
    }
    if (
        song.artists?.some(
            (artist) =>
                artist?.id?.startsWith('local_') ||
                artist?.name?.trim().toLowerCase() === 'local artist',
        )
    ) {
        return true;
    }
    return false;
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

export function rankMadeForYouCollections(args: {
    chartPlaylists?: EchoPlaylistItem[];
    excludeAlbumIds?: Set<string>;
    homeAlbums?: EchoAlbumItem[];
    homePlaylists?: EchoPlaylistItem[];
    limit?: number;
    tasteProfile: UserTasteProfile;
}): EchoHomeCollectionEntry[] {
    const {
        chartPlaylists = [],
        excludeAlbumIds = new Set<string>(),
        homeAlbums = [],
        homePlaylists = [],
        limit = 12,
        tasteProfile,
    } = args;

    const entries = new Map<string, { entry: EchoHomeCollectionEntry; score: number }>();

    const scoreArtistMatch = (text: string): number => {
        const lower = text.toLowerCase();
        let boost = 0;
        for (const [nameKey, entry] of tasteProfile.artistByName.entries()) {
            if (nameKey.length >= 2 && lower.includes(nameKey)) {
                boost = Math.max(boost, entry.score);
            }
        }
        return boost;
    };

    const addAlbum = (alb: EchoAlbumItem, baseScore: number, idx: number) => {
        const cleanId = (alb.browseId || alb.id || '').trim();
        const artistText = alb.artists
            ?.map((a) => a.name)
            .filter(Boolean)
            .join(', ');
        if (!isRealAlbumMeta(cleanId, alb.title, artistText) || excludeAlbumIds.has(cleanId)) {
            return;
        }
        const entryId = `album:${cleanId}`;
        if (entries.has(entryId)) return;

        const affBoost = scoreArtistMatch(`${alb.title} ${artistText || ''}`);
        const score = baseScore - idx * 0.35 + Math.min(25, affBoost * 1.1);
        const parts = [artistText || 'Album', alb.year ? String(alb.year) : null].filter(Boolean);
        entries.set(entryId, {
            entry: {
                data: { ...alb, browseId: cleanId, id: cleanId },
                id: entryId,
                kind: 'album',
                subtitle: parts.join(' - '),
                thumbnail: alb.thumbnail || '',
                title: alb.title,
            },
            score,
        });
    };

    const addPlaylist = (
        pl: EchoPlaylistItem,
        baseScore: number,
        idx: number,
        subtitleFallback: string,
    ) => {
        if (isExcludedHomePlaylist(pl)) return;
        const entryId = `playlist:${pl.id}`;
        if (entries.has(entryId)) return;

        const authorText = pl.author?.name?.trim();
        const affBoost = scoreArtistMatch(`${pl.title} ${authorText || ''}`);
        const score = baseScore - idx * 0.35 + Math.min(25, affBoost * 1.1);
        const countText = pl.songCountText?.trim();
        const parts = [authorText, countText].filter(Boolean);
        entries.set(entryId, {
            entry: {
                data: pl,
                id: entryId,
                kind: 'playlist',
                subtitle: parts.length > 0 ? parts.join(' - ') : subtitleFallback,
                thumbnail: pl.thumbnail || '',
                title: pl.title,
            },
            score,
        });
    };

    const chartBase = tasteProfile.stage === 'new' ? 18 : 6;
    const homePlaylistBase = tasteProfile.stage === 'new' ? 16 : 15;
    const homeAlbumBase = tasteProfile.stage === 'new' ? 12 : 14;

    homePlaylists.forEach((pl, idx) => addPlaylist(pl, homePlaylistBase, idx, 'Mix for you'));
    homeAlbums.forEach((alb, idx) => addAlbum(alb, homeAlbumBase, idx));
    chartPlaylists.forEach((pl, idx) => addPlaylist(pl, chartBase, idx, 'Popular chart'));

    return Array.from(entries.values())
        .sort((a, b) => b.score - a.score)
        .slice(0, limit)
        .map((item) => item.entry);
}

export function rankQuickPicksPersonalized(args: {
    artistSongs?: Song[];
    avoidIds?: Set<string>;
    editorialSongs: Song[];
    excludedIds?: Set<string>;
    favorites: Song[];
    history: EchoPlayHistoryEntry[];
    limit?: number;
    nextSongs?: Song[];
    now?: number;
    playbackSnapshot?: PlaybackHistorySnapshot;
    playlistSongs: Song[];
    relatedArtistNames?: string[];
    relatedSongs: Song[];
    tasteProfile: UserTasteProfile;
}): Song[] {
    const {
        artistSongs = [],
        avoidIds = new Set<string>(),
        editorialSongs,
        excludedIds = new Set<string>(),
        favorites,
        history,
        limit = 12,
        nextSongs = [],
        now = Date.now(),
        playbackSnapshot,
        playlistSongs,
        relatedArtistNames = [],
        relatedSongs,
        tasteProfile,
    } = args;

    if (tasteProfile.stage === 'new') {
        return buildQuickPicksList({
            editorialSongs,
            excludedIds,
            favorites,
            history,
            limit,
            playlistSongs,
            relatedSongs,
        });
    }

    const hardExcluded = new Set<string>([
        ...avoidIds,
        ...excludedIds,
        ...tasteProfile.skippedIds,
        ...tasteProfile.skippedKeys,
    ]);

    const personalizedCandidates: TaggedCandidate[] = [];
    nextSongs.forEach((song, rankIndex) => {
        if (!isExcludedHomeSong(song)) {
            personalizedCandidates.push({ rankIndex, song, source: 'next' });
        }
    });
    relatedSongs.forEach((song, rankIndex) => {
        if (!isExcludedHomeSong(song)) {
            personalizedCandidates.push({ rankIndex, song, source: 'related' });
        }
    });
    artistSongs.forEach((song, rankIndex) => {
        if (!isExcludedHomeSong(song)) {
            personalizedCandidates.push({ rankIndex, song, source: 'artist' });
        }
    });
    favorites.forEach((song, rankIndex) => {
        if (!isExcludedHomeSong(song)) {
            personalizedCandidates.push({ rankIndex, song, source: 'history' });
        }
    });
    playlistSongs.forEach((song, rankIndex) => {
        if (!isExcludedHomeSong(song)) {
            personalizedCandidates.push({ rankIndex, song, source: 'history' });
        }
    });
    history.forEach((entry, rankIndex) => {
        const ageHours = Math.max(0, now - entry.lastPlayedAt) / 3_600_000;
        if (ageHours > 2 && !isExcludedHomeSong(entry.song)) {
            personalizedCandidates.push({ rankIndex, song: entry.song, source: 'history' });
        }
    });

    const affinityArtists = [
        ...relatedArtistNames,
        ...tasteProfile.topArtists.map((artist) => artist.title),
    ];

    const seeds =
        tasteProfile.diverseSeeds.length > 0
            ? tasteProfile.diverseSeeds.slice(0, 3)
            : favorites.length > 0
              ? [favorites[0]]
              : history[0]?.song
                ? [history[0].song]
                : [];

    if (seeds.length === 0) {
        return buildQuickPicksList({
            editorialSongs,
            excludedIds: hardExcluded,
            favorites,
            history,
            limit,
            playlistSongs,
            relatedSongs,
        });
    }

    const perSeedLists = seeds.map((seedSong) => {
        const homeQueueAnchor = {
            albumArtists: [],
            artistName: '',
            artists: [],
            id: '__home_queue_anchor__',
        } as unknown as Song;

        const ranked = rankRecommendationCandidates({
            candidates: personalizedCandidates,
            count: limit * 2,
            excludedIds: hardExcluded,
            historySnapshot: playbackSnapshot,
            queuedSongs: [homeQueueAnchor],
            relatedArtistNames: affinityArtists,
            seedSong,
        });

        // Blend global listener artist affinity so multi-artist tastes outrank unseeded candidates
        return ranked
            .map((entry) => {
                const primaryArtist = getPrimaryArtistToken(entry.song);
                const artistAffinity =
                    (entry.song.artists?.[0]?.id &&
                        tasteProfile.artistScores.get(entry.song.artists[0].id)?.score) ||
                    (primaryArtist && tasteProfile.artistByName.get(primaryArtist)?.score) ||
                    0;
                return {
                    score: entry.score + Math.min(18, artistAffinity * 0.45),
                    song: entry.song,
                };
            })
            .sort((a, b) => b.score - a.score)
            .slice(0, limit)
            .map((item) => item.song);
    });

    const chosen: Song[] = [];
    const seenIds = new Set<string>(hardExcluded);
    const seenKeys = new Set<string>(hardExcluded);
    const artistCount = new Map<string, number>();

    const tryAddSong = (song: Song, enforceArtistCap: boolean): boolean => {
        if (isExcludedHomeSong(song)) return false;
        const ids = getSongCanonicalIds(song);
        const key = getSongKey(song) || song.id;
        const sig = getSongTrackKey(song);

        if (
            seenIds.has(song.id) ||
            seenIds.has(key) ||
            ids.some((id) => seenIds.has(id)) ||
            (sig !== '|' && seenKeys.has(sig))
        ) {
            return false;
        }

        const primaryArtist = getPrimaryArtistToken(song);
        const currentCount = primaryArtist ? (artistCount.get(primaryArtist) ?? 0) : 0;
        if (enforceArtistCap && primaryArtist && currentCount >= 2) {
            return false;
        }

        chosen.push(song);
        seenIds.add(song.id);
        seenIds.add(key);
        for (const cid of ids) seenIds.add(cid);
        if (sig !== '|') seenKeys.add(sig);
        if (primaryArtist) artistCount.set(primaryArtist, currentCount + 1);
        return true;
    };

    const mergedPersonalized = interleaveLists(perSeedLists).slice(0, limit * 3);
    for (const song of mergedPersonalized) {
        tryAddSong(song, true);
        if (chosen.length >= limit) return chosen;
    }

    // Fill remaining personalized slots across user's next/related/artist pools before editorial backfill
    if (chosen.length < limit && personalizedCandidates.length > 0) {
        const weightBySource: Record<TaggedCandidate['source'], number> = {
            artist: 24,
            genre: 20,
            history: 14,
            library: 10,
            next: 42,
            related: 36,
            similar: 40,
        };
        const relaxedPool = [...personalizedCandidates]
            .sort((a, b) => {
                const aDur = a.song.duration > 0 ? 4 : 0;
                const bDur = b.song.duration > 0 ? 4 : 0;
                const aScore = weightBySource[a.source] - a.rankIndex * 0.5 + aDur;
                const bScore = weightBySource[b.source] - b.rankIndex * 0.5 + bDur;
                return bScore - aScore;
            })
            .map((entry) => entry.song);
        for (const song of relaxedPool) {
            const primaryArtist = getPrimaryArtistToken(song);
            const currentCount = primaryArtist ? (artistCount.get(primaryArtist) ?? 0) : 0;
            if (primaryArtist && currentCount >= 4) continue;
            tryAddSong(song, false);
            if (chosen.length >= limit) return chosen;
        }
    }

    // Only backfill with generic editorial picks when personalized discovery pools are insufficient
    if (chosen.length < limit && editorialSongs.length > 0) {
        const orderedEditorial = [...editorialSongs].sort((a, b) => {
            const aTimed = a.duration > 0 ? 1 : 0;
            const bTimed = b.duration > 0 ? 1 : 0;
            return bTimed - aTimed;
        });
        const backfillCandidates: TaggedCandidate[] = orderedEditorial.map((song, rankIndex) => ({
            rankIndex,
            song,
            source: 'library',
        }));
        const rankedBackfill = rankRecommendationCandidates({
            candidates: backfillCandidates,
            count: limit,
            excludedIds: seenIds,
            historySnapshot: playbackSnapshot,
            queuedSongs: chosen,
            relatedArtistNames: affinityArtists,
            seedSong: seeds[0],
        });
        for (const entry of rankedBackfill) {
            tryAddSong(entry.song, true);
            if (chosen.length >= limit) break;
        }
    }

    return chosen;
}

export function readHomeSnapshot(cacheKey: string): null | {
    data: EchoHomeSnapshotState;
    meta?: HomeShelfMeta;
    updatedAt: number;
} {
    try {
        if (typeof localStorage === 'undefined') return null;
        const raw = localStorage.getItem(`${SNAPSHOT_STORAGE_PREFIX}${cacheKey}`);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as {
            data?: Partial<EchoHomeSnapshotState>;
            meta?: Partial<HomeShelfMeta>;
            updatedAt?: number;
        };
        if (!parsed || typeof parsed !== 'object' || !parsed.data) return null;

        const filterAlbumEntry = (entry: EchoHomeAlbumEntry) =>
            isRealAlbumMeta(
                entry?.data?.browseId || entry?.data?.id,
                entry?.data?.title || entry?.title,
                entry?.subtitle,
            );
        const filterCollectionEntry = (entry: EchoHomeCollectionEntry) =>
            entry?.kind === 'playlist'
                ? !isExcludedHomePlaylist(entry.data)
                : filterAlbumEntry(entry);

        const rawMeta = parsed.meta;
        const validDayPart = (v: unknown): v is TimeOfDay =>
            v === 'morning' || v === 'afternoon' || v === 'evening' || v === 'night';
        const meta: HomeShelfMeta | undefined =
            rawMeta && typeof rawMeta === 'object'
                ? {
                      albumsForYouAt:
                          typeof rawMeta.albumsForYouAt === 'number' ? rawMeta.albumsForYouAt : 0,
                      albumsForYouDay:
                          typeof rawMeta.albumsForYouDay === 'string'
                              ? rawMeta.albumsForYouDay
                              : '',
                      frequentSongsAt:
                          typeof rawMeta.frequentSongsAt === 'number' ? rawMeta.frequentSongsAt : 0,
                      frequentSongsPlays:
                          typeof rawMeta.frequentSongsPlays === 'number'
                              ? rawMeta.frequentSongsPlays
                              : 0,
                      jumpBackInAt:
                          typeof rawMeta.jumpBackInAt === 'number' ? rawMeta.jumpBackInAt : 0,
                      quickPicksAt:
                          typeof rawMeta.quickPicksAt === 'number' ? rawMeta.quickPicksAt : 0,
                      quickPicksDayPart: validDayPart(rawMeta.quickPicksDayPart)
                          ? rawMeta.quickPicksDayPart
                          : 'evening',
                  }
                : undefined;

        return {
            data: {
                albumsForYou: Array.isArray(parsed.data.albumsForYou)
                    ? parsed.data.albumsForYou.filter(filterAlbumEntry)
                    : [],
                artists: Array.isArray(parsed.data.artists)
                    ? parsed.data.artists.filter((artist) => !isExcludedHomeArtist(artist))
                    : [],
                forgottenFavorites: [],
                frequentSongs: Array.isArray(parsed.data.frequentSongs)
                    ? parsed.data.frequentSongs.filter((song) => !isExcludedHomeSong(song))
                    : [],
                jumpBackIn: Array.isArray(parsed.data.jumpBackIn)
                    ? parsed.data.jumpBackIn.filter((entry) =>
                          isRealAlbumMeta(entry?.id, entry?.name, entry?.albumArtistName),
                      )
                    : [],
                madeForYou: Array.isArray(parsed.data.madeForYou)
                    ? parsed.data.madeForYou.filter(filterCollectionEntry)
                    : [],
                quickPicks: Array.isArray(parsed.data.quickPicks)
                    ? parsed.data.quickPicks.filter((song) => !isExcludedHomeSong(song))
                    : [],
                stage:
                    parsed.data.stage === 'established' ||
                    parsed.data.stage === 'warming' ||
                    parsed.data.stage === 'new'
                        ? parsed.data.stage
                        : 'new',
            },
            meta,
            updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
        };
    } catch {
        return null;
    }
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

export function scoreJumpBackInAlbum(
    entry: {
        lastPlayedAt: number;
        playCount: number;
        sourceContext: 'album' | 'suggested' | 'track';
        totalPlayMs: number;
    },
    now = Date.now(),
): number {
    const ageMs = Math.max(0, now - entry.lastPlayedAt);
    const ageHours = ageMs / 3_600_000;
    const recencyScore = 12 / (1 + ageHours / 1.5) + 4 * Math.exp(-ageHours / 72);
    const contextBoost = entry.sourceContext === 'album' ? 2.5 : 0;
    const playMinutes = Math.max(0, entry.totalPlayMs) / 60_000;
    const engagementScore = Math.min(
        3.5,
        Math.log1p(Math.max(0, entry.playCount)) * 0.8 + Math.log1p(playMinutes) * 0.4,
    );
    return recencyScore + contextBoost + engagementScore;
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
        if (!entry?.song) continue;
        if (entry.song.id) lastPlayedMap.set(entry.song.id, entry.lastPlayedAt);
        const key = getSongKey(entry.song);
        if (key) lastPlayedMap.set(key, entry.lastPlayedAt);
    }

    const recentTopIds = new Set(history.slice(0, 3).map((e) => e.song.id));
    const isExcluded = (song: Song): boolean => {
        if (!song?.id) return true;
        if (excludeIds.has(song.id)) return true;
        const key = getSongKey(song);
        if (key && excludeIds.has(key)) return true;
        if (getSongCanonicalIds(song).some((cid) => excludeIds.has(cid))) return true;
        const sig = getSongTrackKey(song);
        return sig !== '|' && excludeIds.has(sig);
    };

    const getLastPlayed = (song: Song): number | undefined => {
        const byId = lastPlayedMap.get(song.id);
        if (byId !== undefined) return byId;
        const key = getSongKey(song);
        return key ? lastPlayedMap.get(key) : undefined;
    };

    const forgotten = favorites
        .filter((song) => {
            if (isExcludedHomeSong(song) || isExcluded(song)) return false;
            const lastPlayed = getLastPlayed(song);
            if (lastPlayed === undefined) {
                return !recentTopIds.has(song.id);
            }
            return now - lastPlayed >= THREE_DAYS_MS;
        })
        .sort((a, b) => (getLastPlayed(a) ?? 0) - (getLastPlayed(b) ?? 0));

    const dedupeOutput = (list: Song[]): Song[] => {
        const seen = new Set<string>();
        const out: Song[] = [];
        for (const song of list) {
            const key = getSongKey(song) || song.id;
            const sig = getSongTrackKey(song);
            if (seen.has(key) || (sig !== '|' && seen.has(sig))) continue;
            seen.add(key);
            if (sig !== '|') seen.add(sig);
            out.push(song);
            if (out.length >= limit) break;
        }
        return out;
    };

    if (forgotten.length > 0) {
        return dedupeOutput(forgotten);
    }

    return favorites.length > 3
        ? dedupeOutput(
              favorites.filter((s) => !recentTopIds.has(s.id) && !isExcluded(s)).slice(-limit),
          )
        : [];
}

export function selectFrequentListeningSongs(args: {
    excludedIds?: Set<string>;
    favorites?: Song[];
    history: EchoPlayHistoryEntry[];
    limit?: number;
    now?: number;
    playbackSnapshot?: PlaybackHistorySnapshot;
    skippedIds?: Set<string>;
}): Song[] {
    const {
        excludedIds = new Set<string>(),
        favorites = [],
        history,
        limit = 6,
        now = Date.now(),
        playbackSnapshot,
        skippedIds = new Set<string>(),
    } = args;

    const likedSet = new Set(favorites.map((s) => getSongKey(s) || s.id));
    const scored: Array<{ key: string; score: number; song: Song }> = [];
    const seenKeys = new Set<string>();

    for (const entry of history) {
        const song = entry.song;
        if (isExcludedHomeSong(song)) continue;
        const key = getSongKey(song) || song.id;
        if (
            seenKeys.has(key) ||
            excludedIds.has(song.id) ||
            excludedIds.has(key) ||
            skippedIds.has(song.id) ||
            skippedIds.has(key)
        ) {
            continue;
        }

        const stats = lookupPlaybackStats(song, playbackSnapshot);
        const plays = Math.max(entry.playCount, stats?.playCount ?? 0);
        const playedMs = Math.max(entry.totalPlayMs, stats?.playedMs ?? 0);
        const skips = stats?.skipCount ?? 0;
        const lastPlayedAt = Math.max(entry.lastPlayedAt, stats?.lastPlayedAt ?? 0);

        if (isHeavilySkipped(plays, playedMs, skips, lastPlayedAt, now)) {
            continue;
        }

        const ageHours = Math.max(0, now - lastPlayedAt) / 3_600_000;
        // 14-day habitual decay keeps long-term favorites stable instead of swinging on 1 new play
        const recencyBoost = 0.85 + 0.25 * Math.exp(-ageHours / 336);
        const completionBonus =
            song.duration > 0
                ? Math.min(2, playedMs / song.duration) * 2.2
                : playedMs >= MIN_REWARD_PLAY_MS
                  ? 1.6
                  : 0;
        const favBonus = likedSet.has(key) || likedSet.has(song.id) ? 3.5 : 0;
        const skipPenalty = Math.min(Math.log1p(plays) * 2.0, skips * 2.0);

        const score =
            (Math.log1p(plays) * 3.6 +
                Math.log1p(playedMs / 60_000) * 2.1 +
                completionBonus +
                favBonus) *
                recencyBoost -
            skipPenalty;

        seenKeys.add(key);
        scored.push({ key, score, song });
    }

    scored.sort((a, b) => b.score - a.score);

    const out: Song[] = [];
    const usedKeys = new Set<string>();
    const artistCount = new Map<string, number>();

    for (const item of scored) {
        const primaryArtist = getPrimaryArtistToken(item.song);
        const count = primaryArtist ? (artistCount.get(primaryArtist) ?? 0) : 0;
        if (primaryArtist && count >= 2) continue;

        out.push(item.song);
        usedKeys.add(item.key);
        if (primaryArtist) artistCount.set(primaryArtist, count + 1);
        if (out.length >= limit) return out;
    }

    for (const item of scored) {
        if (usedKeys.has(item.key)) continue;
        out.push(item.song);
        usedKeys.add(item.key);
        if (out.length >= limit) break;
    }

    return out;
}

export function selectJumpBackInAlbums(args: {
    albumHistory?: EchoAlbumHistoryEntry[];
    fallbackAlbums?: Album[];
    favoriteSongs?: Song[];
    history?: EchoPlayHistoryEntry[];
    limit?: number;
    now?: number;
    playlistSongs?: Song[];
}): JumpBackInAlbum[] {
    const {
        albumHistory = [],
        fallbackAlbums = [],
        favoriteSongs = [],
        history = [],
        limit = 8,
        now = Date.now(),
        playlistSongs = [],
    } = args;

    if (limit <= 0) return [];

    interface ScoredContainer extends JumpBackInAlbum {
        totalPlayMs: number;
    }

    const containers = new Map<string, ScoredContainer>();
    const sigToKey = new Map<string, string>();

    const upsert = (candidate: ScoredContainer, accumulateOnMatch: boolean) => {
        if (!isRealAlbumMeta(candidate.id, candidate.name, candidate.albumArtistName)) return;
        const cleanId = candidate.id.trim();
        const sig = buildAlbumMergeSignature(candidate.name, candidate.albumArtistName);
        const existingKey = containers.has(cleanId) ? cleanId : sig ? sigToKey.get(sig) : undefined;

        if (!existingKey) {
            containers.set(cleanId, { ...candidate, id: cleanId });
            if (sig) sigToKey.set(sig, cleanId);
            return;
        }

        const existing = containers.get(existingKey)!;
        const useCandidateId = isPreferredAlbumId(cleanId) && !isPreferredAlbumId(existing.id);
        const targetKey = useCandidateId ? cleanId : existingKey;
        const newer = candidate.lastPlayedAt >= existing.lastPlayedAt ? candidate : existing;

        const merged: ScoredContainer = {
            albumArtistName:
                existing.albumArtistName && existing.albumArtistName !== 'Album'
                    ? existing.albumArtistName
                    : candidate.albumArtistName || 'Album',
            id: targetKey,
            imageUrl: existing.imageUrl || candidate.imageUrl || null,
            lastPlayedAt: Math.max(existing.lastPlayedAt, candidate.lastPlayedAt),
            lastTrackId: newer.lastTrackId ?? existing.lastTrackId ?? candidate.lastTrackId ?? null,
            lastTrackName:
                newer.lastTrackName ?? existing.lastTrackName ?? candidate.lastTrackName ?? null,
            name: existing.name || candidate.name,
            playCount: accumulateOnMatch
                ? existing.playCount + candidate.playCount
                : Math.max(existing.playCount, candidate.playCount),
            releaseYear: existing.releaseYear ?? candidate.releaseYear ?? null,
            sourceContext:
                existing.sourceContext === 'album' || candidate.sourceContext === 'album'
                    ? 'album'
                    : existing.sourceContext === 'track' || candidate.sourceContext === 'track'
                      ? 'track'
                      : 'suggested',
            totalPlayMs: accumulateOnMatch
                ? existing.totalPlayMs + candidate.totalPlayMs
                : Math.max(existing.totalPlayMs, candidate.totalPlayMs),
        };

        if (targetKey !== existingKey) {
            containers.delete(existingKey);
        }
        containers.set(targetKey, merged);
        if (sig) sigToKey.set(sig, targetKey);
    };

    for (const entry of albumHistory) {
        if (!isRealAlbumMeta(entry.albumId, entry.name, entry.albumArtistName)) continue;
        upsert(
            {
                albumArtistName: entry.albumArtistName || 'Album',
                id: entry.albumId,
                imageUrl: entry.imageUrl || null,
                lastPlayedAt: entry.lastPlayedAt,
                lastTrackId: entry.lastTrackId ?? null,
                lastTrackName: entry.lastTrackName ?? null,
                name: entry.name,
                playCount: Math.max(1, entry.playCount || 1),
                releaseYear: entry.releaseYear ?? null,
                sourceContext: entry.sourceContext === 'album' ? 'album' : 'track',
                totalPlayMs: Math.max(0, entry.totalPlayMs || 0),
            },
            true,
        );
    }

    const songDerivedByKey = new Map<string, ScoredContainer>();
    const songDerivedSigToKey = new Map<string, string>();
    for (const entry of history) {
        const song = entry.song;
        if (
            isExcludedHomeSong(song) ||
            !isRealAlbumMeta(song.albumId, song.album, song.albumArtistName || song.artistName)
        ) {
            continue;
        }
        const albId = song.albumId!.trim();
        const artist = song.albumArtistName || song.artistName || 'Album';
        const sig = buildAlbumMergeSignature(song.album!, artist);
        const existingKey = songDerivedByKey.has(albId)
            ? albId
            : sig
              ? songDerivedSigToKey.get(sig)
              : undefined;

        if (!existingKey) {
            songDerivedByKey.set(albId, {
                albumArtistName: artist,
                id: albId,
                imageUrl: song.imageUrl || null,
                lastPlayedAt: entry.lastPlayedAt,
                lastTrackId: song.id,
                lastTrackName: song.name,
                name: song.album!,
                playCount: Math.max(1, entry.playCount || 1),
                releaseYear: song.releaseYear ?? null,
                sourceContext: 'track',
                totalPlayMs: Math.max(0, entry.totalPlayMs || 0),
            });
            if (sig) songDerivedSigToKey.set(sig, albId);
        } else {
            const cur = songDerivedByKey.get(existingKey)!;
            const isNewer = entry.lastPlayedAt >= cur.lastPlayedAt;
            cur.lastPlayedAt = Math.max(cur.lastPlayedAt, entry.lastPlayedAt);
            cur.playCount += Math.max(1, entry.playCount || 1);
            cur.totalPlayMs += Math.max(0, entry.totalPlayMs || 0);
            cur.imageUrl = cur.imageUrl || song.imageUrl || null;
            if (isNewer) {
                cur.lastTrackId = song.id;
                cur.lastTrackName = song.name;
            }
        }
    }

    for (const derived of songDerivedByKey.values()) {
        const sig = buildAlbumMergeSignature(derived.name, derived.albumArtistName);
        const alreadyPresent = containers.has(derived.id) || (sig ? sigToKey.has(sig) : false);
        upsert(derived, !alreadyPresent);
    }

    const ranked = Array.from(containers.values())
        .map((container) => ({
            container,
            score: scoreJumpBackInAlbum(container, now),
        }))
        .sort(
            (a, b) =>
                b.score - a.score ||
                b.container.lastPlayedAt - a.container.lastPlayedAt ||
                b.container.playCount - a.container.playCount,
        )
        .map(
            ({ container }): JumpBackInAlbum => ({
                albumArtistName: container.albumArtistName,
                id: container.id,
                imageUrl: container.imageUrl,
                lastPlayedAt: container.lastPlayedAt,
                lastTrackId: container.lastTrackId,
                lastTrackName: container.lastTrackName,
                name: container.name,
                playCount: container.playCount,
                releaseYear: container.releaseYear,
                sourceContext: container.sourceContext,
            }),
        );

    if (ranked.length >= limit) {
        return ranked.slice(0, limit);
    }

    const seenIds = new Set(ranked.map((a) => a.id));
    const seenSigs = new Set(
        ranked.map((a) => buildAlbumMergeSignature(a.name, a.albumArtistName)).filter(Boolean),
    );
    const result = [...ranked];

    const pushSuggestion = (candidate: JumpBackInAlbum) => {
        if (result.length >= limit) return;
        if (!isRealAlbumMeta(candidate.id, candidate.name, candidate.albumArtistName)) return;
        const cleanId = candidate.id.trim();
        const sig = buildAlbumMergeSignature(candidate.name, candidate.albumArtistName);
        if (seenIds.has(cleanId) || (sig && seenSigs.has(sig))) return;
        seenIds.add(cleanId);
        if (sig) seenSigs.add(sig);
        result.push({ ...candidate, id: cleanId });
    };

    for (const song of [...favoriteSongs, ...playlistSongs]) {
        if (!isRealAlbumMeta(song.albumId, song.album)) continue;
        pushSuggestion({
            albumArtistName: song.albumArtistName || song.artistName || 'Album',
            id: song.albumId!,
            imageUrl: song.imageUrl || null,
            lastPlayedAt: 0,
            lastTrackId: song.id,
            lastTrackName: song.name,
            name: song.album!,
            playCount: 0,
            releaseYear: song.releaseYear ?? null,
            sourceContext: 'suggested',
        });
    }

    for (const alb of fallbackAlbums) {
        if (!isRealAlbumMeta(alb.id, alb.name)) continue;
        pushSuggestion({
            albumArtistName: alb.albumArtistName || 'Album',
            id: alb.id,
            imageUrl: alb.imageUrl || null,
            lastPlayedAt: 0,
            lastTrackId: null,
            lastTrackName: null,
            name: alb.name,
            playCount: 0,
            releaseYear: alb.releaseYear ?? null,
            sourceContext: 'suggested',
        });
    }

    return result;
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
        if (isExcludedHomeSong(entry.song) || seen.has(entry.song.id)) continue;
        seen.add(entry.song.id);
        result.push(entry.song);
        if (result.length >= limit) return result;
    }

    for (const fav of favorites) {
        if (isExcludedHomeSong(fav) || seen.has(fav.id)) continue;
        seen.add(fav.id);
        result.push(fav);
        if (result.length >= limit) return result;
    }

    return result;
}

export function selectPersonalizedAlbums(args: {
    artistDiscographyAlbums?: EchoAlbumItem[];
    excludeAlbumIds?: Set<string>;
    favoriteAlbums?: Album[];
    favorites?: Song[];
    homeAlbums?: EchoAlbumItem[];
    limit?: number;
    newReleaseAlbums?: EchoAlbumItem[];
    relatedSongs?: Song[];
    tasteProfile: UserTasteProfile;
}): EchoHomeAlbumEntry[] {
    const {
        artistDiscographyAlbums = [],
        excludeAlbumIds = new Set<string>(),
        favoriteAlbums = [],
        favorites = [],
        homeAlbums = [],
        limit = 8,
        newReleaseAlbums = [],
        relatedSongs = [],
        tasteProfile,
    } = args;

    interface CandidateAlbum {
        album: EchoAlbumItem;
        artistKey: string;
        cleanId: string;
        score: number;
    }

    const candidates = new Map<string, CandidateAlbum>();
    const sigToKey = new Map<string, string>();
    const excludedSigs = new Set<string>();

    for (const id of excludeAlbumIds) {
        if (id.startsWith('sig:')) excludedSigs.add(id.slice(4));
    }

    const upsertAlbum = (album: EchoAlbumItem, baseScore: number) => {
        const cleanId = (album.browseId || album.id || '').trim();
        const title = album.title?.trim();
        const artistName =
            album.artists
                ?.map((a) => a.name)
                .filter(Boolean)
                .join(', ') || '';
        if (!isRealAlbumMeta(cleanId, title, artistName)) return;
        if (excludeAlbumIds.has(cleanId) || !album.thumbnail) return;
        const primaryArtistKey = normalizeTextToken(album.artists?.[0]?.name || artistName);
        const sig = buildAlbumMergeSignature(title, artistName);
        if (sig && excludedSigs.has(sig)) return;

        // Compute personal affinity boost
        let artistAff = 0;
        for (const art of album.artists || []) {
            const artId = art.id?.startsWith('artist_') ? art.id.replace(/^artist_/, '') : art.id;
            const byId = artId ? tasteProfile.artistScores.get(artId)?.score : undefined;
            const byName = art.name
                ? tasteProfile.artistByName.get(art.name.trim().toLowerCase())?.score
                : undefined;
            artistAff = Math.max(artistAff, byId ?? byName ?? 0);
        }
        if (artistAff === 0 && primaryArtistKey) {
            artistAff = tasteProfile.artistByName.get(primaryArtistKey)?.score ?? 0;
        }

        const albumAff =
            (tasteProfile.albumAffinity.get(cleanId) ?? 0) +
            (sig ? (tasteProfile.albumAffinity.get(`sig:${sig}`) ?? 0) : 0);

        const recencyBonus = album.year && album.year >= 2024 ? 2.0 : 0;
        const totalScore =
            baseScore +
            Math.min(35, artistAff * 1.35) +
            Math.min(15, albumAff * 0.6) +
            recencyBonus;

        const existingKey = candidates.has(cleanId) ? cleanId : sig ? sigToKey.get(sig) : undefined;

        if (!existingKey) {
            candidates.set(cleanId, {
                album: { ...album, browseId: cleanId, id: cleanId },
                artistKey: primaryArtistKey,
                cleanId,
                score: totalScore,
            });
            if (sig) sigToKey.set(sig, cleanId);
            return;
        }

        const existing = candidates.get(existingKey)!;
        const preferIncomingId =
            isPreferredAlbumId(cleanId) && !isPreferredAlbumId(existing.cleanId);
        const nextId = preferIncomingId ? cleanId : existing.cleanId;
        const nextScore = Math.max(existing.score, totalScore) + 2;

        if (nextId !== existingKey) {
            candidates.delete(existingKey);
        }
        candidates.set(nextId, {
            album: {
                ...(preferIncomingId ? album : existing.album),
                browseId: nextId,
                id: nextId,
                thumbnail: existing.album.thumbnail || album.thumbnail,
                year: existing.album.year ?? album.year ?? null,
            },
            artistKey: existing.artistKey || primaryArtistKey,
            cleanId: nextId,
            score: nextScore,
        });
        if (sig) sigToKey.set(sig, nextId);
    };

    for (const alb of artistDiscographyAlbums) {
        upsertAlbum(alb, 20);
    }

    for (const song of relatedSongs) {
        if (!isRealAlbumMeta(song.albumId, song.album) || !song.imageUrl) continue;
        upsertAlbum(
            {
                artists: song.artists?.map((a) => ({ id: a.id, name: a.name })) || [
                    { id: null, name: song.albumArtistName || song.artistName },
                ],
                browseId: song.albumId,
                explicit: false,
                id: song.albumId,
                playlistId: song.albumId,
                thumbnail: song.imageUrl,
                title: song.album!,
                type: 'album',
                year: song.releaseYear ?? song.year ?? null,
            },
            16,
        );
    }

    for (const favAlb of favoriteAlbums) {
        upsertAlbum(
            {
                artists: favAlb.albumArtists?.map((a) => ({ id: a.id, name: a.name })) || [
                    { id: null, name: favAlb.albumArtistName },
                ],
                browseId: favAlb.id,
                explicit: false,
                id: favAlb.id,
                playlistId: favAlb.id,
                thumbnail: favAlb.imageUrl,
                title: favAlb.name,
                type: 'album',
                year: favAlb.releaseYear ?? null,
            },
            18,
        );
    }

    for (const favSong of favorites) {
        if (!isRealAlbumMeta(favSong.albumId, favSong.album) || !favSong.imageUrl) continue;
        upsertAlbum(
            {
                artists: favSong.artists?.map((a) => ({ id: a.id, name: a.name })) || [
                    { id: null, name: favSong.albumArtistName || favSong.artistName },
                ],
                browseId: favSong.albumId,
                explicit: false,
                id: favSong.albumId,
                playlistId: favSong.albumId,
                thumbnail: favSong.imageUrl,
                title: favSong.album!,
                type: 'album',
                year: favSong.releaseYear ?? favSong.year ?? null,
            },
            12,
        );
    }

    const baseEditorialWeight = tasteProfile.stage === 'new' ? 16 : 6;
    homeAlbums.forEach((alb, idx) => upsertAlbum(alb, baseEditorialWeight - idx * 0.25));
    newReleaseAlbums.forEach((alb, idx) =>
        upsertAlbum(alb, (tasteProfile.stage === 'new' ? 18 : 7) - idx * 0.25),
    );

    const ranked = Array.from(candidates.values()).sort((a, b) => b.score - a.score);
    const selected: CandidateAlbum[] = [];
    const usedIds = new Set<string>();
    const artistCounts = new Map<string, number>();

    for (const item of ranked) {
        if (usedIds.has(item.cleanId)) continue;
        const count = item.artistKey ? (artistCounts.get(item.artistKey) ?? 0) : 0;
        if (item.artistKey && count >= 2) continue;
        selected.push(item);
        usedIds.add(item.cleanId);
        if (item.artistKey) artistCounts.set(item.artistKey, count + 1);
        if (selected.length >= limit) break;
    }

    if (selected.length < limit) {
        for (const item of ranked) {
            if (usedIds.has(item.cleanId)) continue;
            selected.push(item);
            usedIds.add(item.cleanId);
            if (selected.length >= limit) break;
        }
    }

    return selected.map(({ album, cleanId }) => {
        const artistText = album.artists
            ?.map((artist) => artist.name)
            .filter(Boolean)
            .join(', ');
        const parts = [artistText || 'Album', album.year ? String(album.year) : null].filter(
            Boolean,
        );
        return {
            data: album,
            id: `album:${cleanId}`,
            kind: 'album',
            subtitle: parts.join(' - '),
            thumbnail: album.thumbnail || '',
            title: album.title,
        };
    });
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
        if (isExcludedHomeSong(entry.song) || excludeIds.has(entry.song.id)) continue;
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

export function shouldRefreshHomeShelf(args: {
    hasItems: boolean;
    latestContainerPlayAt?: number;
    meta?: HomeShelfMeta;
    now?: number;
    qualifyingPlays?: number;
    shelf: ManagedHomeShelf;
    timeOfDay: TimeOfDay;
}): boolean {
    const {
        hasItems,
        latestContainerPlayAt = 0,
        meta,
        now = Date.now(),
        qualifyingPlays = 0,
        shelf,
        timeOfDay,
    } = args;

    if (!hasItems || !meta) {
        return true;
    }

    if (shelf === 'jumpBackIn') {
        return latestContainerPlayAt > meta.jumpBackInAt;
    }

    if (shelf === 'quickPicks') {
        return (
            meta.quickPicksAt <= 0 ||
            meta.quickPicksDayPart !== timeOfDay ||
            now - meta.quickPicksAt >= HOME_SHELF_TTL_MS.quickPicks
        );
    }

    if (shelf === 'frequentSongs') {
        return (
            meta.frequentSongsAt <= 0 ||
            now - meta.frequentSongsAt >= HOME_SHELF_TTL_MS.frequentSongs ||
            qualifyingPlays - meta.frequentSongsPlays >= FREQUENT_REFRESH_PLAY_DELTA
        );
    }

    return (
        meta.albumsForYouAt <= 0 ||
        meta.albumsForYouDay !== getLocalDayKey(now) ||
        now - meta.albumsForYouAt >= HOME_SHELF_TTL_MS.albumsForYou
    );
}

/**
 * Applies rank hysteresis when refreshing a shelf so nearly tied items stay pinned in place
 * instead of ping-ponging across sessions. Incumbents remain unless missing from candidates
 * or decisively outranked by a challenger.
 */
export function stabilizeShelfWithHysteresis<T>(args: {
    candidates: T[];
    getId: (item: T) => string;
    limit: number;
    previous: T[];
    swapRankThreshold?: number;
}): T[] {
    const { candidates, getId, limit, previous, swapRankThreshold = 2 } = args;
    if (limit <= 0) return [];
    if (candidates.length === 0) return previous.slice(0, limit);
    if (previous.length === 0) return candidates.slice(0, limit);

    const candidateById = new Map<string, T>();
    const candidateRank = new Map<string, number>();
    candidates.forEach((item, idx) => {
        const id = getId(item);
        if (!id || candidateById.has(id)) return;
        candidateById.set(id, item);
        candidateRank.set(id, idx);
    });

    const out: T[] = [];
    const usedIds = new Set<string>();
    const maxSlots = Math.min(limit, candidates.length);

    // Keep incumbents in their exact prior slot if they did not drop past swapRankThreshold
    for (let slot = 0; slot < Math.min(previous.length, maxSlots); slot += 1) {
        const prevItem = previous[slot];
        const prevId = getId(prevItem);
        const freshRank = candidateRank.get(prevId);
        if (
            freshRank !== undefined &&
            freshRank <= slot + swapRankThreshold &&
            !usedIds.has(prevId)
        ) {
            out.push(candidateById.get(prevId) ?? prevItem);
            usedIds.add(prevId);
        }
    }

    // Fill open slots with highest-ranked remaining challengers
    for (const candidate of candidates) {
        if (out.length >= maxSlots) break;
        const id = getId(candidate);
        if (!id || usedIds.has(id)) continue;
        out.push(candidate);
        usedIds.add(id);
    }

    return out;
}

export function writeHomeSnapshot(
    cacheKey: string,
    data: EchoHomeSnapshotState,
    now = Date.now(),
    meta?: HomeShelfMeta,
): void {
    try {
        if (typeof localStorage === 'undefined') return;
        const compact: EchoHomeSnapshotState = {
            albumsForYou: data.albumsForYou.slice(0, SNAPSHOT_MAX_ITEMS),
            artists: data.artists.slice(0, SNAPSHOT_MAX_ITEMS),
            forgottenFavorites: data.forgottenFavorites.slice(0, 6),
            frequentSongs: data.frequentSongs.slice(0, 6),
            jumpBackIn: data.jumpBackIn.slice(0, 8),
            madeForYou: data.madeForYou.slice(0, SNAPSHOT_MAX_ITEMS),
            quickPicks: data.quickPicks.slice(0, SNAPSHOT_MAX_ITEMS),
            stage: data.stage,
        };
        localStorage.setItem(
            `${SNAPSHOT_STORAGE_PREFIX}${cacheKey}`,
            JSON.stringify({ data: compact, ...(meta ? { meta } : {}), updatedAt: now }),
        );
    } catch {
        // Ignore storage quota or serialization errors
    }
}

function buildAlbumMergeSignature(name?: null | string, artistName?: null | string): string {
    const cleanName = (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const cleanArtist = (artistName || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (
        !cleanName ||
        !cleanArtist ||
        cleanArtist === 'various artists' ||
        cleanArtist === 'album'
    ) {
        return cleanName;
    }
    return `${cleanName}::${cleanArtist}`;
}

function getNormalizedTrackSignature(song?: null | Partial<Song>): string {
    if (!song) return '|';
    return `${normalizeTextToken(song.name)}|${getPrimaryArtistToken(song)}`;
}

function getPrimaryArtistToken(song?: null | Partial<Song>): string {
    if (!song) return '';
    const raw =
        song.artists?.[0]?.name ||
        song.albumArtists?.[0]?.name ||
        song.artistName?.split(/[,&]/)[0] ||
        '';
    return normalizeTextToken(raw);
}

function getSongKey(song?: null | Partial<Song>): string {
    if (!song) return '';
    if (song.videoId && typeof song.videoId === 'string' && song.videoId.trim()) {
        return song.videoId.trim();
    }
    return song.id?.trim() || '';
}

function isExcludedHomePlaylist(pl?: null | Partial<EchoPlaylistItem>): boolean {
    if (!pl?.id || !pl?.title) return true;
    const id = pl.id.trim();
    const title = pl.title.trim().toLowerCase();
    if (!id || !title || id.startsWith('pl_') || id.startsWith('local_') || id === 'favorites') {
        return true;
    }
    return EXCLUDED_HOME_ALBUM_NAMES.has(title);
}

function isHeavilySkipped(
    playCount: number,
    playedMs: number,
    skipCount: number,
    lastPlayedAt: number,
    now: number,
): boolean {
    if (skipCount <= 0) return false;
    if (skipCount >= 2 && playedMs < MIN_REWARD_PLAY_MS && playCount <= 1) return true;
    if (skipCount > playCount + 1) return true;
    const hoursSince = Math.max(0, now - lastPlayedAt) / 3_600_000;
    return hoursSince < 4 && skipCount >= 1 && playedMs < MIN_REWARD_PLAY_MS && playCount === 0;
}

function isPreferredAlbumId(albumId: string): boolean {
    return albumId.startsWith('MPREb_') || albumId.startsWith('OLAK5uy_');
}

function isRealAlbumMeta(
    albumId?: null | string,
    albumName?: null | string,
    artistName?: null | string,
): boolean {
    const id = albumId?.trim();
    const name = albumName?.trim();
    if (!id || !name) return false;
    if (
        id.startsWith('album_') ||
        id.startsWith('local_') ||
        id.startsWith('pl_') ||
        id === 'favorites' ||
        id === 'local-library'
    ) {
        return false;
    }
    if (artistName && artistName.trim().toLowerCase() === 'local artist') {
        return false;
    }
    return !EXCLUDED_HOME_ALBUM_NAMES.has(name.toLowerCase());
}

function lookupPlaybackStats(
    song: Partial<Song>,
    snapshot?: PlaybackHistorySnapshot,
): PlaybackHistoryEntry | undefined {
    if (!snapshot) return undefined;
    const vid = song.videoId?.trim();
    if (vid && snapshot.statsById[vid]) {
        return snapshot.statsById[vid];
    }
    if (song.id && snapshot.statsById[song.id]) {
        return snapshot.statsById[song.id];
    }
    const sig = getNormalizedTrackSignature(song);
    if (sig !== '|' && snapshot.statsByKey[sig]) {
        return snapshot.statsByKey[sig];
    }
    return undefined;
}

function normalizeTextToken(value?: null | string): string {
    if (!value) return '';
    return value
        .toLowerCase()
        .replace(/\([^)]*(official|audio|video|lyrics|visualizer|hd|4k|remaster)[^)]*\)/gi, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}
