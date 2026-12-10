import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockEndOfQueueHandler, mockManualNextAtEndHandler } = vi.hoisted(() => ({
    mockEndOfQueueHandler: vi.fn(),
    mockManualNextAtEndHandler: vi.fn(),
}));

vi.mock(
    '/@/shared/api/jellyfin/jellyfin-types',
    async () => import('../src/shared/api/jellyfin/jellyfin-types'),
);
vi.mock(
    '/@/shared/api/navidrome/navidrome-types',
    async () => import('../src/shared/api/navidrome/navidrome-types'),
);
vi.mock('/@/shared/types/features-types', async () => import('../src/shared/types/features-types'));
vi.mock('/@/shared/types/domain-types', async () => import('../src/shared/types/domain-types'));
vi.mock('/@/shared/types/types', async () => import('../src/shared/types/types'));
vi.mock(
    '/@/shared/utils/youtube-video-id',
    async () => import('../src/shared/utils/youtube-video-id'),
);
vi.mock('/@/renderer/events/events', async () => import('../src/renderer/events/events'));
vi.mock(
    '/@/renderer/events/event-emitter',
    async () => import('../src/renderer/events/event-emitter'),
);
vi.mock('/@/renderer/lib/zustand', async () => import('../src/renderer/lib/zustand'));
vi.mock('/@/renderer/utils/shuffle', async () => import('../src/renderer/utils/shuffle'));
vi.mock('/@/renderer/utils/logger', () => ({
    logger: {
        debug: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
    },
}));
vi.mock(
    '/@/renderer/features/player/engine/playback-context',
    async () => import('../src/renderer/features/player/engine/playback-context'),
);
vi.mock(
    '/@/renderer/features/player/engine/playback-history',
    async () => import('../src/renderer/features/player/engine/playback-history'),
);
vi.mock('/@/renderer/features/radio/hooks/use-radio-player', () => ({
    useRadioStore: {
        getState: () => ({
            metadata: {},
            status: 'stopped',
        }),
    },
}));
vi.mock('/@/renderer/store/settings.store', () => ({
    useSettingsStore: {
        getState: () => ({
            general: {
                resume: false,
                skipButtons: {
                    skipBackwardSeconds: 5,
                    skipForwardSeconds: 5,
                },
                upNextQueue: false,
            },
            playback: {
                webAudio: false,
            },
        }),
    },
}));
vi.mock('/@/renderer/store/timestamp.store', () => ({
    setTimestamp: vi.fn(),
    useTimestampStoreBase: {
        getState: () => ({
            timestamp: 95,
        }),
    },
}));
vi.mock('/@/renderer/store/utils', () => ({
    migratePlayerStorePersist: vi.fn(async () => {}),
    playerStoreStorage: {
        getItem: vi.fn(async () => null),
        removeItem: vi.fn(async () => {}),
        setItem: vi.fn(async () => {}),
    },
}));

import {
    getPlaybackHistorySnapshot,
    resetPlaybackHistoryForTesting,
} from '../src/renderer/features/player/engine/playback-history';
import {
    registerPlaybackResolutionHandlers,
    usePlayerStoreBase,
} from '../src/renderer/store/player.store';
import { LibraryItem, Song } from '../src/shared/types/domain-types';
import { Play, PlayerRepeat, PlayerStatus } from '../src/shared/types/types';

function makeSong(id: string, overrides: Partial<Song> = {}): Song {
    return {
        _itemType: LibraryItem.SONG,
        _serverId: 'echo-music',
        _serverType: 'subsonic' as any,
        album: 'Test Album',
        albumArtists: [{ id: `ar_${id}`, imageUrl: null, name: `Artist ${id}` }],
        albumId: null,
        artistName: `Artist ${id}`,
        artists: [{ id: `ar_${id}`, imageUrl: null, name: `Artist ${id}` }],
        bitDepth: null,
        bitRate: 256,
        bpm: null,
        channels: null,
        comment: null,
        compilation: null,
        container: 'webm',
        createdAt: '2026-01-01T00:00:00Z',
        discNumber: 1,
        discSubtitle: null,
        duration: 180_000,
        explicitStatus: null,
        gain: null,
        genres: [],
        id,
        imageId: id,
        imageUrl: null,
        lastPlayedAt: null,
        name: `Track ${id}`,
        originalYear: null,
        participants: null,
        path: null,
        playCount: 0,
        releaseDate: null,
        releaseYear: 2024,
        size: null,
        tags: null,
        trackNumber: 1,
        updatedAt: '2026-01-01T00:00:00Z',
        userFavorite: false,
        userRating: null,
        ...overrides,
    };
}

describe('Real Zustand usePlayerStoreBase PlaybackContext & Transitions', () => {
    let unregisterHandlers: (() => void) | null = null;

    beforeEach(() => {
        vi.clearAllMocks();
        resetPlaybackHistoryForTesting();
        const store = usePlayerStoreBase.getState();
        store.clearQueue();
        store.setRepeat(PlayerRepeat.NONE);
        unregisterHandlers = registerPlaybackResolutionHandlers({
            onEndOfQueueAutoplay: mockEndOfQueueHandler,
            onManualNextAtEnd: mockManualNextAtEndHandler,
        });
    });

    afterEach(() => {
        unregisterHandlers?.();
        unregisterHandlers = null;
    });

    it('preserves sequential album track order from middle start through completion and bumps generation cleanly', () => {
        const albumSongs = [1, 2, 3, 4, 5].map((n) =>
            makeSong(`alb-${n}`, {
                album: 'Hurry Up Tomorrow',
                albumId: 'MPREb_hut',
                trackNumber: n,
            }),
        );

        const store = usePlayerStoreBase.getState();
        const genBefore = store.playbackContext.generation;

        store.addToQueueByType(albumSongs, Play.NOW, 'alb-3', {
            contextId: 'MPREb_hut',
            contextName: 'Hurry Up Tomorrow',
            type: 'album',
        });

        let state = usePlayerStoreBase.getState();
        expect(state.playbackContext.type).toBe('album');
        expect(state.playbackContext.contextId).toBe('MPREb_hut');
        expect(state.playbackContext.generation).toBe(genBefore + 1);
        expect(state.player.index).toBe(2); // Started at Track 3
        expect(state.getQueueOrder().items.map((s) => s.id)).toEqual([
            'alb-1',
            'alb-2',
            'alb-3',
            'alb-4',
            'alb-5',
        ]);

        // Advance sequentially Track 3 -> Track 4 -> Track 5
        state.mediaAutoNext();
        state = usePlayerStoreBase.getState();
        expect(state.player.index).toBe(3);

        state.mediaAutoNext();
        state = usePlayerStoreBase.getState();
        expect(state.player.index).toBe(4);

        // Final track ends -> stops cleanly without triggering single-song radio handler
        state.mediaAutoNext();
        state = usePlayerStoreBase.getState();
        expect(mockEndOfQueueHandler).not.toHaveBeenCalled();
        expect(state.player.status).toBe(PlayerStatus.STOPPED);
        expect(state.player.index).toBe(0);
    });

    it('triggers recommendation fallback handler at end of single-song queue without prematurely resetting to PAUSED index 0, and preserves context on Play.NEXT', () => {
        const searchedSong = makeSong('yt:searched1');
        const store = usePlayerStoreBase.getState();

        store.addToQueueByType([searchedSong], Play.NOW, 'yt:searched1', {
            contextId: 'yt:searched1',
            contextName: searchedSong.name,
            seedSongId: 'yt:searched1',
            type: 'song',
        });

        let state = usePlayerStoreBase.getState();
        const songGeneration = state.playbackContext.generation;
        expect(state.playbackContext.type).toBe('song');
        expect(state.player.index).toBe(0);

        // Adding an explicit Play.NEXT song preserves the active playbackContext and generation
        store.addToQueueByType([makeSong('yt:upnext')], Play.NEXT);
        state = usePlayerStoreBase.getState();
        expect(state.playbackContext.generation).toBe(songGeneration);
        expect(state.playbackContext.type).toBe('song');
        expect(state.getQueueOrder().items.map((s) => s.id)).toEqual(['yt:searched1', 'yt:upnext']);

        // Advance past yt:searched1 onto yt:upnext
        state.mediaAutoNext();
        state = usePlayerStoreBase.getState();
        expect(state.player.index).toBe(1);
        expect(mockEndOfQueueHandler).not.toHaveBeenCalled();

        // Now yt:upnext finishes at end of queue -> triggers onEndOfQueueAutoplay with current generation & song
        state.mediaAutoNext();
        expect(mockEndOfQueueHandler).toHaveBeenCalledTimes(1);
        expect(mockEndOfQueueHandler).toHaveBeenCalledWith({
            generation: songGeneration,
            song: expect.objectContaining({ id: 'yt:upnext' }),
        });

        // Also test manual Next at end calls onManualNextAtEnd & records track skip
        state.mediaNext(false);
        expect(mockManualNextAtEndHandler).toHaveBeenCalledTimes(1);
        const history = getPlaybackHistorySnapshot();
        expect(history.statsById['yt:upnext']?.skipCount).toBe(1);
    });

    it('switches cleanly between Album -> Individual Song -> Playlist -> Album and clears stale continuation on every switch', () => {
        const store = usePlayerStoreBase.getState();

        // 1. Song context with active continuation
        store.addToQueueByType([makeSong('yt:s1')], Play.NOW, 'yt:s1', {
            contextId: 'yt:s1',
            seedSongId: 'yt:s1',
            type: 'song',
        });
        const songGen = usePlayerStoreBase.getState().playbackContext.generation;
        store.setPlaybackContextContinuation(songGen, 'cont-abc', 'yt:s1');
        expect(usePlayerStoreBase.getState().playbackContext.continuation).toBe('cont-abc');

        // 2. Switch to Playlist -> wipes stale continuation & song queue
        store.addToQueueByType([makeSong('pl-1'), makeSong('pl-2')], Play.NOW, 'pl-1', {
            contextId: 'playlist-id',
            type: 'playlist',
        });
        let state = usePlayerStoreBase.getState();
        expect(state.playbackContext.type).toBe('playlist');
        expect(state.playbackContext.continuation).toBeNull();
        expect(state.playbackContext.generation).toBe(songGen + 1);
        expect(state.getQueueOrder().items.map((s) => s.id)).toEqual(['pl-1', 'pl-2']);

        // Late continuation update from stale songGen is ignored!
        store.setPlaybackContextContinuation(songGen, 'late-stale-cont', 'yt:s1');
        expect(usePlayerStoreBase.getState().playbackContext.continuation).toBeNull();

        // 3. Switch to Album -> wipes playlist queue cleanly
        store.addToQueueByType(
            [makeSong('a1', { albumId: 'MPREb_new' }), makeSong('a2', { albumId: 'MPREb_new' })],
            Play.NOW,
            'a1',
            { contextId: 'MPREb_new', type: 'album' },
        );
        state = usePlayerStoreBase.getState();
        expect(state.playbackContext.type).toBe('album');
        expect(state.playbackContext.generation).toBe(songGen + 2);
        expect(state.getQueueOrder().items.map((s) => s.id)).toEqual(['a1', 'a2']);
    });
});
