import { Song } from '/@/shared/types/domain-types';
import { resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

export interface PlaybackHistoryEntry {
    artist: string;
    id: string;
    lastPlayedAt: number;
    playCount: number;
    playedMs: number;
    skipCount: number;
    title: string;
    trackKey: string;
    videoId: null | string;
}

export interface PlaybackHistorySnapshot {
    recentPlayedIds: string[];
    recentPlayedKeys: string[];
    recentRecommendedIds: string[];
    recentRecommendedKeys: string[];
    statsById: Record<string, PlaybackHistoryEntry>;
    statsByKey: Record<string, PlaybackHistoryEntry>;
}

interface RecommendedEntry {
    id: string;
    recommendedAt: number;
    trackKey: string;
    videoId: null | string;
}

const STORAGE_KEY_SESSION_HISTORY = 'echo_playback_history_stats';
const STORAGE_KEY_RECENT_RECOMMENDED = 'echo_recent_recommended_tracks';
const MAX_HISTORY_ENTRIES = 200;
const MAX_RECOMMENDED_ENTRIES = 100;
const RECENT_PLAYED_WINDOW_MS = 2 * 60 * 60 * 1000;
const RECENT_RECOMMENDED_WINDOW_MS = 4 * 60 * 60 * 1000;

let memoryHistory: null | PlaybackHistoryEntry[] = null;
let memoryRecommended: null | RecommendedEntry[] = null;

export const normalizeTextToken = (value?: null | string): string => {
    if (!value) return '';
    return value
        .toLowerCase()
        .replace(/\([^)]*(official|audio|video|lyrics|visualizer|hd|4k|remaster)[^)]*\)/gi, ' ')
        .replace(/\[[^\]]*\]/g, ' ')
        .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
};

export const getPrimaryArtistName = (song?: null | Partial<Song>): string => {
    if (!song) return '';
    const firstArtist = song.artists?.[0]?.name || song.albumArtists?.[0]?.name;
    if (firstArtist) return firstArtist;
    return song.artistName?.split(/[,&]/)[0]?.trim() || '';
};

export const normalizeTrackKey = (title?: null | string, artist?: null | string): string => {
    const cleanTitle = normalizeTextToken(title);
    const cleanArtist = normalizeTextToken(artist);
    return `${cleanTitle}|${cleanArtist}`;
};

export const getSongTrackKey = (song?: null | Partial<Song>): string => {
    if (!song) return '|';
    return normalizeTrackKey(song.name, getPrimaryArtistName(song));
};

export const getSongCanonicalIds = (song?: null | Partial<Song>): string[] => {
    if (!song) return [];
    const ids = new Set<string>();
    if (song.id) ids.add(song.id);
    const videoId = resolveSongVideoId(song as Song);
    if (videoId) ids.add(videoId);
    return [...ids];
};

const safeReadStorage = <T>(key: string, fallback: T): T => {
    try {
        if (typeof localStorage === 'undefined') return fallback;
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        return (parsed ?? fallback) as T;
    } catch {
        return fallback;
    }
};

const safeWriteStorage = (key: string, value: unknown): void => {
    try {
        if (typeof localStorage === 'undefined') return;
        localStorage.setItem(key, JSON.stringify(value));
    } catch {
        // Ignore storage quota or SSR errors
    }
};

const loadHistoryList = (): PlaybackHistoryEntry[] => {
    if (memoryHistory) return memoryHistory;
    const raw = safeReadStorage<unknown>(STORAGE_KEY_SESSION_HISTORY, []);
    memoryHistory = Array.isArray(raw)
        ? (raw.filter(
              (item) => item && typeof item === 'object' && 'id' in item,
          ) as PlaybackHistoryEntry[])
        : [];
    return memoryHistory;
};

const saveHistoryList = (entries: PlaybackHistoryEntry[]): void => {
    memoryHistory = entries.slice(0, MAX_HISTORY_ENTRIES);
    safeWriteStorage(STORAGE_KEY_SESSION_HISTORY, memoryHistory);
};

const loadRecommendedList = (): RecommendedEntry[] => {
    if (memoryRecommended) return memoryRecommended;
    const raw = safeReadStorage<unknown>(STORAGE_KEY_RECENT_RECOMMENDED, []);
    memoryRecommended = Array.isArray(raw)
        ? (raw.filter(
              (item) => item && typeof item === 'object' && 'id' in item,
          ) as RecommendedEntry[])
        : [];
    return memoryRecommended;
};

const saveRecommendedList = (entries: RecommendedEntry[]): void => {
    memoryRecommended = entries.slice(0, MAX_RECOMMENDED_ENTRIES);
    safeWriteStorage(STORAGE_KEY_RECENT_RECOMMENDED, memoryRecommended);
};

export const recordPlayedTrack = (
    song?: null | Partial<Song>,
    options?: {
        now?: number;
        playedMs?: number;
        skipped?: boolean;
    },
): void => {
    if (!song?.id) return;
    const now = options?.now ?? Date.now();
    const trackKey = getSongTrackKey(song);
    const artist = getPrimaryArtistName(song);
    const videoId = resolveSongVideoId(song as Song) || null;
    const list = loadHistoryList();
    const existing = list.find(
        (entry) => entry.id === song.id || (trackKey !== '|' && entry.trackKey === trackKey),
    );
    const filtered = list.filter(
        (entry) => entry.id !== song.id && !(trackKey !== '|' && entry.trackKey === trackKey),
    );

    const nextEntry: PlaybackHistoryEntry = {
        artist,
        id: song.id,
        lastPlayedAt: now,
        playCount: (existing?.playCount ?? 0) + (options?.skipped ? 0 : 1),
        playedMs: (existing?.playedMs ?? 0) + Math.max(0, options?.playedMs ?? 0),
        skipCount: (existing?.skipCount ?? 0) + (options?.skipped ? 1 : 0),
        title: song.name || existing?.title || '',
        trackKey,
        videoId,
    };

    saveHistoryList([nextEntry, ...filtered]);
};

export const recordTrackSkip = (song?: null | Partial<Song>, now = Date.now()): void => {
    recordPlayedTrack(song, { now, playedMs: 0, skipped: true });
};

export const recordRecommendedTracks = (songs: Song[], now = Date.now()): void => {
    if (songs.length === 0) return;
    const existing = loadRecommendedList();
    const incomingIds = new Set(songs.flatMap((song) => getSongCanonicalIds(song)));
    const incomingKeys = new Set(songs.map((song) => getSongTrackKey(song)));
    const kept = existing.filter(
        (entry) =>
            !incomingIds.has(entry.id) &&
            !(entry.videoId && incomingIds.has(entry.videoId)) &&
            !(entry.trackKey !== '|' && incomingKeys.has(entry.trackKey)),
    );

    const newEntries: RecommendedEntry[] = songs.map((song) => ({
        id: song.id,
        recommendedAt: now,
        trackKey: getSongTrackKey(song),
        videoId: resolveSongVideoId(song) || null,
    }));

    saveRecommendedList([...newEntries, ...kept]);
};

export const getPlaybackHistorySnapshot = (args?: {
    externalHistory?: Array<{
        lastPlayedAt: number;
        playCount: number;
        song: Song;
        totalPlayMs: number;
    }>;
    now?: number;
}): PlaybackHistorySnapshot => {
    const now = args?.now ?? Date.now();
    const historyList = loadHistoryList();
    const recommendedList = loadRecommendedList();

    const statsById: Record<string, PlaybackHistoryEntry> = {};
    const statsByKey: Record<string, PlaybackHistoryEntry> = {};
    const recentPlayedIds: string[] = [];
    const recentPlayedKeys: string[] = [];

    for (const external of args?.externalHistory ?? []) {
        const song = external.song;
        if (!song?.id) continue;
        const trackKey = getSongTrackKey(song);
        const entry: PlaybackHistoryEntry = {
            artist: getPrimaryArtistName(song),
            id: song.id,
            lastPlayedAt: external.lastPlayedAt,
            playCount: external.playCount,
            playedMs: external.totalPlayMs,
            skipCount: 0,
            title: song.name || '',
            trackKey,
            videoId: resolveSongVideoId(song) || null,
        };
        for (const cid of getSongCanonicalIds(song)) {
            statsById[cid] = entry;
        }
        if (trackKey !== '|') {
            statsByKey[trackKey] = entry;
        }
        if (now - entry.lastPlayedAt <= RECENT_PLAYED_WINDOW_MS) {
            recentPlayedIds.push(...getSongCanonicalIds(song));
            if (trackKey !== '|') recentPlayedKeys.push(trackKey);
        }
    }

    for (const entry of historyList) {
        const merged =
            statsById[entry.id] ||
            (entry.trackKey !== '|' ? statsByKey[entry.trackKey] : undefined);
        const combined: PlaybackHistoryEntry = merged
            ? {
                  ...entry,
                  lastPlayedAt: Math.max(merged.lastPlayedAt, entry.lastPlayedAt),
                  playCount: Math.max(merged.playCount, entry.playCount),
                  playedMs: Math.max(merged.playedMs, entry.playedMs),
                  skipCount: Math.max(merged.skipCount, entry.skipCount),
              }
            : entry;

        statsById[combined.id] = combined;
        if (combined.videoId) statsById[combined.videoId] = combined;
        if (combined.trackKey !== '|') {
            statsByKey[combined.trackKey] = combined;
        }
        if (now - combined.lastPlayedAt <= RECENT_PLAYED_WINDOW_MS) {
            recentPlayedIds.push(combined.id);
            if (combined.videoId) recentPlayedIds.push(combined.videoId);
            if (combined.trackKey !== '|') recentPlayedKeys.push(combined.trackKey);
        }
    }

    const recentRecommendedIds: string[] = [];
    const recentRecommendedKeys: string[] = [];
    for (const rec of recommendedList) {
        if (now - rec.recommendedAt > RECENT_RECOMMENDED_WINDOW_MS) continue;
        recentRecommendedIds.push(rec.id);
        if (rec.videoId) recentRecommendedIds.push(rec.videoId);
        if (rec.trackKey !== '|') recentRecommendedKeys.push(rec.trackKey);
    }

    return {
        recentPlayedIds: [...new Set(recentPlayedIds)],
        recentPlayedKeys: [...new Set(recentPlayedKeys)],
        recentRecommendedIds: [...new Set(recentRecommendedIds)],
        recentRecommendedKeys: [...new Set(recentRecommendedKeys)],
        statsById,
        statsByKey,
    };
};

export const resetPlaybackHistoryForTesting = (): void => {
    memoryHistory = [];
    memoryRecommended = [];
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(STORAGE_KEY_SESSION_HISTORY);
            localStorage.removeItem(STORAGE_KEY_RECENT_RECOMMENDED);
        }
    } catch {
        // Ignore storage errors in tests
    }
};
