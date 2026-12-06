import { Suspense, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import { useGridCarouselContainerQuery } from '/@/renderer/components/grid-carousel/grid-carousel-v2';
import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { AlbumInfiniteCarousel } from '/@/renderer/features/albums/components/album-infinite-carousel';
import { AlbumInfiniteFeatureCarousel } from '/@/renderer/features/home/components/album-infinite-feature-carousel';
import { AlbumInfiniteSingleFeatureCarousel } from '/@/renderer/features/home/components/album-infinite-single-feature-carousel';
import { FeaturedGenres } from '/@/renderer/features/home/components/featured-genres';
import { PlaylistInfiniteCarousel } from '/@/renderer/features/home/components/playlist-infinite-carousel';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryContainer } from '/@/renderer/features/shared/components/library-container';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import {
    FeatureCarouselSkeleton,
    GenrePillsSkeleton,
    HomePageSkeleton,
} from '/@/renderer/features/shared/components/page-skeletons';
import { SongInfiniteCarousel } from '/@/renderer/features/songs/components/song-infinite-carousel';
import {
    HomeFeatureStyle,
    HomeItem,
    useCurrentServer,
    useHomeFeature,
    useHomeFeatureStyle,
    useHomeItems,
    useWindowSettings,
} from '/@/renderer/store';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import {
    AlbumListSort,
    LibraryItem,
    ServerType,
    SongListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Platform } from '/@/shared/types/types';

const HomeRoute = () => {
    const { t } = useTranslation();
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const server = useCurrentServer();
    const { windowBarStyle } = useWindowSettings();
    const homeFeature = useHomeFeature();
    const homeFeatureStyle = useHomeFeatureStyle();
    const homeItems = useHomeItems();
    const containerQuery = useGridCarouselContainerQuery();

    const isJellyfin = server?.type === ServerType.JELLYFIN;
    const isEcho = !server || server?.id === 'echo-music';

    const carousels = {
        [HomeItem.MOST_PLAYED]: {
            enableRefresh: true,
            itemType: isEcho || isJellyfin ? LibraryItem.SONG : LibraryItem.ALBUM,
            sortBy: isEcho || isJellyfin ? SongListSort.PLAY_COUNT : AlbumListSort.PLAY_COUNT,
            sortOrder: SortOrder.DESC,
            title: t('page.home.mostPlayed'),
        },
        [HomeItem.PLAYLISTS]: {
            enableRefresh: true,
            title: t('page.home.playlists'),
        },
        [HomeItem.RANDOM]: {
            enableRefresh: true,
            itemType: LibraryItem.ALBUM,
            sortBy: AlbumListSort.RANDOM,
            sortOrder: SortOrder.ASC,
            title: t('page.home.explore'),
        },
        [HomeItem.RECENTLY_ADDED]: {
            enableRefresh: true,
            itemType: LibraryItem.ALBUM,
            sortBy: AlbumListSort.RECENTLY_ADDED,
            sortOrder: SortOrder.DESC,
            title: t('page.home.newlyAdded'),
        },
        [HomeItem.RECENTLY_PLAYED]: {
            enableRefresh: true,
            itemType: isJellyfin ? LibraryItem.SONG : LibraryItem.ALBUM,
            sortBy: isJellyfin ? SongListSort.RECENTLY_PLAYED : AlbumListSort.RECENTLY_PLAYED,
            sortOrder: SortOrder.DESC,
            title: t('page.home.recentlyPlayed'),
        },
        [HomeItem.RECENTLY_RELEASED]: {
            enableRefresh: true,
            itemType: LibraryItem.ALBUM,
            sortBy: AlbumListSort.RELEASE_DATE,
            sortOrder: SortOrder.DESC,
            title: t('page.home.recentlyReleased'),
        },
    };

    const sortedItems = homeItems.filter((item) => !item.disabled);

    const sortedCarousel = sortedItems
        .filter((item) => item.id !== HomeItem.GENRES && item.id !== HomeItem.PLAYLISTS)
        .map((item) => ({
            ...carousels[item.id],
            uniqueId: item.id,
        }));

    if (!server) {
        return (
            <AnimatedPage>
                <NativeScrollArea
                    pageHeaderProps={{
                        backgroundColor: 'var(--theme-colors-background)',
                        children: (
                            <LibraryHeaderBar>
                                <LibraryHeaderBar.Title>
                                    {t('page.home.title')}
                                </LibraryHeaderBar.Title>
                            </LibraryHeaderBar>
                        ),
                        offset: 200,
                    }}
                    ref={scrollAreaRef}
                >
                    <LibraryContainer>
                        <Stack
                            align="center"
                            gap="md"
                            justify="center"
                            mb="5rem"
                            pt={windowBarStyle === Platform.WEB ? '8rem' : '6rem'}
                            px="2rem"
                        >
                            <Text fw={600} size="xl">
                                {t('page.home.title')}
                            </Text>
                            <Text isMuted size="md">
                                Ready for your custom player and music backend.
                            </Text>
                        </Stack>
                    </LibraryContainer>
                </NativeScrollArea>
            </AnimatedPage>
        );
    }

    return (
        <AnimatedPage>
            <NativeScrollArea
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
                        mb="5rem"
                        pt={windowBarStyle === Platform.WEB ? '5rem' : '3rem'}
                        px="2rem"
                        ref={containerQuery.ref}
                    >
                        {homeFeature && homeFeatureStyle === HomeFeatureStyle.SINGLE && (
                            <Suspense fallback={<FeatureCarouselSkeleton />}>
                                <AlbumInfiniteSingleFeatureCarousel />
                            </Suspense>
                        )}
                        {homeFeature && homeFeatureStyle === HomeFeatureStyle.MULTIPLE && (
                            <Suspense fallback={<FeatureCarouselSkeleton />}>
                                <AlbumInfiniteFeatureCarousel />
                            </Suspense>
                        )}
                        {sortedItems.map((item) => {
                            if (item.id === HomeItem.GENRES) {
                                return (
                                    <Suspense
                                        fallback={<GenrePillsSkeleton />}
                                        key="featured-genres"
                                    >
                                        <FeaturedGenres />
                                    </Suspense>
                                );
                            }

                            if (item.id === HomeItem.PLAYLISTS) {
                                return (
                                    <PlaylistInfiniteCarousel
                                        containerQuery={containerQuery}
                                        enableRefresh={carousels[item.id].enableRefresh}
                                        key="home-playlists"
                                        title={t('page.home.playlists')}
                                    />
                                );
                            }

                            const carousel = sortedCarousel.find((c) => c.uniqueId === item.id);
                            if (!carousel) {
                                return null;
                            }

                            if (carousel.itemType === LibraryItem.ALBUM) {
                                return (
                                    <AlbumInfiniteCarousel
                                        containerQuery={containerQuery}
                                        enableRefresh={carousel.enableRefresh}
                                        key={`carousel-${carousel.uniqueId}`}
                                        queryKey={['home', 'album', carousel.uniqueId] as const}
                                        rowCount={1}
                                        sortBy={carousel.sortBy as AlbumListSort}
                                        sortOrder={carousel.sortOrder}
                                        title={carousel.title}
                                    />
                                );
                            }

                            if (carousel.itemType === LibraryItem.SONG) {
                                return (
                                    <SongInfiniteCarousel
                                        containerQuery={containerQuery}
                                        enableRefresh={carousel.enableRefresh}
                                        key={`carousel-${carousel.uniqueId}`}
                                        queryKey={['home', 'song', carousel.uniqueId] as const}
                                        rowCount={1}
                                        sortBy={carousel.sortBy as SongListSort}
                                        sortOrder={carousel.sortOrder}
                                        title={carousel.title}
                                    />
                                );
                            }

                            return null;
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
