import { useMemo, useState } from 'react';
import { useParams } from 'react-router';

import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { ListContext } from '/@/renderer/context/list-context';
import { EchoPlaylistsView } from '/@/renderer/features/playlists/components/echo-playlists-view';
import { PlaylistListContent } from '/@/renderer/features/playlists/components/playlist-list-content';
import { PlaylistListHeader } from '/@/renderer/features/playlists/components/playlist-list-header';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useCurrentServer } from '/@/renderer/store';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { ItemListKey } from '/@/shared/types/types';

const PlaylistListRoute = () => {
    const currentServer = useCurrentServer();
    const isEchoServer = !currentServer || currentServer.id === SERVER_ID_ECHO;
    const { playlistId } = useParams();
    const pageKey = ItemListKey.PLAYLIST;

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);

    const providerValue = useMemo(() => {
        return {
            id: playlistId,
            itemCount,
            pageKey,
            setItemCount,
        };
    }, [playlistId, itemCount, pageKey, setItemCount]);

    if (isEchoServer) {
        return (
            <AnimatedPage>
                <ScrollArea allowDragScroll scrollY style={{ height: '100%', width: '100%' }}>
                    <EchoPlaylistsView />
                </ScrollArea>
            </AnimatedPage>
        );
    }

    return (
        <AnimatedPage>
            <ListContext.Provider value={providerValue}>
                <PlaylistListHeader />
                <PlaylistListContent />
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const PlaylistListRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <PlaylistListRoute />
        </PageErrorBoundary>
    );
};

export default PlaylistListRouteWithBoundary;
