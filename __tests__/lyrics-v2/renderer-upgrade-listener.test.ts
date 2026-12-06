import { beforeEach, describe, expect, it, vi } from 'vitest';

const queryStore = new Map<string, any>();
let upgradeCallback: ((data: { payload: any; trackKey: string }) => void) | null = null;
const getLyricsV2Mock = vi.fn();

(globalThis as Record<string, unknown>).window = {
    api: {
        lyrics: {
            getLyricsV2: getLyricsV2Mock,
            onBackgroundUpgradeV2: vi.fn(
                (cb: (data: { payload: any; trackKey: string }) => void) => {
                    upgradeCallback = cb;
                    return () => {
                        upgradeCallback = null;
                    };
                },
            ),
        },
    },
};

vi.mock('is-electron', () => ({ default: () => true }));
vi.mock('/@/renderer/api', () => ({ api: { controller: {} } }));
vi.mock('/@/renderer/api/query-keys', () => ({
    queryKeys: {
        songs: {
            lyrics: (serverId: string, query: unknown) => ['songs', 'lyrics', serverId, query],
            lyricsByRemoteId: (query: unknown) => ['songs', 'lyricsByRemoteId', query],
            lyricsSearch: (query: unknown) => ['songs', 'lyricsSearch', query],
        },
    },
}));
vi.mock('/@/renderer/features/lyrics/api/lyrics-utils', () => ({
    getDefaultStructuredIndex: () => 0,
    parseLrcToSynchronizedLyrics: () => [],
}));
vi.mock('/@/renderer/lib/react-query', () => ({
    queryClient: {
        getQueryData: (key: unknown) => queryStore.get(JSON.stringify(key)),
        setQueryData: (key: unknown, updater: unknown) => {
            const k = JSON.stringify(key);
            const prev = queryStore.get(k);
            const next = typeof updater === 'function' ? updater(prev) : updater;
            queryStore.set(k, next);
            return next;
        },
    },
}));
vi.mock('/@/renderer/store', () => ({
    getServerById: () => null,
    useSettingsStore: {
        getState: () => ({
            lyrics: {
                fetch: true,
                preferLocalLyrics: false,
            },
        }),
    },
}));
vi.mock('/@/shared/api/utils', () => ({
    hasFeature: () => false,
}));
vi.mock('/@/shared/types/features-types', () => ({
    ServerFeature: {
        LYRICS_MULTIPLE_STRUCTURED: 'LYRICS_MULTIPLE_STRUCTURED',
        LYRICS_SINGLE_STRUCTURED: 'LYRICS_SINGLE_STRUCTURED',
    },
}));
vi.mock('/@/shared/utils/youtube-video-id', () => ({
    ECHO_SERVER_ID: 'echo-local',
    resolveSongVideoId: () => undefined,
}));

describe('Renderer singleton background upgrade listener & miss staleTime', () => {
    beforeEach(() => {
        queryStore.clear();
        getLyricsV2Mock.mockReset();
    });

    it('upgrades hash-keyed query from null/miss to ready without wildcard cross-song bleed', async () => {
        const { lyricsQueries } = await import('../../src/renderer/features/lyrics/api/lyrics-api');

        const songA: any = {
            artistName: 'The Weeknd',
            artists: [{ id: 'a1', name: 'The Weeknd' }],
            duration: 240,
            id: 'song-a',
            name: 'Faith',
        };
        const songB: any = {
            artistName: 'Daft Punk',
            artists: [{ id: 'a2', name: 'Daft Punk' }],
            duration: 210,
            id: 'song-b',
            name: 'Instant Crush',
        };

        getLyricsV2Mock
            .mockResolvedValueOnce({ kind: 'not_found', trackKey: 'hash:song-a-hash' })
            .mockResolvedValueOnce({ kind: 'not_found', trackKey: 'hash:song-b-hash' });

        const optsA = lyricsQueries.songLyrics(
            { query: { songId: 'song-a' }, serverId: 's1' },
            songA,
        );
        const resA = await (optsA.queryFn as (ctx: { signal: AbortSignal }) => Promise<any>)({
            signal: new AbortController().signal,
        });
        queryStore.set(JSON.stringify(optsA.queryKey), resA);

        const optsB = lyricsQueries.songLyrics(
            { query: { songId: 'song-b' }, serverId: 's1' },
            songB,
        );
        const resB = await (optsB.queryFn as (ctx: { signal: AbortSignal }) => Promise<any>)({
            signal: new AbortController().signal,
        });
        queryStore.set(JSON.stringify(optsB.queryKey), resB);

        expect(resA.selected).toBeNull();
        expect(resB.selected).toBeNull();
        expect(typeof optsA.staleTime).toBe('function');
        const staleFn = optsA.staleTime as (q: { state: { data?: any } }) => number;
        expect(staleFn({ state: { data: resA } })).toBe(15_000);
        expect(staleFn({ state: { data: { ...resA, selected: { lyrics: [] } } } })).toBe(Infinity);

        expect(upgradeCallback).not.toBeNull();
        upgradeCallback!({
            payload: {
                kind: 'ready',
                provider: 'BetterLyrics',
                score: { total: 99 },
                synced: true,
                syncedLyrics: [{ startMs: 12_000, text: 'Light blinds my eyes' }],
                syncLevel: 'word',
                trackKey: 'hash:song-a-hash',
                wordSynced: true,
            },
            trackKey: 'hash:song-a-hash',
        });

        const updatedA = queryStore.get(JSON.stringify(optsA.queryKey));
        const updatedB = queryStore.get(JSON.stringify(optsB.queryKey));
        expect(updatedA.selected?.source).toBe('BetterLyrics');
        expect(updatedB.selected).toBeNull();
    });
});
