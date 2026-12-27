import { ipcRenderer, type IpcRendererEvent, webFrame } from 'electron';

import type { FeedbackClientMeta } from '../shared/types/feedback';
import type {
    ArtworkOp,
    BatchProgress,
    ReadLocalImageResult,
    ReadSongMetadataBatchResult,
    TagValue,
    WriteSongTagsBatchResult,
} from '../shared/types/tag-editor';
import type {
    AppUpdateCheckResult,
    AppUpdateDownloadResult,
    AppUpdateState,
} from '../shared/types/types';

import {
    disableAutoUpdates as envDisableAutoUpdates,
    isLinux,
    isMacOS,
    isWindows,
} from '../main/env';

let cachedBackendToken: null | string = null;

const getBackendToken = (): string => {
    if (cachedBackendToken !== null) {
        return cachedBackendToken;
    }
    try {
        cachedBackendToken = String(ipcRenderer.sendSync('get-backend-token') || '');
    } catch {
        cachedBackendToken = '';
    }
    return cachedBackendToken;
};

let cachedWindowsStore: boolean | null = null;

const isWindowsStore = (): boolean => {
    if (cachedWindowsStore !== null) {
        return cachedWindowsStore;
    }
    if (typeof process !== 'undefined' && typeof process.windowsStore === 'boolean') {
        cachedWindowsStore = process.windowsStore;
        return cachedWindowsStore;
    }
    cachedWindowsStore = Boolean(ipcRenderer.sendSync('is-windows-store'));
    return cachedWindowsStore;
};

const disableAutoUpdates = (): boolean => {
    return Boolean(envDisableAutoUpdates() || isWindowsStore());
};

const openItem = async (path: string) => {
    return ipcRenderer.invoke('open-item', path);
};

const cancelReadSongMetadata = (): void => {
    ipcRenderer.invoke('cancel-read-song-metadata');
};

const readSongMetadataBatch = (filePaths: string[]): Promise<ReadSongMetadataBatchResult> => {
    return ipcRenderer.invoke('read-song-metadata-batch', filePaths);
};

const writeSongTagsBatch = (
    filePaths: string[],
    edits: Record<string, TagValue>,
    removed: string[],
    artworkOp?: ArtworkOp,
): Promise<WriteSongTagsBatchResult> => {
    return ipcRenderer.invoke('write-song-tags-batch', filePaths, edits, removed, artworkOp);
};

const onBatchProgress = (cb: (event: IpcRendererEvent, data: BatchProgress) => void) => {
    ipcRenderer.on('batch-progress', cb);
};

const offBatchProgress = (cb: (event: IpcRendererEvent, data: BatchProgress) => void) => {
    ipcRenderer.removeListener('batch-progress', cb);
};

const readLocalImage = (filePath: string): Promise<ReadLocalImageResult> => {
    return ipcRenderer.invoke('read-local-image', filePath);
};

const openApplicationDirectory = async () => {
    return ipcRenderer.invoke('open-application-directory');
};

const getCustomCss = async (): Promise<
    | undefined
    | {
          content: string;
          exists: boolean;
          path?: string;
      }
> => {
    return ipcRenderer.invoke('custom-css-get');
};

const saveCustomCss = async (content: string) => {
    return ipcRenderer.invoke('custom-css-save', { content });
};

const openCustomCssFolder = async () => {
    return ipcRenderer.invoke('custom-css-open-folder');
};

const openLogsFolder = async () => {
    return ipcRenderer.invoke('logger-open-folder');
};

const localGetSources = async (): Promise<{ musicPath: string; roots: string[] }> => {
    return ipcRenderer.invoke('local-get-sources');
};

const localSelectFolders = async (): Promise<{
    added: string[];
    canceled: boolean;
    roots: string[];
}> => {
    return ipcRenderer.invoke('local-select-folders');
};

const localSelectFiles = async (): Promise<{
    added: string[];
    canceled: boolean;
    roots: string[];
}> => {
    return ipcRenderer.invoke('local-select-files');
};

const localAddDefaultMusic = async (): Promise<{ musicPath: string; roots: string[] }> => {
    return ipcRenderer.invoke('local-add-default-music');
};

const localRemoveSource = async (sourcePath: string): Promise<{ roots: string[] }> => {
    return ipcRenderer.invoke('local-remove-source', sourcePath);
};

const localRemoveTrack = async (pathOrId: string): Promise<{ removed: boolean }> => {
    return ipcRenderer.invoke('local-remove-track', pathOrId);
};

const localClearAll = async (): Promise<{ roots: string[] }> => {
    return ipcRenderer.invoke('local-clear-all');
};

const exportDiagnostics = async (payload?: {
    logLevel?: null | string;
    rendererSettings?: null | Record<string, unknown>;
    server?: null | Record<string, unknown>;
}): Promise<{ canceled: boolean; path?: string }> => {
    return ipcRenderer.invoke('logger-export-diagnostics', payload);
};

const customCssUpdatedListener = (
    cb: (data: { content?: string; exists?: boolean; path?: string }) => void,
) => {
    const listener = (_event: unknown, data: { content?: string; exists?: boolean }) => cb(data);
    ipcRenderer.on('custom-css-updated', listener);

    return () => {
        ipcRenderer.removeListener('custom-css-updated', listener);
    };
};

const playerErrorListener = (cb: (data: { code: number }) => void) => {
    ipcRenderer.on('player-error-listener', (_, data) => cb(data));
};

const mainMessageListener = (
    cb: (data: { message: string; type: 'error' | 'info' | 'success' | 'warning' }) => void,
) => {
    const listener = (
        _event: unknown,
        data: { message: string; type: 'error' | 'info' | 'success' | 'warning' },
    ) => cb(data);
    ipcRenderer.on('toast-from-main', listener);

    return () => {
        ipcRenderer.removeListener('toast-from-main', listener);
    };
};

const download = (url: string) => {
    ipcRenderer.send('download-url', url);
};

const checkForUpdates = (): Promise<AppUpdateCheckResult> => {
    return ipcRenderer.invoke('app-check-for-updates');
};

const downloadUpdate = (): Promise<AppUpdateDownloadResult> => {
    return ipcRenderer.invoke('app-download-update');
};

const getUpdateState = (): Promise<AppUpdateState> => {
    return ipcRenderer.invoke('app-get-update-state');
};

const getSystemUsername = (): Promise<string> => {
    return ipcRenderer.invoke('get-system-username');
};

const getFeedbackClientMeta = (): Promise<FeedbackClientMeta> => {
    return ipcRenderer.invoke('get-feedback-client-meta');
};

const getAnalyticsStatus = (): Promise<{ configured: boolean; enabled: boolean }> => {
    return ipcRenderer.invoke('analytics-get-status');
};

export interface AnalyticsAccessState {
    disabled: boolean;
    publicHandle: null | string;
}

const getAnalyticsAccess = (): Promise<AnalyticsAccessState> => {
    return ipcRenderer.invoke('analytics-get-access');
};

const checkAnalyticsAccess = (): Promise<AnalyticsAccessState> => {
    return ipcRenderer.invoke('analytics-check-access');
};

const setAnalyticsAccessFromPush = (disabled: boolean): void => {
    ipcRenderer.send('analytics-set-access-from-push', disabled);
};

const onAnalyticsAccessChange = (cb: (state: AnalyticsAccessState) => void): (() => void) => {
    const handler = (_event: IpcRendererEvent, state: AnalyticsAccessState) => {
        cb(state);
    };
    ipcRenderer.on('analytics-access-changed', handler);
    return () => {
        ipcRenderer.removeListener('analytics-access-changed', handler);
    };
};

const setAnalyticsEnabled = (
    enabled: boolean,
): Promise<{ configured: boolean; enabled: boolean }> => {
    return ipcRenderer.invoke('analytics-set-enabled', enabled);
};

const setAnalyticsNickname = (nickname: string): void => {
    ipcRenderer.send('analytics-set-nickname', nickname);
};

const installUpdate = (): Promise<boolean> => {
    return ipcRenderer.invoke('app-install-update');
};

const startPowerSaveBlocker = (full: boolean) => {
    return ipcRenderer.invoke('power-save-blocker-start', { full });
};

const stopPowerSaveBlocker = () => {
    return ipcRenderer.invoke('power-save-blocker-stop');
};

const forceGarbageCollection = (): boolean => {
    try {
        if (typeof global.gc === 'function') {
            global.gc();
            webFrame.clearCache();
            return true;
        }
        if (typeof window.gc === 'function') {
            window.gc();
            webFrame.clearCache();
            return true;
        }
        return false;
    } catch {
        return false;
    }
};

const setInputFocused = (focused: boolean) => {
    ipcRenderer.send('input-focus-state', focused);
};

const rendererOpenSettings = (cb: () => void) => {
    ipcRenderer.on('renderer-open-settings', () => cb());
};

const rendererOpenCommandPalette = (cb: () => void) => {
    ipcRenderer.on('renderer-open-command-palette', () => cb());
};

const rendererOpenManageServers = (cb: () => void) => {
    ipcRenderer.on('renderer-open-manage-servers', () => cb());
};

const rendererOpenCreatePlaylist = (cb: () => void) => {
    ipcRenderer.on('renderer-open-create-playlist', () => cb());
};

const rendererTogglePrivateMode = (cb: () => void) => {
    ipcRenderer.on('renderer-toggle-private-mode', cb);
};

const rendererToggleSidebar = (cb: () => void) => {
    ipcRenderer.on('renderer-toggle-sidebar', () => cb());
};

const rendererOpenReleaseNotes = (cb: () => void) => {
    ipcRenderer.on('renderer-open-release-notes', () => cb());
};

const onUpdateStateChange = (cb: (state: AppUpdateState) => void) => {
    const listener = (_event: unknown, state: AppUpdateState) => cb(state);
    ipcRenderer.on('update-state-changed', listener);
    return () => {
        ipcRenderer.removeListener('update-state-changed', listener);
    };
};

const rendererUpdateAvailable = (cb: (version: string) => void) => {
    const listener = (_event: unknown, version: string) => cb(version);
    ipcRenderer.on('update-available', listener);
    return () => {
        ipcRenderer.removeListener('update-available', listener);
    };
};

export const utils = {
    cancelReadSongMetadata,
    checkAnalyticsAccess,
    checkForUpdates,
    customCssUpdatedListener,
    disableAutoUpdates,
    download,
    downloadUpdate,
    exportDiagnostics,
    forceGarbageCollection,
    getAnalyticsAccess,
    getAnalyticsStatus,
    getBackendToken,
    getCustomCss,
    getFeedbackClientMeta,
    getSystemUsername,
    getUpdateState,
    installUpdate,
    isLinux,
    isMacOS,
    isWindows,
    isWindowsStore,
    localAddDefaultMusic,
    localClearAll,
    localGetSources,
    localRemoveSource,
    localRemoveTrack,
    localSelectFiles,
    localSelectFolders,
    mainMessageListener,
    offBatchProgress,
    onAnalyticsAccessChange,
    onBatchProgress,
    onUpdateStateChange,
    openApplicationDirectory,
    openCustomCssFolder,
    openItem,
    openLogsFolder,
    playerErrorListener,
    readLocalImage,
    readSongMetadataBatch,
    rendererOpenCommandPalette,
    rendererOpenCreatePlaylist,
    rendererOpenManageServers,
    rendererOpenReleaseNotes,
    rendererOpenSettings,
    rendererTogglePrivateMode,
    rendererToggleSidebar,
    rendererUpdateAvailable,
    saveCustomCss,
    separator: isWindows() ? '\\' : '/',
    setAnalyticsAccessFromPush,
    setAnalyticsEnabled,
    setAnalyticsNickname,
    setInputFocused,
    startPowerSaveBlocker,
    stopPowerSaveBlocker,
    writeSongTagsBatch,
};

export type Utils = typeof utils;
