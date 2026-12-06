import { useQuery, useSuspenseQueries } from '@tanstack/react-query';
import { Suspense, useRef } from 'react';
import { useLocation, useParams } from 'react-router';

import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { useNativeScrollPersist } from '/@/renderer/components/native-scroll-area/use-native-scroll-persist';
import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { AlbumArtistDetailContent } from '/@/renderer/features/artists/components/album-artist-detail-content';
import { AlbumArtistDetailHeader } from '/@/renderer/features/artists/components/album-artist-detail-header';
import { EchoArtistPageView } from '/@/renderer/features/artists/components/echo-artist-page-view';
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
import { useArtistBackground, useCurrentServer, useCurrentServerId } from '/@/renderer/store';
import { AlbumArtist, AlbumListSort, LibraryItem, SortOrder } from '/@/shared/types/domain-types';

const AlbumArtistDetailRouteContent = () => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const server = useCurrentServer();
    const serverId = useCurrentServerId();
    const { artistBackground, artistBackgroundBlur } = useArtistBackground();

    useNativeScrollPersist({ enabled: true, scrollRef: scrollAreaRef });

    const { albumArtistId, artistId } = useParams() as {
        albumArtistId?: string;
        artistId?: string;
    };

    const routeId = (artistId || albumArtistId) as string;

    const [detailQuery, albumsQuery] = useSuspenseQueries({
        queries: [
            artistsQueries.albumArtistDetail({ query: { id: routeId }, serverId: server?.id }),
            albumQueries.list({
                query: {
                    artistIds: [routeId],
                    limit: -1,
                    sortBy: AlbumListSort.RELEASE_DATE,
                    sortOrder: SortOrder.DESC,
                    startIndex: 0,
                },
                serverId,
            }),
        ],
    });

    const isEchoArtist =
        !server || server.id === SERVER_ID_ECHO || detailQuery.data?._serverId === SERVER_ID_ECHO;

    const imageUrl = useItemImageUrl({
        id: detailQuery.data?.imageId || undefined,
        imageUrl: detailQuery.data?.imageUrl,
        itemType: LibraryItem.ALBUM_ARTIST,
        type: 'header',
    });

    const libraryBackgroundImageUrl = useItemImageUrl({
        id: detailQuery.data?.imageId || undefined,
        imageUrl: detailQuery.data?.imageUrl,
        itemType: LibraryItem.ALBUM_ARTIST,
        type: 'itemCard',
    });

    const selectedImageUrl = isEchoArtist ? undefined : imageUrl || detailQuery.data?.imageUrl;

    const { background: backgroundColor } = useFastAverageColor({
        id: artistId,
        src: selectedImageUrl,
        srcLoaded: !isEchoArtist,
    });

    const background = backgroundColor;

    const showBlurredImage = artistBackground;

    // if (isColorLoading) {
    //     return <Spinner container />;
    // }

    return (
        <AnimatedPage key={`album-artist-detail-${routeId}`}>
            <NativeScrollArea
                pageHeaderProps={{
                    backgroundColor: backgroundColor || undefined,
                    children: (
                        <LibraryHeaderBar>
                            <LibraryHeaderBar.PlayButton
                                ids={[routeId]}
                                itemType={LibraryItem.ALBUM_ARTIST}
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
                {isEchoArtist ? (
                    <EchoArtistPageView
                        artistId={routeId}
                        headerRef={headerRef as React.Ref<HTMLDivElement>}
                        initialArtist={detailQuery.data}
                    />
                ) : (
                    <>
                        {showBlurredImage ? (
                            <LibraryBackgroundImage
                                blur={artistBackgroundBlur}
                                headerRef={headerRef}
                                imageUrl={libraryBackgroundImageUrl || ''}
                            />
                        ) : (
                            <LibraryBackgroundOverlay
                                backgroundColor={background}
                                headerRef={headerRef}
                            />
                        )}
                        <LibraryContainer>
                            <AlbumArtistDetailHeader
                                albumsQuery={albumsQuery}
                                ref={headerRef as React.Ref<HTMLDivElement>}
                            />
                            <AlbumArtistDetailContent
                                albumsQuery={albumsQuery}
                                detailQuery={detailQuery}
                            />
                        </LibraryContainer>
                    </>
                )}
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const EchoArtistDetailRouteContent = ({ routeId }: { routeId: string }) => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const server = useCurrentServer();
    const location = useLocation();
    const locationArtist = (location.state as null | { item?: Partial<AlbumArtist> })?.item;
    const seedArtist =
        locationArtist && locationArtist.id === routeId
            ? (locationArtist as AlbumArtist)
            : undefined;

    useNativeScrollPersist({ enabled: true, scrollRef: scrollAreaRef });

    const detailQuery = useQuery({
        ...artistsQueries.albumArtistDetail({ query: { id: routeId }, serverId: server?.id }),
        placeholderData: seedArtist,
    });

    return (
        <AnimatedPage key={`album-artist-detail-${routeId}`}>
            <NativeScrollArea
                pageHeaderProps={{
                    children: (
                        <LibraryHeaderBar>
                            <LibraryHeaderBar.PlayButton
                                ids={[routeId]}
                                itemType={LibraryItem.ALBUM_ARTIST}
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
                <EchoArtistPageView
                    artistId={routeId}
                    headerRef={headerRef as React.Ref<HTMLDivElement>}
                    initialArtist={detailQuery.data}
                />
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const AlbumArtistDetailRoute = () => {
    const server = useCurrentServer();
    const { albumArtistId, artistId } = useParams() as {
        albumArtistId?: string;
        artistId?: string;
    };
    const routeId = (artistId || albumArtistId) as string;

    if (!server || server.id === SERVER_ID_ECHO) {
        return (
            <EchoArtistDetailRouteContent key={`echo-artist-detail-${routeId}`} routeId={routeId} />
        );
    }

    return (
        <Suspense
            fallback={<DetailPageSkeleton avatarShape="circle" />}
            key={`album-artist-detail-suspense-${routeId}`}
        >
            <AlbumArtistDetailRouteContent />
        </Suspense>
    );
};

const AlbumArtistDetailRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <AlbumArtistDetailRoute />
        </PageErrorBoundary>
    );
};

export default AlbumArtistDetailRouteWithBoundary;
