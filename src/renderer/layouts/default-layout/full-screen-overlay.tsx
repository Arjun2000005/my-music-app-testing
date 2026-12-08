import { AnimatePresence } from 'motion/react';
import { useCallback, useLayoutEffect } from 'react';

import { FullScreenPlayer } from '/@/renderer/features/player/components/full-screen-player';
import { useFullScreenPlayerStore, useFullScreenPlayerStoreActions } from '/@/renderer/store';

export const FullScreenOverlay = () => {
    const fullScreenMounted = useFullScreenPlayerStore((state) => state.fullScreenMounted);
    const isFullScreenPlayerExpanded = useFullScreenPlayerStore((state) => state.expanded);
    const { setStore } = useFullScreenPlayerStoreActions();

    const shouldMountPlayer = isFullScreenPlayerExpanded;

    useLayoutEffect(() => {
        if (shouldMountPlayer && !fullScreenMounted) {
            setStore({ fullScreenMounted: true });
        }
    }, [fullScreenMounted, setStore, shouldMountPlayer]);

    const handleExitComplete = useCallback(() => {
        setStore({ fullScreenMounted: false, osFullScreenReady: false });
    }, [setStore]);

    return (
        <AnimatePresence initial={false} onExitComplete={handleExitComplete}>
            {shouldMountPlayer && <FullScreenPlayer />}
        </AnimatePresence>
    );
};
