import { useCallback, useLayoutEffect, useState } from 'react';

import { FullScreenPlayer } from '/@/renderer/features/player/components/full-screen-player';
import { useFullScreenPlayerStore, useFullScreenPlayerStoreActions } from '/@/renderer/store';

export const FullScreenOverlay = () => {
    const fullScreenMounted = useFullScreenPlayerStore((state) => state.fullScreenMounted);
    const isFullScreenPlayerExpanded = useFullScreenPlayerStore((state) => state.expanded);
    const { setStore } = useFullScreenPlayerStoreActions();
    const [hasOpened, setHasOpened] = useState(isFullScreenPlayerExpanded);

    useLayoutEffect(() => {
        if (isFullScreenPlayerExpanded) {
            setHasOpened(true);
            if (!fullScreenMounted) {
                setStore({ fullScreenMounted: true });
            }
        }
    }, [fullScreenMounted, isFullScreenPlayerExpanded, setStore]);

    const handleExitComplete = useCallback(() => {
        setStore({ fullScreenMounted: false, osFullScreenReady: false });
    }, [setStore]);

    if (!hasOpened) {
        return null;
    }

    return (
        <FullScreenPlayer
            isExpanded={isFullScreenPlayerExpanded}
            onExitComplete={handleExitComplete}
        />
    );
};
