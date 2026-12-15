import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { Suspense, useRef } from 'react';
import { useLocation, useParams } from 'react-router';

import { getCachedEchoAlbumDetail } from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { AlbumDetailContent } from '/@/renderer/features/albums/components/album-detail-content';
import { AlbumDetailHeader } from '/@/renderer/features/albums/components/album-detail-header';
import { EchoAlbumPageView } from '/@/renderer/features/albums/components/echo-album-page-view';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import {
    LibraryBackgroundImage,
    LibraryBackgroundOverlay,
} from '/@/renderer/features/shared/components/library-background-overlay';
import { LibraryContainer } from '/@/renderer/features/shared/components/library-container';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { DetailPageSkeleton } from '/@/renderer/features/shared/components/page-skeletons';
import { useFastAverageColor } from '/@/renderer/hooks';
import { useAlbumBackground, useCurrentServer, useCurrentServerId } from '/@/renderer/store';
import { Album, LibraryItem } from '/@/shared/types/domain-types';

const ALBUM_DETAIL_BG_FALLBACK = 'var(--theme-colors-foreground-muted)';

const EchoAlbumDetailRouteContent = ({ albumId }: { albumId: string }) => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const serverId = useCurrentServerId();
    const location = useLocation();
    const locationAlbum = (location.state as null | { item?: Partial<Album> })?.item;
    const seedAlbum =
        locationAlbum && locationAlbum.id === albumId ? (locationAlbum as Album) : undefined;

    const detailQuery = useQuery({
        ...albumQueries.detail({ query: { id: albumId }, serverId }),
        initialData: () => getCachedEchoAlbumDetail(albumId),
        placeholderData: seedAlbum,
    });

    return (
        <AnimatedPage key={`album-detail-${albumId}`}>
            <NativeScrollArea
                pageHeaderProps={{
                    children: (
                        <LibraryHeaderBar>
                            <LibraryHeaderBar.PlayButton
                                ids={[albumId]}
                                itemType={LibraryItem.ALBUM}
                                songs={detailQuery.data?.songs}
                                variant="default"
                            />
                            <LibraryHeaderBar.Title>
                                {detailQuery.data?.name}
                            </LibraryHeaderBar.Title>
                        </LibraryHeaderBar>
                    ),
                    offset: 200,
                    target: headerRef,
                }}
                ref={scrollAreaRef}
            >
                <EchoAlbumPageView
                    album={detailQuery.data}
                    albumId={albumId}
                    headerRef={headerRef as React.Ref<HTMLDivElement>}
                    isLoading={detailQuery.isLoading}
                    isLoadingTracks={detailQuery.isPlaceholderData && detailQuery.isFetching}
                    onRetry={() => void detailQuery.refetch()}
                />
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const StandardAlbumDetailRoute = () => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const { albumBackgroundBlur } = useAlbumBackground();

    const { albumId } = useParams() as { albumId: string };
    const serverId = useCurrentServerId();

    const detailQuery = useSuspenseQuery({
        ...albumQueries.detail({ query: { id: albumId }, serverId }),
    });

    const fallbackImageUrl = useItemImageUrl({
        id: detailQuery?.data?.imageId || undefined,
        itemType: LibraryItem.ALBUM,
        type: 'itemCard',
    });

    const effectiveImageUrl = detailQuery?.data?.imageUrl || fallbackImageUrl || '';

    const { background: backgroundColor } = useFastAverageColor({
        id: albumId,
        src: effectiveImageUrl,
        srcLoaded: true,
    });

    const background = backgroundColor ?? ALBUM_DETAIL_BG_FALLBACK;

    const showBlurredImage = Boolean(effectiveImageUrl);

    return (
        <AnimatedPage key={`album-detail-${albumId}`}>
            <NativeScrollArea
                pageHeaderProps={{
                    backgroundColor: backgroundColor ?? ALBUM_DETAIL_BG_FALLBACK,
                    children: (
                        <LibraryHeaderBar>
                            <LibraryHeaderBar.PlayButton
                                ids={[albumId]}
                                itemType={LibraryItem.ALBUM}
                                variant="default"
                            />
                            <LibraryHeaderBar.Title>{detailQuery.data.name}</LibraryHeaderBar.Title>
                        </LibraryHeaderBar>
                    ),
                    offset: 200,
                    target: headerRef,
                }}
                ref={scrollAreaRef}
            >
                {showBlurredImage ? (
                    <LibraryBackgroundImage
                        blur={albumBackgroundBlur || 2.5}
                        headerRef={headerRef}
                        imageUrl={effectiveImageUrl}
                    />
                ) : (
                    <LibraryBackgroundOverlay backgroundColor={background} headerRef={headerRef} />
                )}
                <LibraryContainer>
                    <AlbumDetailHeader ref={headerRef as React.Ref<HTMLDivElement>} />
                    <AlbumDetailContent />
                </LibraryContainer>
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const AlbumDetailRoute = () => {
    const server = useCurrentServer();
    const { albumId } = useParams() as { albumId: string };

    if (!server || server.id === SERVER_ID_ECHO) {
        return <EchoAlbumDetailRouteContent albumId={albumId} key={`echo-album-${albumId}`} />;
    }

    return (
        <Suspense fallback={<DetailPageSkeleton />} key={`album-detail-suspense-${albumId}`}>
            <StandardAlbumDetailRoute />
        </Suspense>
    );
};

const AlbumDetailRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <AlbumDetailRoute />
        </PageErrorBoundary>
    );
};

export default AlbumDetailRouteWithBoundary;
