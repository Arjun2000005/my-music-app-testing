import { useMemo, useState } from 'react';

import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { ListContext } from '/@/renderer/context/list-context';
import { EchoLocalView } from '/@/renderer/features/folders/components/echo-local-view';
import { FolderListContent } from '/@/renderer/features/folders/components/folder-list-content';
import { FolderListHeader } from '/@/renderer/features/folders/components/folder-list-header';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { ListWithSidebarContainer } from '/@/renderer/features/shared/components/list-with-sidebar-container';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import { useCurrentServer } from '/@/renderer/store';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { ItemListKey } from '/@/shared/types/types';

const FolderListRoute = () => {
    const currentServer = useCurrentServer();
    const isEchoServer = !currentServer || currentServer.id === SERVER_ID_ECHO;
    const pageKey = ItemListKey.SONG;

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);

    const providerValue = useMemo(() => {
        return {
            id: undefined,
            itemCount,
            pageKey,
            setItemCount,
        };
    }, [itemCount, pageKey]);

    if (isEchoServer) {
        return (
            <AnimatedPage>
                <ScrollArea allowDragScroll scrollY style={{ height: '100%', width: '100%' }}>
                    <EchoLocalView />
                </ScrollArea>
            </AnimatedPage>
        );
    }

    return (
        <AnimatedPage>
            <ListContext.Provider value={providerValue}>
                <FolderListHeader />
                <ListWithSidebarContainer useBreakpoint>
                    <FolderListContent />
                </ListWithSidebarContainer>
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const FolderListRouteWithBoundary = () => {
    return (
        <PageErrorBoundary>
            <FolderListRoute />
        </PageErrorBoundary>
    );
};

export default FolderListRouteWithBoundary;
