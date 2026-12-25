import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    normalizeArtistName,
    pickBestArtistMatch,
    resolveArtistChannelId,
} from '../src/main/backend/controllers/music.controller';
import { innertubeService } from '../src/main/backend/services/innertube/innertube.service';

const makeArtistSearchResponse = (artists: Array<{ id: string; title: string }>) => ({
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
                                            contents: artists.map((artist) => ({
                                                musicResponsiveListItemRenderer: {
                                                    flexColumns: [
                                                        {
                                                            musicResponsiveListItemFlexColumnRenderer:
                                                                {
                                                                    text: {
                                                                        runs: [
                                                                            {
                                                                                text: artist.title,
                                                                            },
                                                                        ],
                                                                    },
                                                                },
                                                        },
                                                        {
                                                            musicResponsiveListItemFlexColumnRenderer:
                                                                {
                                                                    text: {
                                                                        runs: [{ text: 'Artist' }],
                                                                    },
                                                                },
                                                        },
                                                    ],
                                                    navigationEndpoint: {
                                                        browseEndpoint: {
                                                            browseEndpointContextSupportedConfigs: {
                                                                browseEndpointContextMusicConfig: {
                                                                    pageType:
                                                                        'MUSIC_PAGE_TYPE_ARTIST',
                                                                },
                                                            },
                                                            browseId: artist.id,
                                                        },
                                                    },
                                                },
                                            })),
                                            title: { runs: [{ text: 'Artists' }] },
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

describe('artist link resolution', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('normalizes diacritics, Topic suffix, and punctuation while keeping non-Latin scripts', () => {
        expect(normalizeArtistName('Michael Bublé - Topic')).toBe('michael buble');
        expect(normalizeArtistName('Tyler, The Creator')).toBe('tyler the creator');
        expect(normalizeArtistName('அனிருத்')).toBe('அனிருத்');
    });

    it('picks Jason Derulo instead of Michael Bublé for multi-artist string', async () => {
        vi.spyOn(innertubeService, 'search').mockResolvedValue(
            makeArtistSearchResponse([
                { id: 'UCJWJd67r42sByfpOe6S__zw', title: 'Michael Bublé' },
                { id: 'UCA7oqkXUZIlT8QXhxaIR4RA', title: 'Jason Derulo' },
                { id: 'UCyE23CF-5Be1FgN-VcFGg8A', title: 'Maria Becerra' },
            ]),
        );

        await expect(resolveArtistChannelId('artist_Jason Derulo, Michael Bublé')).resolves.toBe(
            'UCA7oqkXUZIlT8QXhxaIR4RA',
        );
    });

    it('picks Swedish House Mafia instead of The Weeknd when listed first', async () => {
        vi.spyOn(innertubeService, 'search').mockResolvedValue(
            makeArtistSearchResponse([
                { id: 'UClYV6hHlupm_S_ObS1W-DYw', title: 'The Weeknd' },
                { id: 'UCl5p1gD46TZVsoQmM8VZ2gQ', title: 'Swedish House Mafia' },
            ]),
        );

        await expect(
            resolveArtistChannelId('artist_Swedish House Mafia, The Weeknd'),
        ).resolves.toBe('UCl5p1gD46TZVsoQmM8VZ2gQ');
    });

    it('keeps full exact match for comma-containing artist names like Tyler, The Creator', async () => {
        const searchSpy = vi.spyOn(innertubeService, 'search').mockResolvedValue(
            makeArtistSearchResponse([
                { id: 'UCTylerCreatorChannel0001', title: 'Tyler, The Creator' },
                { id: 'UCTylerWrongChannel000002', title: 'Tyler' },
            ]),
        );

        await expect(resolveArtistChannelId('artist_Tyler, The Creator')).resolves.toBe(
            'UCTylerCreatorChannel0001',
        );
        expect(searchSpy).toHaveBeenCalledTimes(1);
    });

    it('falls back to searching the primary artist when the full multi-artist search misses it', async () => {
        const searchSpy = vi
            .spyOn(innertubeService, 'search')
            .mockResolvedValueOnce(
                makeArtistSearchResponse([
                    { id: 'UCA7oqkXUZIlT8QXhxaIR4RA', title: 'Jason Derulo' },
                ]),
            )
            .mockResolvedValueOnce(
                makeArtistSearchResponse([
                    { id: 'UClvE3HCbkSbtMCyD33DI-4A', title: 'DJ Goja' },
                    { id: 'UCA7oqkXUZIlT8QXhxaIR4RA', title: 'Jason Derulo' },
                ]),
            );

        await expect(resolveArtistChannelId('artist_DJ Goja, Jason Derulo, Melody')).resolves.toBe(
            'UClvE3HCbkSbtMCyD33DI-4A',
        );
        expect(searchSpy).toHaveBeenNthCalledWith(2, 'DJ Goja', expect.any(String));
    });

    it('keeps typo fallback returning top relevant official channel', () => {
        expect(
            pickBestArtistMatch(
                [
                    { id: 'UCA7oqkXUZIlT8QXhxaIR4RA', title: 'Jason Derulo', type: 'artist' },
                    { id: 'UCU0yHk6PqO1RISyOPhoGX3A', title: 'Jason Derulo', type: 'artist' },
                ],
                'Jason Derula',
                'Jason Derula',
            ),
        ).toBe('UCA7oqkXUZIlT8QXhxaIR4RA');
    });

    it('returns null for placeholder artist names and passes UC channel ids through untouched', async () => {
        const searchSpy = vi.spyOn(innertubeService, 'search');

        await expect(resolveArtistChannelId('artist_Various Artists')).resolves.toBeNull();
        await expect(resolveArtistChannelId('artist_Unknown Artist')).resolves.toBeNull();
        await expect(resolveArtistChannelId('artist_Album')).resolves.toBeNull();
        await expect(resolveArtistChannelId('UCA7oqkXUZIlT8QXhxaIR4RA')).resolves.toBe(
            'UCA7oqkXUZIlT8QXhxaIR4RA',
        );
        expect(searchSpy).not.toHaveBeenCalled();
    });
});
