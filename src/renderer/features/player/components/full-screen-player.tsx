import clsx from 'clsx';
import {
    memo,
    ReactNode,
    TransitionEvent,
    useCallback,
    useEffect,
    useLayoutEffect,
    useRef,
    useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';

import styles from './full-screen-player.module.css';

import { upgradeThumbnailUrl } from '/@/renderer/api/echo/echo-data-adapter';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { toCalmBackdropColor } from '/@/renderer/features/home/components/audio-reactive-blobs-math';
import { type LyricsAvailabilityStatus } from '/@/renderer/features/lyrics/lyrics';
import { openLyricsReportModal } from '/@/renderer/features/lyrics/utils/open-lyrics-report-modal';
import { AppleMusicBackground } from '/@/renderer/features/player/components/apple-music-background';
import { FullScreenPlayerImage } from '/@/renderer/features/player/components/full-screen-player-image';
import { FullScreenPlayerQueue } from '/@/renderer/features/player/components/full-screen-player-queue';
import { openFullScreenPlayerSettingsModal } from '/@/renderer/features/player/utils/open-full-screen-player-settings-modal';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { useFastAverageColor } from '/@/renderer/hooks';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import {
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
    usePlaybackSettings,
    usePlayerSong,
    useVisualEffects,
} from '/@/renderer/store';
import { getCachedCoverVisuals, resolveCoverVisuals } from '/@/renderer/utils/cover-palette';
import { Icon } from '/@/shared/components/icon/icon';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { LibraryItem } from '/@/shared/types/domain-types';

const mainBackground = 'var(--theme-colors-background)';
const CONTROLS_IDLE_MS = 1400;
const OPENING_SLIDE_SETTLE_MS = 260;
const CLOSING_SLIDE_SETTLE_MS = 240;

interface PlayerContainerProps {
    children: ReactNode;
    cursorHidden?: boolean;
    dynamicBackground: boolean | undefined;
    fullWindow?: boolean;
    isExpanded: boolean;
    isHiddenAtRest: boolean;
    isShaderPaused: boolean;
    onTransitionEnd: (event: TransitionEvent<HTMLDivElement>) => void;
    opacity: number;
    visualOpen: boolean;
}

const PlayerContainer = memo(
    ({
        children,
        cursorHidden = false,
        dynamicBackground,
        fullWindow = false,
        isExpanded,
        isHiddenAtRest,
        isShaderPaused,
        onTransitionEnd,
        opacity,
        visualOpen,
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
            serverId: currentSong?._serverId,
            type: 'itemCard',
        });
        const ambientImageUrl = imageUrl
            ? upgradeThumbnailUrl(imageUrl, 'thumb') || imageUrl
            : undefined;
        const [coverMoodColor, setCoverMoodColor] = useState<string | undefined>(
            () => getCachedCoverVisuals(ambientImageUrl)?.auraStops?.[0],
        );

        useEffect(() => {
            if (!ambientImageUrl) {
                setCoverMoodColor(undefined);
                return undefined;
            }
            const cached = getCachedCoverVisuals(ambientImageUrl)?.auraStops?.[0];
            if (cached) {
                setCoverMoodColor(cached);
                return undefined;
            }
            let cancelled = false;
            void resolveCoverVisuals(ambientImageUrl).then((visuals) => {
                if (!cancelled) {
                    setCoverMoodColor(visuals?.auraStops?.[0]);
                }
            });
            return () => {
                cancelled = true;
            };
        }, [ambientImageUrl]);

        const { background } = useFastAverageColor({
            algorithm: 'dominant',
            src: imageUrl,
            srcLoaded: Boolean(imageUrl),
        });
        const staticBackgroundColor =
            toCalmBackdropColor(coverMoodColor || background) || mainBackground;

        return (
            <div
                aria-hidden={!isExpanded}
                className={clsx(
                    styles.container,
                    !dynamicBackground && styles.containerStatic,
                    visualOpen && styles.containerOpen,
                    fullWindow && styles.containerFullWindow,
                    isHiddenAtRest && styles.containerHiddenAtRest,
                    cursorHidden && styles.containerCursorHidden,
                )}
                onTransitionEnd={onTransitionEnd}
                style={{
                    backgroundColor: staticBackgroundColor,
                }}
            >
                <AppleMusicBackground
                    dynamicBackground={dynamicBackground}
                    opacity={opacity}
                    paused={isShaderPaused}
                    showFallback={false}
                    suspended={isHiddenAtRest}
                />
                {children}
            </div>
        );
    },
);

PlayerContainer.displayName = 'PlayerContainer';

export interface FullScreenPlayerProps {
    isExpanded?: boolean;
    onExitComplete?: () => void;
}

export const FullScreenPlayer = ({ isExpanded = true, onExitComplete }: FullScreenPlayerProps) => {
    const { t } = useTranslation();
    const activeTab = useFullScreenPlayerStore((state) => state.activeTab);
    const dynamicBackground = useFullScreenPlayerStore((state) => state.dynamicBackground);
    const opacity = useFullScreenPlayerStore((state) => state.opacity);
    const { setStore } = useFullScreenPlayerStoreActions();
    const { webAudio } = usePlaybackSettings();
    const [hasLyricsPanel, setHasLyricsPanel] = useState(true);
    const [isCoverFocused, setIsCoverFocused] = useState(false);
    const [isSlideSettled, setIsSlideSettled] = useState(false);
    const [isHiddenAtRest, setIsHiddenAtRest] = useState(!isExpanded);
    const [mountedOpenReady, setMountedOpenReady] = useState(!isExpanded);

    useEffect(() => {
        if (mountedOpenReady) return undefined;
        let innerRafId: null | number = null;
        // Wait two frames on initial lazy open so the closed transform paints before transitioning open.
        const outerRafId = requestAnimationFrame(() => {
            innerRafId = requestAnimationFrame(() => {
                setMountedOpenReady(true);
            });
        });
        return () => {
            cancelAnimationFrame(outerRafId);
            if (innerRafId !== null) {
                cancelAnimationFrame(innerRafId);
            }
        };
    }, [mountedOpenReady]);

    const isExpandedRef = useRef(isExpanded);
    isExpandedRef.current = isExpanded;
    const isHiddenAtRestRef = useRef(isHiddenAtRest);
    isHiddenAtRestRef.current = isHiddenAtRest;
    const onExitCompleteRef = useRef(onExitComplete);
    onExitCompleteRef.current = onExitComplete;
    const exitCompletedRef = useRef(false);
    const openFallbackTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);
    const closeFallbackTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);

    const finalizeClose = useCallback(() => {
        if (closeFallbackTimerRef.current) {
            clearTimeout(closeFallbackTimerRef.current);
            closeFallbackTimerRef.current = null;
        }
        if (isExpandedRef.current || exitCompletedRef.current) return;
        exitCompletedRef.current = true;
        setIsHiddenAtRest((prev) => (prev ? prev : true));
        onExitCompleteRef.current?.();
    }, []);

    useLayoutEffect(() => {
        if (openFallbackTimerRef.current) {
            clearTimeout(openFallbackTimerRef.current);
            openFallbackTimerRef.current = null;
        }
        if (closeFallbackTimerRef.current) {
            clearTimeout(closeFallbackTimerRef.current);
            closeFallbackTimerRef.current = null;
        }

        if (isExpanded) {
            exitCompletedRef.current = false;
            setIsHiddenAtRest((prev) => (prev ? false : prev));
            setIsSlideSettled((prev) => (prev ? false : prev));
            openFallbackTimerRef.current = setTimeout(() => {
                openFallbackTimerRef.current = null;
                if (isExpandedRef.current) {
                    setIsSlideSettled((prev) => (prev ? prev : true));
                }
            }, OPENING_SLIDE_SETTLE_MS + 35);
            return () => {
                if (openFallbackTimerRef.current) {
                    clearTimeout(openFallbackTimerRef.current);
                    openFallbackTimerRef.current = null;
                }
            };
        }

        setIsSlideSettled((prev) => (prev ? false : prev));
        setIsCoverFocused((prev) => (prev ? false : prev));
        if (!isHiddenAtRestRef.current) {
            closeFallbackTimerRef.current = setTimeout(finalizeClose, CLOSING_SLIDE_SETTLE_MS);
        }
        return () => {
            if (closeFallbackTimerRef.current) {
                clearTimeout(closeFallbackTimerRef.current);
                closeFallbackTimerRef.current = null;
            }
        };
    }, [finalizeClose, isExpanded]);

    const handleContainerTransitionEnd = useCallback(
        (event: TransitionEvent<HTMLDivElement>) => {
            if (event.target !== event.currentTarget || event.propertyName !== 'transform') {
                return;
            }
            if (isExpandedRef.current) {
                if (openFallbackTimerRef.current) {
                    clearTimeout(openFallbackTimerRef.current);
                    openFallbackTimerRef.current = null;
                }
                setIsSlideSettled((prev) => (prev ? prev : true));
            } else {
                finalizeClose();
            }
        },
        [finalizeClose],
    );

    useLayoutEffect(() => {
        if (!activeTab) {
            setStore({ activeTab: 'lyrics' });
            return;
        }
        if (activeTab !== 'lyrics') {
            setHasLyricsPanel(true);
        }
    }, [activeTab, setStore]);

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
    const visualEffects = useVisualEffects();
    const effectiveDynamicBackground = dynamicBackground && visualEffects && !isPlayingRadio;

    const location = useLocation();
    const prevLocationKeyRef = useRef(`${location.pathname}${location.search}${location.hash}`);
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
        if (!isExpanded) {
            controlsHoveredRef.current = false;
            if (hideControlsTimerRef.current) {
                clearTimeout(hideControlsTimerRef.current);
                hideControlsTimerRef.current = null;
            }
            if (controlsVisibleRef.current) {
                controlsVisibleRef.current = false;
                setControlsVisible(false);
            }
            lastPointerPosRef.current = null;
            return undefined;
        }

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
    }, [isExpanded, showControlsOnMove]);

    useLayoutEffect(() => {
        const nextLocationKey = `${location.pathname}${location.search}${location.hash}`;
        if (nextLocationKey === prevLocationKeyRef.current) {
            return;
        }
        prevLocationKeyRef.current = nextLocationKey;
        if (useFullScreenPlayerStore.getState().expanded) {
            setStore({ expanded: false });
        }
    }, [location.hash, location.pathname, location.search, setStore]);

    const fullWindow = activeTab === 'lyrics' || !activeTab;
    const isContainerHiddenAtRest = !isExpanded && isHiddenAtRest;
    const isShaderPaused = !isExpanded || !isSlideSettled;
    const visualOpen = mountedOpenReady && isExpanded;

    const handleMinimize = useCallback(() => {
        if (!isExpanded) return;
        setStore({
            expanded: false,
            visualizerExpanded: false,
            visualizerReturnToPlayer: false,
        });
    }, [isExpanded, setStore]);

    useHotkeys(isExpanded && !isCoverFocused ? [['Escape', handleMinimize]] : []);

    const handleControlsMouseEnter = useCallback(() => {
        controlsHoveredRef.current = true;
        if (hideControlsTimerRef.current) {
            clearTimeout(hideControlsTimerRef.current);
            hideControlsTimerRef.current = null;
        }
        if (!controlsVisibleRef.current) {
            controlsVisibleRef.current = true;
            setControlsVisible(true);
        }
    }, []);

    const handleControlsMouseLeave = useCallback(() => {
        controlsHoveredRef.current = false;
        scheduleControlsHide();
    }, [scheduleControlsHide]);

    return (
        <PlayerContainer
            cursorHidden={!controlsVisible}
            dynamicBackground={effectiveDynamicBackground}
            fullWindow={fullWindow}
            isExpanded={isExpanded}
            isHiddenAtRest={isContainerHiddenAtRest}
            isShaderPaused={isShaderPaused}
            onTransitionEnd={handleContainerTransitionEnd}
            opacity={opacity}
            visualOpen={visualOpen}
        >
            {!isCoverFocused && (
                <>
                    <Tooltip
                        label={t('common.minimize')}
                        openDelay={120}
                        position="bottom"
                        withinPortal
                    >
                        <button
                            aria-label={t('common.minimize')}
                            className={clsx(
                                styles.minimizeHandle,
                                controlsVisible && styles.minimizeHandleVisible,
                            )}
                            onClick={handleMinimize}
                            onMouseEnter={handleControlsMouseEnter}
                            onMouseLeave={handleControlsMouseLeave}
                            type="button"
                        >
                            <svg
                                aria-hidden="true"
                                className={styles.minimizeChevron}
                                fill="none"
                                viewBox="0 0 64 20"
                            >
                                <path
                                    d="M6 5L32 15L58 5"
                                    stroke="currentColor"
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth="4"
                                />
                            </svg>
                        </button>
                    </Tooltip>

                    <div
                        className={clsx(
                            styles.controlPill,
                            styles.bottomControlPill,
                            controlsVisible && styles.controlPillVisible,
                        )}
                        onMouseEnter={handleControlsMouseEnter}
                        onMouseLeave={handleControlsMouseLeave}
                    >
                        <Tooltip
                            label={t('common.configure')}
                            openDelay={120}
                            position="top"
                            withinPortal
                        >
                            <button
                                aria-label={t('common.configure')}
                                className={styles.controlPillButton}
                                onClick={openFullScreenPlayerSettingsModal}
                                type="button"
                            >
                                <Icon color="inherit" icon="settings2" size="lg" />
                            </button>
                        </Tooltip>
                        <span aria-hidden="true" className={styles.pillDivider} />
                        <Tooltip
                            label="Report lyrics issue"
                            openDelay={120}
                            position="top"
                            withinPortal
                        >
                            <button
                                aria-label="Report lyrics issue"
                                className={clsx(
                                    styles.controlPillButton,
                                    styles.controlPillButtonAlert,
                                )}
                                onClick={openLyricsReportModal}
                                type="button"
                            >
                                <Icon color="inherit" icon="warn" size="lg" />
                            </button>
                        </Tooltip>
                    </div>
                </>
            )}
            <div className={styles.responsiveContainer}>
                <div
                    className={clsx(styles.imageColumn, {
                        [styles.imageColumnFull]: !effectiveShowSidePanel,
                    })}
                >
                    <FullScreenPlayerImage
                        isActive={isExpanded}
                        isCoverFocused={isCoverFocused}
                        isSettled={isSlideSettled}
                        layout="vertical"
                        onToggleCoverFocus={handleToggleCoverFocus}
                    />
                </div>
                <FullScreenPlayerQueue
                    isActive={isExpanded}
                    isPanelVisible={effectiveShowSidePanel}
                    isPaused={!isExpanded || !isSlideSettled}
                    onLyricsAvailabilityChange={handleLyricsAvailabilityChange}
                />
            </div>
        </PlayerContainer>
    );
};
