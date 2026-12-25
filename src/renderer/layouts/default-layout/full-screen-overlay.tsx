import { useCallback, useEffect, useLayoutEffect, useState } from 'react';

import { FullScreenPlayer } from '/@/renderer/features/player/components/full-screen-player';
import { useFullScreenPlayerStore, useFullScreenPlayerStoreActions } from '/@/renderer/store';

export const FullScreenOverlay = () => {
    const isFullScreenPlayerExpanded = useFullScreenPlayerStore((state) => state.expanded);
    const { setStore } = useFullScreenPlayerStoreActions();
    const [hasOpened, setHasOpened] = useState(isFullScreenPlayerExpanded);

    useLayoutEffect(() => {
        if (isFullScreenPlayerExpanded) {
            setHasOpened((prev) => (prev ? prev : true));
            if (!useFullScreenPlayerStore.getState().fullScreenMounted) {
                setStore({ fullScreenMounted: true });
            }
        }
    }, [isFullScreenPlayerExpanded, setStore]);

    // Pre-mount hidden overlay while idle so even the very first open has zero React mount stall.
    useEffect(() => {
        if (hasOpened) return undefined;
        const mount = () => {
            setHasOpened((prev) => (prev ? prev : true));
        };
        if (typeof window.requestIdleCallback === 'function') {
            const idleId = window.requestIdleCallback(mount, { timeout: 2500 });
            return () => window.cancelIdleCallback(idleId);
        }
        const timer = setTimeout(mount, 1500);
        return () => clearTimeout(timer);
    }, [hasOpened]);

    const handleExitComplete = useCallback(() => {
        const state = useFullScreenPlayerStore.getState();
        if (state.fullScreenMounted || state.osFullScreenReady) {
            setStore({ fullScreenMounted: false, osFullScreenReady: false });
        }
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
