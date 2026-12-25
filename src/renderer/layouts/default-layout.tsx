import clsx from 'clsx';
import isElectron from 'is-electron';
import { lazy, Suspense, useEffect } from 'react';

import styles from './default-layout.module.css';

import { upgradeThumbnailUrl } from '/@/renderer/api/echo/echo-data-adapter';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { OnboardingHost } from '/@/renderer/features/onboarding/components/onboarding-host';
import { prewarmFullscreenKawarp } from '/@/renderer/features/player/components/apple-music-background';
import { prefetchSquareSource } from '/@/renderer/features/player/components/kawarp-engine';
import { OfflineBanner } from '/@/renderer/features/shared/components/offline-banner';
import { prewarmFastAverageColor } from '/@/renderer/hooks/use-fast-average-color';
import { useGlobalImageFade } from '/@/renderer/hooks/use-global-image-fade';
import { MainContent } from '/@/renderer/layouts/default-layout/main-content';
import { PlayerBar } from '/@/renderer/layouts/default-layout/player-bar';
import { WindowBar } from '/@/renderer/layouts/window-bar';
import { useFullScreenPlayerStore, usePlayerSong } from '/@/renderer/store';
import { useSettingsStore, useWindowBarStyle } from '/@/renderer/store/settings.store';
import { resolveCoverVisuals } from '/@/renderer/utils/cover-palette';
import { LibraryItem } from '/@/shared/types/domain-types';
import { Platform, PlayerType } from '/@/shared/types/types';

const loadFullScreenOverlay = () =>
    import('/@/renderer/layouts/default-layout/full-screen-overlay').then((module) => ({
        default: module.FullScreenOverlay,
    }));

const FullScreenOverlay = lazy(loadFullScreenOverlay);

if (!isElectron()) {
    useSettingsStore.getState().actions.setSettings({
        playback: {
            type: PlayerType.WEB,
        },
    });
}

interface DefaultLayoutProps {
    shell?: boolean;
}

export const DefaultLayout = ({ shell }: DefaultLayoutProps) => {
    useGlobalImageFade();
    const windowBarStyle = useWindowBarStyle();
    const currentSong = usePlayerSong();
    const playingCoverUrl = useItemImageUrl({
        id: currentSong?.imageId || undefined,
        imageUrl: currentSong?.imageUrl,
        itemType: LibraryItem.SONG,
        serverId: currentSong?._serverId,
        type: 'itemCard',
    });
    const isVideoFullScreen = useFullScreenPlayerStore(
        (state) => !shell && state.videoExpanded && Boolean(currentSong?._isVideo),
    );
    const isLyricsFullScreen = useFullScreenPlayerStore(
        (state) => !shell && state.expanded && (state.activeTab === 'lyrics' || !state.activeTab),
    );

    const chromeClassName = isVideoFullScreen
        ? styles.chromeHidden
        : isLyricsFullScreen
          ? styles.chromeCovered
          : undefined;

    useEffect(() => {
        if (shell) return undefined;
        // Preload fullscreen overlay chunk & WebGL shaders after first paint during idle time so opening is instant
        const prewarm = () => {
            void loadFullScreenOverlay();
            if (useFullScreenPlayerStore.getState().dynamicBackground) {
                prewarmFullscreenKawarp();
            }
        };
        if (typeof window.requestIdleCallback === 'function') {
            const idleId = window.requestIdleCallback(prewarm, {
                timeout: 3000,
            });
            return () => window.cancelIdleCallback(idleId);
        }
        const timer = setTimeout(prewarm, 1500);
        return () => clearTimeout(timer);
    }, [shell]);

    useEffect(() => {
        if (shell || !playingCoverUrl) return undefined;
        const timer = setTimeout(() => {
            const homeAmbientUrl = upgradeThumbnailUrl(playingCoverUrl, 'thumb') || playingCoverUrl;
            prefetchSquareSource(playingCoverUrl);
            void resolveCoverVisuals(homeAmbientUrl);
            void prewarmFastAverageColor({ algorithm: 'dominant', src: playingCoverUrl });
            if (useFullScreenPlayerStore.getState().dynamicBackground) {
                prewarmFullscreenKawarp(playingCoverUrl);
            }
        }, 250);
        return () => clearTimeout(timer);
    }, [playingCoverUrl, shell]);

    return (
        <>
            <div
                className={clsx(styles.layout, {
                    [styles.lyricsFullscreen]: isVideoFullScreen,
                    [styles.macos]: windowBarStyle === Platform.MACOS,
                    [styles.windows]: windowBarStyle === Platform.WINDOWS,
                })}
                id="default-layout"
            >
                <MainContent
                    playerBar={<PlayerBar className={chromeClassName} floating />}
                    shell={shell}
                    windowBar={<WindowBar className={chromeClassName} />}
                />
                {!shell && (
                    <>
                        <Suspense fallback={null}>
                            <FullScreenOverlay />
                        </Suspense>
                        <OnboardingHost />
                        <OfflineBanner />
                    </>
                )}
            </div>
            <ContextMenuController.Root />
        </>
    );
};
