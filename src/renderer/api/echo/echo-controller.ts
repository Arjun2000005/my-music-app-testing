import axios from 'axios';
import isElectron from 'is-electron';

import {
    EchoAlbumItem,
    EchoArtistItem,
    EchoArtistPageData,
    EchoPlaylistItem,
    EchoSongItem,
    mapEchoAlbumToFeishinAlbum,
    mapEchoArtistToFeishinAlbumArtist,
    mapEchoGenreToFeishinGenre,
    mapEchoLyricsToStructuredLyrics,
    mapEchoPlaylistToFeishinPlaylist,
    mapEchoSongToFeishinSong,
    SERVER_ID_ECHO,
    upgradeThumbnailUrl,
} from './echo-data-adapter';

import {
    Album,
    AlbumArtist,
    AlbumArtistDetailResponse,
    AlbumDetailResponse,
    AlbumInfo,
    AlbumListResponse,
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

function saveStoredFavorites(songs: Song[]): void {
    try {
        localStorage.setItem(STORAGE_KEY_FAVORITES, JSON.stringify(songs));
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

// Cached items across views to reduce redundant network calls
const cachedSongs = new Map<string, Song>();
const cachedAlbums = new Map<string, Album>();
const cachedArtists = new Map<string, AlbumArtist>();
const cachedPlaylists = new Map<string, Playlist>();
const artistAlbumsCache = new Map<string, Album[]>();
const artistTopSongsCache = new Map<string, Song[]>();
export const artistPageDataCache = new Map<string, EchoArtistPageData>();

export async function fetchEchoArtistItems(
    browseId?: string,
    params?: string,
    continuation?: string,
): Promise<{ continuation?: null | string; items: any[]; title: string }> {
    const res = await axios.get(`${ECHO_API_BASE}/artist/items`, {
        params: { browseId, continuation, params },
    });
    return res.data;
}

export async function fetchEchoArtistPage(artistId: string): Promise<EchoArtistPageData | null> {
    if (!artistId) return null;
    const cleanId = artistId.startsWith('artist_') ? artistId.replace(/^artist_/, '') : artistId;
    if (artistPageDataCache.has(artistId)) {
        return artistPageDataCache.get(artistId)!;
    }
    if (artistPageDataCache.has(cleanId)) {
        return artistPageDataCache.get(cleanId)!;
    }

    try {
        const res = await axios.get(`${ECHO_API_BASE}/artist/${artistId}`);
        const data: EchoArtistPageData = res.data;
        if (!data || !data.artist) return null;

        artistPageDataCache.set(artistId, data);
        if (cleanId !== artistId) {
            artistPageDataCache.set(cleanId, data);
        }
        if (data.artist.id) {
            artistPageDataCache.set(data.artist.id, data);
        }

        const artist = mapEchoArtistToFeishinAlbumArtist(data.artist);
        artist.biography = data.description || null;
        cachedArtists.set(artist.id, artist);
        cachedArtists.set(artistId, artist);

        const songs: Song[] = [];
        const albums: Album[] = [];

        if (Array.isArray(data.sections)) {
            for (const section of data.sections) {
                for (const item of section.items || []) {
                    if (item.type === 'song' || (item.id && !('browseId' in item))) {
                        const song = mapEchoSongToFeishinSong(item as EchoSongItem, songs.length);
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

        return data;
    } catch (e) {
        console.error('Failed to fetch Echo artist page', e);
        return null;
    }
}

const STORAGE_KEY_IMAGE_CACHE = 'echo_image_cache';
const memoryImageCache = new Map<string, string>();

function cacheImageUrl(id: string, url: null | string | undefined): void {
    if (!id || !url) return;
    memoryImageCache.set(id, url);
    try {
        const raw = localStorage.getItem(STORAGE_KEY_IMAGE_CACHE);
        const parsed = raw ? JSON.parse(raw) : {};
        parsed[id] = url;
        const keys = Object.keys(parsed);
        if (keys.length > 1000) {
            delete parsed[keys[0]];
        }
        localStorage.setItem(STORAGE_KEY_IMAGE_CACHE, JSON.stringify(parsed));
    } catch {
        // ignore
    }
}

function getCachedImageUrl(id: string): null | string {
    if (!id) return null;
    if (memoryImageCache.has(id)) {
        return memoryImageCache.get(id)!;
    }
    try {
        const raw = localStorage.getItem(STORAGE_KEY_IMAGE_CACHE);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object' && parsed[id]) {
                memoryImageCache.set(id, parsed[id]);
                return parsed[id];
            }
        }
    } catch {
        // ignore
    }
    return null;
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
            description: null,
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
            cachedArtists.set(artist.id, artist);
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
                similarSection?.items?.map((item: any) => ({
                    id: item.id,
                    imageId: upgradeThumbnailUrl(item.thumbnail) || item.id,
                    imageUrl: upgradeThumbnailUrl(item.thumbnail),
                    name: item.title || item.name || '',
                    userFavorite: false,
                    userRating: null,
                })) || [];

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
                    cachedArtists.set(a.id, a);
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
            album.otherVersions = otherVersions;
            album.releasesForYou = releasesForYou;
            cachedAlbums.set(album.id, album);
            if (id !== album.id) {
                cachedAlbums.set(id, album);
            }

            if (album.imageUrl) {
                cacheImageUrl(album.id, album.imageUrl);
                if (id !== album.id) {
                    cacheImageUrl(id, album.imageUrl);
                }
            }
            for (const s of songs) {
                if (s.imageUrl) {
                    cacheImageUrl(s.id, s.imageUrl);
                }
            }

            return {
                ...album,
                otherVersions,
                releasesForYou,
                songs,
            };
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
            const res = await axios.get(`${ECHO_API_BASE}/album/${query.id}`);
            return {
                imageUrl: res.data.album?.thumbnail || null,
                notes: res.data.description || null,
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
                    cachedArtists.set(a.id, a);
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
        return `${ECHO_API_BASE}/stream/${query.id}`;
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
        let url = query.id;

        if (url.startsWith('//')) {
            url = `https:${url}`;
        } else if (!url.startsWith('http')) {
            const raw = url;
            // Check in-memory and persistent image caches first
            const fromCache = getCachedImageUrl(raw);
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
        }

        url = upgradeThumbnailUrl(url);
        cacheImageUrl(query.id, url);

        return {
            cacheKey: url,
            url,
        };
    },

    getImageUrl: ({ query }) => {
        if (!query.id) return null;
        const raw = query.id;
        if (raw.startsWith('//')) return upgradeThumbnailUrl(`https:${raw}`);
        if (raw.startsWith('http')) return upgradeThumbnailUrl(raw);

        // Check in-memory and persistent image caches
        const fromCache = getCachedImageUrl(raw);
        if (fromCache) return upgradeThumbnailUrl(fromCache);

        const fromSong = cachedSongs.get(raw)?.imageUrl;
        if (fromSong) return upgradeThumbnailUrl(fromSong);
        const fromAlbum = cachedAlbums.get(raw)?.imageUrl;
        if (fromAlbum) return upgradeThumbnailUrl(fromAlbum);
        const fromArtist = cachedArtists.get(raw)?.imageUrl;
        if (fromArtist) return upgradeThumbnailUrl(fromArtist);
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
            const res = await axios.get(`${ECHO_API_BASE}/playlist/${id}`);
            const data = res.data;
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
            const res = await axios.get(`${ECHO_API_BASE}/playlist/${query.id}`);
            const songs = (res.data?.songs || []).map((s: EchoSongItem, idx: number) => {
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
            const res = await axios.get(`${ECHO_API_BASE}/next`, {
                params: { videoId: query.songId },
            });
            return (res.data?.items || []).map((s: EchoSongItem, idx: number) => {
                const song = mapEchoSongToFeishinSong(s, idx);
                cachedSongs.set(song.id, song);
                return song;
            });
        } catch {
            return [];
        }
    },

    getSongDetail: async ({ query }) => {
        const id = query.id;
        try {
            const res = await axios.get(`${ECHO_API_BASE}/song/${id}`);
            const data = res.data;
            const song = mapEchoSongToFeishinSong(data);
            cachedSongs.set(song.id, song);
            return song;
        } catch {
            return (
                cachedSongs.get(id) ||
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
                        const res = await axios.get(`${ECHO_API_BASE}/album/${albId}`);
                        const items: EchoSongItem[] = res.data?.songs || [];
                        const albumSongs = items.map((s, idx) => {
                            const song = mapEchoSongToFeishinSong(s, idx);
                            cachedSongs.set(song.id, song);
                            return song;
                        });
                        if (cachedAlb) cachedAlb.songs = albumSongs;
                        songs.push(...albumSongs);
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
        return `${ECHO_API_BASE}/stream/${query.id}`;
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

    scrobble: async () => {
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
                    cachedArtists.set(artist.id, artist);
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
                            cachedArtists.set(artist.id, artist);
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
        if (pl && body.name) pl.name = body.name;
        const stored = getStoredPlaylists();
        const storedPl = stored.find((p) => p.id === query.id);
        if (storedPl && body.name) {
            storedPl.name = body.name;
            saveStoredPlaylists(stored);
        }
        return null;
    },

    uploadArtistImage: async () => true,

    uploadInternetRadioStationImage: async () => true,

    uploadPlaylistImage: async () => true,
};
