import clsx from 'clsx';
import isElectron from 'is-electron';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';

import styles from './default-layout.module.css';

import { upgradeThumbnailUrl } from '/@/renderer/api/echo/echo-data-adapter';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { OnboardingHost } from '/@/renderer/features/onboarding/components/onboarding-host';
import { prewarmFullscreenKawarp } from '/@/renderer/features/player/components/apple-music-background';
import { prefetchSquareSource } from '/@/renderer/features/player/components/kawarp-engine';
import { getPlaybackHistorySnapshot } from '/@/renderer/features/player/engine/playback-history';
import { OfflineBanner } from '/@/renderer/features/shared/components/offline-banner';
import { prewarmFastAverageColor } from '/@/renderer/hooks/use-fast-average-color';
import { useGlobalImageFade } from '/@/renderer/hooks/use-global-image-fade';
import { MainContent } from '/@/renderer/layouts/default-layout/main-content';
import { PlayerBar } from '/@/renderer/layouts/default-layout/player-bar';
import { WindowBar } from '/@/renderer/layouts/window-bar';
import { useFullScreenPlayerStore, usePlayerSong, usePlayerStatus } from '/@/renderer/store';
import { useAccessDisabled } from '/@/renderer/store/access.store';
import {
    FIRST_PLAY_STORAGE_KEY,
    TEST_FIRST_PLAY_REVEAL_EVENT,
} from '/@/renderer/store/onboarding.store';
import { useSettingsStore, useWindowBarStyle } from '/@/renderer/store/settings.store';
import { resolveCoverVisuals } from '/@/renderer/utils/cover-palette';
import { toast } from '/@/shared/components/toast/toast';
import { LibraryItem } from '/@/shared/types/domain-types';
import { Platform, PlayerStatus, PlayerType } from '/@/shared/types/types';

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

function readHasPlayedFirstSong(hasCurrentSong: boolean): boolean {
    try {
        if (localStorage.getItem(FIRST_PLAY_STORAGE_KEY) === '1') {
            return true;
        }
        if (hasCurrentSong || Object.keys(getPlaybackHistorySnapshot().statsById).length > 0) {
            localStorage.setItem(FIRST_PLAY_STORAGE_KEY, '1');
            return true;
        }
        return false;
    } catch {
        return true;
    }
}

export const DefaultLayout = ({ shell }: DefaultLayoutProps) => {
    useGlobalImageFade();
    const windowBarStyle = useWindowBarStyle();
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const accessDisabled = useAccessDisabled();
    const [hasPlayedFirstSong, setHasPlayedFirstSong] = useState(() =>
        readHasPlayedFirstSong(Boolean(currentSong)),
    );
    const [devRevealHidden, setDevRevealHidden] = useState(false);
    const devSongIdRef = useRef<null | string>(null);
    const devWasPlayingRef = useRef(false);
    const currentSongIdRef = useRef<null | string>(currentSong?.id ?? null);
    const isPlayingRef = useRef(playerStatus === PlayerStatus.PLAYING);
    currentSongIdRef.current = currentSong?.id ?? null;
    isPlayingRef.current = playerStatus === PlayerStatus.PLAYING;

    useEffect(() => {
        if (hasPlayedFirstSong || !currentSong) {
            return;
        }
        setHasPlayedFirstSong(true);
        try {
            localStorage.setItem(FIRST_PLAY_STORAGE_KEY, '1');
        } catch {
            // Ignore storage unavailability
        }
    }, [currentSong, hasPlayedFirstSong]);

    useEffect(() => {
        if (!import.meta.env.DEV) return undefined;

        const handleTestFirstPlay = (event: Event) => {
            devSongIdRef.current = currentSongIdRef.current;
            devWasPlayingRef.current = isPlayingRef.current;
            setDevRevealHidden(true);
            const silent = Boolean((event as CustomEvent<{ silent?: boolean }>).detail?.silent);
            if (!silent) {
                toast.info({
                    message: 'First-time preview on. Play any song to slide in the bars.',
                });
            }
        };

        window.addEventListener(TEST_FIRST_PLAY_REVEAL_EVENT, handleTestFirstPlay);
        return () => {
            window.removeEventListener(TEST_FIRST_PLAY_REVEAL_EVENT, handleTestFirstPlay);
        };
    }, []);

    useEffect(() => {
        if (!import.meta.env.DEV || !devRevealHidden) return;

        const songChanged = currentSong?.id && currentSong.id !== devSongIdRef.current;
        const startedPlaying = !devWasPlayingRef.current && playerStatus === PlayerStatus.PLAYING;
        if (songChanged || startedPlaying) {
            setDevRevealHidden(false);
        }
    }, [currentSong?.id, devRevealHidden, playerStatus]);

    const chromeRevealed = shell ? true : hasPlayedFirstSong && !devRevealHidden && !accessDisabled;
    const [clearanceApplied, setClearanceApplied] = useState(chromeRevealed);

    useEffect(() => {
        if (!chromeRevealed) {
            setClearanceApplied(false);
            return undefined;
        }
        // Defer root --floating-player-clearance swap until the slide-in finishes
        const timer = setTimeout(() => {
            setClearanceApplied(true);
        }, 390);
        return () => clearTimeout(timer);
    }, [chromeRevealed]);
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
                    [styles.chromePending]: !clearanceApplied,
                    [styles.lyricsFullscreen]: isVideoFullScreen,
                    [styles.macos]: windowBarStyle === Platform.MACOS,
                    [styles.windows]: windowBarStyle === Platform.WINDOWS,
                })}
                id="default-layout"
            >
                <MainContent
                    accessDisabled={!shell && accessDisabled}
                    chromeRevealed={chromeRevealed}
                    playerBar={
                        <PlayerBar className={chromeClassName} floating visible={chromeRevealed} />
                    }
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
