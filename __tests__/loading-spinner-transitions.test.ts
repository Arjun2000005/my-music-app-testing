import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock(
    '/@/shared/components/spinner/spinner',
    async () => import('../src/shared/components/spinner/spinner'),
);
vi.mock('/@/shared/types/types', async () => import('../src/shared/types/types'));

import {
    CenteredLoader,
    DetailPageSkeleton,
    FeatureCarouselSkeleton,
    FilterSidebarSkeleton,
    GenrePillsSkeleton,
    HomePageSkeleton,
    ListViewSkeleton,
    LyricsLinesSkeleton,
    MediaGridSkeleton,
    MediaRowsSkeleton,
    ModalContentSkeleton,
    PageContainerSkeleton,
    PageLoadTransition,
    SearchViewSkeleton,
    SidebarSkeleton,
    SystemMonitorOverviewSkeleton,
} from '../src/renderer/features/shared/components/page-skeletons';
import { Spinner, SpinnerIcon } from '../src/shared/components/spinner/spinner';

(globalThis as typeof globalThis & { React: typeof React }).React = React;

const readWorkspaceFile = (relativePath: string) =>
    readFileSync(join(process.cwd(), relativePath), 'utf8');

describe('Dual-arc SVG loader and page fade transitions', () => {
    it('renders the custom dual-arc 80x80 SVG loader with opposing animateTransform rotations', () => {
        const html = renderToStaticMarkup(React.createElement(Spinner, { container: true }));

        expect(html).toContain('class="svg-loader');
        expect(html).toContain('viewBox="0 0 80 80"');
        expect(html).toContain('from="0 40 40"');
        expect(html).toContain('to="360 40 40"');
        expect(html).toContain('dur="0.8s"');
        expect(html).toContain('to="-360 40 40"');
        expect(html).toContain('dur="0.6s"');
        expect(html).toContain('repeatCount="indefinite"');

        const inlineIconHtml = renderToStaticMarkup(React.createElement(SpinnerIcon));
        expect(inlineIconHtml).toContain('class="svg-loader');
        expect(inlineIconHtml).toContain('viewBox="0 0 80 80"');
    });

    it('replaces all page and section skeleton placeholders with centered SVG loaders', () => {
        const components = [
            CenteredLoader,
            HomePageSkeleton,
            PageContainerSkeleton,
            DetailPageSkeleton,
            ListViewSkeleton,
            SearchViewSkeleton,
            ModalContentSkeleton,
            MediaGridSkeleton,
            MediaRowsSkeleton,
            FeatureCarouselSkeleton,
            GenrePillsSkeleton,
            LyricsLinesSkeleton,
            SidebarSkeleton,
            FilterSidebarSkeleton,
            SystemMonitorOverviewSkeleton,
        ];

        for (const Component of components) {
            const html = renderToStaticMarkup(
                React.createElement(Component as React.ComponentType),
            );
            expect(html).toContain('svg-loader');
            expect(html).toContain('viewBox="0 0 80 80"');
            expect(html).not.toContain('react-loading-skeleton');
        }
    });

    it('renders PageLoadTransition loader while loading and children once loaded', () => {
        const loadingHtml = renderToStaticMarkup(
            React.createElement(
                PageLoadTransition,
                { isLoading: true, variant: 'page' },
                React.createElement('div', null, 'Loaded Album'),
            ),
        );

        expect(loadingHtml).toContain('svg-loader');
        expect(loadingHtml).not.toContain('Loaded Album');

        const loadedHtml = renderToStaticMarkup(
            React.createElement(
                PageLoadTransition,
                { isLoading: false, variant: 'page' },
                React.createElement('div', null, 'Loaded Album'),
            ),
        );

        expect(loadedHtml).toContain('Loaded Album');
        expect(loadedHtml).not.toContain('svg-loader');
    });

    it('uses PageLoadTransition in Echo views and removes MediaRows/Grid skeleton blocks', () => {
        const echoViews = [
            'src/renderer/features/home/components/echo-home-view.tsx',
            'src/renderer/features/search/components/echo-search-view.tsx',
            'src/renderer/features/artists/components/echo-artist-page-view.tsx',
            'src/renderer/features/albums/components/echo-album-page-view.tsx',
            'src/renderer/features/playlists/components/echo-playlist-page-view.tsx',
        ];

        for (const path of echoViews) {
            const source = readWorkspaceFile(path);
            expect(source).toContain('PageLoadTransition');
            expect(source).not.toContain('<MediaRowsSkeleton');
            expect(source).not.toContain('<MediaGridSkeleton');
            expect(source).not.toContain('<DetailPageSkeleton');
        }
    });

    it('removes remaining non-virtual inline Skeleton usages across headers, details, menus, and cover overlay', () => {
        const updatedFiles = [
            'src/renderer/features/artists/components/album-artist-detail-content.tsx',
            'src/renderer/features/context-menu/actions/add-to-playlist-action.tsx',
            'src/renderer/features/albums/components/album-list-header.tsx',
            'src/renderer/layouts/default-layout/right-sidebar-details.tsx',
            'src/renderer/features/player/components/full-screen-player-image.tsx',
            'src/renderer/features/player/components/playerbar.tsx',
            'src/renderer/features/player/components/playerbar-slider.tsx',
        ];

        for (const path of updatedFiles) {
            const source = readWorkspaceFile(path);
            expect(source).not.toContain('<Skeleton');
        }
    });

    it('preserves dog and paper plane Lottie animations intact', () => {
        const dogLottie = readWorkspaceFile(
            'src/renderer/features/lyrics/components/empty-lyrics-lottie.tsx',
        );
        const paperPlane = readWorkspaceFile(
            'src/renderer/features/lyrics/components/lyrics-searching.tsx',
        );

        expect(dogLottie).toContain('lottie-web');
        expect(dogLottie).toContain('music-dog-lottie.json');
        expect(dogLottie).not.toContain('svg-loader');
        expect(paperPlane).toContain('lottie-web');
        expect(paperPlane).toContain('paperplane-searching-lottie.json');
        expect(paperPlane).not.toContain('svg-loader');
    });
});
