import isElectron from 'is-electron';
import { AnimatePresence } from 'motion/react';
import { useCallback, useLayoutEffect } from 'react';

import { FullScreenPlayer } from '/@/renderer/features/player/components/full-screen-player';
import { useFullScreenPlayerStore, useFullScreenPlayerStoreActions } from '/@/renderer/store';

const hasAsyncOsFullScreenApi =
    isElectron() && typeof window.api?.browser?.setFullScreenAsync === 'function';

export const FullScreenOverlay = () => {
    const activeTab = useFullScreenPlayerStore((state) => state.activeTab);
    const fullScreenMounted = useFullScreenPlayerStore((state) => state.fullScreenMounted);
    const isFullScreenPlayerExpanded = useFullScreenPlayerStore((state) => state.expanded);
    const osFullScreenReady = useFullScreenPlayerStore((state) => state.osFullScreenReady);
    const { setStore } = useFullScreenPlayerStoreActions();

    const requiresOsFullScreen = hasAsyncOsFullScreenApi && activeTab === 'lyrics';
    const shouldMountPlayer =
        isFullScreenPlayerExpanded &&
        (!requiresOsFullScreen || osFullScreenReady || fullScreenMounted);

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
