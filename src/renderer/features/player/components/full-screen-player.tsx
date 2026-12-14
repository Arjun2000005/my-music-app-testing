import clsx from 'clsx';
import { motion, Variants } from 'motion/react';
import { memo, ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';

import styles from './full-screen-player.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { type LyricsAvailabilityStatus } from '/@/renderer/features/lyrics/lyrics';
import { AppleMusicBackground } from '/@/renderer/features/player/components/apple-music-background';
import { FullScreenPlayerImage } from '/@/renderer/features/player/components/full-screen-player-image';
import { FullScreenPlayerQueue } from '/@/renderer/features/player/components/full-screen-player-queue';
import { SharedFullscreenPlayerSettings } from '/@/renderer/features/player/components/shared-full-screen-player-settings';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { useFastAverageColor } from '/@/renderer/hooks';
import {
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
    usePlaybackSettings,
    usePlayerSong,
} from '/@/renderer/store';
import { Group } from '/@/shared/components/group/group';
import { LibraryItem } from '/@/shared/types/domain-types';

const mainBackground = 'var(--theme-colors-background)';
const CONTROLS_IDLE_MS = 1400;
const OPENING_SLIDE_SETTLE_MS = 260;

const containerVariants: Variants = {
    closed: {
        transition: {
            duration: 0.2,
            ease: [0.22, 1, 0.36, 1],
        },
        y: '100%',
    },
    open: {
        transition: {
            duration: 0.26,
            ease: [0.22, 1, 0.36, 1],
        },
        y: 0,
    },
};

interface PlayerContainerProps {
    children: ReactNode;
    cursorHidden?: boolean;
    dynamicBackground: boolean | undefined;
    fullWindow?: boolean;
    opacity: number;
}

const PlayerContainer = memo(
    ({
        children,
        cursorHidden = false,
        dynamicBackground,
        fullWindow = false,
        opacity,
    }: PlayerContainerProps) => {
        const currentSong = usePlayerSong();
        const isRadioActive = useIsRadioActive();
        const { currentStationArt: currentRadioStationArt } = useRadioPlayer();

        const imageId = isRadioActive ? currentRadioStationArt?.imageId : currentSong?.imageId;
        const currentImageUrl = isRadioActive
            ? currentRadioStationArt?.imageUrl
            : currentSong?.imageUrl;

        const imageUrl = useItemImageUrl({
            id: imageId || undefined,
            imageUrl: currentImageUrl,
            itemType: LibraryItem.SONG,
            type: 'itemCard',
        });
        const { background } = useFastAverageColor({
            algorithm: 'dominant',
            src: imageUrl,
            srcLoaded: Boolean(imageUrl),
        });
        const [isSlideSettled, setIsSlideSettled] = useState(false);

        useEffect(() => {
            const timer = setTimeout(() => {
                setIsSlideSettled(true);
            }, OPENING_SLIDE_SETTLE_MS);

            return () => {
                clearTimeout(timer);
            };
        }, []);

        return (
            <motion.div
                animate="open"
                className={clsx(
                    styles.container,
                    fullWindow && styles.containerFullWindow,
                    cursorHidden && styles.containerCursorHidden,
                )}
                exit="closed"
                initial="closed"
                style={{
                    backgroundColor: background || mainBackground,
                }}
                variants={containerVariants}
            >
                <AppleMusicBackground
                    dynamicBackground={dynamicBackground}
                    opacity={opacity}
                    paused={!isSlideSettled}
                    showFallback={false}
                />
                {children}
            </motion.div>
        );
    },
);

PlayerContainer.displayName = 'PlayerContainer';

export const FullScreenPlayer = () => {
    const activeTab = useFullScreenPlayerStore((state) => state.activeTab);
    const dynamicBackground = useFullScreenPlayerStore((state) => state.dynamicBackground);
    const opacity = useFullScreenPlayerStore((state) => state.opacity);
    const { setStore } = useFullScreenPlayerStoreActions();
    const { webAudio } = usePlaybackSettings();
    const [hasLyricsPanel, setHasLyricsPanel] = useState(true);
    const [isCoverFocused, setIsCoverFocused] = useState(false);

    useLayoutEffect(() => {
        if (activeTab !== 'lyrics') {
            setHasLyricsPanel(true);
        }
    }, [activeTab]);

    const handleLyricsAvailabilityChange = useCallback((status: LyricsAvailabilityStatus) => {
        // Keep the current layout during background fetches so consecutive tracks do not jump.
        if (status === 'available') {
            setHasLyricsPanel(true);
        } else if (status === 'none') {
            setHasLyricsPanel(false);
        }
    }, []);

    const handleToggleCoverFocus = useCallback(() => {
        setIsCoverFocused((prev) => !prev);
    }, []);

    useEffect(() => {
        if (!isCoverFocused) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                setIsCoverFocused(false);
            }
        };
        window.addEventListener('keydown', onKeyDown, true);
        return () => window.removeEventListener('keydown', onKeyDown, true);
    }, [isCoverFocused]);

    const showSidePanel =
        activeTab === 'queue' ||
        activeTab === 'related' ||
        (activeTab === 'lyrics' && hasLyricsPanel) ||
        (activeTab === 'visualizer' && webAudio);
    const effectiveShowSidePanel = showSidePanel && !isCoverFocused;

    const isRadioActive = useIsRadioActive();
    const { isPlaying: isRadioPlaying } = useRadioPlayer();

    const isPlayingRadio = isRadioActive && isRadioPlaying;
    const effectiveDynamicBackground = dynamicBackground && !isPlayingRadio;

    const location = useLocation();
    const isOpenedRef = useRef<boolean | null>(null);
    const [controlsVisible, setControlsVisible] = useState(false);
    const controlsVisibleRef = useRef(false);
    const controlsHoveredRef = useRef(false);
    const hideControlsTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);
    const mountedAtRef = useRef(0);
    const lastPointerPosRef = useRef<null | { x: number; y: number }>(null);

    const scheduleControlsHide = useCallback(() => {
        if (hideControlsTimerRef.current) {
            clearTimeout(hideControlsTimerRef.current);
            hideControlsTimerRef.current = null;
        }
        if (controlsHoveredRef.current) return;
        hideControlsTimerRef.current = setTimeout(() => {
            controlsVisibleRef.current = false;
            setControlsVisible(false);
            hideControlsTimerRef.current = null;
        }, CONTROLS_IDLE_MS);
    }, []);

    const showControlsOnMove = useCallback(() => {
        if (!controlsVisibleRef.current) {
            controlsVisibleRef.current = true;
            setControlsVisible(true);
        }
        scheduleControlsHide();
    }, [scheduleControlsHide]);

    useEffect(() => {
        mountedAtRef.current = performance.now();

        const onWindowMouseMove = (e: globalThis.MouseEvent) => {
            const last = lastPointerPosRef.current;
            const moved =
                !last ||
                last.x !== e.clientX ||
                last.y !== e.clientY ||
                e.movementX !== 0 ||
                e.movementY !== 0;
            lastPointerPosRef.current = { x: e.clientX, y: e.clientY };

            if (
                !last &&
                performance.now() - mountedAtRef.current < 80 &&
                !e.movementX &&
                !e.movementY
            ) {
                return;
            }
            if (!moved) return;
            showControlsOnMove();
        };

        const onWindowLeave = () => {
            controlsHoveredRef.current = false;
            if (hideControlsTimerRef.current) {
                clearTimeout(hideControlsTimerRef.current);
                hideControlsTimerRef.current = null;
            }
            controlsVisibleRef.current = false;
            setControlsVisible(false);
        };

        window.addEventListener('mousemove', onWindowMouseMove, { passive: true });
        document.documentElement.addEventListener('mouseleave', onWindowLeave);
        window.addEventListener('blur', onWindowLeave);

        return () => {
            window.removeEventListener('mousemove', onWindowMouseMove);
            document.documentElement.removeEventListener('mouseleave', onWindowLeave);
            window.removeEventListener('blur', onWindowLeave);
            if (hideControlsTimerRef.current) {
                clearTimeout(hideControlsTimerRef.current);
                hideControlsTimerRef.current = null;
            }
        };
    }, [showControlsOnMove]);

    useLayoutEffect(() => {
        if (isOpenedRef.current !== null) {
            setStore({ expanded: false });
        }

        isOpenedRef.current = true;
    }, [location, setStore]);

    return (
        <PlayerContainer
            cursorHidden={!controlsVisible}
            dynamicBackground={effectiveDynamicBackground}
            fullWindow={activeTab === 'lyrics'}
            opacity={opacity}
        >
            {!isCoverFocused && (
                <Group
                    className={clsx(
                        'full-screen-player-controls-container',
                        controlsVisible && 'full-screen-player-controls-container-visible',
                    )}
                    gap="sm"
                    onMouseEnter={() => {
                        controlsHoveredRef.current = true;
                        if (hideControlsTimerRef.current) {
                            clearTimeout(hideControlsTimerRef.current);
                            hideControlsTimerRef.current = null;
                        }
                        if (!controlsVisibleRef.current) {
                            controlsVisibleRef.current = true;
                            setControlsVisible(true);
                        }
                    }}
                    onMouseLeave={() => {
                        controlsHoveredRef.current = false;
                        scheduleControlsHide();
                    }}
                    p="0.5rem"
                    pos="absolute"
                    style={{
                        background: `rgb(var(--theme-colors-background-transparent))`,
                        left: 0,
                        top: 0,
                    }}
                >
                    <SharedFullscreenPlayerSettings showListConfig={false} />
                </Group>
            )}
            <div className={styles.responsiveContainer}>
                <div
                    className={clsx(styles.imageColumn, {
                        [styles.imageColumnFull]: !effectiveShowSidePanel,
                    })}
                >
                    <FullScreenPlayerImage
                        isCoverFocused={isCoverFocused}
                        layout="vertical"
                        onToggleCoverFocus={handleToggleCoverFocus}
                    />
                </div>
                <FullScreenPlayerQueue
                    isPanelVisible={effectiveShowSidePanel}
                    onLyricsAvailabilityChange={handleLyricsAvailabilityChange}
                />
            </div>
        </PlayerContainer>
    );
};
