import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { axiosGetMock } = vi.hoisted(() => ({
    axiosGetMock: vi.fn(),
}));

vi.mock('axios', () => ({
    default: {
        get: axiosGetMock,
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
vi.mock(
    '/@/renderer/api/echo/echo-data-adapter',
    async () => import('../src/renderer/api/echo/echo-data-adapter'),
);
vi.mock(
    '/@/renderer/features/lyrics/api/lyrics-utils',
    async () => import('../src/renderer/features/lyrics/api/lyrics-utils'),
);

import {
    EchoController,
    fetchEchoLocalLibrary,
    getEchoFavoriteAlbumsList,
    getEchoFavoriteArtistsList,
    getEchoFavoriteSongIds,
    getEchoFavoriteSongsList,
    getEchoStreamUrl,
    getEchoUserPlaylistsList,
    isEchoAlbumFavorite,
    isEchoArtistFavorite,
    isEchoSongFavorite,
    toggleEchoFavoriteAlbum,
    toggleEchoFavoriteArtist,
    toggleEchoFavoriteSong,
} from '../src/renderer/api/echo/echo-controller';
import {
    mapEchoSongToFeishinSong,
    SERVER_ID_ECHO,
} from '../src/renderer/api/echo/echo-data-adapter';
import { AlbumListSort, LibraryItem, SortOrder } from '../src/shared/types/domain-types';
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
        expect(playlistsSource).toContain('coverColor="#5300a3"');
        expect(playlistsSource).toContain('playlistFilled');
        expect(playlistsSource).not.toContain('searchInput');
        expect(playlistsSource).not.toContain('sortSelect');
        expect(playlistsSource).not.toContain('Recently added');

        expect(enLocale.page.folderList.title).toBe('Local');
        expect(enLocale.page.sidebar.folders).toBe('Local');
    });
});
