import { useRef, useState } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router';

import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { useNativeScrollPersist } from '/@/renderer/components/native-scroll-area/use-native-scroll-persist';
import {
    EchoArtistSectionLocationState,
    EchoArtistSectionPage,
} from '/@/renderer/features/artists/components/echo-artist-page-view';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { LibraryItem, Song } from '/@/shared/types/domain-types';

const AlbumArtistDetailMoreRouteContent = () => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const [sectionSongs, setSectionSongs] = useState<Song[]>([]);

    const { albumArtistId, artistId } = useParams() as {
        albumArtistId?: string;
        artistId?: string;
    };
    const [searchParams] = useSearchParams();
    const location = useLocation();

    const routeId = (artistId || albumArtistId) as string;
    const title = searchParams.get('title') || 'Items';
    const browseId = searchParams.get('browseId') || undefined;
    const params = searchParams.get('params') || undefined;
    const locationState = (location.state as EchoArtistSectionLocationState | null) || null;

    useNativeScrollPersist({ enabled: true, scrollRef: scrollAreaRef });

    return (
        <AnimatedPage key={`echo-artist-more-${routeId}-${title}-${browseId || ''}`}>
            <NativeScrollArea
                hideScrollbars
                pageHeaderProps={{
                    children: (
                        <LibraryHeaderBar>
                            {sectionSongs.length > 0 && (
                                <LibraryHeaderBar.PlayButton
                                    itemType={LibraryItem.SONG}
                                    songs={sectionSongs}
                                    variant="default"
                                />
                            )}
                            <LibraryHeaderBar.Title>{title}</LibraryHeaderBar.Title>
                        </LibraryHeaderBar>
                    ),
                    offset: 160,
                    target: headerRef,
                }}
                ref={scrollAreaRef}
            >
                <EchoArtistSectionPage
                    albumIds={locationState?.albumIds}
                    artistId={routeId}
                    browseId={browseId}
                    headerRef={headerRef}
                    initialItems={locationState?.initialItems}
                    onSongsChange={setSectionSongs}
                    params={params}
                    singleIds={locationState?.singleIds}
                    title={title}
                />
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const AlbumArtistDetailMoreRoute = () => (
    <PageErrorBoundary>
        <AlbumArtistDetailMoreRouteContent />
    </PageErrorBoundary>
);

export default AlbumArtistDetailMoreRoute;
