import axios from 'axios';
import isElectron from 'is-electron';
import { useCallback, useEffect, useState } from 'react';

import {
    EchoAlbumItem,
    EchoArtistItem,
    EchoArtistPageData,
    EchoPlaylistItem,
    EchoSongItem,
    EchoYTItem,
    getEchoArtistCoverOverride,
    mapEchoAlbumToFeishinAlbum,
    mapEchoArtistToFeishinAlbumArtist,
    mapEchoGenreToFeishinGenre,
    mapEchoLyricsToStructuredLyrics,
    mapEchoPlaylistToFeishinPlaylist,
    mapEchoSongToFeishinSong,
    registerEchoArtistCover,
    resolveEchoArtistCover,
    SERVER_ID_ECHO,
    subscribeEchoArtistCover,
    upgradeThumbnailUrl,
} from './echo-data-adapter';

import { logger } from '/@/renderer/utils/logger';
import {
    Album,
    AlbumArtist,
    AlbumArtistDetailResponse,
    AlbumDetailResponse,
    AlbumInfo,
    AlbumListResponse,
    ExplicitStatus,
    Genre,
    ImageRequest,
    InternalControllerEndpoint,
    LibraryItem,
    LyricsResponse,
    Playlist,
    PlaylistDetailResponse,
    SearchResponse,
    ServerType,
    Song,
    SongListResponse,
    StructuredLyric,
} from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';
import { resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

const ECHO_API_BASE =
    typeof window !== 'undefined' && !isElectron() && window.location?.origin
        ? `${window.location.origin}/api`
        : 'http://127.0.0.1:5000/api';

const STORAGE_KEY_PLAYLISTS = 'echo_user_playlists';
const STORAGE_KEY_FAVORITES = 'echo_user_favorites';
const STORAGE_PREFIX_PLAYLIST_SONGS = 'echo_playlist_songs_';
const STORAGE_KEY_PLAY_HISTORY = 'echo_play_history';
const STORAGE_KEY_ALBUM_HISTORY = 'echo_album_history';
const STORAGE_KEY_HIDDEN_QUICK_PICKS = 'echo_hidden_quick_picks';
const MAX_PLAY_HISTORY_ENTRIES = 150;
const MAX_ALBUM_HISTORY_ENTRIES = 60;
const SAME_TRACK_ALBUM_DEDUPE_WINDOW_MS = 15_000;

export interface EchoAlbumHistoryEntry {
    albumArtistName: string;
    albumId: string;
    firstPlayedAt: number;
    imageUrl: null | string;
    lastPlayedAt: number;
    lastTrackId?: null | string;
    lastTrackName?: null | string;
    name: string;
    playCount: number;
    releaseYear?: null | number;
    sourceContext: 'album' | 'track';
    totalPlayMs: number;
}

export interface EchoAlbumPlayInput {
    albumArtistName?: null | string;
    id: string;
    imageUrl?: null | string;
    name: string;
    releaseYear?: null | number;
}

export interface EchoChartSection {
    chartType: 'GENRE' | 'NEW_RELEASES' | 'TOP' | 'TRENDING';
    items: EchoYTItem[];
    title: string;
}

export interface EchoChartsResponse {
    sections: EchoChartSection[];
}

export interface EchoExploreResponse {
    moodAndGenres: EchoMoodGenreCategory[];
    newReleaseAlbums: EchoAlbumItem[];
}

export interface EchoHomeChip {
    browseId?: null | string;
    params?: null | string;
    title: string;
}

export interface EchoHomeResponse {
    chips?: EchoHomeChip[];
    continuation?: null | string;
    sections: EchoHomeSection[];
}

export interface EchoHomeSection {
    items: EchoYTItem[];
    label?: null | string;
    thumbnail?: null | string;
    title: string;
}

export interface EchoMoodGenreCategory {
    items: EchoMoodGenreItem[];
    title: string;
}

export interface EchoMoodGenreItem {
    browseId?: null | string;
    color?: null | string;
    params?: null | string;
    title: string;
}

export interface EchoNextRadioResponse {
    continuation: null | string;
    items: Song[];
    playlistId: null | string;
    relatedBrowseId: null | string;
}

export interface EchoPlayHistoryEntry {
    firstPlayedAt: number;
    lastPlayedAt: number;
    playCount: number;
    song: Song;
    totalPlayMs: number;
}

export async function fetchEchoBrowsePage(args: {
    browseId?: null | string;
    continuation?: null | string;
    params?: null | string;
}): Promise<EchoHomeResponse> {
    try {
        const res = await axios.get<EchoHomeResponse>(`${ECHO_API_BASE}/browse`, {
            params: {
                ...(args.browseId ? { browseId: args.browseId } : {}),
                ...(args.params ? { params: args.params } : {}),
                ...(args.continuation ? { continuation: args.continuation } : {}),
            },
        });
        return {
            chips: res.data?.chips || [],
            continuation: res.data?.continuation || null,
            sections: res.data?.sections || [],
        };
    } catch {
        // Fallback when talking to an un-restarted backend without /api/browse
        if (args.params) {
            return fetchEchoHomePage({ params: args.params });
        }
        return { chips: [], continuation: null, sections: [] };
    }
}

export async function fetchEchoChartsPage(): Promise<EchoChartsResponse> {
    const res = await axios.get<EchoChartsResponse>(`${ECHO_API_BASE}/charts`);
    return {
        sections: res.data?.sections || [],
    };
}

export async function fetchEchoExplorePage(): Promise<EchoExploreResponse> {
    const res = await axios.get<EchoExploreResponse>(`${ECHO_API_BASE}/explore`);
    return {
        moodAndGenres: res.data?.moodAndGenres || [],
        newReleaseAlbums: res.data?.newReleaseAlbums || [],
    };
}

export async function fetchEchoHomePage(args?: {
    continuation?: string;
    params?: string;
}): Promise<EchoHomeResponse> {
    const res = await axios.get<EchoHomeResponse>(`${ECHO_API_BASE}/home`, {
        params: {
            ...(args?.continuation ? { continuation: args.continuation } : {}),
            ...(args?.params ? { params: args.params } : {}),
        },
    });
    return {
        chips: res.data?.chips || [],
        continuation: res.data?.continuation || null,
        sections: res.data?.sections || [],
    };
}

export async function fetchEchoNextRadio(args: {
    continuation?: null | string;
    playlistId?: null | string;
    signal?: AbortSignal;
    videoId?: null | string;
}): Promise<EchoNextRadioResponse> {
    const params: Record<string, string> = {};
    if (args.videoId) params.videoId = args.videoId;
    if (args.playlistId) params.playlistId = args.playlistId;
    if (args.continuation) params.continuation = args.continuation;

    if (!params.videoId && !params.playlistId && !params.continuation) {
        return { continuation: null, items: [], playlistId: null, relatedBrowseId: null };
    }

    const res = await axios.get(`${ECHO_API_BASE}/next`, {
        params,
        signal: args.signal,
    });
    const rawItems: EchoSongItem[] = Array.isArray(res.data?.items) ? res.data.items : [];
    const items = rawItems.map((s: EchoSongItem, idx: number) => {
        const song = mapEchoSongToFeishinSong(s, idx);
        cachedSongs.set(song.id, song);
        return song;
    });

    return {
        continuation: res.data?.continuation || null,
        items,
        playlistId: res.data?.playlistId || args.playlistId || null,
        relatedBrowseId: res.data?.relatedBrowseId || null,
    };
}

export async function fetchEchoRelatedPage(
    videoId: string,
    signal?: AbortSignal,
): Promise<EchoHomeResponse> {
    try {
        const res = await axios.get<EchoHomeResponse>(`${ECHO_API_BASE}/related`, {
            params: { videoId },
            signal,
        });
        return {
            chips: res.data?.chips || [],
            continuation: res.data?.continuation || null,
            sections: res.data?.sections || [],
        };
    } catch (error) {
        if (axios.isCancel(error)) {
            throw error;
        }
        // Graceful fallback to /api/next when backend hasn't restarted yet
        const nextRes = await axios.get(`${ECHO_API_BASE}/next`, {
            params: { videoId },
            signal,
        });
        const items: EchoSongItem[] = (nextRes.data?.items || []).filter(
            (item: EchoSongItem) => item?.id && item.id !== videoId,
        );
        return {
            chips: [],
            continuation: null,
            sections:
                items.length > 0
                    ? [
                          {
                              items,
                              label: null,
                              thumbnail: null,
                              title: 'You might also like',
                          },
                      ]
                    : [],
        };
    }
}

export function getEchoAlbumHistory(): EchoAlbumHistoryEntry[] {
    try {
        const raw = localStorage.getItem(STORAGE_KEY_ALBUM_HISTORY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const result: EchoAlbumHistoryEntry[] = [];
        for (const row of parsed) {
            if (!row || typeof row !== 'object') continue;
            const r = row as Record<string, unknown>;
            const albumId = typeof r.albumId === 'string' ? r.albumId.trim() : '';
            const name = typeof r.name === 'string' ? r.name.trim() : '';
            if (!isRealEchoAlbumMeta(albumId, name)) continue;
            const cachedAlb = cachedAlbums.get(albumId);
            const rawImage =
                typeof r.imageUrl === 'string' ? r.imageUrl : cachedAlb?.imageUrl || null;
            result.push({
                albumArtistName:
                    (typeof r.albumArtistName === 'string' && r.albumArtistName.trim()) ||
                    cachedAlb?.albumArtistName ||
                    'Album',
                albumId,
                firstPlayedAt: Number(r.firstPlayedAt) || Date.now(),
                imageUrl: upgradeThumbnailUrl(rawImage, 'square') || rawImage || null,
                lastPlayedAt: Number(r.lastPlayedAt) || Date.now(),
                lastTrackId: typeof r.lastTrackId === 'string' ? r.lastTrackId : null,
                lastTrackName: typeof r.lastTrackName === 'string' ? r.lastTrackName : null,
                name,
                playCount: Math.max(1, Number(r.playCount) || 1),
                releaseYear:
                    typeof r.releaseYear === 'number'
                        ? r.releaseYear
                        : (cachedAlb?.releaseYear ?? null),
                sourceContext: r.sourceContext === 'album' ? 'album' : 'track',
                totalPlayMs: Math.max(0, Number(r.totalPlayMs) || 0),
            });
        }
        return result;
    } catch {
        return [];
    }
}

export function getEchoAllPlaylistSongs(): Song[] {
    const seen = new Set<string>();
    const songs: Song[] = [];
    for (const pl of getStoredPlaylists()) {
        for (const s of getStoredPlaylistSongs(pl.id)) {
            if (!seen.has(s.id)) {
                seen.add(s.id);
                cachedSongs.set(s.id, s);
                songs.push(s);
            }
        }
    }
    return songs;
}

export function getEchoFavoriteSongsList(): Song[] {
    return getStoredFavorites();
}

export function getEchoHiddenQuickPickIds(): string[] {
    try {
        const raw = localStorage.getItem(STORAGE_KEY_HIDDEN_QUICK_PICKS);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        return Array.isArray(parsed)
            ? parsed.filter((x): x is string => typeof x === 'string')
            : [];
    } catch {
        return [];
    }
}

export function getEchoPlayHistory(): EchoPlayHistoryEntry[] {
    try {
        const raw = localStorage.getItem(STORAGE_KEY_PLAY_HISTORY);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const result: EchoPlayHistoryEntry[] = [];
        for (const row of parsed) {
            if (!row || typeof row !== 'object') continue;
            const song = hydrateStoredEchoSong((row as { song?: unknown }).song);
            if (!song) continue;
            cachedSongs.set(song.id, song);
            result.push({
                firstPlayedAt:
                    Number((row as { firstPlayedAt?: unknown }).firstPlayedAt) || Date.now(),
                lastPlayedAt:
                    Number((row as { lastPlayedAt?: unknown }).lastPlayedAt) || Date.now(),
                playCount: Math.max(1, Number((row as { playCount?: unknown }).playCount) || 1),
                song,
                totalPlayMs: Math.max(
                    0,
                    Number((row as { totalPlayMs?: unknown }).totalPlayMs) || 0,
                ),
            });
        }
        return result;
    } catch {
        return [];
    }
}

export function hideEchoQuickPickSong(songId: string): void {
    try {
        const current = getEchoHiddenQuickPickIds();
        if (current.includes(songId)) return;
        localStorage.setItem(
            STORAGE_KEY_HIDDEN_QUICK_PICKS,
            JSON.stringify([songId, ...current].slice(0, 200)),
        );
    } catch {
        // ignore storage errors
    }
}

export function isRealEchoAlbumMeta(albumId?: null | string, albumName?: null | string): boolean {
    const id = albumId?.trim();
    const name = albumName?.trim();
    if (!id || !name) return false;
    if (id.startsWith('album_')) return false;
    return name.toLowerCase() !== 'album';
}

export function recordEchoAlbumPlay(
    albumOrMeta: Album | EchoAlbumPlayInput,
    opts?: {
        playedMs?: number;
        song?: null | Song;
        sourceContext?: 'album' | 'track';
        submission?: boolean;
    },
): void {
    if ('_itemType' in albumOrMeta && albumOrMeta.id) {
        cachedAlbums.set(albumOrMeta.id, albumOrMeta);
    }
    upsertEchoAlbumHistoryEntry(
        {
            albumArtistName: albumOrMeta.albumArtistName,
            id: albumOrMeta.id,
            imageUrl: albumOrMeta.imageUrl,
            name: albumOrMeta.name,
            releaseYear: albumOrMeta.releaseYear,
        },
        {
            ...opts,
            sourceContext: opts?.sourceContext ?? 'album',
        },
    );
}

export function recordEchoSongPlay(
    songOrId: Song | string,
    opts?: {
        playedMs?: number;
        sourceContext?: 'album' | 'track';
        submission?: boolean;
    },
): void {
    const resolveSong = (): null | Song => {
        if (typeof songOrId !== 'string') {
            cachedSongs.set(songOrId.id, songOrId);
            return songOrId;
        }
        const fromCache = cachedSongs.get(songOrId);
        if (fromCache) return fromCache;
        const fromFav = getStoredFavorites().find((f) => f.id === songOrId);
        if (fromFav) return fromFav;
        return getEchoPlayHistory().find((e) => e.song.id === songOrId)?.song || null;
    };

    const resolved = resolveSong();
    if (!resolved) {
        if (typeof songOrId === 'string' && songOrId.trim()) {
            void axios
                .get(`${ECHO_API_BASE}/song/${encodeURIComponent(songOrId)}`)
                .then((res) => {
                    if (res.data?.id) {
                        const mapped = mapEchoSongToFeishinSong(res.data);
                        recordEchoSongPlay(mapped, opts);
                    }
                })
                .catch(() => {});
        }
        return;
    }

    try {
        const now = Date.now();
        const history = getEchoPlayHistory();
        const existingIndex = history.findIndex((item) => item.song.id === resolved.id);
        const existing = existingIndex >= 0 ? history[existingIndex] : null;
        const filtered =
            existingIndex >= 0 ? history.filter((item) => item.song.id !== resolved.id) : history;

        const nextEntry: EchoPlayHistoryEntry = {
            firstPlayedAt: existing?.firstPlayedAt ?? now,
            lastPlayedAt: now,
            playCount: (existing?.playCount ?? 0) + (opts?.submission ? 0 : 1),
            song: resolved,
            totalPlayMs: (existing?.totalPlayMs ?? 0) + Math.max(0, opts?.playedMs ?? 0),
        };

        const updated = [nextEntry, ...filtered].slice(0, MAX_PLAY_HISTORY_ENTRIES);
        localStorage.setItem(STORAGE_KEY_PLAY_HISTORY, JSON.stringify(updated));

        if (isRealEchoAlbumMeta(resolved.albumId, resolved.album)) {
            const cachedAlb = resolved.albumId ? cachedAlbums.get(resolved.albumId) : undefined;
            upsertEchoAlbumHistoryEntry(
                {
                    albumArtistName:
                        cachedAlb?.albumArtistName ||
                        resolved.albumArtistName ||
                        resolved.artistName,
                    id: resolved.albumId!,
                    imageUrl: cachedAlb?.imageUrl || resolved.imageUrl,
                    name: cachedAlb?.name || resolved.album!,
                    releaseYear: cachedAlb?.releaseYear ?? resolved.releaseYear,
                },
                {
                    playedMs: opts?.playedMs,
                    silentEvent: true,
                    song: resolved,
                    sourceContext: opts?.sourceContext ?? 'track',
                    submission: opts?.submission,
                },
            );
        }

        window.dispatchEvent(new CustomEvent('echo:history-updated'));
    } catch {
        // ignore storage errors
    }
}

export function toggleEchoFavoriteSong(input: EchoSongItem | Song): boolean {
    const favorites = getStoredFavorites();
    const isFav = favorites.some((f) => f.id === input.id);
    if (isFav) {
        if (cachedSongs.has(input.id)) {
            cachedSongs.get(input.id)!.userFavorite = false;
        }
        saveStoredFavorites(favorites.filter((f) => f.id !== input.id));
        return false;
    }

    const mapped =
        '_itemType' in input
            ? ({ ...input, userFavorite: true } as Song)
            : ({ ...mapEchoSongToFeishinSong(input), userFavorite: true } as Song);

    cachedSongs.set(mapped.id, mapped);
    saveStoredFavorites([mapped, ...favorites]);
    return true;
}

function getStoredFavorites(): Song[] {
    try {
        return hydrateStoredEchoSongs(localStorage.getItem(STORAGE_KEY_FAVORITES));
    } catch {
        return [];
    }
}

function getStoredPlaylists(): Playlist[] {
    try {
        const raw = localStorage.getItem(STORAGE_KEY_PLAYLISTS);
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        // Only return playlists explicitly created by the user (prefixed with pl_)
        return parsed.filter((p: any) => typeof p?.id === 'string' && p.id.startsWith('pl_'));
    } catch {
        return [];
    }
}

function getStoredPlaylistSongs(playlistId: string): Song[] {
    try {
        return hydrateStoredEchoSongs(
            localStorage.getItem(`${STORAGE_PREFIX_PLAYLIST_SONGS}${playlistId}`),
        );
    } catch {
        return [];
    }
}

function hydrateStoredEchoSong(item: unknown): null | Song {
    if (!item || typeof item !== 'object') return null;
    const raw = item as Record<string, unknown>;
    const id = typeof raw.id === 'string' ? raw.id : '';
    if (!id) return null;

    if (typeof raw.name === 'string' && Array.isArray(raw.artists)) {
        const song = raw as unknown as Song & { shareLink?: string };
        return {
            ...song,
            _serverId: song._serverId || SERVER_ID_ECHO,
            videoId: resolveSongVideoId({
                _serverId: song._serverId || SERVER_ID_ECHO,
                id: song.id,
                shareLink: song.shareLink,
                videoId: song.videoId,
            }),
        };
    }

    const artistNames =
        typeof raw.artists === 'string'
            ? raw.artists
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean)
            : [];

    const albumObj =
        typeof raw.album === 'object' &&
        raw.album !== null &&
        'name' in raw.album &&
        typeof (raw.album as { name?: unknown }).name === 'string'
            ? {
                  id:
                      'id' in raw.album && typeof (raw.album as { id?: unknown }).id === 'string'
                          ? (raw.album as { id: string }).id
                          : null,
                  name: (raw.album as { name: string }).name,
              }
            : typeof raw.album === 'string' && raw.album
              ? { id: null, name: raw.album }
              : null;

    return mapEchoSongToFeishinSong({
        album: albumObj,
        artists: artistNames.map((name) => ({ id: null, name })),
        duration: typeof raw.duration === 'number' ? raw.duration : null,
        explicit: Boolean(raw.explicit),
        id,
        shareLink: typeof raw.shareLink === 'string' ? raw.shareLink : undefined,
        thumbnail: typeof raw.thumbnail === 'string' ? raw.thumbnail : null,
        title: typeof raw.title === 'string' ? raw.title : '',
        videoId: typeof raw.videoId === 'string' ? raw.videoId : undefined,
    });
}

function hydrateStoredEchoSongs(rawJson: null | string): Song[] {
    if (!rawJson) return [];
    const parsed = JSON.parse(rawJson);
    if (!Array.isArray(parsed)) return [];
    return parsed.map(hydrateStoredEchoSong).filter((song): song is Song => Boolean(song));
}

function isPreferredEchoAlbumId(albumId: string): boolean {
    return albumId.startsWith('MPREb_') || albumId.startsWith('OLAK5uy_');
}

function normalizeAlbumSignature(name?: null | string, artistName?: null | string): string {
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

function saveStoredFavorites(songs: Song[]): void {
    try {
        localStorage.setItem(STORAGE_KEY_FAVORITES, JSON.stringify(songs));
        window.dispatchEvent(new CustomEvent('echo:favorites-updated'));
    } catch (e) {
        console.error('Failed to save favorites to localStorage', e);
    }
}

function saveStoredPlaylists(playlists: Playlist[]): void {
    try {
        localStorage.setItem(STORAGE_KEY_PLAYLISTS, JSON.stringify(playlists));
    } catch (e) {
        console.error('Failed to save playlists to localStorage', e);
    }
}

function saveStoredPlaylistSongs(playlistId: string, songs: Song[]): void {
    try {
        localStorage.setItem(
            `${STORAGE_PREFIX_PLAYLIST_SONGS}${playlistId}`,
            JSON.stringify(songs),
        );
    } catch (e) {
        console.error('Failed to save playlist songs to localStorage', e);
    }
}

function upsertEchoAlbumHistoryEntry(
    albumInput: EchoAlbumPlayInput,
    opts?: {
        playedMs?: number;
        silentEvent?: boolean;
        song?: null | Song;
        sourceContext?: 'album' | 'track';
        submission?: boolean;
    },
): void {
    const rawAlbumId = albumInput.id?.trim();
    const cachedAlb = rawAlbumId ? cachedAlbums.get(rawAlbumId) : undefined;
    const albumName = (albumInput.name || cachedAlb?.name || '').trim();
    if (!isRealEchoAlbumMeta(rawAlbumId, albumName)) return;

    try {
        const now = Date.now();
        const history = getEchoAlbumHistory();
        const artistName =
            albumInput.albumArtistName?.trim() ||
            cachedAlb?.albumArtistName ||
            opts?.song?.albumArtistName ||
            opts?.song?.artistName ||
            'Album';
        const sig = normalizeAlbumSignature(albumName, artistName);

        const existingIndex = history.findIndex(
            (item) =>
                item.albumId === rawAlbumId ||
                (sig && normalizeAlbumSignature(item.name, item.albumArtistName) === sig),
        );
        const existing = existingIndex >= 0 ? history[existingIndex] : null;
        const filtered =
            existingIndex >= 0 ? history.filter((_, idx) => idx !== existingIndex) : history;

        const canonicalAlbumId =
            existing &&
            isPreferredEchoAlbumId(existing.albumId) &&
            !isPreferredEchoAlbumId(rawAlbumId)
                ? existing.albumId
                : rawAlbumId;

        const incomingSongId = opts?.song?.id || null;
        const isImmediateScrobbleDuplicate = Boolean(
            existing &&
            !opts?.submission &&
            opts?.sourceContext !== 'album' &&
            incomingSongId &&
            existing.lastTrackId === incomingSongId &&
            now - existing.lastPlayedAt < SAME_TRACK_ALBUM_DEDUPE_WINDOW_MS,
        );

        const nextImageRaw =
            albumInput.imageUrl ||
            cachedAlb?.imageUrl ||
            opts?.song?.imageUrl ||
            existing?.imageUrl;
        const nextEntry: EchoAlbumHistoryEntry = {
            albumArtistName: artistName || existing?.albumArtistName || 'Album',
            albumId: canonicalAlbumId,
            firstPlayedAt: existing?.firstPlayedAt ?? now,
            imageUrl: upgradeThumbnailUrl(nextImageRaw, 'square') || nextImageRaw || null,
            lastPlayedAt: now,
            lastTrackId: incomingSongId ?? existing?.lastTrackId ?? null,
            lastTrackName: opts?.song?.name || existing?.lastTrackName || null,
            name: albumName || existing?.name || 'Album',
            playCount:
                (existing?.playCount ?? 0) +
                (opts?.submission || isImmediateScrobbleDuplicate ? 0 : 1),
            releaseYear:
                albumInput.releaseYear ?? cachedAlb?.releaseYear ?? existing?.releaseYear ?? null,
            sourceContext:
                opts?.sourceContext === 'album' ? 'album' : existing?.sourceContext || 'track',
            totalPlayMs: (existing?.totalPlayMs ?? 0) + Math.max(0, opts?.playedMs ?? 0),
        };

        const updated = [nextEntry, ...filtered].slice(0, MAX_ALBUM_HISTORY_ENTRIES);
        localStorage.setItem(STORAGE_KEY_ALBUM_HISTORY, JSON.stringify(updated));
        if (!opts?.silentEvent) {
            window.dispatchEvent(new CustomEvent('echo:history-updated'));
        }
    } catch {
        // ignore storage errors
    }
}

// Cached items across views to reduce redundant network calls
const cachedSongs = new Map<string, Song>();
const cachedAlbums = new Map<string, Album>();
const cachedArtists = new Map<string, AlbumArtist>();
const cachedPlaylists = new Map<string, Playlist>();
const artistAlbumsCache = new Map<string, Album[]>();
const artistTopSongsCache = new Map<string, Song[]>();
const artistPortraitCache = new Map<
    string,
    { kawarpThumbnail: null | string; portraitThumbnail: null | string }
>();
const inflightArtistPageRequests = new Map<string, Promise<EchoArtistPageData | null>>();
const inflightArtistPortraitRequests = new Map<
    string,
    Promise<{ kawarpThumbnail: null | string; portraitThumbnail: null | string }>
>();
const portraitPreloadPromises = new Map<string, Promise<void>>();
const settledPortraitUrls = new Set<string>();

function preloadPortraitUrl(url?: null | string): Promise<void> {
    if (!url || typeof Image === 'undefined' || settledPortraitUrls.has(url)) {
        return Promise.resolve();
    }

    const existing = portraitPreloadPromises.get(url);
    if (existing) {
        return existing;
    }

    const promise = new Promise<void>((resolve) => {
        const img = new Image();
        img.decoding = 'async';
        img.referrerPolicy = 'no-referrer';

        let finished = false;
        const finish = (markSettled: boolean) => {
            if (finished) return;
            finished = true;
            if (markSettled) {
                settledPortraitUrls.add(url);
            }
            portraitPreloadPromises.delete(url);
            resolve();
        };

        img.onload = () => {
            if (typeof img.decode === 'function') {
                void img
                    .decode()
                    .catch(() => {})
                    .finally(() => finish(true));
            } else {
                finish(true);
            }
        };
        img.onerror = () => finish(false);
        img.src = url;

        if (img.complete && img.naturalWidth > 0) {
            finish(true);
        }
    });

    portraitPreloadPromises.set(url, promise);
    return promise;
}

const artistItemsCache = new Map<
    string,
    { continuation?: null | string; items: any[]; title: string }
>();
const inflightArtistItemsRequests = new Map<
    string,
    Promise<{ continuation?: null | string; items: any[]; title: string }>
>();

export const artistPageDataCache = new Map<string, EchoArtistPageData>();

export interface EchoSongCredits {
    copyright: null | string;
    label: null | string;
    participants: Record<string, string[]>;
    releaseDate: null | string;
    source: 'mixed' | 'musicbrainz' | 'none' | 'youtube';
}

interface CachedEchoEntry<T> {
    data: T;
    fetchedAt: number;
}

const DETAIL_CACHE_TTL_MS = 1000 * 60 * 5;
const DETAIL_CACHE_MAX_ENTRIES = 80;

const albumDetailCache = new Map<string, CachedEchoEntry<AlbumDetailResponse>>();
const inflightAlbumDetailRequests = new Map<string, Promise<AlbumDetailResponse>>();
const playlistRawCache = new Map<string, CachedEchoEntry<any>>();
const inflightPlaylistRawRequests = new Map<string, Promise<any>>();

export function applyEchoArtistPortrait(
    ids: Iterable<string>,
    portrait: { kawarpThumbnail: null | string; portraitThumbnail: null | string },
): void {
    const keySet = new Set<string>();
    for (const rawId of ids) {
        if (!rawId) continue;
        keySet.add(rawId);
        if (rawId.startsWith('artist_')) {
            keySet.add(rawId.replace(/^artist_/, ''));
        }
    }

    for (const key of keySet) {
        settledPortraitIds.add(key);
        const cachedPage = artistPageDataCache.get(key);
        if (cachedPage?.artist) {
            cachedPage.artist.portraitThumbnail = portrait.portraitThumbnail;
            cachedPage.artist.kawarpThumbnail = portrait.kawarpThumbnail;
        }
        if (portrait.portraitThumbnail) {
            registerEchoArtistCover(key, portrait.portraitThumbnail);
            cacheImageUrl(key, portrait.portraitThumbnail);
            const cachedArtist = cachedArtists.get(key);
            if (cachedArtist) {
                cachedArtist.imageId = portrait.portraitThumbnail;
                cachedArtist.imageUrl = portrait.portraitThumbnail;
            }
        }
    }
}

export async function fetchEchoArtistItems(
    browseId?: string,
    params?: string,
    continuation?: string,
): Promise<{ continuation?: null | string; items: any[]; title: string }> {
    const cacheKey = !continuation && browseId ? `${browseId}:${params || ''}` : '';
    if (cacheKey) {
        const cached = artistItemsCache.get(cacheKey);
        if (cached) return cached;
        const inflight = inflightArtistItemsRequests.get(cacheKey);
        if (inflight) return inflight;
    }

    const request = axios
        .get(`${ECHO_API_BASE}/artist/items`, {
            params: { browseId, continuation, params },
        })
        .then((res) => {
            if (cacheKey && Array.isArray(res.data?.items) && res.data.items.length > 0) {
                artistItemsCache.set(cacheKey, res.data);
            }
            return res.data;
        })
        .finally(() => {
            if (cacheKey) {
                inflightArtistItemsRequests.delete(cacheKey);
            }
        });

    if (cacheKey) {
        inflightArtistItemsRequests.set(cacheKey, request);
    }

    return request;
}

export async function fetchEchoArtistPage(artistId: string): Promise<EchoArtistPageData | null> {
    if (!artistId) return null;
    const cleanId = artistId.startsWith('artist_') ? artistId.replace(/^artist_/, '') : artistId;
    const cachedPage = artistPageDataCache.get(artistId) || artistPageDataCache.get(cleanId);
    if (cachedPage) {
        preloadPortraitUrl(cachedPage.artist?.portraitThumbnail);
        preloadPortraitUrl(cachedPage.artist?.kawarpThumbnail);
        return cachedPage;
    }

    const inflight =
        inflightArtistPageRequests.get(artistId) || inflightArtistPageRequests.get(cleanId);
    if (inflight) {
        return inflight;
    }

    const request = (async (): Promise<EchoArtistPageData | null> => {
        try {
            const res = await axios.get(`${ECHO_API_BASE}/artist/${artistId}`);
            const data: EchoArtistPageData = res.data;
            if (!data || !data.artist) return null;

            const resolvedCover = resolveEchoArtistCover(data.artist);
            void preloadPortraitUrl(data.artist.portraitThumbnail || resolvedCover);
            void preloadPortraitUrl(data.artist.kawarpThumbnail);

            const artist = mapEchoArtistToFeishinAlbumArtist(data.artist);
            artist.biography = data.description || null;
            rememberEchoArtist(artist, artistId !== artist.id ? artistId : undefined);

            const songs: Song[] = [];
            const albums: Album[] = [];

            if (Array.isArray(data.sections)) {
                for (const section of data.sections) {
                    for (const item of section.items || []) {
                        if (item.type === 'artist' || item.id?.startsWith('UC')) {
                            rememberEchoArtist(
                                mapEchoArtistToFeishinAlbumArtist(item as EchoArtistItem),
                            );
                        } else if (item.type === 'song' || (item.id && !('browseId' in item))) {
                            const song = mapEchoSongToFeishinSong(
                                item as EchoSongItem,
                                songs.length,
                            );
                            songs.push(song);
                            cachedSongs.set(song.id, song);
                        } else if (('browseId' in item && item.browseId) || item.type === 'album') {
                            const album = mapEchoAlbumToFeishinAlbum(item as EchoAlbumItem);
                            albums.push(album);
                            cachedAlbums.set(album.id, album);
                        }
                    }
                }
            }

            if (albums.length > 0) {
                artistAlbumsCache.set(artist.id, albums);
                artistAlbumsCache.set(artistId, albums);
            }
            if (songs.length > 0) {
                artistTopSongsCache.set(artist.id, songs);
                artistTopSongsCache.set(artistId, songs);
            }

            artistPageDataCache.set(artistId, data);
            if (cleanId !== artistId) {
                artistPageDataCache.set(cleanId, data);
            }
            if (data.artist.id) {
                artistPageDataCache.set(data.artist.id, data);
            }

            return data;
        } catch (e) {
            console.error('Failed to fetch Echo artist page', e);
            return null;
        }
    })().finally(() => {
        inflightArtistPageRequests.delete(artistId);
        if (cleanId !== artistId) {
            inflightArtistPageRequests.delete(cleanId);
        }
    });

    inflightArtistPageRequests.set(artistId, request);
    if (cleanId !== artistId) {
        inflightArtistPageRequests.set(cleanId, request);
    }

    return request;
}

const WEEKND_CHANNEL_IDS = new Set(['UC0WP5P-ufpRfjbNrmOWwLBQ', 'UClYV6hHlupm_S_ObS1W-DYw']);

export async function fetchEchoArtistPortrait(
    artistName: string,
    channelId?: string,
): Promise<{ kawarpThumbnail: null | string; portraitThumbnail: null | string }> {
    if (!isWeekndArtist(artistName, channelId)) {
        return { kawarpThumbnail: null, portraitThumbnail: null };
    }

    const cacheKey = `${channelId || ''}:${artistName.trim().toLowerCase()}`;
    const cachedPortrait = artistPortraitCache.get(cacheKey);
    if (cachedPortrait) {
        preloadPortraitUrl(cachedPortrait.portraitThumbnail);
        preloadPortraitUrl(cachedPortrait.kawarpThumbnail);
        return cachedPortrait;
    }

    const inflight = inflightArtistPortraitRequests.get(cacheKey);
    if (inflight) {
        return inflight;
    }

    const request = (async () => {
        try {
            const res = await axios.get(`${ECHO_API_BASE}/artist/portrait`, {
                params: { channelId, name: artistName },
            });
            const portrait = {
                kawarpThumbnail: res.data?.kawarpThumbnail ?? null,
                portraitThumbnail: res.data?.portraitThumbnail ?? null,
            };
            artistPortraitCache.set(cacheKey, portrait);
            if (channelId) {
                applyEchoArtistPortrait([channelId], portrait);
            }
            if (portrait.portraitThumbnail) {
                preloadPortraitUrl(portrait.portraitThumbnail);
                preloadPortraitUrl(portrait.kawarpThumbnail);
            }
            return portrait;
        } catch {
            return { kawarpThumbnail: null, portraitThumbnail: null };
        }
    })().finally(() => {
        inflightArtistPortraitRequests.delete(cacheKey);
    });

    inflightArtistPortraitRequests.set(cacheKey, request);
    return request;
}

export async function fetchEchoSongCredits(
    params: { artist?: string; id?: string; title?: string },
    signal?: AbortSignal,
): Promise<EchoSongCredits | null> {
    if (!params.id && !params.title) return null;
    try {
        const res = await axios.get<EchoSongCredits>(`${ECHO_API_BASE}/credits`, {
            params,
            signal,
        });
        return res.data ?? null;
    } catch (err) {
        if (axios.isCancel(err) || signal?.aborted) {
            return null;
        }
        const message = err instanceof Error ? err.message : String(err);
        logger.warn('Failed to fetch song credits', {
            artist: params.artist,
            error: message,
            id: params.id,
            title: params.title,
        });
        // Throw plain Error (without Axios response) so React Query does not cache transient 404/network errors as success
        throw new Error(message);
    }
}

export function isWeekndArtist(artistName?: null | string, channelId?: null | string): boolean {
    const cleanId = channelId?.startsWith('artist_')
        ? channelId.replace(/^artist_/, '')
        : channelId || '';
    if (cleanId && WEEKND_CHANNEL_IDS.has(cleanId)) {
        return true;
    }
    const cleanName = (artistName || '')
        .replace(/\s*-\s*topic$/i, '')
        .replace(/\s+vevo$/i, '')
        .trim()
        .toLowerCase();
    return cleanName === 'the weeknd';
}

export function prefetchEchoArtistPage(artistId: string, artistName?: string): void {
    if (!artistId) return;
    const cleanId = artistId.startsWith('artist_') ? artistId.replace(/^artist_/, '') : artistId;

    const existing = artistPageDataCache.get(artistId) || artistPageDataCache.get(cleanId);
    if (existing?.artist && existing.artist.portraitThumbnail !== undefined) {
        preloadPortraitUrl(existing.artist.portraitThumbnail);
        preloadPortraitUrl(existing.artist.kawarpThumbnail);
        return;
    }

    if (!existing && isWeekndArtist(artistName, cleanId)) {
        void fetchEchoArtistPortrait(artistName || '', cleanId);
    }

    void fetchEchoArtistPage(artistId).then(async (data) => {
        if (!data?.artist) return;

        const topSongsSec = data.sections?.find(
            (s) => s.type === 'top_songs' || (s.title && /songs|tracks|top/i.test(s.title)),
        );
        if (topSongsSec?.moreBrowseId) {
            void fetchEchoArtistItems(
                topSongsSec.moreBrowseId,
                topSongsSec.moreParams || undefined,
            ).catch(() => {});
        }

        if (data.artist.portraitThumbnail !== undefined) {
            preloadPortraitUrl(data.artist.portraitThumbnail);
            preloadPortraitUrl(data.artist.kawarpThumbnail);
            return;
        }

        const resolvedName = data.artist.title || artistName || '';
        const resolvedChannelId = data.artist.id || cleanId;
        if (!isWeekndArtist(resolvedName, resolvedChannelId)) return;

        const portrait = await fetchEchoArtistPortrait(resolvedName, resolvedChannelId);
        applyEchoArtistPortrait([artistId, cleanId, resolvedChannelId], portrait);
    });
}

export function useEchoArtistCover(
    artist?: null | {
        id?: null | string;
        imageUrl?: null | string;
        name?: null | string;
        portraitThumbnail?: null | string;
        thumbnail?: null | string;
        title?: null | string;
    },
): string {
    const artistId = artist?.id || '';
    const cleanId = artistId.startsWith('artist_') ? artistId.replace(/^artist_/, '') : artistId;
    const artistTitle = artist?.title || artist?.name || '';

    const artistImageUrl = artist?.imageUrl;
    const artistPortraitThumbnail = artist?.portraitThumbnail;
    const artistThumbnail = artist?.thumbnail;
    const hasArtist = Boolean(artist);

    const resolveInitial = useCallback((): string => {
        if (!hasArtist) return '';
        if (!artistPortraitThumbnail && cleanId) {
            const persisted = getCachedImageUrl(cleanId);
            if (
                persisted &&
                !persisted.includes('googleusercontent.com') &&
                !persisted.includes('ggpht.com')
            ) {
                registerEchoArtistCover(cleanId, persisted);
                return persisted;
            }
        }
        return resolveEchoArtistCover({
            id: artistId,
            imageUrl: artistImageUrl,
            portraitThumbnail: artistPortraitThumbnail,
            thumbnail: artistThumbnail,
        });
    }, [artistId, artistImageUrl, artistPortraitThumbnail, artistThumbnail, cleanId, hasArtist]);

    const [coverUrl, setCoverUrl] = useState<string>(resolveInitial);

    useEffect(() => {
        setCoverUrl(resolveInitial());
    }, [resolveInitial]);

    useEffect(() => {
        if (!cleanId) return;
        const unsubscribe = subscribeEchoArtistCover(cleanId, (updated) => {
            if (updated) {
                setCoverUrl(updated);
            }
        });
        if (
            cleanId &&
            !artist?.portraitThumbnail &&
            !settledPortraitIds.has(cleanId) &&
            isWeekndArtist(artistTitle, cleanId)
        ) {
            enqueueEchoArtistPortrait(cleanId, artistTitle || 'The Weeknd');
        }
        return unsubscribe;
    }, [cleanId, artistTitle, artist?.portraitThumbnail]);

    return coverUrl;
}

const settledPortraitIds = new Set<string>();
const portraitTaskQueue: Array<{ artistName: string; channelId: string }> = [];
const queuedPortraitIds = new Set<string>();
let activePortraitTasks = 0;
const MAX_PORTRAIT_CONCURRENCY = 2;

function drainPortraitQueue(): void {
    while (activePortraitTasks < MAX_PORTRAIT_CONCURRENCY && portraitTaskQueue.length > 0) {
        const next = portraitTaskQueue.shift()!;
        if (settledPortraitIds.has(next.channelId)) {
            queuedPortraitIds.delete(next.channelId);
            continue;
        }
        activePortraitTasks += 1;
        void fetchEchoArtistPortrait(next.artistName, next.channelId).finally(() => {
            queuedPortraitIds.delete(next.channelId);
            activePortraitTasks -= 1;
            drainPortraitQueue();
        });
    }
}

function enqueueEchoArtistPortrait(channelId: string, artistName: string): void {
    if (
        !channelId ||
        !artistName ||
        settledPortraitIds.has(channelId) ||
        queuedPortraitIds.has(channelId)
    ) {
        return;
    }
    queuedPortraitIds.add(channelId);
    portraitTaskQueue.push({ artistName, channelId });
    drainPortraitQueue();
}

function rememberEchoArtist(artist: AlbumArtist, aliasId?: string): void {
    if (!artist?.id) return;
    cachedArtists.set(artist.id, artist);
    if (aliasId && aliasId !== artist.id) {
        cachedArtists.set(aliasId, artist);
    }
    if (artist.imageUrl) {
        registerEchoArtistCover(artist.id, artist.imageUrl);
        cacheImageUrl(artist.id, artist.imageUrl);
        if (aliasId && aliasId !== artist.id) {
            registerEchoArtistCover(aliasId, artist.imageUrl);
            cacheImageUrl(aliasId, artist.imageUrl);
        }
    }
}

const STORAGE_KEY_IMAGE_CACHE = 'echo_image_cache_v2';
const memoryImageCache = new Map<string, string>();
let parsedImageCache: null | Record<string, string> = null;
let imageCacheFlushTimer: null | ReturnType<typeof setTimeout> = null;
const prefetchedStreamIds = new Set<string>();

if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushImageCache);
}

export interface EchoAlbumMeta {
    copyright: null | string;
    genre: null | string;
    releaseDate: null | string;
}

const albumMetaCache = new Map<string, EchoAlbumMeta | null>();

export interface EchoStreamInfo {
    duration?: null | number;
    id: string;
    streamUrl: string;
    thumbnail?: null | string;
    title: string;
    videoFormats?: EchoVideoFormat[];
}

export interface EchoVideoFormat {
    bitrate: number;
    codec: string;
    container: 'mp4' | 'other' | 'webm';
    contentLength?: string;
    fps?: number;
    hasDirectUrl: boolean;
    height: number;
    isMuxed?: boolean;
    itag: number;
    mimeType: string;
    qualityLabel: string;
    url: string;
    width: number;
}

export async function fetchEchoAlbumMeta(
    albumTitle?: null | string,
    artistName?: null | string,
    year?: null | number,
): Promise<EchoAlbumMeta | null> {
    const cleanTitle = albumTitle?.trim() || '';
    const cleanArtist = artistName?.trim() || '';
    if (!cleanTitle || cleanTitle === 'Album') return null;

    const cacheKey = `${cleanArtist.toLowerCase()}::${cleanTitle.toLowerCase()}::${year || ''}`;
    if (albumMetaCache.has(cacheKey)) {
        return albumMetaCache.get(cacheKey) ?? null;
    }

    try {
        const term =
            cleanArtist && cleanArtist !== 'Various Artists'
                ? `${cleanArtist} ${cleanTitle}`
                : cleanTitle;
        const res = await axios.get('https://itunes.apple.com/search', {
            params: { entity: 'album', limit: 6, term },
            timeout: 4500,
        });
        const results = Array.isArray(res.data?.results) ? res.data.results : [];
        const normTitle = normalizeAlbumMetaText(cleanTitle);
        const normArtist = normalizeAlbumMetaText(cleanArtist);

        let bestMatch: any = null;
        let bestScore = -1;
        for (const item of results) {
            const itemTitle = normalizeAlbumMetaText(String(item.collectionName || ''));
            const itemArtist = normalizeAlbumMetaText(String(item.artistName || ''));
            if (!itemTitle) continue;

            const titleMatches =
                itemTitle === normTitle ||
                (normTitle.length >= 3 &&
                    (itemTitle.includes(normTitle) || normTitle.includes(itemTitle)));
            if (!titleMatches) continue;

            if (
                normArtist &&
                cleanArtist !== 'Various Artists' &&
                !itemArtist.includes(normArtist) &&
                !normArtist.includes(itemArtist)
            ) {
                continue;
            }

            let score = itemTitle === normTitle ? 50 : 25;
            if (normArtist && itemArtist === normArtist) score += 30;
            const itemYear = item.releaseDate ? new Date(item.releaseDate).getUTCFullYear() : 0;
            if (year && itemYear) {
                if (itemYear === year) score += 20;
                else if (Math.abs(itemYear - year) <= 1) score += 8;
            }
            if (score > bestScore) {
                bestScore = score;
                bestMatch = item;
            }
        }

        const meta: EchoAlbumMeta | null = bestMatch
            ? {
                  copyright:
                      typeof bestMatch.copyright === 'string' ? bestMatch.copyright.trim() : null,
                  genre:
                      typeof bestMatch.primaryGenreName === 'string'
                          ? bestMatch.primaryGenreName.trim()
                          : null,
                  releaseDate:
                      typeof bestMatch.releaseDate === 'string'
                          ? bestMatch.releaseDate.trim()
                          : null,
              }
            : null;

        if (albumMetaCache.size > 400) {
            albumMetaCache.clear();
        }
        albumMetaCache.set(cacheKey, meta);
        return meta;
    } catch {
        return null;
    }
}

const echoVideoInfoCache = new Map<string, { expiresAt: number; info: EchoStreamInfo }>();
const echoVideoInfoInflight = new Map<string, Promise<EchoStreamInfo | null>>();

export async function fetchEchoStreamInfo(
    songId: string,
    options: { signal?: AbortSignal; video?: boolean } = {},
): Promise<EchoStreamInfo | null> {
    if (!songId) return null;
    const isVideo = Boolean(options.video);
    const cacheKey = `${songId}:${isVideo ? 'video' : 'audio'}`;
    const cached = echoVideoInfoCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
        return cached.info;
    }

    const existing = echoVideoInfoInflight.get(cacheKey);
    if (existing) {
        return existing;
    }

    const request = (async (): Promise<EchoStreamInfo | null> => {
        try {
            const res = await axios.get<EchoStreamInfo>(
                `${ECHO_API_BASE}/stream/info/${encodeURIComponent(songId)}`,
                {
                    params: isVideo ? { video: '1' } : undefined,
                    signal: options.signal,
                },
            );
            const info = res.data;
            if (info?.id) {
                if (echoVideoInfoCache.size > 150) {
                    echoVideoInfoCache.clear();
                }
                echoVideoInfoCache.set(cacheKey, {
                    expiresAt: Date.now() + 1000 * 60 * 15,
                    info,
                });
                return info;
            }
            return null;
        } catch (err) {
            if (axios.isCancel(err) || options.signal?.aborted) {
                return null;
            }
            const message = err instanceof Error ? err.message : String(err);
            logger.warn('Failed to fetch stream info for video playback', {
                error: message,
                songId,
            });
            throw new Error(message);
        }
    })().finally(() => {
        echoVideoInfoInflight.delete(cacheKey);
    });

    echoVideoInfoInflight.set(cacheKey, request);
    return request;
}

export function getCachedEchoAlbumDetail(albumId?: string): AlbumDetailResponse | undefined {
    if (!albumId) return undefined;
    return getFreshCacheEntry(albumDetailCache, albumId);
}

export function getEchoStreamUrl(songId: string): string {
    return `${ECHO_API_BASE}/stream/${songId}`;
}

export function getEchoVideoStreamUrl(songId: string, itag?: number): string {
    return itag
        ? `${ECHO_API_BASE}/stream/${encodeURIComponent(songId)}?itag=${itag}`
        : getEchoStreamUrl(songId);
}

export function prefetchEchoAlbumPage(albumId?: string, coverUrl?: null | string): void {
    if (coverUrl) {
        preloadEchoImageUrl(coverUrl);
    }
    if (!albumId) return;
    void fetchEchoAlbumDetailData(albumId).catch(() => {});
}

export function prefetchEchoPlaylistPage(playlistId?: string, coverUrl?: null | string): void {
    if (coverUrl) {
        preloadEchoImageUrl(coverUrl);
    }
    if (!playlistId || playlistId.startsWith('pl_')) return;
    void fetchEchoPlaylistRaw(playlistId).catch(() => {});
}

export function prefetchEchoStreamInfo(songId: string): void {
    if (!songId || prefetchedStreamIds.has(songId)) return;
    if (prefetchedStreamIds.size > 200) {
        prefetchedStreamIds.clear();
    }
    prefetchedStreamIds.add(songId);
    void axios.get(`${ECHO_API_BASE}/stream/info/${songId}`).catch(() => {
        prefetchedStreamIds.delete(songId);
    });
}

export function prefetchEchoVideoInfo(songId: string): void {
    if (!songId) return;
    void fetchEchoStreamInfo(songId, { video: true }).catch(() => {});
}

export function prefetchNextTrackAssets(
    song?: null | { _serverId?: string; id?: string; imageUrl?: null | string },
): void {
    if (!song) return;
    if (song.imageUrl) {
        preloadEchoImageUrl(song.imageUrl);
    }
    if (song._serverId === SERVER_ID_ECHO && song.id) {
        prefetchEchoStreamInfo(song.id);
    }
}

export function preloadEchoImageUrl(url?: null | string): void {
    if (!url) return;
    void preloadPortraitUrl(upgradeThumbnailUrl(url) || url);
}

function cacheImageUrl(id: string, url: null | string | undefined): void {
    if (!id || !url) return;
    if (memoryImageCache.get(id) === url) return;
    memoryImageCache.set(id, url);
    const parsed = loadImageCache();
    parsed[id] = url;
    const keys = Object.keys(parsed);
    if (keys.length > 1000) {
        delete parsed[keys[0]];
    }
    if (imageCacheFlushTimer === null) {
        imageCacheFlushTimer = setTimeout(flushImageCache, 1000);
    }
}

async function fetchEchoAlbumDetailData(id: string): Promise<AlbumDetailResponse> {
    const cached = getFreshCacheEntry(albumDetailCache, id);
    if (cached) {
        if (cached.imageUrl) {
            preloadEchoImageUrl(cached.imageUrl);
        }
        return cached;
    }

    const inflight = inflightAlbumDetailRequests.get(id);
    if (inflight) {
        return inflight;
    }

    const request = (async (): Promise<AlbumDetailResponse> => {
        const res = await axios.get(`${ECHO_API_BASE}/album/${id}`);
        const data = res.data;
        const albumItem: EchoAlbumItem = data.album || {
            browseId: id,
            id,
            playlistId: id,
            title: 'Album',
        };
        const album = mapEchoAlbumToFeishinAlbum(albumItem);
        const songs: Song[] = (data.songs || []).map((s: EchoSongItem, idx: number) => {
            const song = mapEchoSongToFeishinSong(s, idx);
            song.album = album.name;
            song.albumId = album.id;
            if (album.imageUrl) {
                song.imageUrl = album.imageUrl;
                song.imageId = album.imageUrl;
            }
            cachedSongs.set(song.id, song);
            return song;
        });

        const otherVersions: Album[] = (data.otherVersions || []).map((a: EchoAlbumItem) => {
            const mapped = mapEchoAlbumToFeishinAlbum(a);
            cachedAlbums.set(mapped.id, mapped);
            return mapped;
        });

        const releasesForYou: Album[] = (data.releasesForYou || []).map((a: EchoAlbumItem) => {
            const mapped = mapEchoAlbumToFeishinAlbum(a);
            cachedAlbums.set(mapped.id, mapped);
            return mapped;
        });

        const totalDuration = songs.reduce((acc, s) => acc + (s.duration || 0), 0);
        if (totalDuration > 0) {
            album.duration = totalDuration;
        }

        const yearText = album.releaseYear ? `, released in ${album.releaseYear}` : '';
        const fallbackDescription =
            album.name && album.albumArtistName
                ? `${album.name} is an album by ${album.albumArtistName}${yearText}. This collection features ${songs.length} tracks showcasing their musical artistry.`
                : null;
        album.comment = data.description || album.comment || fallbackDescription;

        album.songs = songs;
        album.songCount = songs.length;
        if (songs.some((s) => s.explicitStatus === ExplicitStatus.EXPLICIT)) {
            album.explicitStatus = ExplicitStatus.EXPLICIT;
        }
        album.otherVersions = otherVersions;
        album.releasesForYou = releasesForYou;
        if (songs.length > 0) {
            cachedAlbums.set(album.id, album);
            if (id !== album.id) {
                cachedAlbums.set(id, album);
            }
        }

        if (album.imageUrl) {
            cacheImageUrl(album.id, album.imageUrl);
            if (id !== album.id) {
                cacheImageUrl(id, album.imageUrl);
            }
            preloadEchoImageUrl(album.imageUrl);
        }
        for (const s of songs) {
            if (s.imageUrl) {
                cacheImageUrl(s.id, s.imageUrl);
            }
        }

        const detail: AlbumDetailResponse = {
            ...album,
            otherVersions,
            releasesForYou,
            songs,
        };
        setBoundedCacheEntry(albumDetailCache, id, detail);
        if (album.id && album.id !== id) {
            setBoundedCacheEntry(albumDetailCache, album.id, detail);
        }
        return detail;
    })().finally(() => {
        inflightAlbumDetailRequests.delete(id);
    });

    inflightAlbumDetailRequests.set(id, request);
    return request;
}

async function fetchEchoPlaylistRaw(id: string): Promise<any> {
    const cached = getFreshCacheEntry(playlistRawCache, id);
    if (cached) {
        return cached;
    }

    const inflight = inflightPlaylistRawRequests.get(id);
    if (inflight) {
        return inflight;
    }

    const request = axios
        .get(`${ECHO_API_BASE}/playlist/${id}`)
        .then((res) => {
            if (res.data) {
                setBoundedCacheEntry(playlistRawCache, id, res.data);
                const thumb = res.data.playlist?.thumbnail;
                if (thumb) {
                    preloadEchoImageUrl(thumb);
                }
            }
            return res.data;
        })
        .finally(() => {
            inflightPlaylistRawRequests.delete(id);
        });

    inflightPlaylistRawRequests.set(id, request);
    return request;
}

function flushImageCache(): void {
    if (imageCacheFlushTimer !== null) {
        clearTimeout(imageCacheFlushTimer);
        imageCacheFlushTimer = null;
    }
    if (!parsedImageCache) return;
    try {
        localStorage.setItem(STORAGE_KEY_IMAGE_CACHE, JSON.stringify(parsedImageCache));
    } catch {
        // ignore storage quota errors
    }
}

function getCachedImageUrl(id: string): null | string {
    if (!id) return null;
    if (memoryImageCache.has(id)) {
        return memoryImageCache.get(id)!;
    }
    const parsed = loadImageCache();
    const cached = parsed[id];
    if (cached) {
        memoryImageCache.set(id, cached);
        return cached;
    }
    return null;
}

function getFreshCacheEntry<T>(map: Map<string, CachedEchoEntry<T>>, key: string): T | undefined {
    const entry = map.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.fetchedAt > DETAIL_CACHE_TTL_MS) {
        map.delete(key);
        return undefined;
    }
    return entry.data;
}

function loadImageCache(): Record<string, string> {
    if (parsedImageCache) {
        return parsedImageCache;
    }
    let next: Record<string, string> = {};
    try {
        const raw = localStorage.getItem(STORAGE_KEY_IMAGE_CACHE);
        const parsed = raw ? JSON.parse(raw) : {};
        next = parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
    } catch {
        next = {};
    }
    parsedImageCache = next;
    return next;
}

function normalizeAlbumMetaText(value: string): string {
    return value
        .toLowerCase()
        .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
        .replace(/[^\p{L}\p{N}\s]/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

function setBoundedCacheEntry<T>(map: Map<string, CachedEchoEntry<T>>, key: string, data: T): void {
    if (map.size >= DETAIL_CACHE_MAX_ENTRIES) {
        const oldestKey = map.keys().next().value;
        if (oldestKey !== undefined) {
            map.delete(oldestKey);
        }
    }
    map.set(key, { data, fetchedAt: Date.now() });
}

const defaultGenres: Genre[] = [
    mapEchoGenreToFeishinGenre('Pop', 'pop'),
    mapEchoGenreToFeishinGenre('Hip-Hop', 'hip-hop'),
    mapEchoGenreToFeishinGenre('Rock', 'rock'),
    mapEchoGenreToFeishinGenre('Electronic', 'electronic'),
    mapEchoGenreToFeishinGenre('R&B', 'r-and-b'),
    mapEchoGenreToFeishinGenre('Indie & Alternative', 'indie'),
    mapEchoGenreToFeishinGenre('Latin', 'latin'),
    mapEchoGenreToFeishinGenre('Jazz', 'jazz'),
    mapEchoGenreToFeishinGenre('Classical', 'classical'),
    mapEchoGenreToFeishinGenre('Chill & Relax', 'chill'),
    mapEchoGenreToFeishinGenre('Workout', 'workout'),
    mapEchoGenreToFeishinGenre('Focus', 'focus'),
];

export const EchoController: InternalControllerEndpoint = {
    addToPlaylist: async ({ body, query }) => {
        const playlistId = query.id;
        const songIds = Array.isArray(body?.songId) ? body.songId : [body?.songId].filter(Boolean);
        if (!playlistId || songIds.length === 0) return null;

        const currentSongs = getStoredPlaylistSongs(playlistId);
        const newSongs: Song[] = [];

        for (const sid of songIds) {
            let song = cachedSongs.get(sid);
            if (!song) {
                song = mapEchoSongToFeishinSong({
                    artists: [{ id: null, name: 'Unknown Artist' }],
                    explicit: false,
                    id: sid,
                    thumbnail: `https://i.ytimg.com/vi/${sid}/hqdefault.jpg`,
                    title: 'Song',
                });
            }
            if (song) {
                newSongs.push(song);
            }
        }

        const updatedSongs = [...currentSongs, ...newSongs];
        saveStoredPlaylistSongs(playlistId, updatedSongs);

        const pl = cachedPlaylists.get(playlistId);
        if (pl) {
            pl.songCount = updatedSongs.length;
            if (updatedSongs.length > 0 && updatedSongs[0].imageUrl) {
                pl.imageUrl = updatedSongs[0].imageUrl;
                pl.imageId = updatedSongs[0].imageId;
            }
        }
        const storedPls = getStoredPlaylists();
        const storedPl = storedPls.find((p) => p.id === playlistId);
        if (storedPl) {
            storedPl.songCount = updatedSongs.length;
            if (updatedSongs.length > 0 && updatedSongs[0].imageUrl) {
                storedPl.imageUrl = updatedSongs[0].imageUrl;
                storedPl.imageId = updatedSongs[0].imageId;
            }
            saveStoredPlaylists(storedPls);
        }

        return null;
    },

    authenticate: async () => {
        return {
            credential: 'local',
            isAdmin: true,
            userId: 'echo-user',
            username: 'echo',
        };
    },

    createFavorite: async ({ query }) => {
        const ids = Array.isArray(query.id) ? query.id : [query.id];
        const storedFavorites = getStoredFavorites();
        for (const id of ids) {
            if (!id) continue;
            const song = cachedSongs.get(id);
            if (song) {
                song.userFavorite = true;
            }
            if (!storedFavorites.some((f) => f.id === id)) {
                const favSong =
                    song ||
                    mapEchoSongToFeishinSong({
                        artists: [{ id: null, name: 'Unknown Artist' }],
                        explicit: false,
                        id,
                        thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
                        title: 'Song',
                    });
                storedFavorites.unshift({ ...favSong, userFavorite: true });
            }
        }
        saveStoredFavorites(storedFavorites);
        return null;
    },

    createInternetRadioStation: async () => {
        throw new Error('Not implemented');
    },

    createPlaylist: async ({ body }) => {
        const id = `pl_${Date.now()}`;
        const playlist: Playlist = {
            _itemType: LibraryItem.PLAYLIST,
            _serverId: SERVER_ID_ECHO,
            _serverType: ServerType.SUBSONIC,
            blurHash: null,
            description: body.comment?.trim() || null,
            dominantColor: null,
            duration: null,
            evaluatedAt: null,
            genres: [],
            id,
            imageId: null,
            imageUrl: null,
            name: body.name,
            owner: 'echo',
            ownerId: 'echo-user',
            public: true,
            size: null,
            songCount: 0,
            thumbHash: null,
        };
        cachedPlaylists.set(id, playlist);
        const stored = getStoredPlaylists();
        stored.unshift(playlist);
        saveStoredPlaylists(stored);
        return playlist;
    },

    deleteArtistImage: async () => true,

    deleteFavorite: async ({ query }) => {
        const ids = Array.isArray(query.id) ? query.id : [query.id];
        let storedFavorites = getStoredFavorites();
        for (const id of ids) {
            if (id && cachedSongs.has(id)) {
                cachedSongs.get(id)!.userFavorite = false;
            }
            storedFavorites = storedFavorites.filter((f) => f.id !== id);
        }
        saveStoredFavorites(storedFavorites);
        return null;
    },

    deleteInternetRadioStation: async () => {
        throw new Error('Not implemented');
    },

    deleteInternetRadioStationImage: async () => true,

    deletePlaylist: async ({ query }) => {
        cachedPlaylists.delete(query.id);
        const stored = getStoredPlaylists().filter((p) => p.id !== query.id);
        saveStoredPlaylists(stored);
        try {
            localStorage.removeItem(`${STORAGE_PREFIX_PLAYLIST_SONGS}${query.id}`);
        } catch {
            // ignore
        }
        return null;
    },

    deletePlaylistImage: async () => true,

    getAlbumArtistDetail: async ({ query }): Promise<AlbumArtistDetailResponse> => {
        const id = query.id;
        try {
            const pageData = await fetchEchoArtistPage(id);
            if (pageData && pageData.artist) {
                const artist = mapEchoArtistToFeishinAlbumArtist(pageData.artist);
                artist.biography = pageData.description || null;
                return artist;
            }

            const res = await axios.get(`${ECHO_API_BASE}/artist/${id}`);
            const data = res.data;
            const artistItem: EchoArtistItem = data.artist || { id, title: 'Artist' };
            const artist = mapEchoArtistToFeishinAlbumArtist(artistItem);
            artist.biography = data.description || null;
            rememberEchoArtist(artist, artist.id !== id ? id : undefined);
            return artist;
        } catch {
            const fallback = cachedArtists.get(id) || {
                _itemType: LibraryItem.ALBUM_ARTIST,
                _serverId: SERVER_ID_ECHO,
                _serverType: ServerType.SUBSONIC,
                albumCount: null,
                biography: null,
                blurHash: null,
                dominantColor: null,
                duration: null,
                genres: [],
                id,
                imageId: null,
                imageUrl: null,
                lastPlayedAt: null,
                mbz: null,
                missing: false,
                name: 'Artist',
                playCount: null,
                ratedAt: null,
                similarArtists: null,
                songCount: null,
                starredAt: null,
                thumbHash: null,
                userFavorite: false,
                userRating: null,
            };
            return fallback;
        }
    },

    getAlbumArtistInfo: async ({ query }) => {
        try {
            let pageData = artistPageDataCache.get(query.id) || null;
            if (!pageData) {
                pageData = await fetchEchoArtistPage(query.id);
            }
            if (!pageData) {
                const res = await axios.get(`${ECHO_API_BASE}/artist/${query.id}`);
                pageData = res.data;
            }

            const similarSection = pageData?.sections?.find(
                (s: any) =>
                    s.type === 'similar' ||
                    s.title?.toLowerCase()?.includes('similar') ||
                    s.title?.toLowerCase()?.includes('fan') ||
                    s.title?.toLowerCase()?.includes('like'),
            );

            const similarArtists =
                similarSection?.items?.map((item: any) => {
                    const coverUrl = resolveEchoArtistCover(item) || null;
                    cacheImageUrl(item.id, coverUrl);
                    return {
                        id: item.id,
                        imageId: coverUrl || item.id,
                        imageUrl: coverUrl,
                        name: item.title || item.name || '',
                        userFavorite: false,
                        userRating: null,
                    };
                }) || [];

            return {
                biography: pageData?.description || null,
                musicBrainzId: null,
                similarArtists,
            };
        } catch {
            return null;
        }
    },

    getAlbumArtistList: async ({ query }) => {
        let artists: AlbumArtist[] = Array.from(cachedArtists.values());

        if (artists.length === 0 || query.searchTerm) {
            try {
                const searchQ = query.searchTerm || 'top artists';
                const res = await axios.get(`${ECHO_API_BASE}/search`, {
                    params: { filter: 'artists', q: searchQ },
                });
                const items: EchoArtistItem[] = res.data?.items || [];
                const fetched = items.map(mapEchoArtistToFeishinAlbumArtist);
                for (const a of fetched) {
                    rememberEchoArtist(a);
                }
                artists = fetched;
            } catch {
                // fallback
            }
        }

        const start = query.startIndex || 0;
        const limit = query.limit || 50;
        const paged = artists.slice(start, start + limit);

        return {
            items: paged,
            startIndex: start,
            totalRecordCount: artists.length,
        };
    },

    getAlbumArtistListCount: async () => {
        return cachedArtists.size || 50;
    },

    getAlbumDetail: async ({ query }): Promise<AlbumDetailResponse> => {
        const id = query.id;
        try {
            return await fetchEchoAlbumDetailData(id);
        } catch {
            const fallback = cachedAlbums.get(id) || {
                _itemType: LibraryItem.ALBUM,
                _serverId: SERVER_ID_ECHO,
                _serverType: ServerType.SUBSONIC,
                albumArtistName: 'Various Artists',
                albumArtists: [],
                artists: [],
                blurHash: null,
                comment: null,
                createdAt: new Date().toISOString(),
                discs: null,
                dominantColor: null,
                duration: null,
                explicitStatus: null,
                gain: null,
                genres: [],
                id,
                imageId: null,
                imageUrl: null,
                isCompilation: false,
                lastPlayedAt: null,
                mbzId: null,
                mbzReleaseGroupId: null,
                missing: false,
                name: 'Album',
                originalDate: null,
                originalYear: null,
                participants: null,
                peak: null,
                playCount: null,
                ratedAt: null,
                recordLabels: [],
                releaseDate: null,
                releaseType: null,
                releaseTypes: [],
                releaseYear: null,
                size: null,
                songCount: 0,
                songs: [],
                sortName: 'Album',
                starredAt: null,
                tags: null,
                thumbHash: null,
                trackYearRange: null,
                updatedAt: new Date().toISOString(),
                userFavorite: false,
                userRating: null,
                version: null,
            };
            return fallback;
        }
    },

    getAlbumInfo: async ({ query }): Promise<AlbumInfo> => {
        try {
            const detail = await fetchEchoAlbumDetailData(query.id);
            return {
                imageUrl: detail.imageUrl || null,
                notes: detail.comment || null,
            };
        } catch {
            return { imageUrl: null, notes: null };
        }
    },

    getAlbumList: async ({ query }): Promise<AlbumListResponse> => {
        let albums: Album[] = [];

        const artistId =
            (query.artistIds && query.artistIds[0]) ||
            ((query as any).albumArtistIds && (query as any).albumArtistIds[0]);

        if (artistId) {
            // Check cache first
            if (artistAlbumsCache.has(artistId)) {
                albums = artistAlbumsCache.get(artistId) || [];
            } else {
                try {
                    const res = await axios.get(`${ECHO_API_BASE}/artist/${artistId}`);
                    const data = res.data;
                    const artistAlbums: Album[] = [];
                    const artistSongs: Song[] = [];

                    if (Array.isArray(data.sections)) {
                        for (const section of data.sections) {
                            for (const item of section.items || []) {
                                if (item.browseId?.startsWith('MPREb_') || item.type === 'album') {
                                    const album = mapEchoAlbumToFeishinAlbum(item as EchoAlbumItem);
                                    artistAlbums.push(album);
                                    cachedAlbums.set(album.id, album);
                                } else if (item.type === 'song' || (item.id && !item.browseId)) {
                                    const song = mapEchoSongToFeishinSong(
                                        item as EchoSongItem,
                                        artistSongs.length,
                                    );
                                    artistSongs.push(song);
                                    cachedSongs.set(song.id, song);
                                }
                            }
                        }
                    }

                    if (artistAlbums.length > 0) {
                        artistAlbumsCache.set(artistId, artistAlbums);
                        albums = artistAlbums;
                    }
                    if (artistSongs.length > 0) {
                        artistTopSongsCache.set(artistId, artistSongs);
                    }
                } catch {
                    // fallback to search
                }

                if (albums.length === 0) {
                    try {
                        const artistName =
                            cachedArtists.get(artistId)?.name || artistId.replace(/^artist_/, '');
                        const searchRes = await axios.get(`${ECHO_API_BASE}/search`, {
                            params: { filter: 'albums', q: artistName },
                        });
                        const items: EchoAlbumItem[] = searchRes.data?.items || [];
                        albums = items.map(mapEchoAlbumToFeishinAlbum);
                        for (const a of albums) {
                            cachedAlbums.set(a.id, a);
                        }
                        artistAlbumsCache.set(artistId, albums);
                    } catch {
                        albums = [];
                    }
                }
            }
        } else if (query.searchTerm) {
            try {
                const res = await axios.get(`${ECHO_API_BASE}/search`, {
                    params: { filter: 'albums', q: query.searchTerm },
                });
                const items: EchoAlbumItem[] = res.data?.items || [];
                albums = items.map(mapEchoAlbumToFeishinAlbum);
                for (const a of albums) {
                    cachedAlbums.set(a.id, a);
                }
            } catch {
                albums = Array.from(cachedAlbums.values());
            }
        } else {
            try {
                // Fetch new releases / explore albums
                const res = await axios.get(`${ECHO_API_BASE}/explore`);
                const items: EchoAlbumItem[] = res.data?.newReleaseAlbums || [];
                albums = items.map(mapEchoAlbumToFeishinAlbum);

                if (albums.length === 0) {
                    const homeRes = await axios.get(`${ECHO_API_BASE}/home`);
                    for (const sec of homeRes.data?.sections || []) {
                        for (const it of sec.items || []) {
                            if (it.browseId?.startsWith('MPREb_') || it.type === 'album') {
                                albums.push(mapEchoAlbumToFeishinAlbum(it as EchoAlbumItem));
                            }
                        }
                    }
                }

                for (const a of albums) {
                    cachedAlbums.set(a.id, a);
                }
            } catch {
                albums = Array.from(cachedAlbums.values());
            }
        }

        const start = query.startIndex || 0;
        const limit = query.limit || 50;
        const paged = albums.slice(start, start + limit);

        return {
            items: paged,
            startIndex: start,
            totalRecordCount: albums.length || 50,
        };
    },

    getAlbumListCount: async () => {
        return cachedAlbums.size || 50;
    },

    getAlbumRadio: async ({ query }) => {
        try {
            const res = await axios.get(`${ECHO_API_BASE}/next`, {
                params: { playlistId: query.albumId },
            });
            return (res.data?.items || []).map((s: EchoSongItem, idx: number) =>
                mapEchoSongToFeishinSong(s, idx),
            );
        } catch {
            return [];
        }
    },

    getArtistList: async ({ query }) => {
        let artists: AlbumArtist[] = Array.from(cachedArtists.values());

        if (artists.length === 0 || query.searchTerm) {
            try {
                const searchQ = query.searchTerm || 'popular artists';
                const res = await axios.get(`${ECHO_API_BASE}/search`, {
                    params: { filter: 'artists', q: searchQ },
                });
                const items: EchoArtistItem[] = res.data?.items || [];
                artists = items.map(mapEchoArtistToFeishinAlbumArtist);
                for (const a of artists) {
                    rememberEchoArtist(a);
                }
            } catch {
                // fallback
            }
        }

        const start = query.startIndex || 0;
        const limit = query.limit || 50;
        const paged = artists.slice(start, start + limit);

        return {
            items: paged,
            startIndex: start,
            totalRecordCount: artists.length,
        };
    },

    getArtistListCount: async () => {
        return cachedArtists.size || 50;
    },

    getArtistRadio: async ({ query }) => {
        try {
            const res = await axios.get(`${ECHO_API_BASE}/next`, {
                params: { playlistId: query.artistId },
            });
            return (res.data?.items || []).map((s: EchoSongItem, idx: number) =>
                mapEchoSongToFeishinSong(s, idx),
            );
        } catch {
            return [];
        }
    },

    getDownloadUrl: ({ query }) => {
        const song = cachedSongs.get(query.id);
        const artist = song?.artists?.[0]?.name || song?.artistName;
        const baseName = artist && song?.name ? `${artist} - ${song.name}` : song?.name;
        const params = new URLSearchParams({ download: '1' });
        if (baseName) {
            params.set('filename', baseName);
        }
        return `${ECHO_API_BASE}/stream/${encodeURIComponent(query.id)}?${params.toString()}`;
    },

    getFavoriteSongs: async () => {
        const favorites = getStoredFavorites();
        for (const f of favorites) {
            cachedSongs.set(f.id, f);
        }
        return {
            items: favorites,
            startIndex: 0,
            totalRecordCount: favorites.length,
        };
    },

    getFolder: async () => {
        return {
            _itemType: LibraryItem.FOLDER,
            _serverId: SERVER_ID_ECHO,
            _serverType: ServerType.SUBSONIC,
            folders: [],
            id: '1',
            name: 'Echo Music Library',
            songs: Array.from(cachedSongs.values()),
        };
    },

    getGenreList: async () => {
        try {
            const res = await axios.get(`${ECHO_API_BASE}/explore`);
            const moodCategories = res.data?.moodAndGenres || [];
            const genres: Genre[] = [];

            for (const cat of moodCategories) {
                for (const item of cat.items || []) {
                    genres.push(mapEchoGenreToFeishinGenre(item.title, item.params || item.title));
                }
            }

            if (genres.length > 0) {
                return { items: genres, startIndex: 0, totalRecordCount: genres.length };
            }
        } catch {
            // fallback
        }

        return {
            items: defaultGenres,
            startIndex: 0,
            totalRecordCount: defaultGenres.length,
        };
    },

    getImageRequest: ({ query }): ImageRequest | null => {
        if (!query.id) return null;
        const raw = query.id;
        let url = raw;
        let isArtistImage =
            raw.startsWith('UC') ||
            raw.startsWith('artist_') ||
            cachedArtists.has(raw) ||
            Boolean(getEchoArtistCoverOverride(raw));

        if (url.startsWith('//')) {
            url = `https:${url}`;
        } else if (!url.startsWith('http')) {
            // Check in-memory and persistent image caches first
            const fromCache = getCachedImageUrl(raw) || getEchoArtistCoverOverride(raw);
            if (fromCache) {
                url = fromCache;
            } else {
                const fromSong = cachedSongs.get(raw)?.imageUrl;
                if (fromSong) {
                    url = fromSong;
                } else {
                    const fromAlbum = cachedAlbums.get(raw)?.imageUrl;
                    if (fromAlbum) {
                        url = fromAlbum;
                    } else {
                        const fromArtist = cachedArtists.get(raw)?.imageUrl;
                        if (fromArtist) {
                            url = fromArtist;
                            isArtistImage = true;
                        } else {
                            const fromPlaylist = cachedPlaylists.get(raw)?.imageUrl;
                            if (fromPlaylist) {
                                url = fromPlaylist;
                            } else if (raw.startsWith('pl_')) {
                                const pl = getStoredPlaylists().find((p) => p.id === raw);
                                if (pl?.imageUrl) {
                                    url = pl.imageUrl;
                                } else {
                                    return null;
                                }
                            } else if (raw.startsWith('album_')) {
                                const sid = raw.replace('album_', '');
                                const songImg =
                                    cachedSongs.get(sid)?.imageUrl || getCachedImageUrl(sid);
                                if (songImg) {
                                    url = songImg;
                                } else if (sid.length === 11) {
                                    url = `https://i.ytimg.com/vi/${sid}/hqdefault.jpg`;
                                } else {
                                    return null;
                                }
                            } else if (raw.length === 11) {
                                url = `https://i.ytimg.com/vi/${raw}/hqdefault.jpg`;
                            } else {
                                return null;
                            }
                        }
                    }
                }
            }
        } else if (url.includes('=w1080-h1080-p-l90-rj') || url.includes('=s800-c-k-no')) {
            isArtistImage = true;
        }

        url = upgradeThumbnailUrl(url, isArtistImage ? 'artist' : 'square');
        cacheImageUrl(query.id, url);

        return {
            cacheKey: url,
            url,
        };
    },

    getImageUrl: ({ query }) => {
        if (!query.id) return null;
        const raw = query.id;
        const isArtistUrl = (candidate: string) =>
            raw.startsWith('UC') ||
            raw.startsWith('artist_') ||
            cachedArtists.has(raw) ||
            Boolean(getEchoArtistCoverOverride(raw)) ||
            candidate.includes('=w1080-h1080-p-l90-rj') ||
            candidate.includes('=s800-c-k-no');

        if (raw.startsWith('//')) {
            const full = `https:${raw}`;
            return upgradeThumbnailUrl(full, isArtistUrl(full) ? 'artist' : 'square');
        }
        if (raw.startsWith('http')) {
            return upgradeThumbnailUrl(raw, isArtistUrl(raw) ? 'artist' : 'square');
        }

        // Check in-memory and persistent image caches
        const fromCache = getCachedImageUrl(raw) || getEchoArtistCoverOverride(raw);
        if (fromCache) {
            return upgradeThumbnailUrl(fromCache, isArtistUrl(fromCache) ? 'artist' : 'square');
        }

        const fromSong = cachedSongs.get(raw)?.imageUrl;
        if (fromSong) return upgradeThumbnailUrl(fromSong);
        const fromAlbum = cachedAlbums.get(raw)?.imageUrl;
        if (fromAlbum) return upgradeThumbnailUrl(fromAlbum);
        const fromArtist = cachedArtists.get(raw)?.imageUrl;
        if (fromArtist) return upgradeThumbnailUrl(fromArtist, 'artist');
        const fromPlaylist = cachedPlaylists.get(raw)?.imageUrl;
        if (fromPlaylist) return upgradeThumbnailUrl(fromPlaylist);

        if (raw.startsWith('pl_')) {
            const pl = getStoredPlaylists().find((p) => p.id === raw);
            if (pl?.imageUrl) return upgradeThumbnailUrl(pl.imageUrl);
        }

        if (raw.startsWith('album_')) {
            const sid = raw.replace('album_', '');
            const songImg = cachedSongs.get(sid)?.imageUrl || getCachedImageUrl(sid);
            if (songImg) return upgradeThumbnailUrl(songImg);
            if (sid.length === 11) return `https://i.ytimg.com/vi/${sid}/hqdefault.jpg`;
        }

        if (raw.length === 11) return `https://i.ytimg.com/vi/${raw}/hqdefault.jpg`;
        return null;
    },

    getInternetRadioStations: async () => {
        return [];
    },

    getLyrics: async ({ query }): Promise<LyricsResponse> => {
        let song = cachedSongs.get(query.songId);
        if (!song && query.songId) {
            try {
                const songRes = await axios.get(`${ECHO_API_BASE}/song/${query.songId}`);
                if (songRes.data) {
                    song = mapEchoSongToFeishinSong(songRes.data);
                    cachedSongs.set(query.songId, song);
                }
            } catch {
                // Ignore failure
            }
        }
        try {
            const configuredSources = (query as any)?.sources
                ? [(query as any).sources]
                : undefined;
            const durationSec = song?.duration
                ? Math.round(song.duration > 10000 ? song.duration / 1000 : song.duration)
                : undefined;
            const albumName = song?.album || (song as any)?.albumName || undefined;
            const artistName =
                song?.artistName ||
                (song?.artists?.length ? song.artists.map((a) => a.name).join(', ') : '') ||
                (song as any)?.artist ||
                '';
            const albumArtist =
                (song as any)?.albumArtistName ||
                (song?.albumArtists?.length
                    ? song.albumArtists.map((a) => a.name).join(', ')
                    : '') ||
                undefined;
            const videoId = resolveSongVideoId({
                _serverId: SERVER_ID_ECHO,
                id: song?.id || query.songId,
                shareLink: (song as (Song & { shareLink?: string }) | undefined)?.shareLink,
                videoId: song?.videoId,
            });
            const res = await axios.get(`${ECHO_API_BASE}/lyrics`, {
                params: {
                    album: albumName,
                    albumArtist,
                    artist: artistName,
                    duration: durationSec,
                    id: song?.id || query.songId,
                    isrc: (song as (Song & { isrc?: string }) | undefined)?.isrc || undefined,
                    sources: configuredSources?.length ? configuredSources.join(',') : undefined,
                    title: song?.name || '',
                    videoId,
                },
            });
            return res.data.rawLrc || res.data.plainLyrics || '';
        } catch {
            return '';
        }
    },

    getMusicFolderList: async () => {
        return {
            items: [
                {
                    id: '1',
                    name: 'Echo Music',
                },
            ],
            startIndex: 0,
            totalRecordCount: 1,
        };
    },

    getPlaylistDetail: async ({ query }): Promise<PlaylistDetailResponse> => {
        const id = query.id;
        if (id.startsWith('pl_')) {
            const playlist =
                cachedPlaylists.get(id) || getStoredPlaylists().find((p) => p.id === id);
            const songs = getStoredPlaylistSongs(id);
            for (const s of songs) {
                cachedSongs.set(s.id, s);
            }
            if (playlist) {
                playlist.songCount = songs.length;
                if (songs.length > 0 && songs[0].imageUrl) {
                    playlist.imageUrl = songs[0].imageUrl;
                    playlist.imageId = songs[0].imageId;
                }
                return playlist;
            }
        }

        try {
            const data = await fetchEchoPlaylistRaw(id);
            const playlistItem: EchoPlaylistItem = data.playlist || { id, title: 'Playlist' };
            const playlist = mapEchoPlaylistToFeishinPlaylist(playlistItem);
            (data.songs || []).forEach((s: EchoSongItem, idx: number) => {
                const song = mapEchoSongToFeishinSong(s, idx);
                cachedSongs.set(song.id, song);
            });

            cachedPlaylists.set(playlist.id, playlist);

            return playlist;
        } catch {
            const fallback = cachedPlaylists.get(id) || {
                _itemType: LibraryItem.PLAYLIST,
                _serverId: SERVER_ID_ECHO,
                _serverType: ServerType.SUBSONIC,
                blurHash: null,
                description: null,
                dominantColor: null,
                duration: null,
                evaluatedAt: null,
                genres: [],
                id,
                imageId: null,
                imageUrl: null,
                name: 'Playlist',
                owner: 'echo',
                ownerId: 'echo',
                public: true,
                size: null,
                songCount: 0,
                thumbHash: null,
            };
            return fallback;
        }
    },

    getPlaylistList: async ({ query }) => {
        const userPlaylists = getStoredPlaylists();
        for (const pl of userPlaylists) {
            cachedPlaylists.set(pl.id, pl);
        }

        // Only search remote YouTube playlists if an explicit searchTerm is provided
        if (query.searchTerm && query.searchTerm.trim()) {
            let remotePlaylists: Playlist[] = [];
            try {
                const res = await axios.get(`${ECHO_API_BASE}/search`, {
                    params: { filter: 'playlists', q: query.searchTerm.trim() },
                });
                const items: EchoPlaylistItem[] = res.data?.items || [];
                remotePlaylists = items.map(mapEchoPlaylistToFeishinPlaylist);
                for (const pl of remotePlaylists) {
                    cachedPlaylists.set(pl.id, pl);
                }
            } catch {
                // fallback
            }

            const combined = [...userPlaylists];
            for (const rp of remotePlaylists) {
                if (!combined.some((p) => p.id === rp.id)) {
                    combined.push(rp);
                }
            }

            const start = query.startIndex || 0;
            const limit = query.limit || 50;
            const paged = combined.slice(start, start + limit);

            return {
                items: paged,
                startIndex: start,
                totalRecordCount: combined.length,
            };
        }

        // Under "My Playlists", ONLY return user-created playlists!
        const start = query.startIndex || 0;
        const limit = query.limit || 50;
        const paged = userPlaylists.slice(start, start + limit);

        return {
            items: paged,
            startIndex: start,
            totalRecordCount: userPlaylists.length,
        };
    },

    getPlaylistListCount: async () => {
        return getStoredPlaylists().length;
    },

    getPlaylistSongIds: async ({ query }): Promise<any> => {
        let ids: string[] = [];
        if (query.id.startsWith('pl_')) {
            ids = getStoredPlaylistSongs(query.id).map((s) => s.id);
        } else {
            try {
                const res = await axios.get(`${ECHO_API_BASE}/playlist/${query.id}`);
                ids = (res.data?.songs || []).map((s: EchoSongItem) => s.id);
            } catch {
                ids = [];
            }
        }
        return {
            items: ids,
            startIndex: 0,
            totalRecordCount: ids.length,
        };
    },

    getPlaylistSongList: async ({ query }): Promise<SongListResponse> => {
        if (query.id.startsWith('pl_')) {
            const songs = getStoredPlaylistSongs(query.id);
            for (const s of songs) {
                cachedSongs.set(s.id, s);
            }
            return {
                items: songs,
                startIndex: 0,
                totalRecordCount: songs.length,
            };
        }

        try {
            const data = await fetchEchoPlaylistRaw(query.id);
            const songs = (data?.songs || []).map((s: EchoSongItem, idx: number) => {
                const song = mapEchoSongToFeishinSong(s, idx);
                cachedSongs.set(song.id, song);
                return song;
            });
            return {
                items: songs,
                startIndex: 0,
                totalRecordCount: songs.length,
            };
        } catch {
            return {
                items: [],
                startIndex: 0,
                totalRecordCount: 0,
            };
        }
    },

    getPlayQueue: async () => {
        return {
            changed: new Date().toISOString(),
            changedBy: 'echo',
            currentIndex: 0,
            entry: [],
            positionMs: 0,
            username: 'echo',
        };
    },

    getRandomSongList: async ({ query }): Promise<SongListResponse> => {
        let songs: Song[] = [];
        try {
            const res = await axios.get(`${ECHO_API_BASE}/search`, {
                params: { filter: 'songs', q: 'Trending Songs' },
            });
            const items: EchoSongItem[] = res.data?.items || [];
            songs = items.map((s, idx) => mapEchoSongToFeishinSong(s, idx));
            for (const s of songs) {
                cachedSongs.set(s.id, s);
            }
        } catch {
            songs = Array.from(cachedSongs.values());
        }

        if (songs.length === 0) {
            songs = Array.from(cachedSongs.values());
        }

        const limit = query?.limit || 50;
        return {
            items: songs.slice(0, limit),
            startIndex: 0,
            totalRecordCount: Math.max(songs.length, 50),
        };
    },

    getRoles: async () => {
        return ['admin'];
    },

    getScanStatus: async () => {
        return {
            count: cachedSongs.size,
            folderCount: 1,
            scanning: false,
        };
    },

    getSearchSuggestions: async (
        query: string,
    ): Promise<{ queries: string[]; recommendedItems: any[] }> => {
        const q = query?.trim();
        if (!q) {
            return { queries: [], recommendedItems: [] };
        }
        try {
            const res = await axios.get(`${ECHO_API_BASE}/search/suggestions`, {
                params: { q },
            });
            return res.data || { queries: [], recommendedItems: [] };
        } catch {
            return { queries: [], recommendedItems: [] };
        }
    },

    getServerInfo: async () => {
        return {
            features: {
                [ServerFeature.LYRICS_MULTIPLE_STRUCTURED]: [1],
                [ServerFeature.LYRICS_SINGLE_STRUCTURED]: [1],
            },
            id: SERVER_ID_ECHO,
            version: '1.0.0',
        };
    },

    getSimilarSongs: async ({ query }): Promise<Song[]> => {
        try {
            const radio = await fetchEchoNextRadio({ videoId: query.songId });
            const deduped: Song[] = [];
            const seen = new Set<string>([query.songId]);

            for (const song of radio.items) {
                if (song?.id && !seen.has(song.id)) {
                    seen.add(song.id);
                    deduped.push(song);
                }
            }

            if (deduped.length < 5) {
                const related = await fetchEchoRelatedPage(query.songId).catch(() => null);
                for (const section of related?.sections || []) {
                    for (const rawItem of section.items || []) {
                        if (
                            rawItem &&
                            (rawItem.type === 'song' || !('browseId' in rawItem)) &&
                            rawItem.id &&
                            !seen.has(rawItem.id)
                        ) {
                            const mapped = mapEchoSongToFeishinSong(
                                rawItem as EchoSongItem,
                                deduped.length,
                            );
                            cachedSongs.set(mapped.id, mapped);
                            seen.add(mapped.id);
                            deduped.push(mapped);
                        }
                    }
                }
            }

            return deduped;
        } catch {
            return [];
        }
    },

    getSongDetail: async ({ query }) => {
        const id = query.id;
        const previousCached = cachedSongs.get(id);
        try {
            const res = await axios.get(`${ECHO_API_BASE}/song/${id}`);
            const data = res.data;
            const song = mapEchoSongToFeishinSong(data);
            if (
                !isRealEchoAlbumMeta(song.albumId, song.album) &&
                previousCached &&
                isRealEchoAlbumMeta(previousCached.albumId, previousCached.album)
            ) {
                song.album = previousCached.album;
                song.albumId = previousCached.albumId;
                song.albumArtistName = previousCached.albumArtistName || song.albumArtistName;
                song.imageUrl = song.imageUrl || previousCached.imageUrl;
            }
            cachedSongs.set(song.id, song);
            return song;
        } catch {
            return (
                previousCached ||
                mapEchoSongToFeishinSong({
                    artists: [{ id: null, name: 'Unknown Artist' }],
                    explicit: false,
                    id,
                    thumbnail: null,
                    title: 'Unknown Track',
                })
            );
        }
    },

    getSongList: async ({ query }): Promise<SongListResponse> => {
        if (query.favorite) {
            const favorites = getStoredFavorites();
            for (const f of favorites) {
                cachedSongs.set(f.id, f);
            }
            const start = query.startIndex || 0;
            const limit = query.limit || 50;
            return {
                items: favorites.slice(start, start + limit),
                startIndex: start,
                totalRecordCount: favorites.length,
            };
        }

        let songs: Song[] = [];

        // 1. Check if fetching songs for specific albums
        if (query.albumIds && query.albumIds.length > 0) {
            for (const albId of query.albumIds) {
                const cachedAlb = cachedAlbums.get(albId);
                if (cachedAlb?.songs && cachedAlb.songs.length > 0) {
                    songs.push(...cachedAlb.songs);
                } else {
                    try {
                        const detail = await fetchEchoAlbumDetailData(albId);
                        if (detail.songs?.length) {
                            songs.push(...detail.songs);
                        }
                    } catch {
                        // ignore
                    }
                }
            }
        }
        // 2. Check if fetching songs for specific artists
        else if (
            (query.artistIds && query.artistIds.length > 0) ||
            (query.albumArtistIds && query.albumArtistIds.length > 0)
        ) {
            const artistId =
                (query.artistIds && query.artistIds[0]) ||
                (query.albumArtistIds && query.albumArtistIds[0])!;

            if (artistTopSongsCache.has(artistId)) {
                songs = artistTopSongsCache.get(artistId) || [];
            } else {
                try {
                    const res = await axios.get(`${ECHO_API_BASE}/artist/${artistId}`);
                    const data = res.data;
                    const artistSongs: Song[] = [];

                    if (Array.isArray(data.sections)) {
                        for (const section of data.sections) {
                            for (const item of section.items || []) {
                                if (item.type === 'song' || (item.id && !item.browseId)) {
                                    const song = mapEchoSongToFeishinSong(
                                        item as EchoSongItem,
                                        artistSongs.length,
                                    );
                                    artistSongs.push(song);
                                    cachedSongs.set(song.id, song);
                                }
                            }
                        }
                    }

                    if (artistSongs.length > 0) {
                        artistTopSongsCache.set(artistId, artistSongs);
                        songs = artistSongs;
                    }
                } catch {
                    // ignore
                }

                if (songs.length === 0) {
                    try {
                        const artistName =
                            cachedArtists.get(artistId)?.name || artistId.replace(/^artist_/, '');
                        const searchRes = await axios.get(`${ECHO_API_BASE}/search`, {
                            params: { filter: 'songs', q: artistName },
                        });
                        const items: EchoSongItem[] = searchRes.data?.items || [];
                        songs = items.map((s, idx) => {
                            const song = mapEchoSongToFeishinSong(s, idx);
                            cachedSongs.set(song.id, song);
                            return song;
                        });
                        artistTopSongsCache.set(artistId, songs);
                    } catch {
                        songs = [];
                    }
                }
            }
        }
        // 3. Search query
        else if (query.searchTerm) {
            try {
                const res = await axios.get(`${ECHO_API_BASE}/search`, {
                    params: { filter: 'songs', q: query.searchTerm },
                });
                const items: EchoSongItem[] = res.data?.items || [];
                songs = items.map((s, idx) => mapEchoSongToFeishinSong(s, idx));
                for (const s of songs) {
                    cachedSongs.set(s.id, s);
                }
            } catch {
                songs = Array.from(cachedSongs.values());
            }
        }
        // 4. Fallback default
        else {
            try {
                const res = await axios.get(`${ECHO_API_BASE}/search`, {
                    params: { filter: 'songs', q: 'Trending Songs' },
                });
                const items: EchoSongItem[] = res.data?.items || [];
                songs = items.map((s, idx) => mapEchoSongToFeishinSong(s, idx));
                for (const s of songs) {
                    cachedSongs.set(s.id, s);
                }
            } catch {
                songs = Array.from(cachedSongs.values());
            }
        }

        if (songs.length === 0 && cachedSongs.size > 0) {
            songs = Array.from(cachedSongs.values());
        }

        const start = query.startIndex || 0;
        const limit = query.limit || 50;
        const paged = songs.slice(start, start + limit);

        return {
            items: paged,
            startIndex: start,
            totalRecordCount: Math.max(songs.length, cachedSongs.size, 50),
        };
    },

    getSongListCount: async ({ query }) => {
        if (query?.favorite) {
            return getStoredFavorites().length;
        }
        return Math.max(cachedSongs.size, 50);
    },

    getStreamUrl: async ({ query }) => {
        return getEchoStreamUrl(query.id);
    },

    getStructuredLyrics: async ({ query }): Promise<StructuredLyric[]> => {
        let song = cachedSongs.get(query.songId);
        if (!song && query.songId) {
            try {
                const songRes = await axios.get(`${ECHO_API_BASE}/song/${query.songId}`);
                if (songRes.data) {
                    song = mapEchoSongToFeishinSong(songRes.data);
                    cachedSongs.set(query.songId, song);
                }
            } catch {
                // Ignore failure
            }
        }
        try {
            const configuredSources = (query as any)?.sources
                ? [(query as any).sources]
                : undefined;
            const durationSec = song?.duration
                ? Math.round(song.duration > 10000 ? song.duration / 1000 : song.duration)
                : undefined;
            const albumName = song?.album || (song as any)?.albumName || undefined;
            const artistName =
                song?.artistName ||
                (song?.artists?.length ? song.artists.map((a) => a.name).join(', ') : '') ||
                (song as any)?.artist ||
                '';
            const albumArtist =
                (song as any)?.albumArtistName ||
                (song?.albumArtists?.length
                    ? song.albumArtists.map((a) => a.name).join(', ')
                    : '') ||
                undefined;
            const videoId = resolveSongVideoId({
                _serverId: SERVER_ID_ECHO,
                id: song?.id || query.songId,
                shareLink: (song as (Song & { shareLink?: string }) | undefined)?.shareLink,
                videoId: song?.videoId,
            });
            const res = await axios.get(`${ECHO_API_BASE}/lyrics`, {
                params: {
                    album: albumName,
                    albumArtist,
                    artist: artistName,
                    duration: durationSec,
                    id: song?.id || query.songId,
                    isrc: (song as (Song & { isrc?: string }) | undefined)?.isrc || undefined,
                    sources: configuredSources?.length ? configuredSources.join(',') : undefined,
                    title: song?.name || '',
                    videoId,
                },
            });
            return mapEchoLyricsToStructuredLyrics(
                res.data,
                song?.name || '',
                song?.artistName || '',
            );
        } catch {
            return [];
        }
    },

    getTagList: async () => {
        return {
            excluded: {
                album: [],
                song: [],
            },
            tags: [],
        };
    },

    getTopSongs: async ({ query }): Promise<SongListResponse> => {
        let songs: Song[] = [];
        const artistKey = query.artistId || query.artist;

        if (artistKey) {
            if (artistTopSongsCache.has(artistKey)) {
                songs = artistTopSongsCache.get(artistKey) || [];
            } else {
                try {
                    const res = await axios.get(`${ECHO_API_BASE}/artist/${artistKey}`);
                    const data = res.data;
                    const artistSongs: Song[] = [];

                    if (Array.isArray(data.sections)) {
                        for (const section of data.sections) {
                            for (const item of section.items || []) {
                                if (item.type === 'song' || (item.id && !item.browseId)) {
                                    const song = mapEchoSongToFeishinSong(
                                        item as EchoSongItem,
                                        artistSongs.length,
                                    );
                                    artistSongs.push(song);
                                    cachedSongs.set(song.id, song);
                                }
                            }
                        }
                    }

                    if (artistSongs.length > 0) {
                        artistTopSongsCache.set(artistKey, artistSongs);
                        songs = artistSongs;
                    }
                } catch {
                    // ignore
                }

                if (songs.length === 0) {
                    try {
                        const artistName = query.artist || artistKey.replace(/^artist_/, '');
                        const searchRes = await axios.get(`${ECHO_API_BASE}/search`, {
                            params: { filter: 'songs', q: artistName },
                        });
                        const items: EchoSongItem[] = searchRes.data?.items || [];
                        songs = items.map((s, idx) => {
                            const song = mapEchoSongToFeishinSong(s, idx);
                            cachedSongs.set(song.id, song);
                            return song;
                        });
                        artistTopSongsCache.set(artistKey, songs);
                    } catch {
                        songs = [];
                    }
                }
            }
        } else {
            try {
                const res = await axios.get(`${ECHO_API_BASE}/search`, {
                    params: { filter: 'songs', q: 'Top Hits' },
                });
                const items: EchoSongItem[] = res.data?.items || [];
                songs = items.map((s, idx) => mapEchoSongToFeishinSong(s, idx));
                for (const s of songs) {
                    cachedSongs.set(s.id, s);
                }
            } catch {
                songs = Array.from(cachedSongs.values());
            }
        }

        if (songs.length === 0) {
            songs = Array.from(cachedSongs.values());
        }

        const limit = query.limit || 50;
        return {
            items: songs.slice(0, limit),
            startIndex: 0,
            totalRecordCount: Math.max(songs.length, 50),
        };
    },

    getUserInfo: async () => {
        return {
            avatar: null,
            email: null,
            id: 'echo-user',
            isAdmin: true,
            name: 'Echo User',
            username: 'echo',
        };
    },

    getUserList: async () => {
        return {
            items: [
                {
                    createdAt: null,
                    email: null,
                    id: 'echo-user',
                    isAdmin: true,
                    lastLoginAt: null,
                    name: 'Echo User',
                    updatedAt: null,
                },
            ],
            startIndex: 0,
            totalRecordCount: 1,
        };
    },

    jukeboxControl: async () => ({}),

    movePlaylistItem: async () => {},

    refreshItems: async () => {
        return null;
    },

    removeFromPlaylist: async ({ query }) => {
        const playlistId = query.id;
        const currentSongs = getStoredPlaylistSongs(playlistId);
        let updatedSongs = [...currentSongs];

        if (typeof (query as any).index === 'number') {
            updatedSongs.splice((query as any).index, 1);
        } else if (query.songId) {
            const idsToRemove = Array.isArray(query.songId) ? query.songId : [query.songId];
            updatedSongs = updatedSongs.filter((s) => !idsToRemove.includes(s.id));
        }
        saveStoredPlaylistSongs(playlistId, updatedSongs);
        const pl = cachedPlaylists.get(playlistId);
        if (pl) pl.songCount = updatedSongs.length;
        const stored = getStoredPlaylists();
        const storedPl = stored.find((p) => p.id === playlistId);
        if (storedPl) {
            storedPl.songCount = updatedSongs.length;
            saveStoredPlaylists(stored);
        }
        return null;
    },

    replacePlaylist: async () => {
        return null;
    },

    savePlayQueue: async () => {},

    scrobble: async ({ query }) => {
        if (query.id && (query.event === 'start' || query.submission)) {
            recordEchoSongPlay(query.id, {
                playedMs: query.submission ? Math.max(query.position || 0, 60_000) : 0,
                submission: Boolean(query.submission),
            });
        }
        return null;
    },

    search: async ({ query }): Promise<SearchResponse> => {
        const q = query.query?.trim();
        if (!q) {
            return { albumArtists: [], albums: [], songs: [] };
        }

        try {
            const res = await axios.get(`${ECHO_API_BASE}/search/summary`, {
                params: { q },
            });
            const data = res.data;
            const songs: Song[] = [];
            const albums: Album[] = [];
            const albumArtists: AlbumArtist[] = [];

            const addYTItem = (item: any) => {
                if (!item) return;
                if (item.type === 'song' || (item.id && !item.browseId)) {
                    const song = mapEchoSongToFeishinSong(item as EchoSongItem, songs.length);
                    songs.push(song);
                    cachedSongs.set(song.id, song);
                } else if (item.browseId?.startsWith('MPREb_') || item.type === 'album') {
                    const album = mapEchoAlbumToFeishinAlbum(item as EchoAlbumItem);
                    albums.push(album);
                    cachedAlbums.set(album.id, album);
                } else if (item.browseId?.startsWith('UC') || item.type === 'artist') {
                    const artist = mapEchoArtistToFeishinAlbumArtist(item as EchoArtistItem);
                    albumArtists.push(artist);
                    rememberEchoArtist(artist);
                }
            };

            if (data.topResult) {
                addYTItem(data.topResult);
            }

            for (const summary of data.summaries || []) {
                for (const item of summary.items || []) {
                    addYTItem(item);
                }
            }

            if (songs.length < 10) {
                try {
                    const songsRes = await axios.get(`${ECHO_API_BASE}/search`, {
                        params: { filter: 'songs', q },
                    });
                    for (const item of songsRes.data?.items || []) {
                        if (!songs.some((s) => s.id === item.id)) {
                            const song = mapEchoSongToFeishinSong(
                                item as EchoSongItem,
                                songs.length,
                            );
                            songs.push(song);
                            cachedSongs.set(song.id, song);
                        }
                    }
                } catch {
                    // ignore
                }
            }

            if (albums.length < 5) {
                try {
                    const albumsRes = await axios.get(`${ECHO_API_BASE}/search`, {
                        params: { filter: 'albums', q },
                    });
                    for (const item of albumsRes.data?.items || []) {
                        const albId = item.browseId || item.id;
                        if (!albums.some((a) => a.id === albId)) {
                            const album = mapEchoAlbumToFeishinAlbum(item as EchoAlbumItem);
                            albums.push(album);
                            cachedAlbums.set(album.id, album);
                        }
                    }
                } catch {
                    // ignore
                }
            }

            if (albumArtists.length < 3) {
                try {
                    const artistsRes = await axios.get(`${ECHO_API_BASE}/search`, {
                        params: { filter: 'artists', q },
                    });
                    for (const item of artistsRes.data?.items || []) {
                        if (!albumArtists.some((a) => a.id === item.id)) {
                            const artist = mapEchoArtistToFeishinAlbumArtist(
                                item as EchoArtistItem,
                            );
                            albumArtists.push(artist);
                            rememberEchoArtist(artist);
                        }
                    }
                } catch {
                    // ignore
                }
            }

            return {
                albumArtists,
                albums,
                songs,
            };
        } catch {
            return { albumArtists: [], albums: [], songs: [] };
        }
    },

    setPlaylistSongs: async () => {
        return null;
    },

    setRating: async () => null,

    shareItem: async () => undefined,

    startLibraryScan: async () => {
        return null;
    },

    updateInternetRadioStation: async () => {
        throw new Error('Not implemented');
    },

    updatePlaylist: async ({ body, query }) => {
        const pl = cachedPlaylists.get(query.id);
        if (pl) {
            if (body.name) pl.name = body.name;
            if (body.comment !== undefined) pl.description = body.comment.trim() || null;
        }
        const stored = getStoredPlaylists();
        const storedPl = stored.find((p) => p.id === query.id);
        if (storedPl) {
            if (body.name) storedPl.name = body.name;
            if (body.comment !== undefined) storedPl.description = body.comment.trim() || null;
            saveStoredPlaylists(stored);
        }
        return null;
    },

    uploadArtistImage: async () => true,

    uploadInternetRadioStationImage: async () => true,

    uploadPlaylistImage: async () => true,
};
