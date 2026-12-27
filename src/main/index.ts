import './sentry';
import { is } from '@electron-toolkit/utils';
import {
    app,
    BrowserWindow,
    BrowserWindowConstructorOptions,
    desktopCapturer,
    autoUpdater as electronAutoUpdater,
    globalShortcut,
    ipcMain,
    Menu,
    nativeImage,
    nativeTheme,
    net,
    powerSaveBlocker,
    protocol,
    Rectangle,
    screen,
    session,
    shell,
    Tray,
} from 'electron';
import electronLocalShortcut from 'electron-localshortcut';
import { access, constants, createReadStream, existsSync } from 'fs';
import { stat as fsStat } from 'fs/promises';
import { randomBytes } from 'node:crypto';
import dns from 'node:dns';
import nodeNet from 'node:net';
import os from 'node:os';
import { Readable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import path, { join } from 'path';

import packageJson from '../../package.json';
import { startBackendServer, stopBackendServer } from './backend/server';
import {
    getSavedLocalRoots,
    initializeLocalLibraryConfig,
} from './backend/services/local-library.service';
import { resetSharedOrchestrator } from './backend/services/lyrics-v2/shared-engine';
import {
    initAnalytics,
    notifyAnalyticsPlayback,
    stopAnalytics,
} from './features/core/analytics/bootstrap';
import { getMotionCoverFilePath } from './features/core/artwork/motion-cover';
import { disableMediaKeys, enableMediaKeys } from './features/core/player/media-keys';
import { shutdownServer } from './features/core/remote';
import { store } from './features/core/settings';
import { createUpdaterController } from './features/core/updater';
import { canHandleVisualizerDisplayMedia } from './features/core/visualizer';
import log from './logger';
import MenuBuilder, { MenuPlaybackState } from './menu';
import './features';
import { hotkeyToElectronAccelerator } from './utils';
import {
    isValidPlayerRepeat,
    isValidPlayerStatus,
    validateGlobalShortcutsPayload,
} from './utils/ipc-validators';
import { assertAllowedLocalPath } from './utils/path-guard';
import { isAllowedNavigationUrl, validateExternalUrl } from './utils/url-guard';

import { isLinux, isMacOS, isWindows, isWindowsStore } from '/@/main/env';
import { resolveRendererTarget } from '/@/main/utils/live-url';
import {
    clampWindowBoundsToDisplay,
    computeEffectiveZoomFactor,
    DEFAULT_WINDOW_BOUNDS,
    getEffectiveMinWindowSize,
    resolveWindowBounds,
    WindowRect,
} from '/@/main/utils/window-bounds';
import { PlayerRepeat, PlayerStatus, PlayerType, TitleTheme } from '/@/shared/types/types';

// Prefer IPv4 DNS ordering and allow 3s per TCP family attempt so dual-stack hosts
// do not abort at Node's 250ms Happy Eyeballs timer when IPv6 is unreachable.
dns.setDefaultResultOrder('ipv4first');
nodeNet.setDefaultAutoSelectFamilyAttemptTimeout(3000);

let isInstallingUpdate = false;
let mainWindow: BrowserWindow | null = null;
let tray: null | Tray = null;
let exitFromTray = false;
let forceQuit = false;
let currentUserZoomPercent = 100;
let lastAppliedZoomFactor = -1;

const syncWindowZoom = (win: BrowserWindow | null) => {
    if (!win || win.isDestroyed() || win.isMinimized() || win.webContents.isDestroyed()) {
        return;
    }

    const display = screen.getDisplayMatching(win.getBounds());
    const effectiveZoom = computeEffectiveZoomFactor(display.workArea, currentUserZoomPercent);
    if (Math.abs(effectiveZoom - lastAppliedZoomFactor) > 0.001) {
        lastAppliedZoomFactor = effectiveZoom;
        win.webContents.setZoomFactor(effectiveZoom);
        log.debug('Applied display zoom', {
            effectiveZoom,
            scaleFactor: display.scaleFactor,
            userZoomPercent: currentUserZoomPercent,
            workArea: display.workArea,
        });
    }

    const { minHeight, minWidth } = getEffectiveMinWindowSize(display.workArea);
    win.setMinimumSize(minWidth, minHeight);
};

ipcMain.on('window-zoom-set', (_event, zoomPercent: unknown) => {
    if (typeof zoomPercent !== 'number' || !Number.isFinite(zoomPercent)) {
        return;
    }
    currentUserZoomPercent = Math.min(300, Math.max(50, zoomPercent));
    syncWindowZoom(mainWindow);
});

const updaterController = createUpdaterController({
    currentVersion: packageJson.version,
    getMainWindow: () => mainWindow,
    onBeforeInstall: () => {
        isInstallingUpdate = true;
        forceQuit = true;
        resetSharedOrchestrator();
    },
    onInstallAborted: () => {
        isInstallingUpdate = false;
    },
});

const echoBackendToken =
    process.env.ECHO_BACKEND_TOKEN?.trim() || randomBytes(32).toString('base64url');
process.env.ECHO_BACKEND_TOKEN = echoBackendToken;

ipcMain.on('get-backend-token', (event) => {
    event.returnValue = echoBackendToken;
});

ipcMain.on('is-windows-store', (event) => {
    event.returnValue = isWindowsStore();
});

if (!isWindowsStore() && typeof electronAutoUpdater?.on === 'function') {
    electronAutoUpdater.on('before-quit-for-update', () => {
        isInstallingUpdate = true;
        forceQuit = true;
        resetSharedOrchestrator();
    });
}

protocol.registerSchemesAsPrivileged([
    { privileges: { corsEnabled: true }, scheme: 'feishin' },
    {
        privileges: {
            corsEnabled: true,
            secure: true,
            standard: true,
            stream: true,
            supportFetchAPI: true,
        },
        scheme: 'feishin-media',
    },
]);

process.on('uncaughtException', (error: any) => {
    log.error('Error in main process', error);
});

if (store.get('ignore_ssl')) {
    app.commandLine.appendSwitch('ignore-certificate-errors');
}

// From https://github.com/tutao/tutanota/commit/92c6ed27625fcf367f0fbcc755d83d7ff8fde94b
if (isLinux() && !process.argv.some((a) => a.startsWith('--password-store='))) {
    const passwordStore = store.get('password_store', 'gnome-libsecret') as string;
    app.commandLine.appendSwitch('password-store', passwordStore);
}

let powerSaveBlockerId: null | number = null;
let menuBuilder: MenuBuilder | null = null;
let currentPlaybackStatus: PlayerStatus = PlayerStatus.PAUSED;
let currentPrivateMode = false;
let currentRepeatMode: PlayerRepeat = PlayerRepeat.NONE;
let currentSidebarCollapsed = false;
let currentShuffleEnabled = false;

app.on('before-quit', () => {
    forceQuit = true;
    resetSharedOrchestrator();
    stopAnalytics();
    stopBackendServer().catch(() => {});
    log.info('App quitting', { reason: exitFromTray ? 'tray' : 'before-quit' });
});

app.on('child-process-gone', (_event, details) => {
    log.error('Child process gone', {
        exitCode: details.exitCode,
        name: details.name,
        reason: details.reason,
        serviceName: details.serviceName,
        type: details.type,
    });
});
let playbackMenuAccelerators: MenuPlaybackState['accelerators'] = {};
let inputFocused = false;

ipcMain.on('input-focus-state', (_event, focused: boolean) => {
    const next = !!focused;
    if (inputFocused === next) return;
    inputFocused = next;
    if (isMacOS()) {
        updateMainMenu();
    }
});

if (process.env.NODE_ENV === 'production' && existsSync(join(__dirname, 'index.js.map'))) {
    import('source-map-support').then((sourceMapSupport) => {
        sourceMapSupport.install();
    });
}

const isDevelopment = process.env.NODE_ENV === 'development' || process.env.DEBUG_PROD === 'true';

if (isDevelopment) {
    import('electron-debug').then((electronDebug) => {
        electronDebug.default();
    });
}

const DEVTOOLS_EXTENSION_IDS = new Set([
    'fmkadmapgofadopljbjfkapdkoienihi',
    'lmhkpmbekcpmknklioeibfkpmmfibljd',
]);

const shouldInstallDevToolsExtensions =
    isDevelopment &&
    (process.env.ELECTRON_DEVTOOLS === 'true' || Boolean(process.env.UPGRADE_EXTENSIONS));

const installExtensions = async () => {
    import('electron-devtools-installer').then((installer) => {
        const forceDownload = !!process.env.UPGRADE_EXTENSIONS;
        const extensions = ['REACT_DEVELOPER_TOOLS', 'REDUX_DEVTOOLS'];

        installer
            .installExtension(
                extensions.map((name) => installer[name]),
                { forceDownload },
            )
            .then((installedExtensions) => {
                log.info(`Installed extension: ${installedExtensions}`);
            })
            .catch(() => {
                // Ignore
            });
    });
};

const userDataPath = app.getPath('userData');

if (isDevelopment) {
    const devUserDataPath = `${userDataPath}-dev`;
    app.setPath('userData', devUserDataPath);
}

const RESOURCES_PATH = app.isPackaged
    ? path.join(path.dirname(app.getAppPath()), 'assets')
    : path.join(__dirname, '../../assets');

const getAssetPath = (...paths: string[]): string => {
    return path.join(RESOURCES_PATH, ...paths);
};

export const getMainWindow = () => {
    return mainWindow;
};

const hideMainWindowToTray = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;

    if (mainWindow.isMinimized()) {
        mainWindow.restore();
    }

    mainWindow.setSkipTaskbar(true);
    mainWindow.hide();
};

export const showMainWindow = () => {
    if (!mainWindow || mainWindow.isDestroyed()) {
        void createWindow(false);
        return;
    }

    if (mainWindow.isMinimized()) {
        mainWindow.restore();
    }

    mainWindow.setSkipTaskbar(false);
    mainWindow.show();
    mainWindow.focus();
    createWinThumbarButtons();
};

const getMainMenuState = (): MenuPlaybackState => ({
    accelerators: playbackMenuAccelerators,
    inputFocused,
    playbackStatus: currentPlaybackStatus,
    privateMode: currentPrivateMode,
    repeatMode: currentRepeatMode,
    shuffleEnabled: currentShuffleEnabled,
    sidebarCollapsed: currentSidebarCollapsed,
});

const rebuildMainMenu = () => {
    if (!menuBuilder || !mainWindow) return;

    menuBuilder.buildMenu(getMainMenuState());

    if (process.platform !== 'darwin') {
        Menu.setApplicationMenu(null);
    }
};

const updateMainMenu = () => {
    if (!menuBuilder || !mainWindow) return;

    menuBuilder.updateMenu(getMainMenuState());
};

const pendingDownloadUrls = new Set<string>();
const TAGGABLE_AUDIO_EXTS = new Set(['.flac', '.m4a', '.mka', '.mp3', '.mp4', '.ogg', '.wav']);

const embedDownloadedTrackMetadata = async (savePath: string, downloadUrl: string) => {
    const ext = path.extname(savePath).toLowerCase();
    if (!TAGGABLE_AUDIO_EXTS.has(ext)) {
        return;
    }

    let parsedUrl: URL;
    try {
        parsedUrl = new URL(downloadUrl);
    } catch {
        return;
    }

    const coverUrl = parsedUrl.searchParams.get('cover') || '';
    const title = parsedUrl.searchParams.get('title') || '';
    const artist = parsedUrl.searchParams.get('artist') || '';
    const album = parsedUrl.searchParams.get('album') || '';

    const edits: Record<string, string> = {};
    if (title) edits.title = title;
    if (artist) edits.artist = artist;
    if (album) edits.album = album;

    let artworkOp: undefined | { bytes: Uint8Array; mimeType: string; type: 'set' };
    if (/^https?:\/\//i.test(coverUrl)) {
        try {
            const response = await fetch(coverUrl, { signal: AbortSignal.timeout(8000) });
            if (response.ok) {
                const rawBuffer = Buffer.from(await response.arrayBuffer());
                const contentType =
                    response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() || '';
                if (contentType === 'image/jpeg' || contentType === 'image/png') {
                    artworkOp = { bytes: rawBuffer, mimeType: contentType, type: 'set' };
                } else {
                    const img = nativeImage.createFromBuffer(rawBuffer);
                    if (!img.isEmpty()) {
                        artworkOp = {
                            bytes: img.toJPEG(92),
                            mimeType: 'image/jpeg',
                            type: 'set',
                        };
                    }
                }
            }
        } catch (err) {
            log.warn('Failed to fetch cover art for downloaded track', {
                coverUrl,
                error: err instanceof Error ? err.message : String(err),
                savePath,
            });
        }
    }

    if (!artworkOp && Object.keys(edits).length === 0) {
        return;
    }

    try {
        const { writeFilesTags } = await import('./features/core/tag-editor/taglib-service');
        const result = await writeFilesTags([savePath], edits, [], artworkOp);
        if (!result.success) {
            log.warn('Failed to embed metadata into downloaded track', {
                failedFiles: result.failedFiles,
                savePath,
            });
        }
    } catch (err) {
        log.warn('Failed to write tags to downloaded track', {
            error: err instanceof Error ? err.message : String(err),
            savePath,
        });
    }
};

const resolveUniqueDownloadPath = (directory: string, rawFilename: string): string => {
    const baseFilename = path.basename(rawFilename || 'download') || 'download';
    const parsed = path.parse(baseFilename);
    let candidate = path.join(directory, baseFilename);
    let suffix = 1;
    while (existsSync(candidate) && suffix < 1000) {
        candidate = path.join(directory, `${parsed.name} (${suffix})${parsed.ext}`);
        suffix += 1;
    }
    return candidate;
};

export const sendToastToRenderer = ({
    message,
    type,
}: {
    message: string;
    type: 'error' | 'info' | 'success' | 'warning';
}) => {
    getMainWindow()?.webContents.send('toast-from-main', {
        message,
        type,
    });
};

let cachedWinThumbarButtons: Electron.ThumbarButton[] | null = null;

const createWinThumbarButtons = () => {
    if (!isWindows()) return;

    if (!cachedWinThumbarButtons) {
        cachedWinThumbarButtons = [
            {
                click: () => getMainWindow()?.webContents.send('renderer-player-previous'),
                icon: nativeImage.createFromPath(getAssetPath('skip-previous.png')),
                tooltip: 'Previous Track',
            },
            {
                click: () => getMainWindow()?.webContents.send('renderer-player-play-pause'),
                icon: nativeImage.createFromPath(getAssetPath('play-circle.png')),
                tooltip: 'Play/Pause',
            },
            {
                click: () => getMainWindow()?.webContents.send('renderer-player-next'),
                icon: nativeImage.createFromPath(getAssetPath('skip-next.png')),
                tooltip: 'Next Track',
            },
        ];
    }

    getMainWindow()?.setThumbarButtons(cachedWinThumbarButtons);
};

const createTray = () => {
    let trayIcon: Electron.NativeImage | string;

    if (isMacOS()) {
        const iconPath = getAssetPath('icons/IconTemplate.png');
        const icon = nativeImage.createFromPath(iconPath);
        icon.setTemplateImage(true);
        trayIcon = icon;
    } else if (isLinux()) {
        trayIcon = getAssetPath('icons/icon.png');
    } else {
        trayIcon = getAssetPath('icons/icon.ico');
    }

    tray = new Tray(trayIcon);

    const contextMenu = Menu.buildFromTemplate([
        {
            click: () => {
                getMainWindow()?.webContents.send('renderer-player-play-pause');
            },
            label: 'Play/Pause',
        },
        {
            click: () => {
                getMainWindow()?.webContents.send('renderer-player-next');
            },
            label: 'Next Track',
        },
        {
            click: () => {
                getMainWindow()?.webContents.send('renderer-player-previous');
            },
            label: 'Previous Track',
        },
        {
            click: () => {
                getMainWindow()?.webContents.send('renderer-player-stop');
            },
            label: 'Stop',
        },
        {
            type: 'separator',
        },
        {
            click: () => {
                if (mainWindow === null) createWindow(false);
                else {
                    showMainWindow();
                }
            },
            label: 'Open main window',
        },
        {
            click: () => {
                exitFromTray = true;
                app.quit();
            },
            label: 'Quit',
        },
    ]);

    if (!isMacOS()) {
        tray.on('click', () => {
            if (store.get('window_minimize_to_tray') && mainWindow?.isVisible()) {
                hideMainWindowToTray();
            } else {
                showMainWindow();
            }
        });
    }

    tray.setToolTip('OX Music');
    tray.setContextMenu(contextMenu);
};

const validateUrl = (url: string): boolean => validateExternalUrl(url);

async function createWindow(first = true): Promise<void> {
    if (shouldInstallDevToolsExtensions) {
        await installExtensions().catch((error) => log.error(error));
    }

    const nativeFrame = store.get('window_window_bar_style', 'linux') === 'linux';
    store.set('window_has_frame', nativeFrame);

    const nativeFrameConfig: Record<string, BrowserWindowConstructorOptions> = {
        linux: {
            autoHideMenuBar: true,
            frame: true,
        },
        macOS: {
            autoHideMenuBar: true,
            frame: true,
            titleBarStyle: 'default',
            trafficLightPosition: { x: 10, y: 10 },
        },
        windows: {
            autoHideMenuBar: true,
            frame: true,
        },
    };

    const savedBounds = store.get('bounds') as Rectangle | undefined;
    const workArea = (
        savedBounds && Number.isFinite(savedBounds.x) && Number.isFinite(savedBounds.y)
            ? screen.getDisplayMatching(savedBounds)
            : screen.getPrimaryDisplay()
    ).workArea;
    const windowBounds = resolveWindowBounds(savedBounds, workArea);
    const { minHeight: effectiveMinHeight, minWidth: effectiveMinWidth } =
        getEffectiveMinWindowSize(workArea);

    if (
        savedBounds &&
        (windowBounds.width !== savedBounds.width || windowBounds.height !== savedBounds.height)
    ) {
        log.warn('Clamped window bounds to display', {
            saved: savedBounds,
            windowBounds,
            workArea,
        });
    }

    // Create the browser window.
    mainWindow = new BrowserWindow({
        autoHideMenuBar: true,
        backgroundColor: store.get('theme') === 'light' ? '#ffffff' : '#000000',
        frame: false,
        icon: isWindows() ? getAssetPath('icons/icon.ico') : getAssetPath('icons/icon.png'),
        minHeight: effectiveMinHeight,
        minWidth: effectiveMinWidth,
        show: false,
        webPreferences: {
            allowRunningInsecureContent: !!store.get('ignore_ssl'),
            backgroundThrottling: false,
            contextIsolation: true,
            devTools: is.dev || process.env.OX_ENABLE_DEVTOOLS === '1',
            nodeIntegration: false,
            preload: join(__dirname, '../preload/index.js'),
            sandbox: true,
            spellcheck: false,
            webSecurity: !store.get('ignore_cors'),
        },
        ...(nativeFrame && isLinux() && nativeFrameConfig.linux),
        ...(nativeFrame && isMacOS() && nativeFrameConfig.macOS),
        ...(nativeFrame && isWindows() && nativeFrameConfig.windows),
        ...DEFAULT_WINDOW_BOUNDS,
        ...windowBounds,
    });
    mainWindow.setMinimumSize(effectiveMinWidth, effectiveMinHeight);
    lastAppliedZoomFactor = -1;
    syncWindowZoom(mainWindow);

    let displayScaleTimer: null | ReturnType<typeof setTimeout> = null;
    const scheduleDisplayScaleSync = () => {
        if (displayScaleTimer !== null) {
            clearTimeout(displayScaleTimer);
        }
        displayScaleTimer = setTimeout(() => {
            displayScaleTimer = null;
            syncWindowZoom(mainWindow);
        }, 120);
    };

    mainWindow.on('moved', scheduleDisplayScaleSync);
    mainWindow.on('maximize', scheduleDisplayScaleSync);
    mainWindow.on('unmaximize', scheduleDisplayScaleSync);
    screen.on('display-metrics-changed', scheduleDisplayScaleSync);
    screen.on('display-added', scheduleDisplayScaleSync);
    screen.on('display-removed', scheduleDisplayScaleSync);
    mainWindow.webContents.on('did-finish-load', () => {
        lastAppliedZoomFactor = -1;
        syncWindowZoom(mainWindow);
    });

    let autoFullScreenFromRenderer = false;
    let wasMaximizedBeforeAutoFs = false;
    let preAutoFsBounds: null | WindowRect = null;
    let kioskFallbackTimer: null | ReturnType<typeof setTimeout> = null;
    let externalExitCheckTimer: null | ReturnType<typeof setTimeout> = null;

    const restoreWindowAfterAutoFs = () => {
        if (!mainWindow || mainWindow.isDestroyed()) {
            return;
        }
        const savedUnmaximizedBounds = preAutoFsBounds;
        if (wasMaximizedBeforeAutoFs) {
            wasMaximizedBeforeAutoFs = false;
            preAutoFsBounds = null;
            if (!mainWindow.isMaximized()) {
                mainWindow.maximize();
            }
            return;
        }

        if (savedUnmaximizedBounds) {
            preAutoFsBounds = null;
            const win = mainWindow;
            setImmediate(() => {
                if (win.isDestroyed()) {
                    return;
                }
                if (win.isMaximized()) {
                    win.unmaximize();
                }
                const targetArea = screen.getDisplayMatching(savedUnmaximizedBounds).workArea;
                win.setBounds(clampWindowBoundsToDisplay(savedUnmaximizedBounds, targetArea));
            });
        }
    };

    electronLocalShortcut.register(mainWindow, 'Ctrl+Shift+I', () => {
        mainWindow?.webContents.openDevTools();
    });

    ipcMain.on('window-dev-tools', () => {
        mainWindow?.webContents.openDevTools();
    });

    ipcMain.on('window-maximize', () => {
        mainWindow?.maximize();
    });

    ipcMain.on('window-unmaximize', () => {
        mainWindow?.unmaximize();
    });

    const applyWindowFullScreen = (nextFullScreen: boolean) => {
        if (!mainWindow || mainWindow.isDestroyed()) {
            return;
        }
        if (kioskFallbackTimer !== null) {
            clearTimeout(kioskFallbackTimer);
            kioskFallbackTimer = null;
        }
        if (externalExitCheckTimer !== null) {
            clearTimeout(externalExitCheckTimer);
            externalExitCheckTimer = null;
        }
        if (nextFullScreen) {
            if (mainWindow.isMinimized()) {
                mainWindow.restore();
            }
            if (!mainWindow.isVisible()) {
                mainWindow.show();
            }
            if (!mainWindow.isFullScreen() && !mainWindow.isKiosk()) {
                autoFullScreenFromRenderer = true;
                wasMaximizedBeforeAutoFs = mainWindow.isMaximized();
                preAutoFsBounds = !wasMaximizedBeforeAutoFs ? mainWindow.getNormalBounds() : null;
                if (!mainWindow.isFullScreenable()) {
                    mainWindow.setFullScreenable(true);
                }
                if (isLinux() && !wasMaximizedBeforeAutoFs && !mainWindow.isMaximized()) {
                    // Expand immediately on Linux so floating/restored windows zoom to full screen before WM transition
                    mainWindow.maximize();
                }
                mainWindow.setFullScreen(true);
                if (isLinux()) {
                    kioskFallbackTimer = setTimeout(() => {
                        kioskFallbackTimer = null;
                        if (
                            autoFullScreenFromRenderer &&
                            mainWindow &&
                            !mainWindow.isDestroyed() &&
                            !mainWindow.isFullScreen() &&
                            !mainWindow.isKiosk()
                        ) {
                            mainWindow.setKiosk(true);
                        }
                    }, 350);
                }
            }
        } else {
            autoFullScreenFromRenderer = false;
            const wasKiosk = mainWindow.isKiosk();
            const wasFullScreen = mainWindow.isFullScreen();
            if (wasKiosk) {
                mainWindow.setKiosk(false);
            }
            if (wasFullScreen) {
                mainWindow.setFullScreen(false);
            }
            if (!wasFullScreen) {
                restoreWindowAfterAutoFs();
            }
        }
    };

    ipcMain.on('window-set-fullscreen', (_event, fullScreen: boolean) => {
        applyWindowFullScreen(Boolean(fullScreen));
    });

    ipcMain.handle('window-set-fullscreen-sync', (_event, fullScreen: boolean) => {
        if (!mainWindow || mainWindow.isDestroyed()) {
            return Promise.resolve(false);
        }
        const nextFullScreen = Boolean(fullScreen);
        if (!nextFullScreen) {
            applyWindowFullScreen(false);
            return Promise.resolve(false);
        }
        if (mainWindow.isFullScreen() || mainWindow.isKiosk()) {
            if (mainWindow.isMinimized()) {
                mainWindow.restore();
            }
            if (!mainWindow.isVisible()) {
                mainWindow.show();
            }
            return Promise.resolve(false);
        }

        return new Promise<boolean>((resolve) => {
            if (!mainWindow || mainWindow.isDestroyed()) {
                resolve(false);
                return;
            }
            const win = mainWindow;
            let settled = false;
            const cleanup = () => {
                if (settled) return;
                settled = true;
                clearTimeout(fallbackTimer);
                win.removeListener('enter-full-screen', onEntered);
                win.removeListener('closed', onClosed);
            };
            const onEntered = () => {
                cleanup();
                resolve(true);
            };
            const onClosed = () => {
                cleanup();
                resolve(false);
            };
            const fallbackTimer = setTimeout(() => {
                const changed =
                    autoFullScreenFromRenderer ||
                    (!win.isDestroyed() && (win.isFullScreen() || win.isKiosk()));
                cleanup();
                resolve(changed);
            }, 220);

            win.on('enter-full-screen', onEntered);
            win.once('closed', onClosed);
            applyWindowFullScreen(true);
        });
    });

    ipcMain.handle('window-is-fullscreen', () => {
        return Boolean(
            mainWindow &&
            !mainWindow.isDestroyed() &&
            (mainWindow.isFullScreen() || mainWindow.isKiosk()),
        );
    });

    ipcMain.on('window-minimize', () => {
        if (store.get('window_minimize_to_tray') === true) {
            log.info('Main window minimized to tray');
            hideMainWindowToTray();
        } else {
            mainWindow?.minimize();
        }
    });

    ipcMain.on('window-close', () => {
        mainWindow?.close();
    });

    ipcMain.on('window-quit', () => {
        log.info('App quitting', { reason: 'window-quit' });
        stopBackendServer().catch(() => {});
        shutdownServer();
        mainWindow?.close();
        app.exit();
    });

    ipcMain.handle('window-clear-cache', async () => {
        return mainWindow?.webContents.session.clearCache();
    });

    ipcMain.on('app-restart', () => {
        // Fix for .AppImage
        if (process.env.APPIMAGE) {
            app.exit();
            app.relaunch({
                args: process.argv.slice(1).concat(['--appimage-extract-and-run']),
                execPath: process.env.APPIMAGE,
            });
            app.exit(0);
        } else {
            app.relaunch();
            app.exit(0);
        }
    });

    ipcMain.on('global-media-keys-enable', () => {
        enableMediaKeys(mainWindow);
    });

    ipcMain.on('global-media-keys-disable', () => {
        disableMediaKeys();
    });

    ipcMain.on('download-url', (event, url: string) => {
        if (typeof url !== 'string' || !validateUrl(url)) {
            log.warn('Rejected invalid download URL', { url });
            sendToastToRenderer({
                message: 'Invalid download URL',
                type: 'error',
            });
            return;
        }

        const targetWindow = BrowserWindow.fromWebContents(event.sender) ?? mainWindow;
        if (!targetWindow || targetWindow.isDestroyed()) {
            log.warn('Cannot start download without active window', { url });
            return;
        }

        if (pendingDownloadUrls.size > 100) {
            pendingDownloadUrls.clear();
        }
        pendingDownloadUrls.add(url);
        targetWindow.webContents.downloadURL(url);
    });

    const globalMediaKeysEnabled = store.get('global_media_hotkeys', isMacOS()) as boolean;

    if (globalMediaKeysEnabled && !isLinux()) {
        enableMediaKeys(mainWindow);
    }

    const startWindowMinimized = store.get('window_start_minimized', false) as boolean;

    mainWindow.on('ready-to-show', () => {
        // mainWindow.show()

        if (!mainWindow) {
            throw new Error('"mainWindow" is not defined');
        }

        if (!first || !startWindowMinimized) {
            const maximized = store.get('maximized');
            const fullScreen = store.get('fullscreen');

            if (maximized) {
                mainWindow.maximize();
            }
            if (fullScreen) {
                mainWindow.setFullScreen(true);
            }

            mainWindow.show();
            // Re-apply after mapping so Linux Wayland compositors honor xdg_toplevel min size
            syncWindowZoom(mainWindow);
            createWinThumbarButtons();
        }

        log.info('Main window created', { startMinimized: startWindowMinimized && first });
    });

    mainWindow.webContents.on('render-process-gone', (_event, details) => {
        log.error('Renderer process gone', {
            exitCode: details.exitCode,
            reason: details.reason,
        });
    });

    mainWindow.webContents.on('unresponsive', () => {
        log.error('Renderer process unresponsive');
    });

    mainWindow.on('swipe', (_event, direction) => {
        if (direction === 'right' && mainWindow?.webContents.navigationHistory.canGoForward()) {
            mainWindow.webContents.navigationHistory.goForward();
        } else if (direction === 'left' && mainWindow?.webContents.navigationHistory.canGoBack()) {
            mainWindow.webContents.navigationHistory.goBack();
        }
    });

    mainWindow.on('enter-full-screen', () => {
        if (kioskFallbackTimer !== null) {
            clearTimeout(kioskFallbackTimer);
            kioskFallbackTimer = null;
        }
    });

    mainWindow.on('leave-full-screen', () => {
        if (autoFullScreenFromRenderer) {
            if (externalExitCheckTimer !== null) {
                clearTimeout(externalExitCheckTimer);
            }
            const win = mainWindow;
            externalExitCheckTimer = setTimeout(() => {
                externalExitCheckTimer = null;
                if (
                    !win ||
                    win.isDestroyed() ||
                    !autoFullScreenFromRenderer ||
                    kioskFallbackTimer !== null ||
                    win.isFullScreen() ||
                    win.isKiosk() ||
                    win.isMaximized()
                ) {
                    return;
                }
                autoFullScreenFromRenderer = false;
                restoreWindowAfterAutoFs();
                win.webContents.send('window-external-exit-fullscreen');
            }, 160);
            return;
        }
        restoreWindowAfterAutoFs();
    });

    let minSizeClampTimer: null | ReturnType<typeof setTimeout> = null;
    mainWindow.on('resize', () => {
        if (minSizeClampTimer !== null) {
            clearTimeout(minSizeClampTimer);
        }
        minSizeClampTimer = setTimeout(() => {
            minSizeClampTimer = null;
            if (
                !mainWindow ||
                mainWindow.isDestroyed() ||
                mainWindow.isMinimized() ||
                mainWindow.isMaximized() ||
                mainWindow.isFullScreen() ||
                mainWindow.isKiosk()
            ) {
                return;
            }
            const [width, height] = mainWindow.getSize();
            const currentWorkArea = screen.getDisplayMatching(mainWindow.getBounds()).workArea;
            const { minHeight, minWidth } = getEffectiveMinWindowSize(currentWorkArea);
            if (width < minWidth || height < minHeight) {
                mainWindow.setMinimumSize(minWidth, minHeight);
                mainWindow.setSize(Math.max(width, minWidth), Math.max(height, minHeight));
            }
        }, 80);
    });

    mainWindow.on('closed', () => {
        log.info('Main window closed');
        if (minSizeClampTimer !== null) {
            clearTimeout(minSizeClampTimer);
            minSizeClampTimer = null;
        }
        if (kioskFallbackTimer !== null) {
            clearTimeout(kioskFallbackTimer);
            kioskFallbackTimer = null;
        }
        if (externalExitCheckTimer !== null) {
            clearTimeout(externalExitCheckTimer);
            externalExitCheckTimer = null;
        }
        if (displayScaleTimer !== null) {
            clearTimeout(displayScaleTimer);
            displayScaleTimer = null;
        }
        screen.removeListener('display-metrics-changed', scheduleDisplayScaleSync);
        screen.removeListener('display-added', scheduleDisplayScaleSync);
        screen.removeListener('display-removed', scheduleDisplayScaleSync);
        lastAppliedZoomFactor = -1;
        ipcMain.removeHandler('window-clear-cache');
        ipcMain.removeHandler('window-is-fullscreen');
        ipcMain.removeHandler('window-set-fullscreen-sync');
        ipcMain.removeAllListeners('window-set-fullscreen');
        autoFullScreenFromRenderer = false;
        wasMaximizedBeforeAutoFs = false;
        preAutoFsBounds = null;
        mainWindow = null;
    });

    mainWindow.on('close', (event) => {
        if (mainWindow) {
            const bounds =
                autoFullScreenFromRenderer && preAutoFsBounds
                    ? preAutoFsBounds
                    : mainWindow.getNormalBounds();
            store.set(
                'bounds',
                clampWindowBoundsToDisplay(bounds, screen.getDisplayMatching(bounds).workArea),
            );
            store.set(
                'maximized',
                autoFullScreenFromRenderer ? wasMaximizedBeforeAutoFs : mainWindow.isMaximized(),
            );
            // Do not persist transient fullscreen entered automatically by the lyrics overlay
            store.set(
                'fullscreen',
                autoFullScreenFromRenderer
                    ? false
                    : mainWindow.isFullScreen() || mainWindow.isKiosk(),
            );
        }

        if (
            !exitFromTray &&
            !isInstallingUpdate &&
            !forceQuit &&
            store.get('window_exit_to_tray')
        ) {
            event.preventDefault();
            log.info('Main window hidden to tray');
            hideMainWindowToTray();
        }

        if (forceQuit && !isInstallingUpdate) {
            log.info('App quitting', { reason: 'forceQuit' });
            app.exit();
        }
    });

    mainWindow.on('minimize', () => {
        if (store.get('window_minimize_to_tray') === true) {
            log.info('Main window minimized to tray');
            setImmediate(() => {
                hideMainWindowToTray();
            });
        }
    });

    if (isWindows()) {
        app.setAppUserModelId('org.jeffvli.feishin');
    }

    menuBuilder = new MenuBuilder(mainWindow, showMainWindow);
    rebuildMainMenu();

    // Open URLs in the user's browser
    mainWindow.webContents.setWindowOpenHandler((edata) => {
        if (validateUrl(edata.url)) {
            void shell.openExternal(edata.url).catch((error) => {
                log.warn('Failed to open external URL', { error });
            });
        }
        return { action: 'deny' };
    });

    const rendererTarget = resolveRendererTarget({
        argv: process.argv,
        envRendererUrl: process.env['ELECTRON_RENDERER_URL'],
        isDev: is.dev,
    });
    const rendererFilePath = join(__dirname, '../renderer/index.html');
    const navigationOptions = {
        devRendererUrl: rendererTarget.kind === 'url' ? rendererTarget.url : undefined,
        rendererFileUrl: pathToFileURL(rendererFilePath).href,
    };

    const guardNavigation = (event: Electron.Event, targetUrl: string) => {
        if (isAllowedNavigationUrl(targetUrl, navigationOptions)) {
            return;
        }
        event.preventDefault();
        log.warn('Blocked off-origin renderer navigation', { targetUrl });
        if (validateUrl(targetUrl)) {
            void shell.openExternal(targetUrl).catch((error) => {
                log.warn('Failed to open blocked navigation externally', { error });
            });
        }
    };
    mainWindow.webContents.on('will-navigate', guardNavigation);
    mainWindow.webContents.on('will-redirect', guardNavigation);

    mainWindow.webContents.session.setDisplayMediaRequestHandler((_request, callback) => {
        if (!canHandleVisualizerDisplayMedia()) {
            callback({});
            return;
        }

        if (!isMacOS()) {
            callback({ audio: 'loopback' });
            return;
        }

        desktopCapturer
            .getSources({ thumbnailSize: { height: 0, width: 0 }, types: ['screen'] })
            .then((sources) => {
                const source = sources[0];
                if (!source) {
                    callback({});
                    return;
                }

                callback({ audio: 'loopback', video: source });
            })
            .catch((err) => {
                log.warn('desktopCapturer.getSources failed', err);
                callback({});
            });
    });

    updaterController.registerIpcHandlers();
    updaterController.startOnLaunch();

    const theme = store.get('theme') as TitleTheme | undefined;
    nativeTheme.themeSource = theme || 'dark';

    // HMR for renderer base on electron-vite cli, or opt-in --live-url for trusted LAN testing.
    // Normal launches always load the bundled renderer HTML file.
    if (rendererTarget.invalidLiveUrl !== undefined) {
        log.warn('Ignoring invalid --live-url argument; falling back to bundled renderer', {
            liveUrl: rendererTarget.invalidLiveUrl,
        });
    }
    if (rendererTarget.kind === 'url') {
        if (rendererTarget.source === 'live-arg') {
            log.info('Loading live renderer URL', { url: rendererTarget.url });
        }
        mainWindow.loadURL(rendererTarget.url);
    } else {
        mainWindow.loadFile(rendererFilePath);
    }
}

// Only allow hardware media key handling if:
// 1. The "Enable Media Session" setting is enabled
// 2. The playback type is WEB (mpv not supported)
// 3. The platform is not Linux (because we are using mpris instead)
const enableMediaSession = store.get('mediaSession', isWindows()) as boolean;
const playbackType = store.get('playbackType', PlayerType.WEB) as PlayerType;
const shouldDisableMediaFeatures =
    isLinux() || !enableMediaSession || playbackType !== PlayerType.WEB;

const chromiumDisabledFeatures: string[] = [];
// Fractional scaling on Wayland: https://github.com/jeffvli/feishin/issues/1271#issuecomment-4063326712
// Also disable GlobalShortcutsPortal on Linux so Chromium/Electron does not show GNOME's
// "Add Keyboard Shortcuts" system prompt on startup (Linux hardware media keys use MPRIS).
if (isLinux()) {
    chromiumDisabledFeatures.push('WaylandFractionalScaleV1', 'GlobalShortcutsPortal');
}
if (shouldDisableMediaFeatures) {
    chromiumDisabledFeatures.push('HardwareMediaKeyHandling', 'MediaSessionService');
}

if (chromiumDisabledFeatures.length > 0) {
    app.commandLine.appendSwitch('disable-features', chromiumDisabledFeatures.join(','));
}

const existingEnabledFeatures = app.commandLine
    .getSwitchValue('enable-features')
    .split(',')
    .filter(Boolean);
const chromiumEnabledFeatures = [
    ...new Set([
        'EarlyEstablishGpuChannel',
        'EstablishGpuChannelAsync',
        ...existingEnabledFeatures,
    ]),
];
app.commandLine.appendSwitch('enable-features', chromiumEnabledFeatures.join(','));

// https://github.com/electron/electron/issues/46538#issuecomment-2808806722
if (isLinux()) {
    app.commandLine.appendSwitch('gtk-version', '3');
}

// Enable garbage collection API
app.commandLine.appendSwitch('js-flags', '--expose-gc');

// Must duplicate with the one in renderer process settings.store.ts
enum BindingActions {
    GLOBAL_SEARCH = 'globalSearch',
    LOCAL_SEARCH = 'localSearch',
    MUTE = 'volumeMute',
    NEXT = 'next',
    NEXT_ALBUM = 'nextAlbum',
    PAUSE = 'pause',
    PLAY = 'play',
    PLAY_PAUSE = 'playPause',
    PREVIOUS = 'previous',
    PREVIOUS_ALBUM = 'previousAlbum',
    SHUFFLE = 'toggleShuffle',
    SKIP_BACKWARD = 'skipBackward',
    SKIP_FORWARD = 'skipForward',
    STOP = 'stop',
    TOGGLE_FULLSCREEN_PLAYER = 'toggleFullscreenPlayer',
    TOGGLE_QUEUE = 'toggleQueue',
    TOGGLE_REPEAT = 'toggleRepeat',
    VOLUME_DOWN = 'volumeDown',
    VOLUME_UP = 'volumeUp',
}

const getMenuAccelerator = (
    data: Record<BindingActions, { allowGlobal: boolean; hotkey: string; isGlobal: boolean }>,
    action: BindingActions,
) => {
    const hotkey = data[action]?.hotkey;

    if (!hotkey) return undefined;

    return hotkeyToElectronAccelerator(hotkey);
};

const HOTKEY_ACTIONS: Record<BindingActions, () => void> = {
    [BindingActions.GLOBAL_SEARCH]: () => {},
    [BindingActions.LOCAL_SEARCH]: () => {},
    [BindingActions.MUTE]: () => getMainWindow()?.webContents.send('renderer-player-volume-mute'),
    [BindingActions.NEXT]: () => getMainWindow()?.webContents.send('renderer-player-next'),
    [BindingActions.NEXT_ALBUM]: () =>
        getMainWindow()?.webContents.send('renderer-player-next-album'),
    [BindingActions.PAUSE]: () => getMainWindow()?.webContents.send('renderer-player-pause'),
    [BindingActions.PLAY]: () => getMainWindow()?.webContents.send('renderer-player-play'),
    [BindingActions.PLAY_PAUSE]: () =>
        getMainWindow()?.webContents.send('renderer-player-play-pause'),
    [BindingActions.PREVIOUS]: () => getMainWindow()?.webContents.send('renderer-player-previous'),
    [BindingActions.PREVIOUS_ALBUM]: () =>
        getMainWindow()?.webContents.send('renderer-player-previous-album'),
    [BindingActions.SHUFFLE]: () =>
        getMainWindow()?.webContents.send('renderer-player-toggle-shuffle'),
    [BindingActions.SKIP_BACKWARD]: () =>
        getMainWindow()?.webContents.send('renderer-player-skip-backward'),
    [BindingActions.SKIP_FORWARD]: () =>
        getMainWindow()?.webContents.send('renderer-player-skip-forward'),
    [BindingActions.STOP]: () => getMainWindow()?.webContents.send('renderer-player-stop'),
    [BindingActions.TOGGLE_FULLSCREEN_PLAYER]: () => {},
    [BindingActions.TOGGLE_QUEUE]: () => {},
    [BindingActions.TOGGLE_REPEAT]: () =>
        getMainWindow()?.webContents.send('renderer-player-toggle-repeat'),
    [BindingActions.VOLUME_DOWN]: () =>
        getMainWindow()?.webContents.send('renderer-player-volume-down'),
    [BindingActions.VOLUME_UP]: () =>
        getMainWindow()?.webContents.send('renderer-player-volume-up'),
};

const ALLOWED_BINDING_ACTIONS = new Set<string>(Object.values(BindingActions));
let hasRegisteredGlobalShortcuts = false;

ipcMain.on('set-global-shortcuts', (_event, rawData: unknown) => {
    const validated = validateGlobalShortcutsPayload(rawData, ALLOWED_BINDING_ACTIONS);
    if (!validated) {
        log.warn('Blocked invalid set-global-shortcuts payload');
        return;
    }
    const data = validated as Record<
        BindingActions,
        { allowGlobal: boolean; hotkey: string; isGlobal: boolean }
    >;
    const globalEntries = Object.keys(data).filter((shortcut) => {
        const entry = data[shortcut as BindingActions];
        return Boolean(entry?.isGlobal && entry.hotkey && entry.hotkey !== '');
    });

    // Avoid touching X11/Wayland globalShortcut portal APIs on startup when no global shortcuts exist
    if (hasRegisteredGlobalShortcuts) {
        globalShortcut.unregisterAll();
        hasRegisteredGlobalShortcuts = false;
    }

    for (const shortcut of globalEntries) {
        const accelerator = hotkeyToElectronAccelerator(data[shortcut as BindingActions].hotkey);
        if (!accelerator) {
            continue;
        }

        const handler = HOTKEY_ACTIONS[shortcut as BindingActions];
        if (!handler) {
            continue;
        }

        globalShortcut.register(accelerator, handler);
        hasRegisteredGlobalShortcuts = true;
    }

    playbackMenuAccelerators = {
        globalSearch: getMenuAccelerator(data, BindingActions.GLOBAL_SEARCH),
        next: getMenuAccelerator(data, BindingActions.NEXT),
        pause: getMenuAccelerator(data, BindingActions.PAUSE),
        play: getMenuAccelerator(data, BindingActions.PLAY),
        playPause: getMenuAccelerator(data, BindingActions.PLAY_PAUSE),
        previous: getMenuAccelerator(data, BindingActions.PREVIOUS),
        repeat: getMenuAccelerator(data, BindingActions.TOGGLE_REPEAT),
        seekBackward: getMenuAccelerator(data, BindingActions.SKIP_BACKWARD),
        seekForward: getMenuAccelerator(data, BindingActions.SKIP_FORWARD),
        shuffle: getMenuAccelerator(data, BindingActions.SHUFFLE),
        stop: getMenuAccelerator(data, BindingActions.STOP),
        volumeDown: getMenuAccelerator(data, BindingActions.VOLUME_DOWN),
        volumeUp: getMenuAccelerator(data, BindingActions.VOLUME_UP),
    };

    if (isMacOS()) {
        rebuildMainMenu();
    }

    const globalMediaKeysEnabled = store.get('global_media_hotkeys', isMacOS()) as boolean;

    if (globalMediaKeysEnabled && !isLinux()) {
        enableMediaKeys(mainWindow);
    }
});

ipcMain.handle('power-save-blocker-start', (_event, { full }: { full: boolean }) => {
    if (powerSaveBlockerId !== null) {
        return powerSaveBlockerId;
    }

    powerSaveBlockerId = powerSaveBlocker.start(
        full ? 'prevent-display-sleep' : 'prevent-app-suspension',
    );
    return powerSaveBlockerId;
});

ipcMain.handle('power-save-blocker-stop', () => {
    if (powerSaveBlockerId !== null) {
        const stopped = powerSaveBlocker.stop(powerSaveBlockerId);
        powerSaveBlockerId = null;
        return stopped;
    }
    return false;
});

ipcMain.handle('power-save-blocker-is-started', () => {
    return powerSaveBlockerId !== null && powerSaveBlocker.isStarted(powerSaveBlockerId);
});

ipcMain.handle('get-system-username', () => {
    try {
        return os.userInfo().username || '';
    } catch {
        return process.env.USER || process.env.USERNAME || '';
    }
});

app.on('window-all-closed', () => {
    if (hasRegisteredGlobalShortcuts || !isLinux()) {
        globalShortcut.unregisterAll();
        hasRegisteredGlobalShortcuts = false;
    }
    // Respect the OSX convention of having the application in memory even
    // after all windows have been closed
    if (isMacOS()) {
        mainWindow = null;
    } else {
        app.quit();
    }
});

const FONT_HEADERS = new Set([
    'font/collection',
    'font/otf',
    'font/sfnt',
    'font/ttf',
    'font/woff',
    'font/woff2',
]);

const bytesToInt = (array: Uint8Array, length: number): number => {
    let value = 0;
    for (let i = 0; i < length; i++) {
        value = (value << 8) + array[i];
    }

    return value;
};

const FONT_FOUR_BYTE_MAGIC_NUMBERS = new Set([
    0x4f54544f, // font/otf
    0x774f4632, // font/woff2
    0x774f4646, // font/woff
]);

const FONT_FIVE_BYTE_MAGIC_NUMBERS = new Set([
    0x0001000000, // ttf, collection, sfnt
]);

const singleInstance = isDevelopment ? true : app.requestSingleInstanceLock();

if (!singleInstance) {
    app.quit();
} else {
    app.on('second-instance', () => {
        if (mainWindow) {
            showMainWindow();
        }
    });

    app.whenReady()
        .then(async () => {
            await initializeLocalLibraryConfig(
                path.join(app.getPath('userData'), 'local-library-roots.json'),
            );
            startBackendServer().catch((error) => {
                log.error('Failed to start Echo backend server', error);
            });
            initAnalytics();

            log.info('App ready', {
                arch: process.arch,
                electron: process.versions.electron,
                ignoreCors: !!store.get('ignore_cors'),
                ignoreSsl: !!store.get('ignore_ssl'),
                platform: process.platform,
                version: packageJson.version,
            });

            protocol.handle('feishin', async () => {
                const filePath = store.get('local_font_path');
                if (typeof filePath !== 'string') {
                    getMainWindow()?.webContents.send('custom-font-error', filePath);

                    return new Response(null, {
                        status: 403,
                        statusText: 'Forbidden',
                    });
                }

                const response = await net.fetch('file:' + filePath);
                const contentType = response.headers.get('content-type');

                // On Linux, the mime type is included in the response header
                // In this case, we can forward the response with no further processing
                if (contentType && FONT_HEADERS.has(contentType)) {
                    return response;
                }

                // Otherwise, let's check the magic number to see if
                // the file is a font type. This is either four or five bytes
                const payload = await response.arrayBuffer();
                const magicNumber = new Uint8Array(payload.slice(0, 5));
                const fiveHex = bytesToInt(magicNumber, 5);
                const fourHex = bytesToInt(magicNumber, 4);

                if (
                    FONT_FIVE_BYTE_MAGIC_NUMBERS.has(fiveHex) ||
                    FONT_FOUR_BYTE_MAGIC_NUMBERS.has(fourHex)
                ) {
                    // We have to create a new response with the payload, since it has been read now
                    return new Response(payload, {
                        headers: response.headers,
                    });
                }

                getMainWindow()?.webContents.send('custom-font-error', filePath);

                return new Response(null, {
                    status: 403,
                    statusText: 'Forbidden',
                });
            });

            protocol.handle('feishin-media', async (request) => {
                try {
                    const parsed = new URL(request.url);
                    if (parsed.hostname !== 'motion-cover') {
                        return new Response(null, { status: 404 });
                    }
                    const filename = parsed.pathname.replace(/^\/+/, '');
                    const filePath = getMotionCoverFilePath(filename);
                    if (!filePath) {
                        return new Response(null, { status: 404 });
                    }

                    const fileStat = await fsStat(filePath);
                    const totalSize = fileStat.size;
                    if (totalSize <= 0) {
                        return new Response(null, { status: 404 });
                    }
                    const rangeHeader = request.headers.get('range');

                    const baseHeaders: Record<string, string> = {
                        'Accept-Ranges': 'bytes',
                        'Cache-Control': 'public, max-age=31536000, immutable',
                        'Content-Type': 'video/mp4',
                    };

                    if (rangeHeader) {
                        const match = rangeHeader.match(/^bytes=(\d*)-(\d*)$/);
                        if (!match || (!match[1] && !match[2])) {
                            return new Response(null, {
                                headers: { 'Content-Range': `bytes */${totalSize}` },
                                status: 416,
                            });
                        }

                        let start: number;
                        let end: number;
                        if (!match[1]) {
                            const suffixLength = Number(match[2]);
                            if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
                                return new Response(null, {
                                    headers: { 'Content-Range': `bytes */${totalSize}` },
                                    status: 416,
                                });
                            }
                            start = Math.max(0, totalSize - suffixLength);
                            end = totalSize - 1;
                        } else {
                            start = Number(match[1]);
                            end = match[2]
                                ? Math.min(Number(match[2]), totalSize - 1)
                                : totalSize - 1;
                        }
                        if (
                            Number.isNaN(start) ||
                            Number.isNaN(end) ||
                            start > end ||
                            start >= totalSize
                        ) {
                            return new Response(null, {
                                headers: { 'Content-Range': `bytes */${totalSize}` },
                                status: 416,
                            });
                        }

                        const headers = {
                            ...baseHeaders,
                            'Content-Length': String(end - start + 1),
                            'Content-Range': `bytes ${start}-${end}/${totalSize}`,
                        };

                        if (request.method === 'HEAD') {
                            return new Response(null, { headers, status: 206 });
                        }

                        const stream = Readable.toWeb(
                            createReadStream(filePath, { end, start }),
                        ) as unknown as BodyInit;
                        return new Response(stream, { headers, status: 206 });
                    }

                    const headers = {
                        ...baseHeaders,
                        'Content-Length': String(totalSize),
                    };
                    if (request.method === 'HEAD') {
                        return new Response(null, { headers, status: 200 });
                    }

                    const stream = Readable.toWeb(
                        createReadStream(filePath),
                    ) as unknown as BodyInit;
                    return new Response(stream, { headers, status: 200 });
                } catch {
                    return new Response(null, { status: 500 });
                }
            });

            // Chromium 43 enforces Local Network Access: a request from the file:// renderer
            // to a private address needs this permission, which is denied without a handler,
            // so a server on a LAN address cannot be reached at all (jeffvli/feishin#2430).
            const ALLOWED_PERMISSIONS = new Set([
                'local-fonts',
                'local-network',
                'local-network-access',
                'loopback-network',
                'speaker-selection',
            ]);
            session.defaultSession.setPermissionCheckHandler((_wc, permission) =>
                ALLOWED_PERMISSIONS.has(permission),
            );
            session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) =>
                callback(ALLOWED_PERMISSIONS.has(permission)),
            );

            if (!shouldInstallDevToolsExtensions) {
                for (const extension of session.defaultSession.extensions.getAllExtensions()) {
                    if (DEVTOOLS_EXTENSION_IDS.has(extension.id)) {
                        session.defaultSession.extensions.removeExtension(extension.id);
                    }
                }
            }

            const scriptSrc = is.dev
                ? "script-src 'self' 'wasm-unsafe-eval' 'unsafe-inline'"
                : "script-src 'self' 'wasm-unsafe-eval'";
            session.defaultSession.webRequest.onHeadersReceived(
                { types: ['mainFrame', 'subFrame'], urls: ['<all_urls>'] },
                (details, callback) => {
                    callback({
                        responseHeaders: {
                            ...details.responseHeaders,
                            'Content-Security-Policy': [
                                `${scriptSrc}; style-src 'self' 'unsafe-inline'; font-src 'self' feishin: data:; media-src 'self' feishin-media: http: https: data: blob:; img-src 'self' feishin: feishin-media: http: https: data: blob:; connect-src 'self' feishin-media: http: https: ws: wss:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; default-src 'self';`,
                            ],
                        },
                    });
                },
            );

            session.defaultSession.on('will-download', (_event, item) => {
                const urlChain = item.getURLChain();
                const matchedUrl =
                    urlChain.find((u) => pendingDownloadUrls.has(u)) ||
                    (pendingDownloadUrls.has(item.getURL()) ? item.getURL() : undefined);

                if (!matchedUrl) {
                    return;
                }
                pendingDownloadUrls.delete(matchedUrl);

                if (item.getMimeType() === 'application/json') {
                    const failedName = path.basename(item.getFilename() || 'song');
                    item.cancel();
                    log.error('Rejected JSON error response during download', {
                        filename: failedName,
                        url: matchedUrl,
                    });
                    sendToastToRenderer({
                        message: `Download failed: ${failedName}`,
                        type: 'error',
                    });
                    return;
                }

                const downloadsDir = app.getPath('downloads');
                const filename = path.basename(item.getFilename() || 'track.m4a');
                const savePath = resolveUniqueDownloadPath(downloadsDir, filename);
                item.setSavePath(savePath);

                item.once('done', (_doneEvent, state) => {
                    const savedFilename = path.basename(savePath);
                    if (state === 'completed') {
                        void (async () => {
                            await embedDownloadedTrackMetadata(savePath, matchedUrl);
                            log.info('Download completed', { filename: savedFilename, savePath });
                            sendToastToRenderer({
                                message: `Downloaded ${savedFilename}`,
                                type: 'success',
                            });
                        })();
                    } else if (state !== 'cancelled') {
                        log.error('Download failed', { filename: savedFilename, savePath, state });
                        sendToastToRenderer({
                            message: `Download failed: ${savedFilename}`,
                            type: 'error',
                        });
                    }
                });
            });

            createWindow();
            if (store.get('window_enable_tray', true)) {
                createTray();
            }
            app.on('activate', () => {
                // On macOS it's common to re-create a window in the app when the
                // dock icon is clicked and there are no other windows open.
                if (mainWindow === null) createWindow(false);
                else if (!mainWindow.isVisible() || mainWindow.isMinimized()) {
                    showMainWindow();
                }
            });
        })
        .catch((error) => log.error(error));
}

// Register 'open-item' handler globally, ensuring it is only registered once
if (!ipcMain.eventNames().includes('open-item')) {
    ipcMain.handle('open-item', async (_event, targetPath: string) => {
        const logDir = path.dirname(log.transports.file.getFile().path);
        const safePath = await assertAllowedLocalPath(targetPath, {
            extraAllowedDirs: [app.getPath('userData'), logDir],
            requireFile: false,
            roots: getSavedLocalRoots(),
        });
        await new Promise<void>((resolve, reject) => {
            access(safePath, constants.F_OK, (error) => {
                if (error) {
                    reject(error);
                    return;
                }

                shell.showItemInFolder(safePath);
                resolve();
            });
        });
    });
}

// Register 'open-application-directory' handler globally, ensuring it is only registered once
if (!ipcMain.eventNames().includes('open-application-directory')) {
    ipcMain.handle('open-application-directory', async () => {
        const userDataPath = app.getPath('userData');
        shell.openPath(userDataPath);
    });
}

ipcMain.on('update-playback', (_event, status: unknown) => {
    if (!isValidPlayerStatus(status)) return;
    currentPlaybackStatus = status as PlayerStatus;
    notifyAnalyticsPlayback(status === PlayerStatus.PLAYING);

    if (!isMacOS()) return;

    updateMainMenu();
});

ipcMain.on('update-repeat', (_event, repeat: unknown) => {
    if (!isValidPlayerRepeat(repeat)) return;
    currentRepeatMode = repeat as PlayerRepeat;

    if (!isMacOS()) return;

    updateMainMenu();
});

ipcMain.on('update-shuffle', (_event, shuffle: unknown) => {
    if (typeof shuffle !== 'boolean') return;
    currentShuffleEnabled = shuffle;

    if (!isMacOS()) return;

    updateMainMenu();
});

ipcMain.on('update-private-mode', (_event, privateMode: unknown) => {
    if (typeof privateMode !== 'boolean') return;
    currentPrivateMode = privateMode;

    if (!isMacOS()) return;

    updateMainMenu();
});

ipcMain.on('update-sidebar-collapsed', (_event, collapsedSidebar: unknown) => {
    if (typeof collapsedSidebar !== 'boolean') return;
    currentSidebarCollapsed = collapsedSidebar;

    if (!isMacOS()) return;

    updateMainMenu();
});
