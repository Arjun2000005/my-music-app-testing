import type { QueryClient } from '@tanstack/react-query';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const {
    mockFetchEchoNextRadio,
    mockFetchEchoRelatedPage,
    mockGetEchoAlbumPlaylistId,
    mockGetEchoAllPlaylistSongs,
    mockGetEchoFavoriteSongsList,
    mockGetEchoPlayHistory,
    mockGetTopSongs,
    mockInnertubeNext,
    mockUsePlayerStoreBase,
} = vi.hoisted(() => ({
    mockFetchEchoNextRadio: vi.fn(),
    mockFetchEchoRelatedPage: vi.fn(),
    mockGetEchoAlbumPlaylistId: vi.fn(),
    mockGetEchoAllPlaylistSongs: vi.fn(),
    mockGetEchoFavoriteSongsList: vi.fn(),
    mockGetEchoPlayHistory: vi.fn(),
    mockGetTopSongs: vi.fn(),
    mockInnertubeNext: vi.fn(),
    mockUsePlayerStoreBase: {
        getState: vi.fn(),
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
vi.mock('/@/shared/types/features-types', async () => import('../src/shared/types/features-types'));
vi.mock('/@/shared/types/domain-types', async () => import('../src/shared/types/domain-types'));
vi.mock('/@/shared/types/types', async () => import('../src/shared/types/types'));
vi.mock(
    '/@/shared/utils/youtube-video-id',
    async () => import('../src/shared/utils/youtube-video-id'),
);
vi.mock(
    '/@/renderer/events/event-emitter',
    async () => import('../src/renderer/events/event-emitter'),
);
vi.mock('/@/renderer/utils/shuffle', async () => import('../src/renderer/utils/shuffle'));
vi.mock('/@/renderer/utils/logger', () => ({
    logger: {
        debug: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
    },
}));
vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            getTopSongs: mockGetTopSongs,
        },
    },
}));
vi.mock('/@/renderer/api/query-keys', () => ({
    queryKeys: {
        player: {
            fetch: (args: unknown) => ['player', 'fetch', args],
        },
    },
}));
vi.mock('/@/renderer/features/songs/api/songs-api', () => ({
    songsQueries: {
        list: (args: unknown) => ({ queryFn: vi.fn(), queryKey: ['songs', 'list', args] }),
        random: (args: unknown) => ({ queryFn: vi.fn(), queryKey: ['songs', 'random', args] }),
        similar: (args: unknown) => ({ queryFn: vi.fn(), queryKey: ['songs', 'similar', args] }),
    },
}));
vi.mock('/@/renderer/api/echo/echo-data-adapter', async () => {
    const { LibraryItem } = await import('../src/shared/types/domain-types');
    return {
        mapEchoSongToFeishinSong: (item: any) => ({
            _itemType: LibraryItem.SONG,
            _serverId: 'echo-music',
            _serverType: 'subsonic',
            album: item.album?.name ?? null,
            albumArtists: item.artists || [],
            albumId: item.album?.id ?? null,
            artistName: item.artists?.map((a: any) => a.name).join(', ') || '',
            artists: item.artists || [],
            bitDepth: null,
            bitRate: 256,
            bpm: null,
            channels: null,
            comment: null,
            compilation: null,
            container: 'webm',
            createdAt: '',
            discNumber: 1,
            discSubtitle: null,
            duration: (item.duration || 180) * 1000,
            explicitStatus: null,
            gain: null,
            genres: [],
            id: `yt:${item.id}`,
            imageId: item.id,
            imageUrl: null,
            lastPlayedAt: null,
            name: item.title,
            originalYear: null,
            participants: null,
            path: null,
            playCount: 0,
            releaseDate: null,
            releaseYear: null,
            size: null,
            tags: null,
            trackNumber: 1,
            updatedAt: '',
            userFavorite: false,
            userRating: null,
        }),
        SERVER_ID_ECHO: 'echo-music',
    };
});
vi.mock('/@/renderer/api/echo/echo-controller', () => ({
    fetchEchoNextRadio: mockFetchEchoNextRadio,
    fetchEchoRelatedPage: mockFetchEchoRelatedPage,
    getEchoAlbumPlaylistId: mockGetEchoAlbumPlaylistId,
    getEchoAllPlaylistSongs: mockGetEchoAllPlaylistSongs,
    getEchoFavoriteSongsList: mockGetEchoFavoriteSongsList,
    getEchoPlayHistory: mockGetEchoPlayHistory,
}));
vi.mock('/@/renderer/store', () => ({
    AUTO_DJ_STRATEGY: {
        LIBRARY_RANDOM: 'library_random',
        SIMILAR: 'similar',
    },
    isShuffleEnabled: vi.fn(() => false),
    mapShuffledToQueueIndex: vi.fn((idx: number) => idx),
    usePlayerStoreBase: mockUsePlayerStoreBase,
}));

vi.mock('../src/main/backend/services/innertube/innertube.service', () => ({
    innertubeService: {
        next: mockInnertubeNext,
    },
}));

import { MusicController } from '../src/main/backend/controllers/music.controller';
import { cache } from '../src/main/backend/services/cache/cache.service';
import { parseNextResult } from '../src/main/backend/services/innertube/parsers/next.parser';
import {
    advancePlaybackContextGeneration,
    canFallbackResolveOnEnd,
    createInitialPlaybackContext,
    PlaybackContextState,
    resolvePlaybackContext,
    shouldAutoExtendQueue,
    SONG_RADIO_PREFETCH_THRESHOLD,
} from '../src/renderer/features/player/engine/playback-context';
import {
    collectAndRankSongRecommendations,
    createPlaybackController,
    PlaybackStoreAdapter,
    PlaybackStoreSnapshot,
    RecommendationProviderAdapter,
} from '../src/renderer/features/player/engine/playback-controller';
import {
    getPlaybackHistorySnapshot,
    getSongTrackKey,
    normalizeTextToken,
    normalizeTrackKey,
    recordPlayedTrack,
    recordRecommendedTracks,
    recordTrackSkip,
    resetPlaybackHistoryForTesting,
} from '../src/renderer/features/player/engine/playback-history';
import { rankRecommendationCandidates } from '../src/renderer/features/player/engine/recommendation-engine';
import { LibraryItem, QueueSong, Song } from '../src/shared/types/domain-types';
import { PlayerRepeat, PlayerStatus } from '../src/shared/types/types';

function createFakeQueryClient(): QueryClient {
    return {
        fetchQuery: vi.fn(async () => ({ items: [] })),
    } as unknown as QueryClient;
}

function createHarnessStore(initial?: {
    context?: PlaybackContextState;
    currentIndex?: number;
    repeat?: PlayerRepeat;
    songs?: Song[];
    status?: PlayerStatus;
}) {
    let queueItems: QueueSong[] = (initial?.songs ?? []).map((song, idx) =>
        toQueueSong(song, `uid-${idx}-${song.id}`),
    );
    let currentIndex = queueItems.length > 0 ? (initial?.currentIndex ?? 0) : -1;
    let status =
        queueItems.length > 0 ? (initial?.status ?? PlayerStatus.PLAYING) : PlayerStatus.PAUSED;
    const repeat = initial?.repeat ?? PlayerRepeat.NONE;
    let playbackContext: PlaybackContextState = initial?.context ?? createInitialPlaybackContext(1);
    let stoppedCount = 0;

    const getSnapshot = (): PlaybackStoreSnapshot => {
        const remainingInOrder =
            currentIndex >= 0 ? Math.max(0, queueItems.length - currentIndex - 1) : 0;
        return {
            currentIndex,
            currentSong: currentIndex >= 0 ? queueItems[currentIndex] : undefined,
            playbackContext,
            queueItems,
            remainingInOrder,
            repeat,
            status,
        };
    };

    const adapter: PlaybackStoreAdapter = {
        appendSongs: (songs) => {
            const prevLength = queueItems.length;
            const appended = songs.map((song, idx) =>
                toQueueSong(song, `uid-${prevLength + idx}-${song.id}`),
            );
            queueItems = [...queueItems, ...appended];
            return prevLength;
        },
        clearContinuation: (expectedGeneration) => {
            if (playbackContext.generation === expectedGeneration) {
                playbackContext = { ...playbackContext, continuation: null };
            }
        },
        getSnapshot,
        playIndex: (index) => {
            if (index >= 0 && index < queueItems.length) {
                currentIndex = index;
                status = PlayerStatus.PLAYING;
            }
        },
        playNewlyAppended: (prevQueueLength) => {
            if (prevQueueLength < queueItems.length) {
                currentIndex = prevQueueLength;
                status = PlayerStatus.PLAYING;
            }
        },
        setContinuation: (expectedGeneration, continuation, seedSongId) => {
            if (playbackContext.generation !== expectedGeneration) return;
            playbackContext = {
                ...playbackContext,
                continuation,
                seedSongId: seedSongId !== undefined ? seedSongId : playbackContext.seedSongId,
            };
        },
        stopPlayback: () => {
            stoppedCount++;
            status = PlayerStatus.PAUSED;
            currentIndex = 0;
        },
    };

    return {
        adapter,
        getSnapshot,
        getStoppedCount: () => stoppedCount,
        insertUpNext: (song: Song) => {
            const insertAt = Math.max(0, currentIndex + 1);
            const next = [...queueItems];
            next.splice(insertAt, 0, toQueueSong(song, `uid-upnext-${song.id}`));
            queueItems = next;
        },
        setQueue: (songs: Song[], startIndex: number, nextContext: PlaybackContextState) => {
            queueItems = songs.map((song, idx) =>
                toQueueSong(song, `uid-${nextContext.generation}-${idx}-${song.id}`),
            );
            currentIndex = songs.length > 0 ? startIndex : -1;
            playbackContext = nextContext;
            status = songs.length > 0 ? PlayerStatus.PLAYING : PlayerStatus.PAUSED;
        },
    };
}

function createSong(id: string, overrides: Partial<Song> = {}): Song {
    const artistName = overrides.artistName ?? `Artist ${id}`;
    return {
        _itemType: LibraryItem.SONG,
        _serverId: 'echo-music',
        _serverType: 'subsonic' as any,
        album: 'Single Album',
        albumArtists: [{ id: `artist_${id}`, imageUrl: null, name: artistName }],
        albumId: null,
        artistName,
        artists: [{ id: `artist_${id}`, imageUrl: null, name: artistName }],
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
        duration: 210_000,
        explicitStatus: null,
        gain: null,
        genres: [{ id: 'pop', name: 'Synthwave Pop' }],
        id,
        imageId: id,
        imageUrl: null,
        lastPlayedAt: null,
        name: `Track ${id}`,
        originalYear: null,
        participants: null,
        path: null,
        playCount: 0,
        releaseDate: '2022-01-01',
        releaseYear: 2022,
        size: null,
        tags: null,
        trackNumber: 1,
        updatedAt: '2026-01-01T00:00:00Z',
        userFavorite: false,
        userRating: null,
        ...overrides,
    };
}

function toQueueSong(song: Song, uniqueId?: string): QueueSong {
    return {
        ...song,
        _uniqueId: uniqueId ?? `uid-${song.id}-${Math.random().toString(36).slice(2, 6)}`,
    };
}

describe('Backend InnerTube Automix & Next Parser + Controller', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('extracts automixPlaylistId, automixParams, playlistId, and MPTRt_ relatedBrowseId in parseNextResult', () => {
        const result = parseNextResult({
            contents: {
                singleColumnMusicWatchNextResultsRenderer: {
                    tabbedRenderer: {
                        watchNextTabbedResultsRenderer: {
                            tabs: [
                                {
                                    tabRenderer: {
                                        content: {
                                            musicQueueRenderer: {
                                                content: {
                                                    playlistPanelRenderer: {
                                                        contents: [
                                                            {
                                                                playlistPanelVideoRenderer: {
                                                                    lengthText: {
                                                                        runs: [{ text: '3:20' }],
                                                                    },
                                                                    longBylineText: {
                                                                        runs: [
                                                                            { text: 'The Weeknd' },
                                                                        ],
                                                                    },
                                                                    navigationEndpoint: {
                                                                        watchEndpoint: {
                                                                            playlistId:
                                                                                'RDAMVMseed1',
                                                                            videoId: 'seed1',
                                                                        },
                                                                    },
                                                                    title: {
                                                                        runs: [
                                                                            {
                                                                                text: 'Blinding Lights',
                                                                            },
                                                                        ],
                                                                    },
                                                                    videoId: 'seed1',
                                                                },
                                                            },
                                                            {
                                                                automixPreviewVideoRenderer: {
                                                                    content: {
                                                                        automixPlaylistVideoRenderer:
                                                                            {
                                                                                navigationEndpoint:
                                                                                    {
                                                                                        watchPlaylistEndpoint:
                                                                                            {
                                                                                                params: 'wAEB',
                                                                                                playlistId:
                                                                                                    'RDAMVMseed1',
                                                                                            },
                                                                                    },
                                                                            },
                                                                    },
                                                                },
                                                            },
                                                        ],
                                                        continuations: [
                                                            {
                                                                nextContinuationData: {
                                                                    continuation: 'cont-token-1',
                                                                },
                                                            },
                                                        ],
                                                        title: { runs: [{ text: 'Up Next' }] },
                                                    },
                                                },
                                            },
                                        },
                                    },
                                },
                                {
                                    tabRenderer: {
                                        endpoint: {
                                            browseEndpoint: {
                                                browseId: 'MPTRt_related_123',
                                            },
                                        },
                                    },
                                },
                            ],
                        },
                    },
                },
            },
        });

        expect(result.items).toHaveLength(1);
        expect(result.items[0].id).toBe('seed1');
        expect(result.automixPlaylistId).toBe('RDAMVMseed1');
        expect(result.automixParams).toBe('wAEB');
        expect(result.playlistId).toBe('RDAMVMseed1');
        expect(result.continuation).toBe('cont-token-1');
        expect(result.relatedBrowseId).toBe('MPTRt_related_123');
    });

    it('follows automixPlaylistId in MusicController.getNext when single track is returned and deduplicates merged tracks', async () => {
        const makePanelItem = (videoId: string, title: string, artist: string) => ({
            playlistPanelVideoRenderer: {
                lengthText: { runs: [{ text: '3:10' }] },
                longBylineText: { runs: [{ text: artist }] },
                title: { runs: [{ text: title }] },
                videoId,
            },
        });

        mockInnertubeNext
            .mockResolvedValueOnce({
                contents: {
                    singleColumnMusicWatchNextResultsRenderer: {
                        tabbedRenderer: {
                            watchNextTabbedResultsRenderer: {
                                tabs: [
                                    {
                                        tabRenderer: {
                                            content: {
                                                musicQueueRenderer: {
                                                    content: {
                                                        playlistPanelRenderer: {
                                                            contents: [
                                                                makePanelItem(
                                                                    'vSeed',
                                                                    'Seed Song',
                                                                    'Seed Artist',
                                                                ),
                                                                {
                                                                    automixPreviewVideoRenderer: {
                                                                        content: {
                                                                            automixPlaylistVideoRenderer:
                                                                                {
                                                                                    navigationEndpoint:
                                                                                        {
                                                                                            watchPlaylistEndpoint:
                                                                                                {
                                                                                                    params: 'automix-p',
                                                                                                    playlistId:
                                                                                                        'RDAMVMvSeed',
                                                                                                },
                                                                                        },
                                                                                },
                                                                        },
                                                                    },
                                                                },
                                                            ],
                                                        },
                                                    },
                                                },
                                            },
                                        },
                                    },
                                    {
                                        tabRenderer: {
                                            endpoint: {
                                                browseEndpoint: { browseId: 'MPTRt_seed' },
                                            },
                                        },
                                    },
                                ],
                            },
                        },
                    },
                },
            })
            .mockResolvedValueOnce({
                contents: {
                    singleColumnMusicWatchNextResultsRenderer: {
                        tabbedRenderer: {
                            watchNextTabbedResultsRenderer: {
                                tabs: [
                                    {
                                        tabRenderer: {
                                            content: {
                                                musicQueueRenderer: {
                                                    content: {
                                                        playlistPanelRenderer: {
                                                            contents: [
                                                                makePanelItem(
                                                                    'vSeed',
                                                                    'Seed Song',
                                                                    'Seed Artist',
                                                                ),
                                                                makePanelItem(
                                                                    'vRec1',
                                                                    'Rec One',
                                                                    'Artist B',
                                                                ),
                                                                makePanelItem(
                                                                    'vRec2',
                                                                    'Rec Two',
                                                                    'Artist C',
                                                                ),
                                                            ],
                                                            continuations: [
                                                                {
                                                                    nextContinuationData: {
                                                                        continuation: 'cont-2',
                                                                    },
                                                                },
                                                            ],
                                                        },
                                                    },
                                                },
                                            },
                                        },
                                    },
                                ],
                            },
                        },
                    },
                },
            });

        cache.delete('next:vSeed:::');
        let capturedJson: any;
        const req = { query: { videoId: 'vSeed' } } as any;
        const res = {
            json: (payload: unknown) => {
                capturedJson = payload;
                return res;
            },
            status: vi.fn().mockReturnThis(),
        } as any;

        await MusicController.getNext(req, res);

        expect(mockInnertubeNext).toHaveBeenCalledTimes(2);
        expect(mockInnertubeNext).toHaveBeenNthCalledWith(
            2,
            undefined,
            'RDAMVMvSeed',
            undefined,
            undefined,
            'automix-p',
        );
        expect(capturedJson.items.map((item: any) => item.id)).toEqual(['vSeed', 'vRec1', 'vRec2']);
        expect(capturedJson.continuation).toBe('cont-2');
        expect(capturedJson.relatedBrowseId).toBe('MPTRt_seed');
    });

    it('follows automixPlaylistId in MusicController.getNext for OLAK5uy_ album release playlists (Echo Album Radio)', async () => {
        const makePanelItem = (videoId: string, title: string, artist: string) => ({
            playlistPanelVideoRenderer: {
                lengthText: { runs: [{ text: '3:10' }] },
                longBylineText: { runs: [{ text: artist }] },
                title: { runs: [{ text: title }] },
                videoId,
            },
        });

        mockInnertubeNext
            .mockResolvedValueOnce({
                contents: {
                    singleColumnMusicWatchNextResultsRenderer: {
                        tabbedRenderer: {
                            watchNextTabbedResultsRenderer: {
                                tabs: [
                                    {
                                        tabRenderer: {
                                            content: {
                                                musicQueueRenderer: {
                                                    content: {
                                                        playlistPanelRenderer: {
                                                            contents: [
                                                                makePanelItem(
                                                                    'alb1',
                                                                    'Track 1',
                                                                    'Artist A',
                                                                ),
                                                                makePanelItem(
                                                                    'alb2',
                                                                    'Track 2',
                                                                    'Artist A',
                                                                ),
                                                                {
                                                                    automixPreviewVideoRenderer: {
                                                                        content: {
                                                                            automixPlaylistVideoRenderer:
                                                                                {
                                                                                    navigationEndpoint:
                                                                                        {
                                                                                            watchPlaylistEndpoint:
                                                                                                {
                                                                                                    params: 'alb-mix-p',
                                                                                                    playlistId:
                                                                                                        'RDAMPLOLAK5uy_alb',
                                                                                                },
                                                                                        },
                                                                                },
                                                                        },
                                                                    },
                                                                },
                                                            ],
                                                        },
                                                    },
                                                },
                                            },
                                        },
                                    },
                                ],
                            },
                        },
                    },
                },
            })
            .mockResolvedValueOnce({
                contents: {
                    singleColumnMusicWatchNextResultsRenderer: {
                        tabbedRenderer: {
                            watchNextTabbedResultsRenderer: {
                                tabs: [
                                    {
                                        tabRenderer: {
                                            content: {
                                                musicQueueRenderer: {
                                                    content: {
                                                        playlistPanelRenderer: {
                                                            contents: [
                                                                makePanelItem(
                                                                    'alb1',
                                                                    'Track 1',
                                                                    'Artist A',
                                                                ),
                                                                makePanelItem(
                                                                    'albRec1',
                                                                    'Next Radio 1',
                                                                    'Related Artist',
                                                                ),
                                                            ],
                                                            continuations: [
                                                                {
                                                                    nextContinuationData: {
                                                                        continuation: 'alb-cont-2',
                                                                    },
                                                                },
                                                            ],
                                                        },
                                                    },
                                                },
                                            },
                                        },
                                    },
                                ],
                            },
                        },
                    },
                },
            });

        cache.delete('next::OLAK5uy_alb::');
        let capturedJson: any;
        const req = { query: { playlistId: 'OLAK5uy_alb' } } as any;
        const res = {
            json: (payload: unknown) => {
                capturedJson = payload;
                return res;
            },
            status: vi.fn().mockReturnThis(),
        } as any;

        await MusicController.getNext(req, res);

        expect(mockInnertubeNext).toHaveBeenCalledTimes(2);
        expect(mockInnertubeNext).toHaveBeenNthCalledWith(
            2,
            undefined,
            'RDAMPLOLAK5uy_alb',
            undefined,
            undefined,
            'alb-mix-p',
        );
        expect(capturedJson.items.map((item: any) => item.id)).toEqual(['alb1', 'alb2', 'albRec1']);
        expect(capturedJson.continuation).toBe('alb-cont-2');
    });

    it('falls back to RDAMVM<videoId> in MusicController.getNext when automix endpoint is omitted on single-item panel', async () => {
        cache.delete('next:vFallback:::');
        mockInnertubeNext
            .mockResolvedValueOnce({
                contents: {
                    singleColumnMusicWatchNextResultsRenderer: {
                        tabbedRenderer: {
                            watchNextTabbedResultsRenderer: {
                                tabs: [
                                    {
                                        tabRenderer: {
                                            content: {
                                                musicQueueRenderer: {
                                                    content: {
                                                        playlistPanelRenderer: {
                                                            contents: [
                                                                {
                                                                    playlistPanelVideoRenderer: {
                                                                        lengthText: {
                                                                            runs: [
                                                                                { text: '2:45' },
                                                                            ],
                                                                        },
                                                                        longBylineText: {
                                                                            runs: [
                                                                                {
                                                                                    text: 'Artist X',
                                                                                },
                                                                            ],
                                                                        },
                                                                        title: {
                                                                            runs: [
                                                                                {
                                                                                    text: 'Only Song',
                                                                                },
                                                                            ],
                                                                        },
                                                                        videoId: 'vFallback',
                                                                    },
                                                                },
                                                            ],
                                                        },
                                                    },
                                                },
                                            },
                                        },
                                    },
                                ],
                            },
                        },
                    },
                },
            })
            .mockResolvedValueOnce({
                contents: {
                    singleColumnMusicWatchNextResultsRenderer: {
                        tabbedRenderer: {
                            watchNextTabbedResultsRenderer: {
                                tabs: [
                                    {
                                        tabRenderer: {
                                            content: {
                                                musicQueueRenderer: {
                                                    content: {
                                                        playlistPanelRenderer: {
                                                            contents: [
                                                                {
                                                                    playlistPanelVideoRenderer: {
                                                                        lengthText: {
                                                                            runs: [
                                                                                { text: '3:05' },
                                                                            ],
                                                                        },
                                                                        longBylineText: {
                                                                            runs: [
                                                                                {
                                                                                    text: 'Artist Y',
                                                                                },
                                                                            ],
                                                                        },
                                                                        title: {
                                                                            runs: [
                                                                                {
                                                                                    text: 'Radio Followup',
                                                                                },
                                                                            ],
                                                                        },
                                                                        videoId: 'vFollowup',
                                                                    },
                                                                },
                                                            ],
                                                            continuations: [
                                                                {
                                                                    nextContinuationData: {
                                                                        continuation: 'cont-rdamvm',
                                                                    },
                                                                },
                                                            ],
                                                        },
                                                    },
                                                },
                                            },
                                        },
                                    },
                                ],
                            },
                        },
                    },
                },
            });

        let capturedJson: any;
        const req = { query: { videoId: 'vFallback' } } as any;
        const res = {
            json: (payload: unknown) => {
                capturedJson = payload;
                return res;
            },
            status: vi.fn().mockReturnThis(),
        } as any;

        await MusicController.getNext(req, res);

        expect(mockInnertubeNext).toHaveBeenNthCalledWith(
            2,
            'vFallback',
            'RDAMVMvFallback',
            undefined,
            undefined,
            undefined,
        );
        expect(capturedJson.items.map((item: any) => item.id)).toEqual(['vFallback', 'vFollowup']);
        expect(capturedJson.playlistId).toBe('RDAMVMvFallback');
        expect(capturedJson.continuation).toBe('cont-rdamvm');
    });
});

describe('PlaybackContext Resolution and Policy', () => {
    it('classifies album playback accurately across route hashes, real albumIds, and single-track albums', () => {
        const albumSongs = [1, 2, 3, 4, 5].map((num) =>
            createSong(`alb-${num}`, {
                album: 'After Hours',
                albumId: 'MPREb_after_hours',
                trackNumber: num,
            }),
        );

        const fromMiddle = resolvePlaybackContext({
            items: albumSongs,
            playSongId: 'alb-3',
        });
        expect(fromMiddle).toEqual({
            contextId: 'MPREb_after_hours',
            contextName: 'After Hours',
            seedSongId: null,
            type: 'album',
        });

        const singleTrackAlbumFromRoute = resolvePlaybackContext({
            items: [createSong('single-1', { album: 'Mini EP', albumId: 'MPREb_single_ep' })],
            playSongId: 'single-1',
            routeHash: '#/library/albums/MPREb_single_ep',
        });
        expect(singleTrackAlbumFromRoute.type).toBe('album');
        expect(singleTrackAlbumFromRoute.contextId).toBe('MPREb_single_ep');

        const searchedSingle = resolvePlaybackContext({
            items: [createSong('yt:search1', { album: 'Random Album', albumId: 'MPREb_random' })],
            playSongId: 'yt:search1',
        });
        expect(searchedSingle).toEqual({
            contextId: 'yt:search1',
            contextName: 'Track yt:search1',
            seedSongId: 'yt:search1',
            type: 'song',
        });
    });

    it('enforces album order preservation while enabling always-on song radio', () => {
        const songCtx = advancePlaybackContextGeneration(createInitialPlaybackContext(), {
            contextId: 'yt:seed',
            seedSongId: 'yt:seed',
            type: 'song',
        });
        expect(songCtx.generation).toBe(1);

        // Even when legacy autoDjEnabled is false, individual songs prefetch recommendations
        expect(
            shouldAutoExtendQueue({
                autoDjEnabled: false,
                autoDjTiming: 1,
                context: songCtx,
                queueLength: 1,
                remainingInOrder: 0,
                repeat: PlayerRepeat.NONE,
            }),
        ).toBe(true);
        expect(
            shouldAutoExtendQueue({
                autoDjEnabled: false,
                autoDjTiming: 1,
                context: songCtx,
                queueLength: 6,
                remainingInOrder: SONG_RADIO_PREFETCH_THRESHOLD,
                repeat: PlayerRepeat.NONE,
            }),
        ).toBe(true);
        expect(
            shouldAutoExtendQueue({
                autoDjEnabled: false,
                autoDjTiming: 1,
                context: songCtx,
                queueLength: 6,
                remainingInOrder: SONG_RADIO_PREFETCH_THRESHOLD + 1,
                repeat: PlayerRepeat.NONE,
            }),
        ).toBe(false);
        expect(
            shouldAutoExtendQueue({
                autoDjEnabled: false,
                autoDjTiming: 1,
                context: songCtx,
                queueLength: 1,
                remainingInOrder: 0,
                repeat: PlayerRepeat.ONE,
            }),
        ).toBe(false);

        const albumCtx = advancePlaybackContextGeneration(songCtx, {
            contextId: 'MPREb_1',
            type: 'album',
        });
        expect(albumCtx.generation).toBe(2);
        expect(albumCtx.continuation).toBeNull();

        // Mid-album MUST NEVER auto-extend even if autoDjEnabled is true
        expect(
            shouldAutoExtendQueue({
                autoDjEnabled: true,
                autoDjTiming: 5,
                context: albumCtx,
                queueLength: 5,
                remainingInOrder: 2,
                repeat: PlayerRepeat.NONE,
            }),
        ).toBe(false);
        // Album end automatically extends with next songs even when autoDjEnabled is false
        // (matching Echo Music's AutoLoadMore + AlbumRadio), unless Repeat is enabled or paused at end.
        expect(
            shouldAutoExtendQueue({
                autoDjEnabled: false,
                autoDjTiming: 1,
                context: albumCtx,
                queueLength: 5,
                remainingInOrder: 0,
                repeat: PlayerRepeat.NONE,
            }),
        ).toBe(true);
        expect(
            shouldAutoExtendQueue({
                autoDjEnabled: false,
                autoDjTiming: 1,
                context: albumCtx,
                queueLength: 5,
                remainingInOrder: 0,
                repeat: PlayerRepeat.ALL,
            }),
        ).toBe(false);

        expect(
            canFallbackResolveOnEnd({
                context: albumCtx,
                pauseOnNextSongEnd: false,
                repeat: PlayerRepeat.NONE,
            }),
        ).toBe(true);
        expect(
            canFallbackResolveOnEnd({
                context: albumCtx,
                pauseOnNextSongEnd: true,
                repeat: PlayerRepeat.NONE,
            }),
        ).toBe(false);
        expect(
            canFallbackResolveOnEnd({
                context: albumCtx,
                pauseOnNextSongEnd: false,
                repeat: PlayerRepeat.ALL,
            }),
        ).toBe(false);
        expect(
            canFallbackResolveOnEnd({
                context: songCtx,
                pauseOnNextSongEnd: false,
                repeat: PlayerRepeat.NONE,
            }),
        ).toBe(true);
        expect(
            canFallbackResolveOnEnd({
                context: songCtx,
                pauseOnNextSongEnd: true,
                repeat: PlayerRepeat.NONE,
            }),
        ).toBe(false);
    });
});

describe('Playback History & Recommendation Scoring Engine', () => {
    beforeEach(() => {
        resetPlaybackHistoryForTesting();
    });

    it('normalizes canonical track keys to suppress Official Audio / Lyrics / Remix title noise', () => {
        expect(normalizeTextToken('Starboy (Official Audio) [HD]')).toBe('starboy');
        expect(normalizeTrackKey('Die For You (Official Video)', 'The Weeknd')).toBe(
            normalizeTrackKey('Die For You', 'The Weeknd'),
        );
        const s1 = createSong('yt:a1', {
            artistName: 'Daft Punk',
            artists: [{ id: 'dp', imageUrl: null, name: 'Daft Punk' }],
            name: 'Instant Crush (Official Audio)',
        });
        expect(getSongTrackKey(s1)).toBe('instant crush|daft punk');
    });

    it('ranks contextually relevant tracks highest, enforces artist spacing, excludes duplicates & skipped tracks, and handles missing metadata', () => {
        const seed = createSong('yt:seed', {
            album: 'Dawn FM',
            albumId: 'MPREb_dawn',
            artistName: 'The Weeknd',
            artists: [{ id: 'ar_weeknd', imageUrl: null, name: 'The Weeknd' }],
            duration: 205_000,
            genres: [{ id: 'synthpop', name: 'Synth Pop' }],
            name: 'Take My Breath',
            releaseYear: 2022,
        });

        const queuedDuplicateVariant = createSong('yt:queued1', {
            artistName: 'Kavinsky',
            artists: [{ id: 'ar_kav', imageUrl: null, name: 'Kavinsky' }],
            name: 'Nightcall',
        });

        const skippedTrack = createSong('yt:skip1', {
            artistName: 'Skipped Artist',
            name: 'Annoying Song',
        });
        recordTrackSkip(skippedTrack, 1_000_000);
        recordTrackSkip(skippedTrack, 1_000_100);

        const recentPlayed = createSong('yt:recent1', {
            artistName: 'Recent Artist',
            name: 'Already Played',
        });
        recordPlayedTrack(recentPlayed, { now: 1_000_200, playedMs: 180_000 });

        const recentRec = createSong('yt:rec_recent', {
            artistName: 'Echo Artist',
            name: 'Already Recommended',
        });
        recordRecommendedTracks([recentRec], 1_000_300);

        const historySnapshot = getPlaybackHistorySnapshot({ now: 1_005_000 });

        const strongMatchA = createSong('yt:matchA', {
            album: 'Other Album A',
            artistName: 'Daft Punk',
            artists: [{ id: 'ar_dp', imageUrl: null, name: 'Daft Punk' }],
            duration: 215_000,
            genres: [{ id: 'synthpop', name: 'Synth Pop' }],
            name: 'Instant Crush',
            releaseYear: 2021,
            userFavorite: true,
        });
        const matchSameArtist1 = createSong('yt:dp2', {
            album: 'Other Album A2',
            artistName: 'Daft Punk',
            artists: [{ id: 'ar_dp', imageUrl: null, name: 'Daft Punk' }],
            duration: 200_000,
            genres: [{ id: 'synthpop', name: 'Synth Pop' }],
            name: 'Lose Yourself to Dance',
            releaseYear: 2020,
        });
        const matchSameArtist2 = createSong('yt:dp3', {
            album: 'Other Album A3',
            artistName: 'Daft Punk',
            artists: [{ id: 'ar_dp', imageUrl: null, name: 'Daft Punk' }],
            duration: 200_000,
            genres: [{ id: 'synthpop', name: 'Synth Pop' }],
            name: 'Get Lucky',
            releaseYear: 2020,
        });
        const strongRelatedArtist = createSong('yt:matchB', {
            album: 'Another Album B',
            artistName: 'Gesaffelstein',
            artists: [{ id: 'ar_gesaf', imageUrl: null, name: 'Gesaffelstein' }],
            duration: 195_000,
            genres: [{ id: 'electro', name: 'Electronic' }],
            name: 'Lost in the Fire',
            releaseYear: 2019,
        });
        const duplicateTitleVariant = createSong('yt:dupVariant', {
            artistName: 'Kavinsky',
            artists: [{ id: 'ar_kav', imageUrl: null, name: 'Kavinsky' }],
            name: 'Nightcall (Official Video)',
        });
        const seedDuplicateByVideoId = createSong('yt:seed', {
            artistName: 'Different Label',
            name: 'Same Video ID',
        });
        const sparseMetadataSong = createSong('yt:sparse', {
            album: null,
            albumArtists: [],
            artistName: '',
            artists: [],
            duration: 0,
            genres: [],
            releaseYear: null,
        });

        const ranked = rankRecommendationCandidates({
            candidates: [
                { rankIndex: 0, song: seedDuplicateByVideoId, source: 'next' },
                { rankIndex: 1, song: duplicateTitleVariant, source: 'next' },
                { rankIndex: 0, song: strongMatchA, source: 'next' },
                { rankIndex: 1, song: matchSameArtist1, source: 'next' },
                { rankIndex: 2, song: matchSameArtist2, source: 'next' },
                { rankIndex: 0, song: strongRelatedArtist, source: 'related' },
                { rankIndex: 0, song: skippedTrack, source: 'next' },
                { rankIndex: 2, song: recentPlayed, source: 'related' },
                { rankIndex: 3, song: recentRec, source: 'related' },
                { rankIndex: 5, song: sparseMetadataSong, source: 'library' },
            ],
            count: 5,
            historySnapshot,
            queuedSongs: [seed, queuedDuplicateVariant],
            relatedArtistNames: ['Gesaffelstein'],
            seedSong: seed,
        });

        const rankedIds = ranked.map((r) => r.song.id);
        expect(rankedIds).not.toContain('yt:seed');
        expect(rankedIds).not.toContain('yt:dupVariant');
        expect(ranked[0].song.id).toBe('yt:matchA');
        // Artist diversity ensures Gesaffelstein sits right between Daft Punk tracks rather than clustering Daft Punk 3x in a row
        expect(ranked[1].song.id).toBe('yt:matchB');
        // Skipped track sinks well below fresh unskipped matches
        expect(ranked.every((entry) => Number.isFinite(entry.score))).toBe(true);
        expect(rankedIds.slice(0, 3)).not.toContain('yt:skip1');
        expect(rankedIds.slice(0, 3)).not.toContain('yt:recent1');
        expect(rankedIds.slice(0, 3)).not.toContain('yt:rec_recent');
    });

    it('gracefully falls back to recently played/recommended pool when no fresh candidates remain', () => {
        const seed = createSong('yt:seed', { name: 'Seed' });
        const recentTrack = createSong('yt:recA', {
            artistName: 'Fallback Artist',
            name: 'Fallback Song',
        });
        recordPlayedTrack(recentTrack, { now: 2_000_000, playedMs: 180_000 });
        const snapshot = getPlaybackHistorySnapshot({ now: 2_005_000 });

        const ranked = rankRecommendationCandidates({
            candidates: [{ rankIndex: 0, song: recentTrack, source: 'history' }],
            count: 3,
            historySnapshot: snapshot,
            queuedSongs: [seed],
            seedSong: seed,
        });

        expect(ranked.map((r) => r.song.id)).toEqual(['yt:recA']);
    });
});

describe('PlaybackController Scenarios, Context Switching, and Concurrency', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        resetPlaybackHistoryForTesting();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('Scenario A: preserves exact album order from middle track through final track, then continues with next recommended songs after album completion', async () => {
        const albumTracks = [1, 2, 3, 4, 5].map((num) =>
            createSong(`alb-track-${num}`, {
                album: 'Starboy',
                albumId: 'MPREb_starboy',
                trackNumber: num,
            }),
        );
        const albumContext = advancePlaybackContextGeneration(createInitialPlaybackContext(), {
            contextId: 'MPREb_starboy',
            contextName: 'Starboy',
            type: 'album',
        });
        const harness = createHarnessStore({
            context: albumContext,
            currentIndex: 2, // Start mid-album at Track 3
            songs: albumTracks,
        });

        const nextSongsAfterAlbum = [
            createSong('yt:after-alb-1', { artistName: 'Daft Punk' }),
            createSong('yt:after-alb-2', { artistName: 'Gesaffelstein' }),
        ];
        const collectSongs = vi.fn(async () => ({
            continuation: 'alb-cont-1',
            songs: [albumTracks[0], ...nextSongsAfterAlbum],
        }));
        const controller = createPlaybackController({
            provider: { collectSongs },
            store: harness.adapter,
        });

        // At Track 3 -> syncOnStateChange must NOT inject recommendations mid-album
        await controller.syncOnStateChange({
            autoDjEnabled: false,
            autoDjTiming: 2,
            itemCount: 5,
            mode: 'songs',
        });
        expect(collectSongs).not.toHaveBeenCalled();

        // Advance Track 3 -> Track 4 (even if autoDjEnabled: true, never inject mid-album)
        harness.adapter.playIndex(3);
        await controller.syncOnStateChange({
            autoDjEnabled: true,
            autoDjTiming: 2,
            itemCount: 5,
            mode: 'songs',
        });
        expect(collectSongs).not.toHaveBeenCalled();
        expect(harness.getSnapshot().currentSong?.id).toBe('alb-track-4');

        // Advance to Track 5 (final album track) -> prefetches and appends next songs after album
        harness.adapter.playIndex(4);
        await controller.syncOnStateChange({
            autoDjEnabled: false,
            autoDjTiming: 2,
            itemCount: 5,
            mode: 'songs',
        });
        expect(collectSongs).toHaveBeenCalledTimes(1);
        expect(harness.getSnapshot().queueItems.map((s) => s.id)).toEqual([
            'alb-track-1',
            'alb-track-2',
            'alb-track-3',
            'alb-track-4',
            'alb-track-5',
            'yt:after-alb-1',
            'yt:after-alb-2',
        ]);

        // Completing a single-track album without prior prefetch also auto-plays the next song
        const singleAlbumCtx = advancePlaybackContextGeneration(albumContext, {
            contextId: 'MPREb_single',
            type: 'album',
        });
        const singleHarness = createHarnessStore({
            context: singleAlbumCtx,
            currentIndex: 0,
            songs: [createSong('single-track', { albumId: 'MPREb_single' })],
        });
        const singleCollect = vi.fn(async () => ({
            continuation: 'single-cont',
            songs: [createSong('yt:after-single-1')],
        }));
        const singleController = createPlaybackController({
            provider: { collectSongs: singleCollect },
            store: singleHarness.adapter,
        });
        const continued = await singleController.handleEndOfQueueAutoplay({
            generation: singleAlbumCtx.generation,
            song: singleHarness.getSnapshot().currentSong,
        });
        expect(continued).toBe(true);
        expect(singleCollect).toHaveBeenCalledTimes(1);
        expect(singleHarness.getSnapshot().currentSong?.id).toBe('yt:after-single-1');
    });

    it('Scenario B: starts searched single song immediately, resolves recommendations asynchronously, appends ranked queue, and continues extending without duplicates', async () => {
        const searchedSong = createSong('yt:searched1', {
            artistName: 'Tame Impala',
            name: 'The Less I Know The Better',
        });
        const songCtx = advancePlaybackContextGeneration(createInitialPlaybackContext(), {
            contextId: searchedSong.id,
            contextName: searchedSong.name,
            seedSongId: searchedSong.id,
            type: 'song',
        });
        const harness = createHarnessStore({
            context: songCtx,
            currentIndex: 0,
            songs: [searchedSong],
        });

        const recBatch1 = [1, 2, 3, 4, 5].map((n) =>
            createSong(`yt:rec-${n}`, { artistName: `Artist ${n}` }),
        );
        const recBatch2 = [6, 7, 8].map((n) =>
            createSong(`yt:rec-${n}`, { artistName: `Artist ${n}` }),
        );

        const collectSongs = vi
            .fn<RecommendationProviderAdapter['collectSongs']>()
            .mockResolvedValueOnce({ continuation: 'cont-page-1', songs: recBatch1 })
            .mockResolvedValueOnce({ continuation: 'cont-page-2', songs: recBatch2 });

        const controller = createPlaybackController({
            provider: { collectSongs },
            store: harness.adapter,
        });

        const extended = await controller.syncOnStateChange({
            autoDjEnabled: false,
            autoDjTiming: 1,
            itemCount: 5,
            mode: 'songs',
        });

        expect(extended).toBe(true);
        expect(harness.getSnapshot().currentIndex).toBe(0);
        expect(harness.getSnapshot().playbackContext.continuation).toBe('cont-page-1');
        expect(harness.getSnapshot().queueItems.map((s) => s.id)).toEqual([
            'yt:searched1',
            'yt:rec-1',
            'yt:rec-2',
            'yt:rec-3',
            'yt:rec-4',
            'yt:rec-5',
        ]);

        // Advance to index 4 (remainingInOrder = 1 <= SONG_RADIO_PREFETCH_THRESHOLD) -> fetches next batch via continuation
        harness.adapter.playIndex(4);
        const extendedSecond = await controller.syncOnStateChange({
            autoDjEnabled: false,
            autoDjTiming: 1,
            itemCount: 5,
            mode: 'songs',
        });

        expect(extendedSecond).toBe(true);
        expect(collectSongs).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                continuation: 'cont-page-1',
                seedSong: expect.objectContaining({ id: 'yt:rec-5' }),
            }),
        );
        expect(harness.getSnapshot().playbackContext.continuation).toBe('cont-page-2');
        expect(harness.getSnapshot().queueItems.length).toBe(9);
    });

    it('drops stale recommendation responses on Song -> Album context switch and respects abort signals', async () => {
        const searchedSong = createSong('yt:slowSeed');
        const songCtx = advancePlaybackContextGeneration(createInitialPlaybackContext(), {
            contextId: searchedSong.id,
            seedSongId: searchedSong.id,
            type: 'song',
        });
        const harness = createHarnessStore({
            context: songCtx,
            currentIndex: 0,
            songs: [searchedSong],
        });

        let resolveSlowFetch!: (val: { continuation: null | string; songs: Song[] }) => void;
        let capturedSignal: AbortSignal | undefined;
        const collectSongs = vi.fn<RecommendationProviderAdapter['collectSongs']>(({ signal }) => {
            capturedSignal = signal;
            return new Promise((resolve) => {
                resolveSlowFetch = resolve;
            });
        });

        const controller = createPlaybackController({
            provider: { collectSongs },
            store: harness.adapter,
        });

        const inflightSongPromise = controller.syncOnStateChange({
            autoDjEnabled: false,
            autoDjTiming: 1,
            itemCount: 5,
        });

        expect(capturedSignal?.aborted).toBe(false);

        // User switches mid-flight to an Album!
        const albumSongs = [
            createSong('alb-1', { albumId: 'MPREb_a' }),
            createSong('alb-2', { albumId: 'MPREb_a' }),
        ];
        const albumCtx = advancePlaybackContextGeneration(songCtx, {
            contextId: 'MPREb_a',
            type: 'album',
        });
        harness.setQueue(albumSongs, 0, albumCtx);
        controller.cancelGeneration(albumCtx.generation);

        expect(capturedSignal?.aborted).toBe(true);

        // Now stale network response finishes late -> MUST BE IGNORED
        resolveSlowFetch({
            continuation: 'stale-cont',
            songs: [createSong('yt:stale1'), createSong('yt:stale2')],
        });
        const result = await inflightSongPromise;

        expect(result).toBe(false);
        expect(harness.getSnapshot().playbackContext.type).toBe('album');
        expect(harness.getSnapshot().queueItems.map((s) => s.id)).toEqual(['alb-1', 'alb-2']);
        expect(harness.getSnapshot().playbackContext.continuation).toBeNull();
    });

    it('handles Playlist <-> Song switching, manual Next serialization at end-of-queue, and Up Next duplicate filtering', async () => {
        const songCtx = advancePlaybackContextGeneration(createInitialPlaybackContext(), {
            contextId: 'yt:s1',
            seedSongId: 'yt:s1',
            type: 'song',
        });
        const harness = createHarnessStore({
            context: songCtx,
            currentIndex: 0,
            songs: [createSong('yt:s1')],
        });

        const upNextManualTrack = createSong('yt:manualUpNext');
        let resolveRec!: (v: { continuation: null | string; songs: Song[] }) => void;

        const collectSongs = vi.fn<RecommendationProviderAdapter['collectSongs']>(
            () =>
                new Promise((resolve) => {
                    resolveRec = resolve;
                }),
        );

        const controller = createPlaybackController({
            provider: { collectSongs },
            store: harness.adapter,
        });

        // Rapid double manual Next while at end of single-song queue should coalesce onto one request
        const p1 = controller.handleManualNextAtEnd({
            generation: songCtx.generation,
            song: harness.getSnapshot().currentSong,
        });
        const p2 = controller.handleManualNextAtEnd({
            generation: songCtx.generation,
            song: harness.getSnapshot().currentSong,
        });

        // While request is in flight, user inserts an explicit Up Next track (yt:manualUpNext)
        harness.insertUpNext(upNextManualTrack);

        // Network returns list containing both yt:manualUpNext (duplicate!) and yt:freshRec
        resolveRec({
            continuation: 'c-1',
            songs: [upNextManualTrack, createSong('yt:freshRec')],
        });

        const [ok1, ok2] = await Promise.all([p1, p2]);
        expect(ok1).toBe(true);
        expect(ok2).toBe(true);
        expect(collectSongs).toHaveBeenCalledTimes(1);
        expect(harness.getSnapshot().queueItems.map((s) => s.id)).toEqual([
            'yt:s1',
            'yt:manualUpNext',
            'yt:freshRec',
        ]);

        // Now switch Song -> Playlist -> Album
        const playlistCtx = advancePlaybackContextGeneration(songCtx, {
            contextId: 'pl-1',
            type: 'playlist',
        });
        harness.setQueue([createSong('pl-a'), createSong('pl-b')], 0, playlistCtx);
        controller.cancelGeneration(playlistCtx.generation);

        await controller.syncOnStateChange({
            autoDjEnabled: false,
            autoDjTiming: 1,
            itemCount: 5,
        });
        expect(collectSongs).toHaveBeenCalledTimes(1);

        // Provider failure on offline manual next -> stops cleanly without throwing
        const failCtx = advancePlaybackContextGeneration(playlistCtx, {
            contextId: 'yt:offline',
            seedSongId: 'yt:offline',
            type: 'song',
        });
        harness.setQueue([createSong('yt:offline')], 0, failCtx);
        collectSongs.mockRejectedValueOnce(new Error('Network offline'));

        const offlineOk = await controller.handleManualNextAtEnd({
            generation: failCtx.generation,
            song: harness.getSnapshot().currentSong,
        });
        expect(offlineOk).toBe(false);
        expect(harness.getStoppedCount()).toBe(1);
    });

    it('collectAndRankSongRecommendations merges Echo /next + /related + resets exhausted continuation tokens', async () => {
        const seedSong = createSong('yt:seedEcho', {
            artistName: 'M83',
            artists: [{ id: 'ar_m83', imageUrl: null, name: 'M83' }],
            name: 'Midnight City',
        });

        mockFetchEchoNextRadio
            // 1st pass with exhausted continuation yields only the seed (so 0 ranked results)
            .mockResolvedValueOnce({
                continuation: 'dead-cont',
                items: [seedSong],
                relatedBrowseId: null,
            })
            // Reset pass without continuation returns real radio tracks
            .mockResolvedValueOnce({
                continuation: 'fresh-cont',
                items: [
                    createSong('yt:e1', { artistName: 'CHVRCHES', name: 'The Mother We Share' }),
                    createSong('yt:e2', {
                        artistName: 'Empire of the Sun',
                        name: 'Walking On A Dream',
                    }),
                ],
                relatedBrowseId: 'MPTRt_1',
            });
        mockFetchEchoRelatedPage.mockResolvedValue({
            sections: [
                {
                    items: [{ title: 'CHVRCHES', type: 'artist' }],
                    title: 'Similar artists',
                },
            ],
        });
        mockGetEchoAlbumPlaylistId.mockReturnValue(undefined);
        mockGetEchoFavoriteSongsList.mockReturnValue([]);
        mockGetEchoPlayHistory.mockReturnValue([]);
        mockGetEchoAllPlaylistSongs.mockReturnValue([]);

        const result = await collectAndRankSongRecommendations({
            continuation: 'stale-cont-token',
            count: 5,
            queryClient: createFakeQueryClient(),
            queueSongs: [seedSong],
            seedSong,
            serverId: 'echo-music',
        });

        expect(mockFetchEchoNextRadio).toHaveBeenCalledTimes(2);
        expect(result.continuation).toBe('fresh-cont');
        expect(result.songs.map((s) => s.id)).toEqual(['yt:e1', 'yt:e2']);
    });

    it('uses album OLAK5uy_ playlistId via Echo Album Radio when an album completes and filters album tracks', async () => {
        const albumSongs = [
            createSong('yt:albT1', { albumId: 'MPREb_testAlb', artistName: 'Tame Impala' }),
            createSong('yt:albT2', { albumId: 'MPREb_testAlb', artistName: 'Tame Impala' }),
        ];
        const albumContext = advancePlaybackContextGeneration(createInitialPlaybackContext(), {
            contextId: 'MPREb_testAlb',
            contextName: 'Currents',
            type: 'album',
        });

        mockGetEchoAlbumPlaylistId.mockReturnValue('OLAK5uy_testAlbPlaylist');
        mockFetchEchoNextRadio
            .mockResolvedValueOnce({
                continuation: 'alb-radio-cont',
                items: [
                    albumSongs[0],
                    albumSongs[1],
                    createSong('yt:radioNext1', {
                        artistName: 'Pond',
                        name: 'Sweep Me Off My Feet',
                    }),
                ],
                playlistId: 'RDAMPLOLAK5uy_testAlbPlaylist',
                relatedBrowseId: null,
            })
            .mockResolvedValueOnce({
                continuation: 'track-radio-cont',
                items: [
                    createSong('yt:radioNext2', { artistName: 'MGMT', name: 'Little Dark Age' }),
                ],
                relatedBrowseId: null,
            });
        mockFetchEchoRelatedPage.mockResolvedValue({ sections: [] });
        mockGetEchoFavoriteSongsList.mockReturnValue([]);
        mockGetEchoPlayHistory.mockReturnValue([]);
        mockGetEchoAllPlaylistSongs.mockReturnValue([]);

        const result = await collectAndRankSongRecommendations({
            continuation: null,
            count: 5,
            playbackContext: albumContext,
            queryClient: createFakeQueryClient(),
            queueSongs: albumSongs,
            seedSong: albumSongs[1],
            serverId: 'echo-music',
        });

        expect(mockFetchEchoNextRadio).toHaveBeenCalledWith(
            expect.objectContaining({
                playlistId: 'OLAK5uy_testAlbPlaylist',
            }),
        );
        expect(result.songs.map((s) => s.id)).not.toContain('yt:albT1');
        expect(result.songs.map((s) => s.id)).not.toContain('yt:albT2');
        expect(result.songs.map((s) => s.id)).toEqual(
            expect.arrayContaining(['yt:radioNext1', 'yt:radioNext2']),
        );
    });
});
