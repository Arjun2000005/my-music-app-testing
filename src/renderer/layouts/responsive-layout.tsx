import isElectron from 'is-electron';
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router';

import { useAppTracker } from '/@/renderer/features/analytics/hooks/use-app-tracker';
import { CommandPalette } from '/@/renderer/features/search/components/command-palette';
import { useGarbageCollection } from '/@/renderer/hooks/use-garbage-collection';
import { HotkeyItem, useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { useIsMobile } from '/@/renderer/hooks/use-is-mobile';
import { DefaultLayout } from '/@/renderer/layouts/default-layout';
import { MobileLayout } from '/@/renderer/layouts/mobile-layout/mobile-layout';

const FullScreenVideoOverlay = lazy(() =>
    import('/@/renderer/layouts/default-layout/full-screen-video-overlay').then((module) => ({
        default: module.FullScreenVideoOverlay,
    })),
);
import { AppRoute } from '/@/renderer/router/routes';
import {
    useCommandPaletteState,
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
    useLayoutHotkeyBindings,
    usePlayerSong,
    useSettingsStoreActions,
    useZoomFactor,
} from '/@/renderer/store';

interface ResponsiveLayoutProps {
    shell?: boolean;
}

const ResponsiveLayoutBase = ({ shell }: ResponsiveLayoutProps) => {
    const isMobile = useIsMobile();

    if (!isElectron() && isMobile) {
        return <MobileLayout shell={shell} />;
    }

    return <DefaultLayout shell={shell} />;
};

export const ResponsiveLayout = ({ shell }: ResponsiveLayoutProps) => {
    useAppTracker();

    // Prevent mouse clicks on buttons/cards from leaving focus rings or Spacebar re-activation
    useEffect(() => {
        const handlePointerClick = (event: MouseEvent) => {
            if (event.detail === 0) return;
            const target = event.target;
            if (!(target instanceof Element)) return;
            if (target.closest('input, textarea, select, [contenteditable="true"]')) return;

            const interactive = target.closest('button, [role="button"], a');
            if (
                interactive &&
                document.activeElement instanceof HTMLElement &&
                interactive.contains(document.activeElement)
            ) {
                document.activeElement.blur();
            }
        };

        document.addEventListener('click', handlePointerClick, { capture: true, passive: true });
        return () => {
            document.removeEventListener('click', handlePointerClick, { capture: true });
        };
    }, []);

    return (
        <>
            <ResponsiveLayoutBase shell={shell} />
            {!shell && (
                <Suspense fallback={null}>
                    <FullScreenVideoOverlay />
                </Suspense>
            )}
            <LyricsFullScreenSync shell={shell} />
            <VideoFullScreenSync shell={shell} />
            <LayoutHotkeys />
            <GarbageCollection />
        </>
    );
};

const browser = isElectron() ? window.api.browser : null;
const utils = isElectron() ? window.api.utils : null;
const localSettings = isElectron() ? window.api.localSettings : null;
const WINDOWS_FULLSCREEN_DELAY_MS = 270;
const hasWindowFullScreenApi = Boolean(
    browser &&
    typeof browser.isFullScreen === 'function' &&
    typeof browser.setFullScreen === 'function',
);

const LyricsFullScreenSync = ({ shell }: ResponsiveLayoutProps) => {
    const currentSong = usePlayerSong();
    const isOverlayFullScreen = useFullScreenPlayerStore(
        (state) =>
            !shell &&
            ((state.videoExpanded && Boolean(currentSong?._isVideo)) ||
                (state.expanded && (state.activeTab === 'lyrics' || !state.activeTab))),
    );
    const { setStore } = useFullScreenPlayerStoreActions();
    const enteredOsFullScreenRef = useRef(false);
    const enteredWebFullScreenRef = useRef(false);

    useEffect(() => {
        if (hasWindowFullScreenApi && browser) {
            let cancelled = false;
            let delayTimer: null | ReturnType<typeof setTimeout> = null;

            const syncOsFullScreen = async () => {
                if (isOverlayFullScreen) {
                    const setFullScreenAsync = browser.setFullScreenAsync;
                    if (typeof setFullScreenAsync === 'function') {
                        const entered = await setFullScreenAsync(true).catch(() => false);
                        if (cancelled) {
                            if (entered) {
                                browser.setFullScreen(false);
                            }
                            return;
                        }
                        if (entered) {
                            enteredOsFullScreenRef.current = true;
                        }
                        setStore({ osFullScreenReady: true });
                        return;
                    }

                    const alreadyFullScreen = await browser.isFullScreen().catch(() => false);
                    if (cancelled) return;
                    if (!alreadyFullScreen) {
                        enteredOsFullScreenRef.current = true;
                        browser.setFullScreen(true);
                    }
                    setStore({ osFullScreenReady: true });
                } else {
                    setStore({ osFullScreenReady: false });
                    if (enteredOsFullScreenRef.current) {
                        enteredOsFullScreenRef.current = false;
                        browser.setFullScreen(false);
                    }
                }
            };

            if (isOverlayFullScreen && utils?.isWindows()) {
                // Skip delay if already OS fullscreen; otherwise wait for the 260ms slide to finish first.
                void browser
                    .isFullScreen()
                    .catch(() => false)
                    .then((alreadyFullScreen) => {
                        if (cancelled) return;
                        if (alreadyFullScreen) {
                            void syncOsFullScreen();
                            return;
                        }
                        delayTimer = setTimeout(() => {
                            delayTimer = null;
                            if (!cancelled) {
                                void syncOsFullScreen();
                            }
                        }, WINDOWS_FULLSCREEN_DELAY_MS);
                    });
            } else {
                void syncOsFullScreen();
            }

            return () => {
                cancelled = true;
                if (delayTimer) {
                    clearTimeout(delayTimer);
                }
            };
        }

        if (isOverlayFullScreen) {
            if (!document.fullscreenElement) {
                enteredWebFullScreenRef.current = true;
                document.documentElement.requestFullscreen?.().catch(() => {
                    enteredWebFullScreenRef.current = false;
                });
            }
        } else if (enteredWebFullScreenRef.current && document.fullscreenElement) {
            enteredWebFullScreenRef.current = false;
            document.exitFullscreen?.().catch(() => {});
        }

        return undefined;
    }, [isOverlayFullScreen, setStore]);

    useEffect(() => {
        if (hasWindowFullScreenApi) {
            const onExternalExit = browser?.onExternalExitFullScreen;
            if (typeof onExternalExit !== 'function') {
                return undefined;
            }
            return onExternalExit(() => {
                if (!enteredOsFullScreenRef.current) return;
                enteredOsFullScreenRef.current = false;
                const { activeTab, expanded, videoExpanded } = useFullScreenPlayerStore.getState();
                if (videoExpanded) {
                    setStore({ videoExpanded: false });
                } else if (expanded && activeTab === 'lyrics') {
                    setStore({ expanded: false });
                }
            });
        }

        const handleWebFullScreenChange = () => {
            if (enteredWebFullScreenRef.current && !document.fullscreenElement) {
                enteredWebFullScreenRef.current = false;
                const { activeTab, expanded, videoExpanded } = useFullScreenPlayerStore.getState();
                if (videoExpanded) {
                    setStore({ videoExpanded: false });
                } else if (expanded && activeTab === 'lyrics') {
                    setStore({ expanded: false });
                }
            }
        };

        document.addEventListener('fullscreenchange', handleWebFullScreenChange);
        return () => {
            document.removeEventListener('fullscreenchange', handleWebFullScreenChange);
        };
    }, [setStore]);

    useEffect(() => {
        return () => {
            if (hasWindowFullScreenApi && browser && enteredOsFullScreenRef.current) {
                enteredOsFullScreenRef.current = false;
                browser.setFullScreen(false);
            }
            if (
                !hasWindowFullScreenApi &&
                enteredWebFullScreenRef.current &&
                document.fullscreenElement
            ) {
                enteredWebFullScreenRef.current = false;
                document.exitFullscreen?.().catch(() => {});
            }
        };
    }, []);

    return null;
};

const VideoFullScreenSync = ({ shell }: ResponsiveLayoutProps) => {
    const currentSong = usePlayerSong();
    const { setStore } = useFullScreenPlayerStoreActions();
    const lastTrackedUniqueIdRef = useRef<string | undefined>(undefined);

    useEffect(() => {
        if (shell) return;
        const uniqueId = currentSong?._uniqueId;
        if (!uniqueId) {
            lastTrackedUniqueIdRef.current = undefined;
            if (useFullScreenPlayerStore.getState().videoExpanded) {
                setStore({ videoExpanded: false });
            }
            return;
        }

        if (uniqueId !== lastTrackedUniqueIdRef.current) {
            lastTrackedUniqueIdRef.current = uniqueId;
            if (currentSong._isVideo) {
                setStore({
                    expanded: false,
                    videoExpanded: true,
                    visualizerExpanded: false,
                });
            } else if (useFullScreenPlayerStore.getState().videoExpanded) {
                setStore({ videoExpanded: false });
            }
        }
    }, [currentSong?._isVideo, currentSong?._uniqueId, setStore, shell]);

    return null;
};

const LayoutHotkeys = () => {
    const navigate = useNavigate();
    const zoomFactor = useZoomFactor();
    const { setSettings } = useSettingsStoreActions();
    const bindings = useLayoutHotkeyBindings();
    const { close, open, opened, toggle } = useCommandPaletteState();

    const handlers = useMemo(
        () => ({
            close,
            open,
            toggle,
        }),
        [close, open, toggle],
    );

    const updateZoom = useCallback(
        (increase: number) => {
            const newVal = zoomFactor + increase;
            if (newVal > 300 || newVal < 50 || !localSettings) return;

            setSettings({
                general: {
                    zoomFactor: newVal,
                },
            });
            localSettings?.setZoomFactor(newVal);
        },
        [setSettings, zoomFactor],
    );

    useEffect(() => {
        if (localSettings) {
            localSettings?.setZoomFactor(zoomFactor);
        }
    }, [zoomFactor]);

    const zoomFactorRef = useRef(zoomFactor);
    zoomFactorRef.current = zoomFactor;

    useEffect(() => {
        const handleHardcodedHotkeys = (event: KeyboardEvent) => {
            if (event.ctrlKey && !event.altKey) {
                const isZoomIn =
                    event.key === '=' ||
                    event.key === '+' ||
                    event.code === 'Equal' ||
                    event.code === 'NumpadAdd';
                const isZoomOut =
                    event.key === '-' || event.code === 'Minus' || event.code === 'NumpadSubtract';

                if (isZoomIn || isZoomOut) {
                    if (!localSettings) return;
                    event.preventDefault();
                    const nextZoom = zoomFactorRef.current + (isZoomIn ? 5 : -5);
                    if (nextZoom > 300 || nextZoom < 50) return;
                    setSettings({
                        general: {
                            zoomFactor: nextZoom,
                        },
                    });
                    localSettings.setZoomFactor(nextZoom);
                    return;
                }
            }

            if (
                event.repeat ||
                event.ctrlKey ||
                event.metaKey ||
                event.altKey ||
                (event.key !== 'f' && event.key !== 'F')
            ) {
                return;
            }

            const target = event.target;
            if (
                target instanceof HTMLElement &&
                (target.isContentEditable ||
                    target.closest('input, textarea, select, [contenteditable="true"]'))
            ) {
                return;
            }

            event.preventDefault();
            const fullScreenState = useFullScreenPlayerStore.getState();
            if (fullScreenState.expanded && fullScreenState.activeTab === 'lyrics') {
                fullScreenState.actions.setStore({ expanded: false });
            } else {
                fullScreenState.actions.setStore({ activeTab: 'lyrics', expanded: true });
            }
        };

        window.addEventListener('keydown', handleHardcodedHotkeys);
        return () => {
            window.removeEventListener('keydown', handleHardcodedHotkeys);
        };
    }, [setSettings]);

    const hotkeys = useMemo<HotkeyItem[]>(
        () => [
            [bindings.globalSearch.hotkey, open],
            [bindings.browserBack.hotkey, () => navigate(-1)],
            [bindings.browserForward.hotkey, () => navigate(1)],
            [bindings.navigateHome.hotkey, () => navigate(AppRoute.HOME)],
            ...(localSettings
                ? ([
                      [bindings.zoomIn.hotkey, () => updateZoom(5)],
                      [bindings.zoomOut.hotkey, () => updateZoom(-5)],
                  ] as HotkeyItem[])
                : []),
        ],
        [bindings, navigate, open, updateZoom],
    );

    const modalProps = useMemo(
        () => ({
            handlers,
            opened,
        }),
        [handlers, opened],
    );

    useHotkeys(hotkeys);

    return <CommandPalette modalProps={modalProps} />;
};

const GarbageCollection = () => {
    useGarbageCollection();
    return null;
};
