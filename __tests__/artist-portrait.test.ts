import { afterEach, describe, expect, it, vi } from 'vitest';

import { cache } from '../src/main/backend/services/cache/cache.service';
import {
    fetchArtistPortrait,
    getCachedArtistPortrait,
} from '../src/main/backend/services/metadata/artist-portrait.service';

describe('fetchArtistPortrait', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('resolves latest Spotify portrait via YouTube channel ID in Wikidata + oEmbed and caches hits', async () => {
        cache.delete('wikidataChannelSpotify:UC0WP5P-ufpRfjbNrmOWwLBQ');
        cache.delete('artistPortrait:v2:UC0WP5P-ufpRfjbNrmOWwLBQ');
        cache.delete('artistPortrait:v2:the weeknd');
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const url = String(input);
            if (url.includes('api.deezer.com')) {
                return {
                    json: async () => ({
                        data: [
                            {
                                id: 4050205,
                                name: 'The Weeknd',
                                nb_fan: 14838177,
                                picture_medium:
                                    'https://cdn-images.dzcdn.net/images/artist/581693b4724a7fcfa754455101e13a44/250x250-000000-80-0-0.jpg',
                                picture_xl:
                                    'https://cdn-images.dzcdn.net/images/artist/581693b4724a7fcfa754455101e13a44/1000x1000-000000-80-0-0.jpg',
                                type: 'artist',
                            },
                        ],
                    }),
                    ok: true,
                    status: 200,
                };
            }
            if (url.includes('query.wikidata.org')) {
                return {
                    json: async () => ({
                        results: {
                            bindings: [{ spotifyId: { value: '1Xyo4u8uXC1ZmMpatF05PJ' } }],
                        },
                    }),
                    ok: true,
                    status: 200,
                };
            }
            if (url.includes('wbsearchentities') || url.includes('list=search')) {
                return {
                    json: async () => ({ query: { search: [] }, search: [] }),
                    ok: true,
                    status: 200,
                };
            }
            if (url.includes('open.spotify.com/oembed')) {
                return {
                    json: async () => ({
                        thumbnail_url:
                            'https://image-cdn-ak.spotifycdn.com/image/ab67616100005174c1719ac9e6a75c1c25835018',
                    }),
                    ok: true,
                    status: 200,
                };
            }
            throw new Error(`Unexpected URL: ${url}`);
        });
        vi.stubGlobal('fetch', fetchMock);

        const result = await fetchArtistPortrait('The Weeknd', 'UC0WP5P-ufpRfjbNrmOWwLBQ');
        expect(result.portraitUrl).toBe(
            'https://image-cdn-ak.spotifycdn.com/image/ab6761610000e5ebc1719ac9e6a75c1c25835018',
        );
        expect(result.kawarpUrl).toBe(
            'https://image-cdn-ak.spotifycdn.com/image/ab67616100005174c1719ac9e6a75c1c25835018',
        );
        expect(getCachedArtistPortrait('The Weeknd', 'UC0WP5P-ufpRfjbNrmOWwLBQ')).toEqual(result);

        const callsAfterFirst = fetchMock.mock.calls.length;
        const cached = await fetchArtistPortrait('The Weeknd - Topic', 'UC0WP5P-ufpRfjbNrmOWwLBQ');
        expect(cached).toEqual(result);
        expect(fetchMock).toHaveBeenCalledTimes(callsAfterFirst);
    });

    it('disambiguates entities with identical names via wbsearchentities + P1902 when SPARQL misses', async () => {
        cache.delete('artistPortrait:v2:drake');
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const url = String(input);
            if (url.includes('api.deezer.com')) {
                return {
                    json: async () => ({ data: [] }),
                    ok: true,
                    status: 200,
                };
            }
            if (url.includes('wbsearchentities')) {
                return {
                    json: async () => ({
                        search: [
                            { id: 'Q36517', label: 'Francis Drake' },
                            { id: 'Q33249', label: 'Drake' },
                        ],
                    }),
                    ok: true,
                    status: 200,
                };
            }
            if (url.includes('wbgetclaims')) {
                const isDrake = url.includes('entity=Q33249');
                return {
                    json: async () => ({
                        claims: isDrake
                            ? {
                                  P1902: [
                                      {
                                          mainsnak: {
                                              datavalue: { value: '3TVXtAsR1Inumwj472S9r4' },
                                          },
                                      },
                                  ],
                              }
                            : {},
                    }),
                    ok: true,
                    status: 200,
                };
            }
            if (url.includes('open.spotify.com/oembed')) {
                return {
                    json: async () => ({
                        thumbnail_url:
                            'https://image-cdn-ak.spotifycdn.com/image/ab676161000051744293385d324db8558179afd9',
                    }),
                    ok: true,
                    status: 200,
                };
            }
            return {
                json: async () => ({ results: { bindings: [] } }),
                ok: true,
                status: 200,
            };
        });
        vi.stubGlobal('fetch', fetchMock);

        const result = await fetchArtistPortrait('Drake');
        expect(result.portraitUrl).toBe(
            'https://image-cdn-ak.spotifycdn.com/image/ab6761610000e5eb4293385d324db8558179afd9',
        );
    });

    it('falls back to Deezer ID -> Wikidata -> Spotify oEmbed when SPARQL P2722 succeeds', async () => {
        cache.delete('artistPortrait:v2:tyler the creator');
        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const url = String(input);
            if (url.includes('api.deezer.com')) {
                return {
                    json: async () => ({
                        data: [
                            {
                                id: 1194083,
                                name: 'Tyler, The Creator',
                                nb_fan: 1401371,
                                picture_xl:
                                    'https://cdn-images.dzcdn.net/images/artist/5eceecd683beab6dd901a7931294a121/1000x1000-000000-80-0-0.jpg',
                                type: 'artist',
                            },
                        ],
                    }),
                    ok: true,
                    status: 200,
                };
            }
            if (url.includes('query.wikidata.org') && url.includes('P2722')) {
                return {
                    json: async () => ({
                        results: {
                            bindings: [{ spotifyId: { value: '4V8LLVI7PbaPR0K2TGSxFF' } }],
                        },
                    }),
                    ok: true,
                    status: 200,
                };
            }
            if (url.includes('wbsearchentities') || url.includes('list=search')) {
                return {
                    json: async () => ({ query: { search: [] }, search: [] }),
                    ok: true,
                    status: 200,
                };
            }
            if (url.includes('open.spotify.com/oembed')) {
                return {
                    json: async () => ({
                        thumbnail_url:
                            'https://image-cdn-ak.spotifycdn.com/image/ab67616100005174abcdef1234567890abcdef12',
                    }),
                    ok: true,
                    status: 200,
                };
            }
            throw new Error(`Unexpected URL: ${url}`);
        });
        vi.stubGlobal('fetch', fetchMock);

        const result = await fetchArtistPortrait('Tyler, The Creator');
        expect(result.portraitUrl).toBe(
            'https://image-cdn-ak.spotifycdn.com/image/ab6761610000e5ebabcdef1234567890abcdef12',
        );
    });

    it('falls back to valid Deezer portrait and rejects empty/placeholder hashes when Spotify ID is unavailable', async () => {
        cache.delete('artistPortrait:v2:ar rahman');
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes('api.deezer.com')) {
                    return {
                        json: async () => ({
                            data: [
                                {
                                    id: 1,
                                    name: 'AR Rahman',
                                    nb_fan: 999999,
                                    picture_xl:
                                        'https://cdn-images.dzcdn.net/images/artist//1000x1000-000000-80-0-0.jpg',
                                    type: 'artist',
                                },
                                {
                                    id: 2,
                                    name: 'AR Rahman',
                                    nb_fan: 500000,
                                    picture_xl:
                                        'https://cdn-images.dzcdn.net/images/artist/d41d8cd98f00b204e9800998ecf8427e/1000x1000-000000-80-0-0.jpg',
                                    type: 'artist',
                                },
                                {
                                    id: 253620,
                                    name: 'A. R. Rahman',
                                    nb_fan: 10499,
                                    picture_medium:
                                        'https://cdn-images.dzcdn.net/images/artist/e6bfa2ee147854dc35fdc5dd4950a084/250x250-000000-80-0-0.jpg',
                                    picture_xl:
                                        'https://cdn-images.dzcdn.net/images/artist/e6bfa2ee147854dc35fdc5dd4950a084/1000x1000-000000-80-0-0.jpg',
                                    type: 'artist',
                                },
                            ],
                        }),
                        ok: true,
                        status: 200,
                    };
                }
                if (url.includes('wbsearchentities')) {
                    return {
                        json: async () => ({ search: [] }),
                        ok: true,
                        status: 200,
                    };
                }
                return {
                    json: async () => ({ results: { bindings: [] } }),
                    ok: true,
                    status: 200,
                };
            }),
        );

        const result = await fetchArtistPortrait('AR Rahman');
        expect(result.portraitUrl).toContain('e6bfa2ee147854dc35fdc5dd4950a084/1000x1000');
        expect(result.kawarpUrl).toContain('e6bfa2ee147854dc35fdc5dd4950a084/250x250');
    });

    it('falls back cleanly to null URLs on transient network failure without poisoning cache', async () => {
        cache.delete('artistPortrait:v2:offline artist');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network error')));

        const result = await fetchArtistPortrait('Offline Artist');
        expect(result).toEqual({ kawarpUrl: null, portraitUrl: null });
        expect(getCachedArtistPortrait('Offline Artist')).toBeNull();
    });

    it('matches musician prefix names like Pritam Chakraborty and rejects low-fan short-name Deezer imposters', async () => {
        cache.delete('artistPortrait:v2:pritam');
        cache.delete('artistPortrait:v2:v');
        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes('api.deezer.com') && url.includes('q=V')) {
                    return {
                        json: async () => ({
                            data: [
                                {
                                    id: 158923642,
                                    name: 'V',
                                    nb_fan: 15,
                                    picture_xl:
                                        'https://cdn-images.dzcdn.net/images/artist/592f792ab560970c40ac8c615b6962c9/1000x1000-000000-80-0-0.jpg',
                                    type: 'artist',
                                },
                            ],
                        }),
                        ok: true,
                        status: 200,
                    };
                }
                if (url.includes('wbsearchentities') && url.includes('Pritam')) {
                    return {
                        json: async () => ({
                            search: [
                                {
                                    description: 'Indian music director and composer',
                                    id: 'Q3633978',
                                    label: 'Pritam Chakraborty',
                                },
                            ],
                        }),
                        ok: true,
                        status: 200,
                    };
                }
                if (url.includes('wbgetclaims') && url.includes('entity=Q3633978')) {
                    return {
                        json: async () => ({
                            claims: {
                                P1902: [
                                    {
                                        mainsnak: {
                                            datavalue: { value: '1wRPtKGflJrBx9BmLsSwlU' },
                                        },
                                    },
                                ],
                            },
                        }),
                        ok: true,
                        status: 200,
                    };
                }
                if (
                    url.includes('open.spotify.com/oembed') &&
                    url.includes('1wRPtKGflJrBx9BmLsSwlU')
                ) {
                    return {
                        json: async () => ({
                            thumbnail_url:
                                'https://image-cdn-ak.spotifycdn.com/image/ab67616100005174cb6926f44f620555ba444fca',
                        }),
                        ok: true,
                        status: 200,
                    };
                }
                return {
                    json: async () => ({
                        data: [],
                        query: { search: [] },
                        results: { bindings: [] },
                        search: [],
                    }),
                    ok: true,
                    status: 200,
                };
            }),
        );

        const pritamResult = await fetchArtistPortrait('Pritam');
        expect(pritamResult.portraitUrl).toBe(
            'https://image-cdn-ak.spotifycdn.com/image/ab6761610000e5ebcb6926f44f620555ba444fca',
        );

        const vResult = await fetchArtistPortrait('V');
        expect(vResult).toEqual({ kawarpUrl: null, portraitUrl: null });
    });

    it('isolates distinct UC channel IDs with identical artist names and skips unverified name search overrides', async () => {
        const lisaBpChannel = 'UCXtPv6CbKfuXPNj3MyKFOig';
        const lisaJpChannel = 'UCt4rbOMLsVxeMsoaRdTfr5A';
        cache.delete(`wikidataChannelSpotify:${lisaBpChannel}`);
        cache.delete(`wikidataChannelSpotify:${lisaJpChannel}`);
        cache.delete(`artistPortrait:v2:${lisaBpChannel}`);
        cache.delete(`artistPortrait:v2:${lisaJpChannel}`);
        cache.delete('artistPortrait:v2:lisa');
        cache.delete('spotifyOEmbed:5L1lO4eHZOMJ7AZe352988');

        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes('query.wikidata.org/sparql')) {
                    if (url.includes(lisaBpChannel)) {
                        return {
                            json: async () => ({
                                results: {
                                    bindings: [{ spotifyId: { value: '5L1lO4eHZOMJ7AZe352988' } }],
                                },
                            }),
                            ok: true,
                            status: 200,
                        };
                    }
                    return {
                        json: async () => ({ results: { bindings: [] } }),
                        ok: true,
                        status: 200,
                    };
                }
                if (
                    url.includes('open.spotify.com/oembed') &&
                    url.includes('5L1lO4eHZOMJ7AZe352988')
                ) {
                    return {
                        json: async () => ({
                            thumbnail_url:
                                'https://i.scdn.co/image/ab676161000051743c88464ba063f0ae5d326738',
                            title: 'LISA',
                        }),
                        ok: true,
                        status: 200,
                    };
                }
                if (url.includes('wbsearchentities') || url.includes('api.deezer.com')) {
                    throw new Error(
                        `Unexpected unverified name lookup for channel-pinned artist: ${url}`,
                    );
                }
                return {
                    json: async () => ({ claims: {}, results: { bindings: [] } }),
                    ok: true,
                    status: 200,
                };
            }),
        );

        const bpResult = await fetchArtistPortrait('LISA', lisaBpChannel);
        expect(bpResult.portraitUrl).toBe(
            'https://i.scdn.co/image/ab6761610000e5eb3c88464ba063f0ae5d326738',
        );

        // Name-only cache must not be polluted by channel-specific lookups, and distinct UC channels stay isolated
        expect(getCachedArtistPortrait('LiSA', lisaJpChannel)).toBeNull();

        const jpResult = await fetchArtistPortrait('LiSA', lisaJpChannel);
        expect(jpResult).toEqual({ kawarpUrl: null, portraitUrl: null });
    });

    it('rejects Spotify album artwork URLs (ab67616d) instead of treating them as artist portraits', async () => {
        cache.delete('artistPortrait:v2:karthik raja');
        cache.delete('spotifyOEmbed:0123456789abcdefghijkl');
        cache.delete('wikidataChannelSpotify:UCp8qMER35zaAg3G9OEctu2A');

        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes('action=wbsearchentities')) {
                    return {
                        json: async () => ({
                            search: [
                                {
                                    description: 'Indian composer',
                                    id: 'Q6373570',
                                    label: 'Karthik Raja',
                                },
                            ],
                        }),
                        ok: true,
                        status: 200,
                    };
                }
                if (url.includes('action=wbgetclaims') && url.includes('Q6373570')) {
                    return {
                        json: async () => ({
                            claims: {
                                P1902: [
                                    {
                                        mainsnak: {
                                            datavalue: { value: '0123456789abcdefghijkl' },
                                        },
                                    },
                                ],
                            },
                        }),
                        ok: true,
                        status: 200,
                    };
                }
                if (url.includes('open.spotify.com/oembed')) {
                    return {
                        json: async () => ({
                            thumbnail_url:
                                'https://i.scdn.co/image/ab67616d00001e02259bfa123541d487e5f61b5e',
                            title: 'Karthik Raja',
                        }),
                        ok: true,
                        status: 200,
                    };
                }
                return {
                    json: async () => ({ data: [], results: { bindings: [] }, search: [] }),
                    ok: true,
                    status: 200,
                };
            }),
        );

        const result = await fetchArtistPortrait('Karthik Raja');
        expect(result).toEqual({ kawarpUrl: null, portraitUrl: null });
    });

    it('resolves track-anchored Apple Music artist portrait cleanly and ignores secondary-collab or album-cover fallbacks', async () => {
        const lisaJpChannel = 'UCt4rbOMLsVxeMsoaRdTfr5A';
        const karthikChannel = 'UCp8qMER35zaAg3G9OEctu2A';
        cache.delete(`artistPortrait:v2:${lisaJpChannel}`);
        cache.delete(`artistPortrait:v2:${karthikChannel}`);
        cache.delete(`wikidataChannelSpotify:${lisaJpChannel}`);
        cache.delete(`wikidataChannelSpotify:${karthikChannel}`);
        cache.delete('appleArtistPage:https://music.apple.com/us/artist/lisa/573943518');
        cache.delete('appleArtistPage:https://music.apple.com/us/artist/karthik-raja/20629837');

        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (url.includes('itunes.apple.com/search')) {
                    if (url.includes('Gurenge')) {
                        return {
                            json: async () => ({
                                results: [
                                    {
                                        artistId: 573943518,
                                        artistName: 'LiSA',
                                        artistViewUrl:
                                            'https://music.apple.com/us/artist/lisa/573943518?uo=4',
                                        trackName: 'Gurenge',
                                    },
                                ],
                            }),
                            ok: true,
                            status: 200,
                        };
                    }
                    if (url.includes('Kavithaigal')) {
                        return {
                            json: async () => ({
                                results: [
                                    {
                                        artistId: 20629837,
                                        artistName: 'Karthik Raja & Hariharan',
                                        artistViewUrl:
                                            'https://music.apple.com/us/artist/karthik-raja/20629837?uo=4',
                                        trackName: 'Kavithaigal Sollava',
                                    },
                                ],
                            }),
                            ok: true,
                            status: 200,
                        };
                    }
                }
                if (url === 'https://music.apple.com/us/artist/lisa/573943518') {
                    return {
                        ok: true,
                        status: 200,
                        text: async () =>
                            '<meta property="og:title" content="LiSA on Apple Music"><meta property="og:image" content="https://is1-ssl.mzstatic.com/image/thumb/AMCArtistImages221/v4/f5/7b/11/abc/ami_cropped.png/1200x630cw.png">',
                    };
                }
                if (url === 'https://music.apple.com/us/artist/karthik-raja/20629837') {
                    return {
                        ok: true,
                        status: 200,
                        text: async () =>
                            '<meta property="og:title" content="Karthik Raja on Apple Music"><meta property="og:image" content="https://is1-ssl.mzstatic.com/image/thumb/Music126/v4/72/db/c9/xyz/8904337212605.jpg/1200x630cw.png">',
                    };
                }
                return {
                    json: async () => ({ results: { bindings: [] } }),
                    ok: true,
                    status: 200,
                    text: async () => '',
                };
            }),
        );

        const lisaResult = await fetchArtistPortrait('LiSA', lisaJpChannel, ['紅蓮華 - Gurenge']);
        expect(lisaResult).toEqual({
            kawarpUrl:
                'https://is1-ssl.mzstatic.com/image/thumb/AMCArtistImages221/v4/f5/7b/11/abc/ami_cropped.png/400x400cc.jpg',
            portraitUrl:
                'https://is1-ssl.mzstatic.com/image/thumb/AMCArtistImages221/v4/f5/7b/11/abc/ami_cropped.png/800x800cc.jpg',
        });

        const karthikResult = await fetchArtistPortrait('Karthik Raja', karthikChannel, [
            'Kavithaigal Sollava',
        ]);
        expect(karthikResult).toEqual({ kawarpUrl: null, portraitUrl: null });
    });

    it('uses pinned Spotify artist portrait for The Weeknd YouTube Music channel', async () => {
        const weekndYtmChannel = 'UClYV6hHlupm_S_ObS1W-DYw';
        cache.delete(`artistPortrait:v2:${weekndYtmChannel}`);
        cache.delete('spotifyOEmbed:1Xyo4u8uXC1ZmMpatF05PJ');

        vi.stubGlobal(
            'fetch',
            vi.fn(async (input: RequestInfo | URL) => {
                const url = String(input);
                if (
                    url.includes('open.spotify.com/oembed') &&
                    url.includes('1Xyo4u8uXC1ZmMpatF05PJ')
                ) {
                    return {
                        json: async () => ({
                            thumbnail_url:
                                'https://image-cdn-ak.spotifycdn.com/image/ab67616100005174c1719ac9e6a75c1c25835018',
                            title: 'The Weeknd',
                        }),
                        ok: true,
                        status: 200,
                    };
                }
                throw new Error(`Unexpected external call when Spotify channel is pinned: ${url}`);
            }),
        );

        const result = await fetchArtistPortrait('The Weeknd', weekndYtmChannel, [
            'Save Your Tears',
        ]);
        expect(result).toEqual({
            kawarpUrl:
                'https://image-cdn-ak.spotifycdn.com/image/ab67616100005174c1719ac9e6a75c1c25835018',
            portraitUrl:
                'https://image-cdn-ak.spotifycdn.com/image/ab6761610000e5ebc1719ac9e6a75c1c25835018',
        });
    });
});
