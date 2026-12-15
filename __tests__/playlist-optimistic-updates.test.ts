import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { cacheEchoSongsMock, getCachedEchoSongMock, playerStateMock } = vi.hoisted(() => ({
    cacheEchoSongsMock: vi.fn(),
    getCachedEchoSongMock: vi.fn(),
    playerStateMock: {
        getCurrentSong: vi.fn(),
        getQueue: vi.fn(),
    },
}));

vi.mock('/@/renderer/api/echo/echo-controller', () => ({
    cacheEchoSongs: cacheEchoSongsMock,
    getCachedEchoSong: getCachedEchoSongMock,
    resolvePlaylistAutoCoverMeta: (
        playlist: { id: string; uploadedImage?: string },
        songs: Array<{ id?: string; imageId?: null | string; imageUrl?: null | string }>,
    ) => {
        if (playlist.uploadedImage) {
            return {
                coverCollageUrls: undefined,
                imageId: playlist.id,
                imageUrl: playlist.uploadedImage,
            };
        }
        const firstSong = songs.find((s) => Boolean(s?.imageUrl));
        const seenSongIds = new Set<string>();
        const uniqueUrls: string[] = [];
        for (const s of songs) {
            const url = s?.imageUrl?.trim();
            if (!url) continue;
            if (s.id && seenSongIds.has(s.id)) continue;
            if (s.id) seenSongIds.add(s.id);
            uniqueUrls.push(url);
            if (uniqueUrls.length >= 4) break;
        }
        return {
            coverCollageUrls: uniqueUrls.length >= 4 ? uniqueUrls.slice(0, 4) : undefined,
            imageId: firstSong?.imageId || null,
            imageUrl: firstSong?.imageUrl || null,
        };
    },
}));

vi.mock('/@/renderer/store/player.store', () => ({
    usePlayerStoreBase: {
        getState: () => playerStateMock,
    },
}));

vi.mock('/@/renderer/components/item-list/helpers/item-list-infinite-loader', () => ({
    infiniteLoaderDataQueryKey: (serverId: string, itemType: string) =>
        [serverId, 'item-list-infinite-loader', itemType] as const,
}));

vi.mock('/@/renderer/api/query-keys', () => ({
    queryKeys: {
        playlists: {
            count: (serverId: string) => [serverId, 'playlists', 'count'] as const,
            detail: (serverId: string, id?: string) =>
                id
                    ? ([serverId, 'playlists', id, 'detail'] as const)
                    : ([serverId, 'playlists', 'detail'] as const),
            list: (serverId: string) => [serverId, 'playlists', 'list'] as const,
            songList: (serverId: string, id?: string) =>
                id
                    ? ([serverId, 'playlists', 'songList', id] as const)
                    : ([serverId, 'playlists', 'songList'] as const),
            songListIds: (serverId: string, id: string) =>
                [serverId, 'playlists', 'songListIds', id] as const,
        },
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

import {
    applyAddToPlaylistOptimisticUpdates,
    invalidatePlaylistQueries,
    restorePlaylistQueryData,
} from '../src/renderer/features/playlists/mutations/playlist-optimistic-updates';
import { LibraryItem, Playlist, ServerType, Song } from '../src/shared/types/domain-types';

const makeSong = (id: string, duration = 180_000): Song =>
    ({
        _itemType: LibraryItem.SONG,
        _serverId: 'echo-music',
        _serverType: ServerType.SUBSONIC,
        album: 'Test Album',
        albumArtists: [{ id: 'ar1', imageId: null, imageUrl: null, name: 'Test Artist' }],
        albumId: 'al1',
        artistName: 'Test Artist',
        artists: [{ id: 'ar1', imageId: null, imageUrl: null, name: 'Test Artist' }],
        bitDepth: null,
        bitRate: null,
        bpm: null,
        channels: null,
        comment: null,
        compilation: null,
        container: null,
        createdAt: '',
        discNumber: 1,
        discSubtitle: null,
        duration,
        explicitStatus: null,
        gain: null,
        genres: [],
        id,
        imageId: `img_${id}`,
        imageUrl: `https://example.com/${id}.jpg`,
        lastPlayedAt: null,
        lyrics: null,
        name: `Track ${id}`,
        participants: null,
        path: null,
        peak: null,
        playCount: 0,
        releaseDate: null,
        releaseYear: null,
        sampleRate: null,
        size: 0,
        tags: null,
        trackNumber: 1,
        updatedAt: '',
        userFavorite: false,
        userRating: null,
    }) as unknown as Song;

const makePlaylist = (id: string): Playlist =>
    ({
        _itemType: LibraryItem.PLAYLIST,
        _serverId: 'echo-music',
        _serverType: ServerType.SUBSONIC,
        blurHash: null,
        description: null,
        dominantColor: null,
        duration: 0,
        evaluatedAt: null,
        genres: [],
        id,
        imageId: null,
        imageUrl: null,
        name: 'My Mix',
        owner: 'echo',
        ownerId: 'echo-user',
        public: false,
        size: null,
        songCount: 0,
        thumbHash: null,
    }) as unknown as Playlist;

describe('Playlist Live Optimistic Updates', () => {
    let queryClient: QueryClient;

    beforeEach(() => {
        queryClient = new QueryClient();
        cacheEchoSongsMock.mockReset();
        getCachedEchoSongMock.mockReset();
        playerStateMock.getCurrentSong.mockReset();
        playerStateMock.getQueue.mockReset();
    });

    afterEach(() => {
        queryClient.clear();
    });

    it('immediately appends resolved songs and updates detail, list, ids, and infinite loader caches synchronously', () => {
        const serverId = 'echo-music';
        const playlistId = 'pl_live';
        const song1 = makeSong('s1', 210_000);
        const queueSong2 = makeSong('s2', 90_000);

        getCachedEchoSongMock.mockImplementation((id: string) => (id === 's1' ? song1 : undefined));
        playerStateMock.getCurrentSong.mockReturnValue(undefined);
        playerStateMock.getQueue.mockReturnValue({ groups: [], items: [queueSong2] });

        queryClient.setQueryData([serverId, 'playlists', 'songList', playlistId], {
            items: [],
            startIndex: 0,
            totalRecordCount: 0,
        });
        queryClient.setQueryData([serverId, 'playlists', 'songListIds', playlistId], {
            items: [],
            startIndex: 0,
            totalRecordCount: 0,
        });
        queryClient.setQueryData(
            [serverId, 'playlists', playlistId, 'detail', { id: playlistId }],
            makePlaylist(playlistId),
        );
        queryClient.setQueryData([serverId, 'playlists', 'list', { sortBy: 'name' }], {
            items: [makePlaylist(playlistId)],
            startIndex: 0,
            totalRecordCount: 1,
        });
        queryClient.setQueryData([serverId, 'item-list-infinite-loader', LibraryItem.PLAYLIST], {
            dataMap: new Map([[0, makePlaylist(playlistId)]]),
            idToIndexMap: new Map([[playlistId, 0]]),
            pagesLoaded: { 0: true },
            version: 1,
        });

        const snapshot = applyAddToPlaylistOptimisticUpdates(queryClient, {
            apiClientProps: { serverId },
            body: { songId: ['s1', 's2'] },
            query: { id: playlistId },
        });

        expect(cacheEchoSongsMock).toHaveBeenCalledWith([song1, queueSong2]);

        const songList = queryClient.getQueryData<any>([
            serverId,
            'playlists',
            'songList',
            playlistId,
        ]);
        expect(songList.items.map((s: Song) => s.id)).toEqual(['s1', 's2']);
        expect(songList.totalRecordCount).toBe(2);

        const detail = queryClient.getQueryData<Playlist>([
            serverId,
            'playlists',
            playlistId,
            'detail',
            { id: playlistId },
        ]);
        expect(detail?.songCount).toBe(2);
        expect(detail?.duration).toBe(300_000);
        expect(detail?.imageUrl).toBe('https://example.com/s1.jpg');

        const list = queryClient.getQueryData<any>([
            serverId,
            'playlists',
            'list',
            { sortBy: 'name' },
        ]);
        expect(list.items[0].songCount).toBe(2);
        expect(list.items[0].imageUrl).toBe('https://example.com/s1.jpg');

        const inf = queryClient.getQueryData<any>([
            serverId,
            'item-list-infinite-loader',
            LibraryItem.PLAYLIST,
        ]);
        expect(inf.dataMap.get(0).songCount).toBe(2);
        expect(inf.version).toBe(2);

        // Rollback cleanly restores all caches on error
        restorePlaylistQueryData(queryClient, snapshot);
        const restoredList = queryClient.getQueryData<any>([
            serverId,
            'playlists',
            'songList',
            playlistId,
        ]);
        expect(restoredList.items).toEqual([]);
        expect(
            queryClient.getQueryData<Playlist>([
                serverId,
                'playlists',
                playlistId,
                'detail',
                { id: playlistId },
            ])?.songCount,
        ).toBe(0);
    });

    it('invalidates playlist count alongside list, detail, songList, and songListIds', () => {
        const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
        invalidatePlaylistQueries(queryClient, 'echo-music', 'pl_1');

        const invalidatedKeys = invalidateSpy.mock.calls.map((call) => call[0]?.queryKey);
        expect(invalidatedKeys).toContainEqual(['echo-music', 'playlists', 'count']);
        expect(invalidatedKeys).toContainEqual(['echo-music', 'playlists', 'list']);
        expect(invalidatedKeys).toContainEqual(['echo-music', 'playlists', 'songList', 'pl_1']);
        expect(invalidatedKeys).toContainEqual(['echo-music', 'playlists', 'songListIds', 'pl_1']);
        expect(invalidatedKeys).toContainEqual(['echo-music', 'playlists', 'pl_1', 'detail']);
    });
});
