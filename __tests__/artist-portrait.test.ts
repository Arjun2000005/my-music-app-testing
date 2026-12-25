import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock(
    '/@/renderer/features/lyrics/api/lyrics-utils',
    async () => import('../src/renderer/features/lyrics/api/lyrics-utils'),
);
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

import { cache } from '../src/main/backend/services/cache/cache.service';
import {
    fetchArtistPortrait,
    getCachedArtistPortrait,
} from '../src/main/backend/services/metadata/artist-portrait.service';
import {
    clearEchoArtistCoverCacheForTesting,
    getEchoArtistCoverOverride,
    registerEchoArtistCover,
    resolveEchoArtistCover,
} from '../src/renderer/api/echo/echo-data-adapter';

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

    it('locks one canonical cover per artist persistently and restricts Spotify covers strictly to The Weeknd', () => {
        vi.useFakeTimers();
        const storage = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (key: string) => storage.get(key) ?? null,
            removeItem: (key: string) => storage.delete(key),
            setItem: (key: string, value: string) => storage.set(key, value),
        });

        try {
            clearEchoArtistCoverCacheForTesting();

            // 1. Non-Weeknd artist locks once from first source (e.g. Search / Home)
            const firstTravis = resolveEchoArtistCover({
                id: 'UC_travis_1',
                name: 'Travis Scott',
                thumbnail: 'https://lh3.googleusercontent.com/travis_first=w544-h544-l90-rj',
            });
            expect(firstTravis).toBe(
                'https://lh3.googleusercontent.com/travis_first=w1080-h1080-c-l90-rj',
            );

            // Subsequent differing thumbnail or banner from another endpoint must NOT overwrite it
            const secondTravis = resolveEchoArtistCover({
                id: 'UC_travis_1',
                name: 'Travis Scott',
                thumbnail: 'https://lh3.googleusercontent.com/travis_different_banner=w1600-l90-rj',
            });
            expect(secondTravis).toBe(firstTravis);

            // Fallback artist_<Name> key shares the exact same locked cover via name alias
            expect(getEchoArtistCoverOverride('artist_Travis Scott', 'Travis Scott')).toBe(
                firstTravis,
            );

            // Simulated app restart re-hydrating from persisted echo_artist_covers_v1 keeps the lock
            vi.runAllTimers();
            expect(storage.has('echo_artist_covers_v1')).toBe(true);
            clearEchoArtistCoverCacheForTesting();
            const afterRestartTravis = resolveEchoArtistCover({
                id: 'UC_travis_1',
                name: 'Travis Scott',
                thumbnail: 'https://lh3.googleusercontent.com/travis_rotated=w544-h544-l90-rj',
            });
            expect(afterRestartTravis).toBe(firstTravis);

            // Persisted legacy smart-crop (-p) URLs migrate to center crop (-c) on hydration
            storage.set(
                'echo_artist_covers_v1',
                JSON.stringify({
                    UC_lilnas: 'https://yt3.googleusercontent.com/lilnas_test=w1080-h1080-p-l90-rj',
                }),
            );
            clearEchoArtistCoverCacheForTesting();
            expect(getEchoArtistCoverOverride('UC_lilnas')).toBe(
                'https://yt3.googleusercontent.com/lilnas_test=w1080-h1080-c-l90-rj',
            );

            // 2. The Weeknd ignores YouTube Music thumbnails and ONLY locks/uses Spotify portrait
            const weekndBeforeSpotify = resolveEchoArtistCover({
                id: 'UClYV6hHlupm_S_ObS1W-DYw',
                name: 'The Weeknd',
                thumbnail: 'https://lh3.googleusercontent.com/weeknd_yt=w544-h544-l90-rj',
            });
            expect(weekndBeforeSpotify).toBe('');

            const spotifyUrl =
                'https://image-cdn-ak.spotifycdn.com/image/ab6761610000e5ebc1719ac9e6a75c1c25835018';
            const lockedWeeknd = registerEchoArtistCover('UClYV6hHlupm_S_ObS1W-DYw', spotifyUrl, {
                aliasName: 'The Weeknd',
            });
            expect(lockedWeeknd).toBe(spotifyUrl);
            expect(getEchoArtistCoverOverride('UC0WP5P-ufpRfjbNrmOWwLBQ', 'The Weeknd')).toBe(
                spotifyUrl,
            );
            expect(getEchoArtistCoverOverride('artist_The Weeknd', 'The Weeknd')).toBe(spotifyUrl);

            // Even later Spotify rotation will not flip the already-locked Weeknd cover without forceSpotify
            const rotatedAttempt = registerEchoArtistCover(
                'UClYV6hHlupm_S_ObS1W-DYw',
                'https://image-cdn-ak.spotifycdn.com/image/ab6761610000e5eb999999999999999999999999',
                { aliasName: 'The Weeknd' },
            );
            expect(rotatedAttempt).toBe(spotifyUrl);
        } finally {
            clearEchoArtistCoverCacheForTesting();
            vi.useRealTimers();
        }
    });
});
