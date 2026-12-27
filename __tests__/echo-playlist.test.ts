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
    cacheEchoSongs,
    EchoController,
    getCachedEchoPlaylistDetail,
    getCachedEchoSong,
    resolveAutoPlaylistCovers,
    resolvePlaylistAutoCoverMeta,
} from '../src/renderer/api/echo/echo-controller';
import {
    mapEchoSongToFeishinSong,
    SERVER_ID_ECHO,
} from '../src/renderer/api/echo/echo-data-adapter';
import { DEFAULT_ECHO_SERVER } from '../src/renderer/store/auth.store';
import { PlaylistListSort, SortOrder } from '../src/shared/types/domain-types';
import { ServerFeature } from '../src/shared/types/features-types';

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);

describe('Echo Playlist Lifecycle & Cover Persistence', () => {
    const storeMap = new Map<string, string>();
    const apiClientProps = { serverId: SERVER_ID_ECHO };

    beforeEach(() => {
        storeMap.clear();
        axiosGetMock.mockReset();

        vi.stubGlobal('window', {
            dispatchEvent: vi.fn(),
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

    it('advertises PLAYLIST_IMAGE_UPLOAD feature on DEFAULT_ECHO_SERVER and EchoController.getServerInfo', async () => {
        expect(DEFAULT_ECHO_SERVER.features[ServerFeature.PLAYLIST_IMAGE_UPLOAD]).toEqual([1]);

        const serverInfo = await EchoController.getServerInfo({ apiClientProps });
        expect(serverInfo.features[ServerFeature.PLAYLIST_IMAGE_UPLOAD]).toEqual([1]);
    });

    it('creates a playlist, uploads a local image cover, and preserves it when tracks are added or removed', async () => {
        const created = await EchoController.createPlaylist({
            apiClientProps,
            body: { comment: 'Night drive mix', name: 'Midnight' },
        });
        expect(created?.id).toMatch(/^pl_/);

        await EchoController.uploadPlaylistImage?.({
            apiClientProps,
            body: { image: PNG_BYTES },
            query: { id: created!.id },
        });

        let detail = await EchoController.getPlaylistDetail({
            apiClientProps,
            query: { id: created!.id },
        });
        expect(detail.uploadedImage).toMatch(/^data:image\/png;base64,/);
        expect(detail.imageUrl).toBe(detail.uploadedImage);

        axiosGetMock.mockImplementation(async (url: string) => {
            if (url.endsWith('/song/vid-1')) {
                return {
                    data: {
                        artists: [{ id: 'UC1', name: 'Artist One' }],
                        duration: 180,
                        explicit: false,
                        id: 'vid-1',
                        thumbnail: 'https://i.ytimg.com/vi/vid-1/hqdefault.jpg',
                        title: 'First Track',
                    },
                };
            }
            if (url.endsWith('/song/vid-2')) {
                return {
                    data: {
                        artists: [{ id: 'UC2', name: 'Artist Two' }],
                        duration: 210,
                        explicit: true,
                        id: 'vid-2',
                        thumbnail: 'https://i.ytimg.com/vi/vid-2/hqdefault.jpg',
                        title: 'Second Track',
                    },
                };
            }
            throw new Error(`Unexpected url: ${url}`);
        });

        await EchoController.addToPlaylist({
            apiClientProps,
            body: { songId: ['vid-1', 'vid-2'] },
            query: { id: created!.id },
        });

        detail = await EchoController.getPlaylistDetail({
            apiClientProps,
            query: { id: created!.id },
        });
        expect(detail.songCount).toBe(2);
        expect(detail.duration).toBe(390000);
        // Must preserve custom local uploaded cover rather than overwriting with song cover
        expect(detail.imageUrl).toBe(detail.uploadedImage);
        expect(getCachedEchoPlaylistDetail(created!.id)?.imageUrl).toBe(detail.uploadedImage);

        const list = await EchoController.getPlaylistList({
            apiClientProps,
            query: {
                sortBy: PlaylistListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
        });
        expect(list.items[0].imageUrl).toBe(detail.uploadedImage);

        // Removing custom image reverts cover cleanly to track 0 artwork
        await EchoController.deletePlaylistImage?.({
            apiClientProps,
            query: { id: created!.id },
        });

        detail = await EchoController.getPlaylistDetail({
            apiClientProps,
            query: { id: created!.id },
        });
        expect(detail.uploadedImage).toBeUndefined();
        expect(detail.imageUrl).toContain('vid-1');
    });

    it('supports duplicate removal by playlistItemId, reordering tracks, and clean deletion', async () => {
        const created = await EchoController.createPlaylist({
            apiClientProps,
            body: { name: 'Reorder Test' },
        });
        const playlistId = created!.id;

        axiosGetMock.mockImplementation(async (url: string) => {
            const id = url.split('/').pop()!;
            return {
                data: {
                    artists: [{ id: 'UC1', name: 'Tester' }],
                    duration: id === 's1' ? 100 : 200,
                    explicit: false,
                    id,
                    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
                    title: `Track ${id}`,
                },
            };
        });

        await EchoController.addToPlaylist({
            apiClientProps,
            body: { songId: ['s1', 's2', 's1'] },
            query: { id: playlistId },
        });

        let songsRes = await EchoController.getPlaylistSongList({
            apiClientProps,
            query: { id: playlistId },
        });
        expect(songsRes.items).toHaveLength(3);
        expect(songsRes.items[0].playlistItemId).not.toBe(songsRes.items[2].playlistItemId);

        // Reorder: move track 2 (s1 copy) to index 0
        await EchoController.movePlaylistItem?.({
            apiClientProps,
            query: {
                endingIndex: 0,
                playlistId,
                startingIndex: 2,
                trackId: songsRes.items[2].playlistItemId!,
            },
        });

        songsRes = await EchoController.getPlaylistSongList({
            apiClientProps,
            query: { id: playlistId },
        });
        expect(songsRes.items.map((s) => s.id)).toEqual(['s1', 's1', 's2']);

        // Remove only the first occurrence by its unique playlistItemId
        await EchoController.removeFromPlaylist({
            apiClientProps,
            query: {
                id: playlistId,
                songId: [songsRes.items[0].playlistItemId!],
            },
        });

        songsRes = await EchoController.getPlaylistSongList({
            apiClientProps,
            query: { id: playlistId },
        });
        expect(songsRes.items.map((s) => s.id)).toEqual(['s1', 's2']);

        // Delete playlist cleans storage and cache
        await EchoController.deletePlaylist({
            apiClientProps,
            query: { id: playlistId },
        });
        expect(getCachedEchoPlaylistDetail(playlistId)).toBeUndefined();
        expect(await EchoController.getPlaylistListCount({ apiClientProps, query: {} })).toBe(0);
    });

    it('adds pre-cached songs immediately without network calls and resolves uncached ids in parallel', async () => {
        const created = await EchoController.createPlaylist({
            apiClientProps,
            body: { name: 'Instant Add' },
        });
        const playlistId = created!.id;

        const preCached = mapEchoSongToFeishinSong({
            artists: [{ id: 'UC_PRE', name: 'Instant Artist' }],
            duration: 195,
            explicit: false,
            id: 'pre-1',
            thumbnail: 'https://i.ytimg.com/vi/pre-1/hqdefault.jpg',
            title: 'Instant Track',
        });
        cacheEchoSongs(preCached);
        expect(getCachedEchoSong('pre-1')?.name).toBe('Instant Track');

        await EchoController.addToPlaylist({
            apiClientProps,
            body: { songId: ['pre-1'] },
            query: { id: playlistId },
        });

        expect(axiosGetMock).not.toHaveBeenCalled();

        const songsRes = await EchoController.getPlaylistSongList({
            apiClientProps,
            query: { id: playlistId },
        });
        expect(songsRes.items).toHaveLength(1);
        expect(songsRes.items[0].name).toBe('Instant Track');
        expect(songsRes.items[0].artistName).toBe('Instant Artist');

        axiosGetMock.mockImplementation(async (url: string) => {
            const id = url.split('/').pop()!;
            return {
                data: {
                    artists: [{ id: 'UC_NET', name: 'Net Artist' }],
                    duration: 120,
                    explicit: false,
                    id,
                    thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
                    title: `Fetched ${id}`,
                },
            };
        });

        await EchoController.addToPlaylist({
            apiClientProps,
            body: { songId: ['net-1', 'net-2'] },
            query: { id: playlistId },
        });

        expect(axiosGetMock).toHaveBeenCalledTimes(2);
        const updatedSongsRes = await EchoController.getPlaylistSongList({
            apiClientProps,
            query: { id: playlistId },
        });
        expect(updatedSongsRes.items.map((s) => s.id)).toEqual(['pre-1', 'net-1', 'net-2']);
    });

    it('keeps AddToPlaylistContextModal checkbox onChange free of preventDefault so DOM checked stays in sync with form state', () => {
        const modalSource = readFileSync(
            join(
                process.cwd(),
                'src/renderer/features/playlists/components/add-to-playlist-context-modal.tsx',
            ),
            'utf8',
        );
        const checkboxMatch = modalSource.match(/<Checkbox[\s\S]*?\/>/);
        expect(checkboxMatch).not.toBeNull();
        expect(checkboxMatch![0]).not.toContain('preventDefault');
        expect(checkboxMatch![0]).toContain('handleCheckboxChange');
    });

    it('uses single cover for 1-3 unique songs, 4-tile collage at 4+ unique songs, excludes duplicate songs, and honors user custom image', async () => {
        const makeTrack = (id: string, img: string) =>
            mapEchoSongToFeishinSong({
                artists: [{ id: `art-${id}`, name: `Artist ${id}` }],
                duration: 180,
                explicit: false,
                id,
                thumbnail: img,
                title: `Track ${id}`,
            });

        const s1 = makeTrack('t1', 'https://img.example/1.jpg');
        const s2 = makeTrack('t2', 'https://img.example/2.jpg');
        const s3 = makeTrack('t3', 'https://img.example/3.jpg');
        const s4 = makeTrack('t4', 'https://img.example/4.jpg');
        const s5 = makeTrack('t5', 'https://img.example/5.jpg');
        const s1Duplicate = makeTrack('t1', 'https://img.example/1.jpg');
        const s2SameCoverDifferentId = makeTrack('t2b', 'https://img.example/2.jpg');

        cacheEchoSongs([s1, s2, s3, s4, s5]);

        // Duplicate instances of the same song do not fill collage slots,
        // while distinct songs that happen to share album artwork still count.
        expect(resolveAutoPlaylistCovers([s1, s1Duplicate, s2, s3])).toEqual([
            'https://img.example/1.jpg',
            'https://img.example/2.jpg',
            'https://img.example/3.jpg',
        ]);
        expect(
            resolveAutoPlaylistCovers([s1, s1Duplicate, s2, s2SameCoverDifferentId, s3]),
        ).toEqual([
            'https://img.example/1.jpg',
            'https://img.example/2.jpg',
            'https://img.example/2.jpg',
            'https://img.example/3.jpg',
        ]);

        // 1 to 3 unique covers -> single first cover (no collage)
        const meta3 = resolvePlaylistAutoCoverMeta({ id: 'pl_test', uploadedImage: undefined }, [
            s1,
            s1Duplicate,
            s2,
            s3,
        ]);
        expect(meta3.imageUrl).toBe('https://img.example/1.jpg');
        expect(meta3.coverCollageUrls).toBeUndefined();

        // 4+ unique covers -> 2x2 collage of the first 4 distinct songs
        const created = await EchoController.createPlaylist({
            apiClientProps,
            body: { name: 'Collage Mix' },
        });
        const plId = created!.id;

        await EchoController.addToPlaylist({
            apiClientProps,
            body: { songId: [s1.id, s2.id, s3.id] },
            query: { id: plId },
        });
        let detail = await EchoController.getPlaylistDetail({
            apiClientProps,
            query: { id: plId },
        });
        expect(detail.imageUrl).toBe('https://img.example/1.jpg');
        expect(detail.coverCollageUrls).toBeUndefined();

        await EchoController.addToPlaylist({
            apiClientProps,
            body: { songId: [s4.id, s5.id] },
            query: { id: plId },
        });
        detail = await EchoController.getPlaylistDetail({
            apiClientProps,
            query: { id: plId },
        });
        expect(detail.imageUrl).toBe('https://img.example/1.jpg');
        expect(detail.coverCollageUrls).toEqual([
            'https://img.example/1.jpg',
            'https://img.example/2.jpg',
            'https://img.example/3.jpg',
            'https://img.example/4.jpg',
        ]);

        // Custom user image always overrides auto collage; removing it restores the 4-tile collage
        await EchoController.uploadPlaylistImage({
            apiClientProps,
            body: { image: PNG_BYTES },
            query: { id: plId },
        });
        detail = await EchoController.getPlaylistDetail({
            apiClientProps,
            query: { id: plId },
        });
        expect(detail.imageUrl).toMatch(/^data:image\/png;base64,/);
        expect(detail.coverCollageUrls).toBeUndefined();

        await EchoController.deletePlaylistImage({
            apiClientProps,
            query: { id: plId },
        });
        detail = await EchoController.getPlaylistDetail({
            apiClientProps,
            query: { id: plId },
        });
        expect(detail.imageUrl).toBe('https://img.example/1.jpg');
        expect(detail.coverCollageUrls).toEqual([
            'https://img.example/1.jpg',
            'https://img.example/2.jpg',
            'https://img.example/3.jpg',
            'https://img.example/4.jpg',
        ]);
    });

    it('parses durationText into milliseconds when Echo song duration is missing', () => {
        const mapped = mapEchoSongToFeishinSong({
            artists: [{ id: 'UC_1', name: 'Justice' }],
            duration: null,
            durationText: '3:45',
            explicit: false,
            id: 'vid_dur_1',
            thumbnail: null,
            title: 'Neverender',
            type: 'song',
        });
        expect(mapped.duration).toBe(225_000);
    });
});
