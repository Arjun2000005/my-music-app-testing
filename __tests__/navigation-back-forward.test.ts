import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    buildHomeLanguageCacheKey,
    computeHistoryNavState,
    createTimedMemoryCache,
    deriveSearchFilteredState,
} from '../src/renderer/features/shared/utils/navigation-state';

const readWorkspaceFile = (relativePath: string) =>
    readFileSync(join(process.cwd(), relativePath), 'utf8');

describe('Back and Forward navigation state helpers', () => {
    it('tracks Back/Forward bounds accurately across PUSH, POP, and REPLACE', () => {
        // Initial landing page (idx 0)
        const initial = computeHistoryNavState(0, 0, 'POP');
        expect(initial).toEqual({
            canGoBack: false,
            canGoForward: false,
            currentIdx: 0,
            maxIdx: 0,
        });

        // Navigate forward twice (Home -> Search -> Album)
        const s1 = computeHistoryNavState(initial.maxIdx, 1, 'PUSH');
        expect(s1).toEqual({
            canGoBack: true,
            canGoForward: false,
            currentIdx: 1,
            maxIdx: 1,
        });

        const s2 = computeHistoryNavState(s1.maxIdx, 2, 'PUSH');
        expect(s2).toEqual({
            canGoBack: true,
            canGoForward: false,
            currentIdx: 2,
            maxIdx: 2,
        });

        // Back while loading Album -> lands on Search with Forward available
        const backToSearch = computeHistoryNavState(s2.maxIdx, 1, 'POP');
        expect(backToSearch).toEqual({
            canGoBack: true,
            canGoForward: true,
            currentIdx: 1,
            maxIdx: 2,
        });

        // Replace query params on Search keeps Forward stack intact
        const replaced = computeHistoryNavState(backToSearch.maxIdx, 1, 'REPLACE');
        expect(replaced).toEqual({
            canGoBack: true,
            canGoForward: true,
            currentIdx: 1,
            maxIdx: 2,
        });

        // Back again -> lands at Home (idx 0); Back button disables, Forward remains enabled
        const backHome = computeHistoryNavState(replaced.maxIdx, 0, 'POP');
        expect(backHome).toEqual({
            canGoBack: false,
            canGoForward: true,
            currentIdx: 0,
            maxIdx: 2,
        });

        // Clicking Forward steps through 1 -> 2 smoothly
        const forwardToSearch = computeHistoryNavState(backHome.maxIdx, 1, 'POP');
        expect(forwardToSearch.canGoForward).toBe(true);
        const forwardToAlbum = computeHistoryNavState(forwardToSearch.maxIdx, 2, 'POP');
        expect(forwardToAlbum.canGoForward).toBe(false);

        // Stepping back to 0 and pushing a new branch truncates old forward stack (idx 1 is now leaf)
        const atHome = computeHistoryNavState(forwardToAlbum.maxIdx, 0, 'POP');
        expect(atHome.maxIdx).toBe(2);
        const branched = computeHistoryNavState(atHome.maxIdx, 1, 'PUSH');
        expect(branched).toEqual({
            canGoBack: true,
            canGoForward: false,
            currentIdx: 1,
            maxIdx: 1,
        });
    });

    it('derives EchoSearchView filtered items immediately from query cache without Back/Forward wipe', () => {
        const nonVideoFilter = (item: any) => item.type !== 'video' && !item.isVideoSong;
        const cachedQueryData = {
            continuation: 'next-page-token',
            items: [
                { id: 's1', isVideoSong: false, title: 'Song One', type: 'song' },
                { id: 'v1', isVideoSong: true, title: 'Video One', type: 'song' },
                { id: 's2', isVideoSong: false, title: 'Song Two', type: 'song' },
            ],
        };

        // Simulates mounting filtered tab after Back navigation with empty extraPages
        const restored = deriveSearchFilteredState(
            cachedQueryData,
            { items: [], key: '' },
            'test::songs',
            nonVideoFilter,
        );
        expect(restored.items.map((i) => i.id)).toEqual(['s1', 's2']);
        expect(restored.continuation).toBe('next-page-token');

        // Merges matching continuation page and deduplicates overlapping IDs
        const withMore = deriveSearchFilteredState(
            cachedQueryData,
            {
                continuation: 'page-3-token',
                items: [
                    { id: 's2', isVideoSong: false, title: 'Song Two', type: 'song' },
                    { id: 's3', isVideoSong: false, title: 'Song Three', type: 'song' },
                ],
                key: 'test::songs',
            },
            'test::songs',
            nonVideoFilter,
        );
        expect(withMore.items.map((i) => i.id)).toEqual(['s1', 's2', 's3']);
        expect(withMore.continuation).toBe('page-3-token');

        // Ignores stale continuation items belonging to another filter/query key
        const switchedTab = deriveSearchFilteredState(
            { continuation: 'album-next', items: [{ id: 'a1', type: 'album' }] },
            {
                continuation: null,
                items: [{ id: 's3', type: 'song' }],
                key: 'test::songs',
            },
            'test::albums',
            nonVideoFilter,
        );
        expect(switchedTab.items.map((i) => i.id)).toEqual(['a1']);
        expect(switchedTab.continuation).toBe('album-next');
    });

    it('caches Echo Home feed snapshots for instant Back hydration and patches incremental updates', () => {
        expect(buildHomeLanguageCacheKey([])).toBe('__all__');
        expect(buildHomeLanguageCacheKey(['ta', 'en'])).toBe('ta,en');

        const ttlMs = 5 * 60 * 1000;
        const cache = createTimedMemoryCache<{ count: number; items: string[] }>(ttlMs);
        cache.set('ta,en', { count: 2, items: ['a', 'b'] }, 1_000);

        const entry = cache.get('ta,en');
        expect(entry?.value.items).toEqual(['a', 'b']);
        expect(cache.isFresh(entry!, 1_000 + ttlMs - 1)).toBe(true);
        expect(cache.isFresh(entry!, 1_000 + ttlMs + 1)).toBe(false);

        cache.patch('ta,en', (prev) => ({ ...prev, count: 3, items: [...prev.items, 'c'] }));
        expect(cache.get('ta,en')?.value).toEqual({ count: 3, items: ['a', 'b', 'c'] });
        expect(cache.get('ta,en')?.updatedAt).toBe(1_000);
    });
});

describe('Instant route and skeleton rendering safeguards', () => {
    it('renders AnimatedPage without a delayed opacity-0 fade entrance', () => {
        const source = readWorkspaceFile(
            'src/renderer/features/shared/components/animated-page.tsx',
        );
        expect(source).not.toContain('motion.main');
        expect(source).not.toContain('anticipate');
        expect(source).toContain('<main');
    });

    it('renders BaseSkeleton immediately with delayMs = 0 to prevent blank Suspense frames', () => {
        const source = readWorkspaceFile('src/shared/components/skeleton/skeleton.tsx');
        expect(source).toContain('delayMs = 0');
    });

    it('imports primary Echo routes eagerly so Back/Forward never unmounts via Suspense', () => {
        const source = readWorkspaceFile('src/renderer/router/app-router.tsx');
        expect(source).toMatch(/import HomeRoute from/);
        expect(source).toMatch(/import SearchRoute from/);
        expect(source).toMatch(/import AlbumDetailRoute from/);
        expect(source).toMatch(/import AlbumArtistDetailRoute from/);
        expect(source).toMatch(/import PlaylistDetailSongListRoute from/);
    });

    it('does not defer artist section painting with content-visibility: auto', () => {
        const css = readWorkspaceFile(
            'src/renderer/features/artists/components/echo-artist-page-view.module.css',
        );
        expect(css).not.toContain('content-visibility: auto');
    });
});
