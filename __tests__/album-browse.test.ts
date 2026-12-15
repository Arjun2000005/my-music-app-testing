import { afterEach, describe, expect, it, vi } from 'vitest';

import { CacheService } from '../src/main/backend/services/cache/cache.service';
import {
    parseAlbumPage,
    parseMusicTwoRowItem,
} from '../src/main/backend/services/innertube/parsers/browse.parser';

describe('album browse parsing and cache guards', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('preserves MPREb_ browseId instead of overwriting album.id with urlCanonical OLAK5uy_ list id', () => {
        const result = parseAlbumPage(
            {
                contents: {
                    twoColumnBrowseResultsRenderer: {
                        tabs: [
                            {
                                tabRenderer: {
                                    content: {
                                        sectionListRenderer: {
                                            contents: [
                                                {
                                                    musicResponsiveHeaderRenderer: {
                                                        straplineTextOne: {
                                                            runs: [{ text: 'The Weeknd' }],
                                                        },
                                                        subtitle: {
                                                            runs: [
                                                                { text: 'Single' },
                                                                { text: ' • ' },
                                                                { text: '2024' },
                                                            ],
                                                        },
                                                        title: {
                                                            runs: [
                                                                { text: 'Dancing In The Flames' },
                                                            ],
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
                microformat: {
                    microformatDataRenderer: {
                        urlCanonical:
                            'https://music.youtube.com/playlist?list=OLAK5uy_l5pP3LwCKnneO0FWeKzO6mrNFrYImlHew',
                    },
                },
            },
            'MPREb_FHs1OatWGRl',
        );

        expect(result.album.id).toBe('MPREb_FHs1OatWGRl');
        expect(result.album.browseId).toBe('MPREb_FHs1OatWGRl');
        expect(result.album.playlistId).toBe('OLAK5uy_l5pP3LwCKnneO0FWeKzO6mrNFrYImlHew');
        expect(result.album.title).toBe('Dancing In The Flames');
        expect(result.album.year).toBe(2024);
    });

    it('classifies RDCLAK5uy_ and PL playlist browseIds as playlist, not album', () => {
        const item = parseMusicTwoRowItem({
            navigationEndpoint: {
                browseEndpoint: {
                    browseEndpointContextSupportedConfigs: {
                        browseEndpointContextMusicConfig: {
                            pageType: 'MUSIC_PAGE_TYPE_PLAYLIST',
                        },
                    },
                    browseId: 'RDCLAK5uy_nCz51lvimQoR1Iedu0zDkh5HVJRVr2sYA',
                },
            },
            title: { runs: [{ text: 'Presenting The Weeknd' }] },
        });

        expect(item?.type).toBe('playlist');
        expect(item?.id).toBe('RDCLAK5uy_nCz51lvimQoR1Iedu0zDkh5HVJRVr2sYA');
    });

    it('skips caching when shouldCache returns false', async () => {
        const testCache = new CacheService();
        let calls = 0;

        const first = await testCache.getOrFetch(
            'album:MPREb_test',
            3600,
            async () => {
                calls += 1;
                return { songs: [] as string[] };
            },
            (val) => val.songs.length > 0,
        );

        const second = await testCache.getOrFetch(
            'album:MPREb_test',
            3600,
            async () => {
                calls += 1;
                return { songs: ['track-1'] };
            },
            (val) => val.songs.length > 0,
        );

        const third = await testCache.getOrFetch(
            'album:MPREb_test',
            3600,
            async () => {
                calls += 1;
                return { songs: ['track-2'] };
            },
            (val) => val.songs.length > 0,
        );

        expect(first.songs).toEqual([]);
        expect(second.songs).toEqual(['track-1']);
        expect(third.songs).toEqual(['track-1']);
        expect(calls).toBe(2);
    });

    it('extracts song duration and durationText from parseMusicTwoRowItem subtitle runs when present', () => {
        const parsed = parseMusicTwoRowItem({
            navigationEndpoint: { watchEndpoint: { videoId: 'vid_two_row_1' } },
            subtitle: {
                runs: [{ text: 'The Weeknd' }, { text: ' • ' }, { text: '3:42' }],
            },
            title: { runs: [{ text: 'Cry For Me' }] },
        });
        expect(parsed).not.toBeNull();
        expect(parsed?.type).toBe('song');
        if (parsed?.type === 'song') {
            expect(parsed.duration).toBe(222);
            expect(parsed.durationText).toBe('3:42');
        }
    });
});
