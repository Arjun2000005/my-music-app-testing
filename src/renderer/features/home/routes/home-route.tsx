import { Suspense, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { useGridCarouselContainerQuery } from '/@/renderer/components/grid-carousel/grid-carousel-v2';
import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { AlbumInfiniteCarousel } from '/@/renderer/features/albums/components/album-infinite-carousel';
import { EchoHomeView } from '/@/renderer/features/home/components/echo-home-view';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryContainer } from '/@/renderer/features/shared/components/library-container';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { HomePageSkeleton } from '/@/renderer/features/shared/components/page-skeletons';
import { SongInfiniteCarousel } from '/@/renderer/features/songs/components/song-infinite-carousel';
import { HomeItem, useCurrentServer, useHomeItems, useWindowSettings } from '/@/renderer/store';
import { Stack } from '/@/shared/components/stack/stack';
import { AlbumListSort, ServerType, SongListSort, SortOrder } from '/@/shared/types/domain-types';
import { Platform } from '/@/shared/types/types';

const HomeRoute = () => {
    const { t } = useTranslation();
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const server = useCurrentServer();
    const { windowBarStyle } = useWindowSettings();
    const homeItems = useHomeItems();
    const containerQuery = useGridCarouselContainerQuery();

    const isEcho = !server || server.id === SERVER_ID_ECHO;

    if (isEcho) {
        return (
            <AnimatedPage>
                <NativeScrollArea hideScrollbars ref={scrollAreaRef}>
                    <EchoHomeView />
                </NativeScrollArea>
            </AnimatedPage>
        );
    }

    const isJellyfin = server?.type === ServerType.JELLYFIN;
    const enabledCarousels = homeItems.filter(
        (item) => !item.disabled && item.id !== HomeItem.GENRES && item.id !== HomeItem.PLAYLISTS,
    );

    return (
        <AnimatedPage>
            <NativeScrollArea
                hideScrollbars
                pageHeaderProps={{
                    backgroundColor: 'var(--theme-colors-background)',
                    children: (
                        <LibraryHeaderBar>
                            <LibraryHeaderBar.Title>{t('page.home.title')}</LibraryHeaderBar.Title>
                        </LibraryHeaderBar>
                    ),
                    offset: 200,
                }}
                ref={scrollAreaRef}
            >
                <LibraryContainer>
                    <Stack
                        gap="2xl"
                        mb="var(--floating-player-clearance, 120px)"
                        pt={windowBarStyle === Platform.WEB ? '5rem' : '3rem'}
                        px="2rem"
                        ref={containerQuery.ref}
                    >
                        {enabledCarousels.map((item) => {
                            const titles: Record<string, string> = {
                                [HomeItem.MOST_PLAYED]: t('page.home.mostPlayed'),
                                [HomeItem.RANDOM]: t('page.home.explore'),
                                [HomeItem.RECENTLY_ADDED]: t('page.home.newlyAdded'),
                                [HomeItem.RECENTLY_PLAYED]: t('page.home.recentlyPlayed'),
                                [HomeItem.RECENTLY_RELEASED]: t('page.home.recentlyReleased'),
                            };
                            const sectionTitle = titles[item.id] || item.id;

                            if (
                                isJellyfin &&
                                (item.id === HomeItem.MOST_PLAYED ||
                                    item.id === HomeItem.RECENTLY_PLAYED)
                            ) {
                                return (
                                    <SongInfiniteCarousel
                                        containerQuery={containerQuery}
                                        enableRefresh
                                        key={`carousel-${item.id}`}
                                        queryKey={['home', 'song', item.id] as const}
                                        rowCount={1}
                                        sortBy={
                                            item.id === HomeItem.MOST_PLAYED
                                                ? SongListSort.PLAY_COUNT
                                                : SongListSort.RECENTLY_PLAYED
                                        }
                                        sortOrder={SortOrder.DESC}
                                        title={sectionTitle}
                                    />
                                );
                            }

                            const sortByMap: Record<string, AlbumListSort> = {
                                [HomeItem.MOST_PLAYED]: AlbumListSort.PLAY_COUNT,
                                [HomeItem.RANDOM]: AlbumListSort.RANDOM,
                                [HomeItem.RECENTLY_ADDED]: AlbumListSort.RECENTLY_ADDED,
                                [HomeItem.RECENTLY_PLAYED]: AlbumListSort.RECENTLY_PLAYED,
                                [HomeItem.RECENTLY_RELEASED]: AlbumListSort.RELEASE_DATE,
                            };

                            const sortBy = sortByMap[item.id];
                            if (!sortBy) return null;

                            return (
                                <AlbumInfiniteCarousel
                                    containerQuery={containerQuery}
                                    enableRefresh
                                    key={`carousel-${item.id}`}
                                    queryKey={['home', 'album', item.id] as const}
                                    rowCount={1}
                                    sortBy={sortBy}
                                    sortOrder={
                                        sortBy === AlbumListSort.RANDOM
                                            ? SortOrder.ASC
                                            : SortOrder.DESC
                                    }
                                    title={sectionTitle}
                                />
                            );
                        })}
                    </Stack>
                </LibraryContainer>
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const HomeRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <Suspense fallback={<HomePageSkeleton />}>
                <HomeRoute />
            </Suspense>
        </PageErrorBoundary>
    );
};

export default HomeRouteWithBoundary;
