import { afterEach, describe, expect, it, vi } from 'vitest';

import { cache } from '../src/main/backend/services/cache/cache.service';
import {
    fetchArtistPortrait,
    getCachedArtistPortrait,
} from '../src/main/backend/services/metadata/artist-portrait.service';

describe('fetchArtistPortrait (YouTube-only except Spotify for The Weeknd)', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('resolves Spotify oEmbed portrait for The Weeknd YouTube Music channel', async () => {
        const weekndYtmChannel = 'UClYV6hHlupm_S_ObS1W-DYw';
        cache.delete(`artistPortrait:v2:${weekndYtmChannel}`);
        cache.delete('spotifyOEmbed:1Xyo4u8uXC1ZmMpatF05PJ');

        const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
            const url = String(input);
            if (url.includes('open.spotify.com/oembed') && url.includes('1Xyo4u8uXC1ZmMpatF05PJ')) {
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
            throw new Error(`Unexpected external API call: ${url}`);
        });
        vi.stubGlobal('fetch', fetchMock);

        const result = await fetchArtistPortrait('The Weeknd', weekndYtmChannel);
        expect(result).toEqual({
            kawarpUrl:
                'https://image-cdn-ak.spotifycdn.com/image/ab67616100005174c1719ac9e6a75c1c25835018',
            portraitUrl:
                'https://image-cdn-ak.spotifycdn.com/image/ab6761610000e5ebc1719ac9e6a75c1c25835018',
        });
        expect(getCachedArtistPortrait('The Weeknd - Topic', weekndYtmChannel)).toEqual(result);
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('resolves Spotify oEmbed portrait for The Weeknd by official channel or artist name', async () => {
        const weekndVevoChannel = 'UC0WP5P-ufpRfjbNrmOWwLBQ';
        cache.delete(`artistPortrait:v2:${weekndVevoChannel}`);
        cache.delete('artistPortrait:v2:the weeknd');
        cache.delete('spotifyOEmbed:1Xyo4u8uXC1ZmMpatF05PJ');

        const fetchMock = vi.fn(async () => ({
            json: async () => ({
                thumbnail_url:
                    'https://image-cdn-ak.spotifycdn.com/image/ab67616100005174c1719ac9e6a75c1c25835018',
                title: 'The Weeknd',
            }),
            ok: true,
            status: 200,
        }));
        vi.stubGlobal('fetch', fetchMock);

        const byName = await fetchArtistPortrait('The Weeknd');
        expect(byName.portraitUrl).toBe(
            'https://image-cdn-ak.spotifycdn.com/image/ab6761610000e5ebc1719ac9e6a75c1c25835018',
        );

        const byOfficialChannel = await fetchArtistPortrait('The Weeknd', weekndVevoChannel);
        expect(byOfficialChannel).toEqual(byName);
    });

    it('skips all external portrait APIs for non-Weeknd artists so YouTube thumbnails return immediately', async () => {
        const fetchMock = vi.fn(() => {
            throw new Error('Should not perform external portrait network calls for non-Weeknd');
        });
        vi.stubGlobal('fetch', fetchMock);

        const drake = await fetchArtistPortrait('Drake', 'UCByOQJjav0CUDwxCk-jVNRQ');
        const arr = await fetchArtistPortrait('A. R. Rahman', 'UC3mb5qrLm4-3rB2g-lN2cFQ');
        const lisa = await fetchArtistPortrait('LiSA');

        expect(drake).toEqual({ kawarpUrl: null, portraitUrl: null });
        expect(arr).toEqual({ kawarpUrl: null, portraitUrl: null });
        expect(lisa).toEqual({ kawarpUrl: null, portraitUrl: null });
        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('ignores Spotify oEmbed album artwork hashes instead of returning album covers as portraits', async () => {
        cache.delete('artistPortrait:v2:the weeknd');
        cache.delete('spotifyOEmbed:1Xyo4u8uXC1ZmMpatF05PJ');

        vi.stubGlobal(
            'fetch',
            vi.fn(async () => ({
                json: async () => ({
                    thumbnail_url:
                        'https://i.scdn.co/image/ab67616d00001e021234567890abcdef12345678',
                    title: 'After Hours',
                }),
                ok: true,
                status: 200,
            })),
        );

        const result = await fetchArtistPortrait('The Weeknd');
        expect(result).toEqual({ kawarpUrl: null, portraitUrl: null });
    });
});
