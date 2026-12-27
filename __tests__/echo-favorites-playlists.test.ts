import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { axiosGetMock } = vi.hoisted(() => ({
    axiosGetMock: vi.fn(),
}));

vi.mock('axios', () => ({
    default: {
        get: axiosGetMock,
        interceptors: {
            request: { eject: vi.fn(), use: vi.fn(() => 0) },
            response: { eject: vi.fn(), use: vi.fn(() => 0) },
        },
        isCancel: () => false,
    },
}));

vi.mock(
    '/@/shared/api/jellyfin/jellyfin-types',
    async () => import('../src/shared/api/jellyfin/jellyfin-types'),
);
vi.mock(
    '/@/shared/api/navidrome/navidrome-types',
    async () => import('../src/shared/api/navidrome/navidrome-types'),
);
vi.mock('/@/shared/types/domain-types', async () => import('../src/shared/types/domain-types'));
vi.mock('/@/shared/types/features-types', async () => import('../src/shared/types/features-types'));
vi.mock('/@/shared/types/types', async () => import('../src/shared/types/types'));
vi.mock(
    '/@/shared/utils/youtube-video-id',
    async () => import('../src/shared/utils/youtube-video-id'),
);
vi.mock('/@/renderer/utils/logger', () => ({
    logger: {
        debug: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
    },
}));
vi.mock('/@/renderer/lib/zustand', async () => import('../src/renderer/lib/zustand'));
vi.mock('/@/renderer/events/events', async () => import('../src/renderer/events/events'));
vi.mock(
    '/@/renderer/events/event-emitter',
    async () => import('../src/renderer/events/event-emitter'),
);
vi.mock(
    '/@/renderer/api/echo/echo-data-adapter',
    async () => import('../src/renderer/api/echo/echo-data-adapter'),
);
vi.mock(
    '/@/renderer/features/lyrics/api/lyrics-utils',
    async () => import('../src/renderer/features/lyrics/api/lyrics-utils'),
);
vi.mock('/@/renderer/store/access.store', () => ({
    isAccessDisabledNow: () => false,
    useAccessDisabled: () => false,
    useAccessStore: {
        getState: () => ({ disabled: false, publicHandle: null, setAccessState: vi.fn() }),
    },
    useAnalyticsPublicHandle: () => null,
}));
vi.mock('/@/renderer/store/network.store', () => ({
    isLocalSongId: (id?: null | string) => Boolean(id?.startsWith('local_')),
    isOfflineNow: () => false,
    markUpstreamFailure: vi.fn(),
    markUpstreamSuccess: vi.fn(),
    useIsOnline: () => true,
}));

import {
    EchoController,
    fetchEchoLocalLibrary,
    getEchoAlbumHistory,
    getEchoFavoriteAlbumsList,
    getEchoFavoriteArtistsList,
    getEchoFavoriteSongIds,
    getEchoFavoriteSongsList,
    getEchoStreamUrl,
    getEchoUserPlaylistsList,
    isEchoAlbumFavorite,
    isEchoArtistFavorite,
    isEchoSongFavorite,
    isRealEchoAlbumMeta,
    recordEchoAlbumPlay,
    toggleEchoFavoriteAlbum,
    toggleEchoFavoriteArtist,
    toggleEchoFavoriteSong,
} from '../src/renderer/api/echo/echo-controller';
import {
    mapEchoSongToFeishinSong,
    SERVER_ID_ECHO,
} from '../src/renderer/api/echo/echo-data-adapter';
import { eventEmitter } from '../src/renderer/events/event-emitter';
import {
    AlbumListSort,
    LibraryItem,
    SongListSort,
    SortOrder,
} from '../src/shared/types/domain-types';
import { ServerType } from '../src/shared/types/types';

describe('Echo Favorites, Local Library Adapter, and Live Playlist Events', () => {
    const storeMap = new Map<string, string>();
    const dispatchSpy = vi.fn();
    const apiClientProps = { serverId: SERVER_ID_ECHO };

    beforeEach(() => {
        storeMap.clear();
        dispatchSpy.mockReset();
        axiosGetMock.mockReset();

        vi.stubGlobal('window', {
            dispatchEvent: dispatchSpy,
        });
        vi.stubGlobal(
            'CustomEvent',
            class CustomEvent {
                type: string;
                constructor(type: string) {
                    this.type = type;
                }
            },
        );
        vi.stubGlobal('localStorage', {
            getItem: (key: string) => storeMap.get(key) ?? null,
            removeItem: (key: string) => {
                storeMap.delete(key);
            },
            setItem: (key: string, value: string) => {
                storeMap.set(key, value);
            },
        });
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('persists favorite songs, albums, and artists and dispatches echo:favorites-updated', async () => {
        const song = mapEchoSongToFeishinSong({
            album: { id: 'MPREb_test', name: 'After Hours' },
            artists: [{ id: 'UC_weeknd', name: 'The Weeknd' }],
            duration: 200,
            explicit: false,
            id: 'fav_song_1',
            thumbnail: 'https://img.example/1.jpg',
            title: 'Blinding Lights',
        });

        expect(toggleEchoFavoriteSong(song)).toBe(true);
        expect(isEchoSongFavorite('fav_song_1')).toBe(true);
        expect(getEchoFavoriteSongIds().has('fav_song_1')).toBe(true);
        expect(getEchoFavoriteSongsList()).toHaveLength(1);

        const album = {
            _itemType: LibraryItem.ALBUM,
            _serverId: SERVER_ID_ECHO,
            _serverType: ServerType.SUBSONIC,
            albumArtistName: 'The Weeknd',
            albumArtists: [],
            backdropImageUrl: null,
            blurHash: null,
            comment: null,
            createdAt: new Date().toISOString(),
            dominantColor: null,
            duration: 340000,
            explicitStatus: null,
            genres: [],
            id: 'MPREb_test',
            imageId: null,
            imageUrl: 'https://img.example/album.jpg',
            isCompilation: false,
            lastPlayedAt: null,
            mbzId: null,
            name: 'After Hours',
            originalDate: null,
            originalYear: 2020,
            participants: null,
            playCount: null,
            recordLabels: [],
            releaseDate: null,
            releaseType: null,
            releaseTypes: [],
            releaseYear: 2020,
            size: null,
            songCount: 14,
            tags: null,
            thumbHash: null,
            updatedAt: new Date().toISOString(),
            userFavorite: false,
            userRating: null,
            version: null,
        };

        expect(toggleEchoFavoriteAlbum(album)).toBe(true);
        expect(isEchoAlbumFavorite('MPREb_test')).toBe(true);
        expect(getEchoFavoriteAlbumsList()).toHaveLength(1);

        const favAlbumsRes = await EchoController.getAlbumList({
            apiClientProps,
            query: {
                favorite: true,
                sortBy: AlbumListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
        });
        expect(favAlbumsRes.items.map((a) => a.id)).toEqual(['MPREb_test']);

        const artist = {
            _itemType: LibraryItem.ALBUM_ARTIST,
            _serverId: SERVER_ID_ECHO,
            _serverType: ServerType.SUBSONIC,
            albumCount: 5,
            biography: null,
            blurHash: null,
            dominantColor: null,
            duration: null,
            genres: [],
            id: 'UC_weeknd',
            imageId: null,
            imageUrl: 'https://img.example/artist.jpg',
            lastPlayedAt: null,
            mbz: null,
            missing: false,
            name: 'The Weeknd',
            playCount: null,
            ratedAt: null,
            similarArtists: null,
            songCount: null,
            starredAt: null,
            thumbHash: null,
            userFavorite: false,
            userRating: null,
        };

        expect(toggleEchoFavoriteArtist(artist)).toBe(true);
        expect(isEchoArtistFavorite('UC_weeknd')).toBe(true);
        expect(getEchoFavoriteArtistsList()).toHaveLength(1);

        expect(
            dispatchSpy.mock.calls.filter((c) => c[0]?.type === 'echo:favorites-updated').length,
        ).toBeGreaterThanOrEqual(3);

        expect(toggleEchoFavoriteSong(song)).toBe(false);
        expect(toggleEchoFavoriteAlbum(album)).toBe(false);
        expect(toggleEchoFavoriteArtist(artist)).toBe(false);
        expect(getEchoFavoriteSongsList()).toHaveLength(0);
        expect(getEchoFavoriteAlbumsList()).toHaveLength(0);
        expect(getEchoFavoriteArtistsList()).toHaveLength(0);
    });

    it('maps local scanned tracks to Echo Song objects, builds local stream URLs, and mixes cleanly into playlists', async () => {
        axiosGetMock.mockResolvedValueOnce({
            data: {
                folders: [
                    {
                        fileCount: 1,
                        id: 'folder_1',
                        name: 'Music',
                        path: '/music',
                        subfolders: [],
                    },
                ],
                roots: ['/music'],
                scannedAt: '2026-12-15T00:00:00.000Z',
                songs: [
                    {
                        album: 'Local Sessions',
                        albumArtist: 'Studio Artist',
                        artist: 'Studio Artist',
                        artists: ['Studio Artist'],
                        bitRate: 320,
                        channels: 2,
                        codec: 'MP3',
                        container: 'mp3',
                        discNumber: 1,
                        durationMs: 185000,
                        fileName: 'session.mp3',
                        folderId: 'folder_1',
                        folderName: 'Music',
                        folderPath: '/music',
                        genres: ['Electronic'],
                        hasArtwork: true,
                        id: 'local_abc123',
                        modifiedAt: '2026-12-15T00:00:00.000Z',
                        path: '/music/session.mp3',
                        rootPath: '/music',
                        sampleRate: 44100,
                        size: 5400000,
                        title: 'Warm Echo',
                        trackNumber: 1,
                        year: 2026,
                    },
                ],
            },
        });

        const localLib = await fetchEchoLocalLibrary();
        expect(localLib.songs).toHaveLength(1);
        const [localSong] = localLib.songs;
        expect(localSong.name).toBe('Warm Echo');
        expect(localSong.imageUrl).toContain('/local/artwork?path=%2Fmusic%2Fsession.mp3');
        expect(getEchoStreamUrl(localSong.id)).toContain(
            '/local/stream?path=%2Fmusic%2Fsession.mp3',
        );

        // Creating a playlist and adding a local song should emit live playlist updates & keep metadata
        const pl = await EchoController.createPlaylist({
            apiClientProps,
            body: { name: 'Offline Set' },
        });
        await EchoController.addToPlaylist({
            apiClientProps,
            body: { songId: [localSong.id] },
            query: { id: pl!.id },
        });

        const userPlaylists = getEchoUserPlaylistsList();
        expect(userPlaylists).toHaveLength(1);
        expect(userPlaylists[0].songCount).toBe(1);
        expect(userPlaylists[0].imageUrl).toBe(localSong.imageUrl);
        expect(dispatchSpy.mock.calls.some((c) => c[0]?.type === 'echo:playlists-updated')).toBe(
            true,
        );

        // Local tracks do not hit YouTube /song endpoints when lyrics are queried
        axiosGetMock.mockClear();
        axiosGetMock.mockResolvedValue({ data: { synced: false } });
        await EchoController.getStructuredLyrics?.({
            apiClientProps,
            query: { songId: localSong.id },
        });
        expect(axiosGetMock).not.toHaveBeenCalledWith(expect.stringContaining('/song/local_'));
    });

    it('renders EchoFavoritesView and EchoLocalView as songs-only using EchoCollectionHero, custom covers, and top backdrop without tabs/search/sort/sources', () => {
        const favoritesSource = readFileSync(
            join(
                process.cwd(),
                'src/renderer/features/favorites/components/echo-favorites-view.tsx',
            ),
            'utf8',
        );
        const localSource = readFileSync(
            join(process.cwd(), 'src/renderer/features/folders/components/echo-local-view.tsx'),
            'utf8',
        );
        const playlistsSource = readFileSync(
            join(
                process.cwd(),
                'src/renderer/features/playlists/components/echo-playlists-view.tsx',
            ),
            'utf8',
        );
        const sharedHeroSource = readFileSync(
            join(process.cwd(), 'src/renderer/features/shared/components/echo-library-items.tsx'),
            'utf8',
        );
        const sharedCssSource = readFileSync(
            join(
                process.cwd(),
                'src/renderer/features/shared/components/echo-library-items.module.css',
            ),
            'utf8',
        );
        const enLocale = JSON.parse(
            readFileSync(join(process.cwd(), 'src/i18n/locales/en.json'), 'utf8'),
        );

        expect(sharedHeroSource).toContain('EchoCollectionHero');
        expect(sharedHeroSource).toContain('collectionHeroCoverBox');
        expect(sharedHeroSource).toContain('collectionHeroBackdrop');
        expect(sharedHeroSource).toContain('KawarpBackground');
        expect(sharedCssSource).toContain('--theme-colors-primary');
        expect(sharedCssSource).toContain('color: #fff');

        expect(favoritesSource).toContain('EchoCollectionHero');
        expect(favoritesSource).toContain('favoriteFilled');
        expect(favoritesSource).not.toContain('filterBar');
        expect(favoritesSource).not.toContain('searchInput');
        expect(favoritesSource).not.toContain('Recently liked');
        expect(favoritesSource).not.toContain('getEchoFavoriteAlbumsList');
        expect(favoritesSource).not.toContain('getEchoFavoriteArtistsList');

        expect(localSource).toContain('EchoCollectionHero');
        expect(localSource).toContain('coverColor="#009e8e"');
        expect(localSource).toContain('folderFilled');
        expect(localSource).not.toContain('sourceStrip');
        expect(localSource).not.toContain('All sources');
        expect(localSource).not.toContain('filterBar');
        expect(localSource).not.toContain('searchInput');
        expect(localSource).not.toContain('sortSelect');
        expect(localSource).not.toContain('groupedAlbums');
        expect(localSource).not.toContain('groupedArtists');

        expect(playlistsSource).toContain('EchoCollectionHero');
        expect(playlistsSource).toContain('coverColor="#6407cd"');
        expect(playlistsSource).toContain('playlistFilled');
        expect(playlistsSource).not.toContain('searchInput');
        expect(playlistsSource).not.toContain('sortSelect');
        expect(playlistsSource).not.toContain('Recently added');

        expect(enLocale.page.folderList.title).toBe('Local');
        expect(enLocale.page.sidebar.folders).toBe('Local');
    });

    it('reliably unlikes the last favorite song via controller/toggle, emits USER_FAVORITE, and keeps playlists/views free of stale userFavorite overrides', async () => {
        const song = mapEchoSongToFeishinSong({
            album: { id: 'MPREb_toggle', name: 'Test Album' },
            artists: [{ id: 'UC_artist', name: 'Test Artist' }],
            duration: 190,
            explicit: false,
            id: 'toggle_song_1',
            thumbnail: 'https://img.example/t1.jpg',
            title: 'Toggle Track',
        });

        const playlist = await EchoController.createPlaylist({
            apiClientProps,
            body: { name: 'Toggle Playlist' },
        });
        await EchoController.addToPlaylist({
            apiClientProps,
            body: { songId: [song.id] },
            query: { id: playlist!.id },
        });

        const emitted: Array<{ favorite: boolean; id: string[]; itemType: LibraryItem }> = [];
        const listener = (payload: { favorite: boolean; id: string[]; itemType: LibraryItem }) => {
            emitted.push(payload);
        };
        eventEmitter.on('USER_FAVORITE', listener);

        try {
            // Like via controller -> playlist query hydrates userFavorite: true
            await EchoController.createFavorite({
                apiClientProps,
                query: { id: [song.id], type: LibraryItem.SONG },
            });
            expect(isEchoSongFavorite(song.id)).toBe(true);
            let playlistRes = await EchoController.getPlaylistSongList({
                apiClientProps,
                query: { id: playlist!.id },
            });
            expect(playlistRes.items[0]?.userFavorite).toBe(true);

            // Unlike the only favorite via controller -> playlist query resets userFavorite: false
            await EchoController.deleteFavorite({
                apiClientProps,
                query: { id: [song.id], type: LibraryItem.SONG },
            });
            expect(isEchoSongFavorite(song.id)).toBe(false);
            playlistRes = await EchoController.getPlaylistSongList({
                apiClientProps,
                query: { id: playlist!.id },
            });
            expect(playlistRes.items[0]?.userFavorite).toBe(false);

            // Like -> Unlike -> Like via toggleEchoFavoriteSong emits USER_FAVORITE for queue sync
            expect(toggleEchoFavoriteSong(song)).toBe(true);
            expect(toggleEchoFavoriteSong(song)).toBe(false);
            expect(toggleEchoFavoriteSong(song)).toBe(true);
            expect(emitted.map((e) => e.favorite)).toEqual([true, false, true]);
            expect(emitted.every((e) => e.itemType === LibraryItem.SONG)).toBe(true);
        } finally {
            eventEmitter.off('USER_FAVORITE', listener);
        }

        const albumViewSource = readFileSync(
            join(process.cwd(), 'src/renderer/features/albums/components/echo-album-page-view.tsx'),
            'utf8',
        );
        const artistViewSource = readFileSync(
            join(
                process.cwd(),
                'src/renderer/features/artists/components/echo-artist-page-view.tsx',
            ),
            'utf8',
        );
        const playlistViewSource = readFileSync(
            join(
                process.cwd(),
                'src/renderer/features/playlists/components/echo-playlist-page-view.tsx',
            ),
            'utf8',
        );
        const itemDetailsSource = readFileSync(
            join(
                process.cwd(),
                'src/renderer/features/item-details/components/item-details-modal.tsx',
            ),
            'utf8',
        );
        const audioPlayersSource = readFileSync(
            join(process.cwd(), 'src/renderer/features/player/components/audio-players.tsx'),
            'utf8',
        );

        expect(albumViewSource).not.toContain('|| Boolean(song.userFavorite)');
        expect(albumViewSource).not.toContain('album?.userFavorite ||');
        expect(artistViewSource).not.toContain('Boolean(song.userFavorite)');
        expect(artistViewSource).not.toContain('seedArtist?.userFavorite ||');
        expect(playlistViewSource).toContain('useEchoFavoriteSongIds');
        expect(itemDetailsSource).not.toContain('isEchoSongFavorite(song.id) ||');
        expect(audioPlayersSource).toContain('LibraryItem.PLAYLIST_SONG');
        expect(audioPlayersSource).toContain('LibraryItem.QUEUE_SONG');
    });

    it('rejects Downloads, Local, Favorites, and Playlist containers from Echo album metadata and album history', () => {
        expect(isRealEchoAlbumMeta('local_album_downloads', 'Downloads')).toBe(false);
        expect(isRealEchoAlbumMeta('MPREb_fake', 'Downloads')).toBe(false);
        expect(isRealEchoAlbumMeta('pl_custom_1', 'Workout')).toBe(false);
        expect(isRealEchoAlbumMeta('favorites', 'Favorites')).toBe(false);
        expect(isRealEchoAlbumMeta('local-library', 'Local Files')).toBe(false);
        expect(isRealEchoAlbumMeta('album_loose', 'Loose')).toBe(false);
        expect(isRealEchoAlbumMeta('MPREb_dawn_fm', 'Dawn FM')).toBe(true);

        recordEchoAlbumPlay({
            albumArtistName: 'Local Artist',
            id: 'local_album_downloads',
            imageUrl: null,
            name: 'Downloads',
        });
        recordEchoAlbumPlay({
            albumArtistName: 'User',
            id: 'pl_my_playlist',
            imageUrl: null,
            name: 'Favorites',
        });
        recordEchoAlbumPlay({
            albumArtistName: 'The Weeknd',
            id: 'MPREb_dawn_fm',
            imageUrl: 'https://img.test/dawn.jpg',
            name: 'Dawn FM',
        });

        expect(getEchoAlbumHistory().map((e) => e.albumId)).toEqual(['MPREb_dawn_fm']);
    });

    it('getSongList fetches artist songs for albumArtistIds, skips videos/albums, and expands moreBrowseId', async () => {
        axiosGetMock.mockImplementation(async (url: string) => {
            if (url.endsWith('/artist/UC_artist_songs_test')) {
                return {
                    data: {
                        artist: {
                            id: 'UC_artist_songs_test',
                            thumbnail: 'https://img.test/artist.jpg',
                            title: 'Swae Lee',
                        },
                        sections: [
                            {
                                items: [
                                    {
                                        album: { id: 'MPREb_1', name: 'SremmLife' },
                                        artists: [{ id: 'UC_artist_songs_test', name: 'Swae Lee' }],
                                        duration: '3:10',
                                        id: 'vid_inline_1',
                                        thumbnail: 'https://img.test/1.jpg',
                                        title: 'Unforgettable',
                                        type: 'song',
                                    },
                                    {
                                        browseId: 'MPREb_1',
                                        id: 'MPREb_1',
                                        title: 'SremmLife',
                                        type: 'album',
                                    },
                                    {
                                        id: 'vid_music_video_skip',
                                        title: 'Music Video Only',
                                        type: 'video',
                                    },
                                ],
                                moreBrowseId: 'VL_top_songs_more',
                                moreParams: 'params_top',
                                title: 'Songs',
                                type: 'top_songs',
                            },
                        ],
                    },
                };
            }
            if (url.endsWith('/artist/items')) {
                return {
                    data: {
                        items: [
                            {
                                album: { id: 'MPREb_1', name: 'SremmLife' },
                                artists: [{ id: 'UC_artist_songs_test', name: 'Swae Lee' }],
                                duration: '3:10',
                                id: 'vid_inline_1',
                                thumbnail: 'https://img.test/1.jpg',
                                title: 'Unforgettable',
                                type: 'song',
                            },
                            {
                                album: { id: 'MPREb_2', name: 'Spider-Verse' },
                                artists: [{ id: 'UC_artist_songs_test', name: 'Swae Lee' }],
                                duration: '2:38',
                                id: 'vid_more_2',
                                thumbnail: 'https://img.test/2.jpg',
                                title: 'Sunflower',
                                type: 'song',
                            },
                            {
                                id: 'vid_more_video_skip',
                                title: 'Live Video Skip',
                                type: 'video',
                            },
                        ],
                        title: 'Songs',
                    },
                };
            }
            return { data: {} };
        });

        const res = await EchoController.getSongList({
            apiClientProps,
            query: {
                albumArtistIds: ['UC_artist_songs_test'],
                limit: 25,
                sortBy: SongListSort.ID,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
        });

        expect(res.items.map((s) => s.id)).toEqual(['vid_inline_1', 'vid_more_2']);
        expect(res.totalRecordCount).toBe(2);
    });

    it('getArtistRadio seeds /next with videoId from artist top songs instead of channel playlistId', async () => {
        axiosGetMock.mockImplementation(async (url: string, config?: any) => {
            if (url.endsWith('/artist/UC_radio_artist')) {
                return {
                    data: {
                        artist: { id: 'UC_radio_artist', title: 'Metro Boomin' },
                        sections: [
                            {
                                items: [
                                    {
                                        artists: [{ id: 'UC_radio_artist', name: 'Metro Boomin' }],
                                        duration: '3:30',
                                        id: 'seed_vid_123',
                                        title: 'Superhero',
                                        type: 'song',
                                    },
                                ],
                                title: 'Songs',
                                type: 'top_songs',
                            },
                        ],
                    },
                };
            }
            if (url.endsWith('/next')) {
                expect(config?.params?.videoId).toBe('seed_vid_123');
                expect(config?.params?.playlistId).toBeUndefined();
                return {
                    data: {
                        items: [
                            {
                                artists: [{ id: 'UC_radio_artist', name: 'Metro Boomin' }],
                                duration: '3:30',
                                id: 'seed_vid_123',
                                title: 'Superhero',
                                type: 'song',
                            },
                            {
                                artists: [{ id: 'UC_radio_artist', name: 'Metro Boomin' }],
                                duration: '3:20',
                                id: 'radio_vid_456',
                                title: 'Creepin',
                                type: 'song',
                            },
                        ],
                    },
                };
            }
            return { data: {} };
        });

        const radio = await EchoController.getArtistRadio({
            apiClientProps,
            query: {
                artistId: 'UC_radio_artist',
                count: 5,
            },
        });

        expect(radio.map((s) => s.id)).toEqual(['seed_vid_123', 'radio_vid_456']);
    });

    it('getAlbumArtistDetail and getPlaylistDetail hydrate live artist & playlist details', async () => {
        axiosGetMock.mockResolvedValueOnce({
            data: {
                artists: [{ id: 'UC_detail_art', name: 'The Weeknd' }],
                duration: 200,
                durationText: '3:20',
                explicit: false,
                id: 'vid_pl_1',
                thumbnail: 'https://img.test/s1.jpg',
                title: 'Blinding Lights',
                type: 'song',
            },
        });
        const songA = await EchoController.getSongDetail({
            apiClientProps,
            query: { id: 'vid_pl_1' },
        });

        const created = await EchoController.createPlaylist({
            apiClientProps,
            body: {
                comment: 'Night drive tracks',
                name: 'After Hours Mix',
                public: false,
            },
        });
        await EchoController.uploadPlaylistImage({
            apiClientProps,
            body: { image: new Uint8Array([0x89, 0x50, 0x4e, 0x47]) },
            query: { id: created!.id },
        });
        await EchoController.addToPlaylist({
            apiClientProps,
            body: { songId: [songA.id] },
            query: { id: created!.id },
        });

        const playlistDetail = await EchoController.getPlaylistDetail({
            apiClientProps,
            query: { id: created!.id },
        });

        expect(playlistDetail.name).toBe('After Hours Mix');
        expect(playlistDetail.description).toBe('Night drive tracks');
        expect(playlistDetail.imageUrl).toMatch(/^data:image\/png;base64,/);
        expect(playlistDetail.songCount).toBe(1);
        expect(playlistDetail.duration).toBe(songA.duration);

        axiosGetMock.mockResolvedValueOnce({
            data: {
                artist: {
                    id: 'UC_detail_art',
                    thumbnail: 'https://img.test/weeknd.jpg',
                    title: 'The Weeknd',
                },
                description: 'Canadian singer-songwriter.',
                sections: [
                    {
                        items: [
                            {
                                browseId: 'MPREb_ah',
                                id: 'MPREb_ah',
                                title: 'After Hours',
                                type: 'album',
                            },
                        ],
                        title: 'Albums',
                        type: 'albums',
                    },
                ],
            },
        });

        const artistDetail = await EchoController.getAlbumArtistDetail({
            apiClientProps,
            query: { id: 'UC_detail_art' },
        });

        expect(artistDetail.name).toBe('The Weeknd');
        expect(artistDetail.biography).toBe('Canadian singer-songwriter.');
        expect(artistDetail.imageUrl).toBe('https://img.test/weeknd.jpg');
    });
});
