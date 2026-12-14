import { describe, expect, it } from 'vitest';

import {
    parseMusicResponsiveListItem,
    parseSearchResult,
    parseSearchSummary,
} from '../src/main/backend/services/innertube/parsers/search.parser';
import {
    isNonVideoSearchItem,
    normalizeSearchFilter,
    sanitizeSearchSummaries,
    SEARCH_FILTER_OPTIONS,
} from '../src/renderer/features/search/utils/echo-search-utils';

describe('Echo Search filtering and video exclusion', () => {
    it('omits videos from SEARCH_FILTER_OPTIONS and normalizes legacy videos filter to all', () => {
        expect(SEARCH_FILTER_OPTIONS.some((opt) => (opt.id as string) === 'videos')).toBe(false);
        expect(normalizeSearchFilter('videos')).toBe('all');
        expect(normalizeSearchFilter('unknown-filter')).toBe('all');
        expect(normalizeSearchFilter('albums')).toBe('albums');
        expect(normalizeSearchFilter(null)).toBe('all');
    });

    it('filters out video items and isVideoSong tracks', () => {
        expect(isNonVideoSearchItem({ id: 'v1', isVideoSong: true, type: 'song' })).toBe(false);
        expect(isNonVideoSearchItem({ id: 'v2', type: 'video' })).toBe(false);
        expect(isNonVideoSearchItem({ id: 's1', isVideoSong: false, type: 'song' })).toBe(true);
        expect(isNonVideoSearchItem({ id: 'a1', type: 'album' })).toBe(true);
        expect(isNonVideoSearchItem({ id: 'ar1', type: 'artist' })).toBe(true);
        expect(isNonVideoSearchItem({ id: 'p1', type: 'playlist' })).toBe(true);
    });

    it('strips Video shelves, strips video items from Top result and other shelves, and enriches companion song artists', () => {
        const artistTop = {
            id: 'UC_weeknd',
            thumbnail: 'https://example.com/weeknd.jpg',
            title: 'The Weeknd',
            type: 'artist',
        };
        const companionWithoutArtists = {
            artists: [],
            duration: 362,
            id: 'after_hours_id',
            isVideoSong: false,
            title: 'After Hours',
            type: 'song',
        };
        const companionVideo = {
            artists: [{ id: 'UC_weeknd', name: 'The Weeknd' }],
            id: 'blinding_lights_mv',
            isVideoSong: true,
            title: 'Blinding Lights (Official Video)',
            type: 'song',
        };

        const { companionSongs, summaries, topResult } = sanitizeSearchSummaries(
            [
                {
                    items: [artistTop, companionWithoutArtists, companionVideo],
                    title: 'Top result',
                },
                {
                    items: [
                        { id: 's1', isVideoSong: false, title: 'Starboy', type: 'song' },
                        { id: 'v1', isVideoSong: true, title: 'Starboy Video', type: 'song' },
                    ],
                    title: 'Songs',
                },
                {
                    items: [
                        { id: 'v2', isVideoSong: true, title: 'Save Your Tears', type: 'song' },
                    ],
                    title: 'Videos',
                },
                {
                    items: [{ id: 'MPREb_1', title: 'After Hours', type: 'album' }],
                    title: 'Albums',
                },
            ],
            artistTop,
        );

        expect(topResult.id).toBe('UC_weeknd');
        expect(companionSongs).toHaveLength(1);
        expect(companionSongs[0].id).toBe('after_hours_id');
        expect(companionSongs[0].artists).toEqual([{ id: 'UC_weeknd', name: 'The Weeknd' }]);
        expect(summaries.some((s) => s.title === 'Videos')).toBe(false);
        const songsShelf = summaries.find((s) => s.title === 'Songs');
        expect(songsShelf?.items.map((i) => i.id)).toEqual(['s1']);
    });

    it('promotes first non-video item when topResult itself is a video', () => {
        const rawTopVideo = {
            id: 'vid_only',
            isVideoSong: true,
            title: 'Official Video',
            type: 'song',
        };
        const fallbackSong = {
            artists: [{ id: 'UC1', name: 'Artist 1' }],
            id: 'aud_1',
            isVideoSong: false,
            title: 'Official Audio',
            type: 'song',
        };

        const { topResult } = sanitizeSearchSummaries(
            [{ items: [rawTopVideo, fallbackSong], title: 'Top result' }],
            rawTopVideo,
        );

        expect(topResult.id).toBe('aud_1');
    });
});

describe('InnerTube search parser artist extraction', () => {
    it('extracts artists from third column or skips metadata play counts instead of producing empty artists', () => {
        const parsed = parseMusicResponsiveListItem({
            flexColumns: [
                {
                    musicResponsiveListItemFlexColumnRenderer: {
                        text: {
                            runs: [
                                {
                                    navigationEndpoint: { watchEndpoint: { videoId: 'song_123' } },
                                    text: 'Timeless',
                                },
                            ],
                        },
                    },
                },
                {
                    musicResponsiveListItemFlexColumnRenderer: {
                        text: {
                            runs: [
                                { text: 'Song' },
                                { text: ' • ' },
                                { text: '1,234,567 plays' },
                                { text: ' • ' },
                                { text: '4:16' },
                            ],
                        },
                    },
                },
                {
                    musicResponsiveListItemFlexColumnRenderer: {
                        text: {
                            runs: [
                                {
                                    navigationEndpoint: {
                                        browseEndpoint: {
                                            browseEndpointContextSupportedConfigs: {
                                                browseEndpointContextMusicConfig: {
                                                    pageType: 'MUSIC_PAGE_TYPE_ARTIST',
                                                },
                                            },
                                            browseId: 'UC_weeknd',
                                        },
                                    },
                                    text: 'The Weeknd',
                                },
                                { text: ', ' },
                                {
                                    navigationEndpoint: {
                                        browseEndpoint: {
                                            browseId: 'UC_carti',
                                        },
                                    },
                                    text: 'Playboi Carti',
                                },
                            ],
                        },
                    },
                },
            ],
            playlistItemData: { videoId: 'song_123' },
        });

        expect(parsed?.type).toBe('song');
        if (parsed && parsed.type === 'song') {
            expect(parsed.artists).toEqual([
                { id: 'UC_weeknd', name: 'The Weeknd' },
                { id: 'UC_carti', name: 'Playboi Carti' },
            ]);
            expect(parsed.duration).toBe(256);
        }
    });

    it('falls back to top-result artist for companion songs whose metadata omits artist runs', () => {
        const summary = parseSearchSummary({
            contents: {
                tabbedSearchResultsRenderer: {
                    tabs: [
                        {
                            tabRenderer: {
                                content: {
                                    sectionListRenderer: {
                                        contents: [
                                            {
                                                musicCardShelfRenderer: {
                                                    contents: [
                                                        {
                                                            musicResponsiveListItemRenderer: {
                                                                flexColumns: [
                                                                    {
                                                                        musicResponsiveListItemFlexColumnRenderer:
                                                                            {
                                                                                text: {
                                                                                    runs: [
                                                                                        {
                                                                                            text: 'After Hours',
                                                                                        },
                                                                                    ],
                                                                                },
                                                                            },
                                                                    },
                                                                    {
                                                                        musicResponsiveListItemFlexColumnRenderer:
                                                                            {
                                                                                text: {
                                                                                    runs: [
                                                                                        {
                                                                                            text: 'Song',
                                                                                        },
                                                                                        {
                                                                                            text: ' • ',
                                                                                        },
                                                                                        {
                                                                                            text: '6:02',
                                                                                        },
                                                                                    ],
                                                                                },
                                                                            },
                                                                    },
                                                                ],
                                                                playlistItemData: {
                                                                    videoId: 'after_hours_track',
                                                                },
                                                            },
                                                        },
                                                    ],
                                                    onTap: {
                                                        browseEndpoint: {
                                                            browseEndpointContextSupportedConfigs: {
                                                                browseEndpointContextMusicConfig: {
                                                                    pageType:
                                                                        'MUSIC_PAGE_TYPE_ARTIST',
                                                                },
                                                            },
                                                            browseId: 'UC_weeknd',
                                                        },
                                                    },
                                                    subtitle: {
                                                        runs: [{ text: 'Artist' }],
                                                    },
                                                    title: {
                                                        runs: [{ text: 'The Weeknd' }],
                                                    },
                                                },
                                            },
                                        ],
                                    },
                                },
                            },
                        },
                    ],
                },
            },
        });

        expect(summary.topResult?.type).toBe('artist');
        expect(summary.topResult?.title).toBe('The Weeknd');
        const topShelf = summary.summaries.find((s) => s.title === 'Top result');
        const companion = topShelf?.items.find((i) => i.id === 'after_hours_track');
        expect(companion?.type).toBe('song');
        if (companion && companion.type === 'song') {
            expect(companion.artists).toEqual([{ id: 'UC_weeknd', name: 'The Weeknd' }]);
        }
    });

    it('extracts proper artist and year on Albums, monthly stats on Artists, and author + songCount on Playlists', () => {
        const album = parseMusicResponsiveListItem({
            flexColumns: [
                {
                    musicResponsiveListItemFlexColumnRenderer: {
                        text: {
                            runs: [
                                {
                                    navigationEndpoint: {
                                        browseEndpoint: { browseId: 'MPREb_leo' },
                                    },
                                    text: 'Leo',
                                },
                            ],
                        },
                    },
                },
                {
                    musicResponsiveListItemFlexColumnRenderer: {
                        text: {
                            runs: [
                                { text: 'Album' },
                                { text: ' • ' },
                                {
                                    navigationEndpoint: {
                                        browseEndpoint: { browseId: 'UC_anirudh' },
                                    },
                                    text: 'Anirudh Ravichander',
                                },
                                { text: ' • ' },
                                { text: '2023' },
                            ],
                        },
                    },
                },
            ],
            navigationEndpoint: {
                browseEndpoint: {
                    browseId: 'MPREb_leo',
                },
            },
        });
        expect(album?.type).toBe('album');
        if (album && album.type === 'album') {
            expect(album.artists).toEqual([{ id: 'UC_anirudh', name: 'Anirudh Ravichander' }]);
            expect(album.year).toBe(2023);
        }

        const artist = parseMusicResponsiveListItem({
            flexColumns: [
                {
                    musicResponsiveListItemFlexColumnRenderer: {
                        text: { runs: [{ text: 'Anirudh Ravichander' }] },
                    },
                },
                {
                    musicResponsiveListItemFlexColumnRenderer: {
                        text: {
                            runs: [
                                { text: 'Artist' },
                                { text: ' • ' },
                                { text: '24M monthly audience' },
                            ],
                        },
                    },
                },
            ],
            navigationEndpoint: {
                browseEndpoint: { browseId: 'UC_anirudh' },
            },
        });
        expect(artist?.type).toBe('artist');
        if (artist && artist.type === 'artist') {
            expect(artist.subscriberCountText).toBe('24M monthly audience');
        }

        const playlist = parseMusicResponsiveListItem({
            flexColumns: [
                {
                    musicResponsiveListItemFlexColumnRenderer: {
                        text: { runs: [{ text: 'Anirudh Hits' }] },
                    },
                },
                {
                    musicResponsiveListItemFlexColumnRenderer: {
                        text: {
                            runs: [
                                { text: 'Playlist' },
                                { text: ' • ' },
                                {
                                    navigationEndpoint: {
                                        browseEndpoint: { browseId: 'UC_curator' },
                                    },
                                    text: 'T-Series',
                                },
                                { text: ' • ' },
                                { text: '50 songs' },
                            ],
                        },
                    },
                },
            ],
            navigationEndpoint: {
                browseEndpoint: { browseId: 'VLPL_anirudh_hits' },
            },
        });
        expect(playlist?.type).toBe('playlist');
        if (playlist && playlist.type === 'playlist') {
            expect(playlist.id).toBe('PL_anirudh_hits');
            expect(playlist.author).toEqual({ id: 'UC_curator', name: 'T-Series' });
            expect(playlist.songCountText).toBe('50 songs');
        }
    });

    it('recovers unlinked album name when menu says Go to album and never injects generic Songs shelf title as artist', () => {
        const result = parseSearchResult({
            contents: {
                tabbedSearchResultsRenderer: {
                    tabs: [
                        {
                            tabRenderer: {
                                content: {
                                    sectionListRenderer: {
                                        contents: [
                                            {
                                                musicShelfRenderer: {
                                                    contents: [
                                                        {
                                                            musicResponsiveListItemRenderer: {
                                                                flexColumns: [
                                                                    {
                                                                        musicResponsiveListItemFlexColumnRenderer:
                                                                            {
                                                                                text: {
                                                                                    runs: [
                                                                                        {
                                                                                            text: 'Naa Ready',
                                                                                        },
                                                                                    ],
                                                                                },
                                                                            },
                                                                    },
                                                                    {
                                                                        musicResponsiveListItemFlexColumnRenderer:
                                                                            {
                                                                                text: {
                                                                                    runs: [
                                                                                        {
                                                                                            text: 'Anirudh Ravichander',
                                                                                        },
                                                                                        {
                                                                                            text: ' • ',
                                                                                        },
                                                                                        {
                                                                                            text: 'Leo (Tamil)',
                                                                                        },
                                                                                        {
                                                                                            text: ' • ',
                                                                                        },
                                                                                        {
                                                                                            text: '4:08',
                                                                                        },
                                                                                    ],
                                                                                },
                                                                            },
                                                                    },
                                                                ],
                                                                menu: {
                                                                    menuRenderer: {
                                                                        items: [
                                                                            {
                                                                                menuNavigationItemRenderer:
                                                                                    {
                                                                                        icon: {
                                                                                            iconType:
                                                                                                'ALBUM',
                                                                                        },
                                                                                        navigationEndpoint:
                                                                                            {
                                                                                                browseEndpoint:
                                                                                                    {
                                                                                                        browseId:
                                                                                                            'MPREb_leo_tamil',
                                                                                                    },
                                                                                            },
                                                                                        text: {
                                                                                            runs: [
                                                                                                {
                                                                                                    text: 'Go to album',
                                                                                                },
                                                                                            ],
                                                                                        },
                                                                                    },
                                                                            },
                                                                        ],
                                                                    },
                                                                },
                                                                playlistItemData: {
                                                                    videoId: 'naa_ready_id',
                                                                },
                                                            },
                                                        },
                                                    ],
                                                    title: { runs: [{ text: 'Songs' }] },
                                                },
                                            },
                                        ],
                                    },
                                },
                            },
                        },
                    ],
                },
            },
        });

        expect(result.items).toHaveLength(1);
        const song = result.items[0];
        expect(song.type).toBe('song');
        if (song.type === 'song') {
            expect(song.album).toEqual({ id: 'MPREb_leo_tamil', name: 'Leo (Tamil)' });
            expect(song.artists).toEqual([{ id: null, name: 'Anirudh Ravichander' }]);
        }
    });
});
