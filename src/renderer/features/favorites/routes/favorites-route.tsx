import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { ListContext } from '/@/renderer/context/list-context';
import { EchoFavoritesView } from '/@/renderer/features/favorites/components/echo-favorites-view';
import { FavoritesContent } from '/@/renderer/features/favorites/components/favorites-content';
import { FavoritesHeader } from '/@/renderer/features/favorites/components/favorites-header';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useCurrentServer } from '/@/renderer/store';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { LibraryItem } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const FavoritesRoute = () => {
    const currentServer = useCurrentServer();
    const isEchoServer = !currentServer || currentServer.id === SERVER_ID_ECHO;
    const [searchParams] = useSearchParams();
    const itemType = (searchParams.get('type') as LibraryItem) || LibraryItem.SONG;

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);

    const getPageKey = (type: LibraryItem): ItemListKey => {
        switch (type) {
            case LibraryItem.ALBUM:
                return ItemListKey.ALBUM;
            case LibraryItem.ALBUM_ARTIST:
                return ItemListKey.ALBUM_ARTIST;
            case LibraryItem.SONG:
                return ItemListKey.SONG;
            default:
                return ItemListKey.SONG;
        }
    };

    const pageKey = useMemo(() => getPageKey(itemType), [itemType]);

    const customFilters = useMemo(() => {
        switch (itemType) {
            case LibraryItem.ALBUM:
                return { favorite: true };
            case LibraryItem.ALBUM_ARTIST:
                return { favorite: true };
            case LibraryItem.SONG:
                return { favorite: true };
            default:
                return {};
        }
    }, [itemType]);

    const providerValue = useMemo(() => {
        return {
            customFilters,
            itemCount,
            pageKey,
            setItemCount,
        };
    }, [customFilters, itemCount, pageKey]);

    if (isEchoServer) {
        return (
            <AnimatedPage>
                <ScrollArea allowDragScroll scrollY style={{ height: '100%', width: '100%' }}>
                    <EchoFavoritesView />
                </ScrollArea>
            </AnimatedPage>
        );
    }

    return (
        <AnimatedPage>
            <ListContext.Provider value={providerValue}>
                <FavoritesHeader itemType={itemType} />
                <FavoritesContent itemType={itemType} />
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const FavoritesRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <FavoritesRoute />
        </PageErrorBoundary>
    );
};

export default FavoritesRouteWithBoundary;
