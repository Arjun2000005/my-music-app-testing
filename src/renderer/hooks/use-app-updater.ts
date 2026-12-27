import type { AppUpdateProgress, AppUpdateState } from '/@/shared/types/types';

import isElectron from 'is-electron';
import { useSyncExternalStore } from 'react';

import packageJson from '../../../package.json';

import { useAppStore } from '/@/renderer/store/app.store';
import { logger } from '/@/renderer/utils/logger';

export const IS_BETA_BUILD = packageJson.version.includes('-beta');
export const OPEN_UPDATE_DIALOG_EVENT = 'feishin:open-update-dialog';
export const TEST_UPDATE_DIALOG_EVENT = 'feishin:test-update-dialog';

const DEFAULT_UPDATE_STATE: AppUpdateState = {
    availableVersion: null,
    currentVersion: packageJson.version,
    downloadedVersion: null,
    error: null,
    isBetaBuild: IS_BETA_BUILD,
    progress: null,
    provider: 'github',
    status: 'idle',
};

let currentUpdateState: AppUpdateState = DEFAULT_UPDATE_STATE;
const stateListeners = new Set<() => void>();
let unsubscribeIpc: (() => void) | null = null;
let initializedFromMain = false;
let receivedPushUpdate = false;

export async function checkAppUpdates() {
    if (!isElectron() || !window.api?.utils) {
        return null;
    }
    try {
        const result = await window.api.utils.checkForUpdates();
        notifyState(result.state);
        return result;
    } catch (err) {
        logger.error('Failed to check for updates', { error: String(err) });
        return null;
    }
}

export async function downloadAppUpdate() {
    if (!isElectron() || !window.api?.utils) {
        return null;
    }
    if (currentUpdateState.status === 'downloading') {
        return { started: false, state: currentUpdateState };
    }
    try {
        const result = await window.api.utils.downloadUpdate();
        notifyState(result.state);
        return result;
    } catch (err) {
        logger.error('Failed to download update', { error: String(err) });
        return null;
    }
}

export function formatBytesMb(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) {
        return '0.0 MB';
    }
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatUpdateProgress(progress: AppUpdateProgress): string {
    const percent = Math.min(100, Math.max(0, Math.round(progress.percent)));
    if (progress.total > 0) {
        const speed =
            progress.bytesPerSecond > 0 ? ` (${formatBytesMb(progress.bytesPerSecond)}/s)` : '';
        return `${percent}% - ${formatBytesMb(progress.transferred)} / ${formatBytesMb(progress.total)}${speed}`;
    }
    return `${percent}%`;
}

export async function installAppUpdate(): Promise<boolean> {
    if (!isElectron() || !window.api?.utils) {
        return false;
    }
    try {
        return await window.api.utils.installUpdate();
    } catch (err) {
        logger.error('Failed to install update', { error: String(err) });
        return false;
    }
}

export function openUpdateDialog() {
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(OPEN_UPDATE_DIALOG_EVENT));
    }
}

export function useAppUpdater() {
    const state = useSyncExternalStore(subscribeToUpdater, getUpdaterSnapshot, getUpdaterSnapshot);

    return {
        checkForUpdates: checkAppUpdates,
        downloadUpdate: downloadAppUpdate,
        installUpdate: installAppUpdate,
        isBetaBuild: IS_BETA_BUILD,
        openUpdateDialog,
        state,
    };
}

function getUpdaterSnapshot(): AppUpdateState {
    return currentUpdateState;
}

function notifyState(nextState: AppUpdateState) {
    currentUpdateState = nextState;

    if (IS_BETA_BUILD) {
        const version = nextState.downloadedVersion ?? nextState.availableVersion;
        useAppStore.getState().actions.setLatestVersion(version ?? null);
    }

    for (const listener of stateListeners) {
        listener();
    }
}

function subscribeToUpdater(listener: () => void): () => void {
    stateListeners.add(listener);

    if (isElectron() && typeof window !== 'undefined' && window.api?.utils) {
        if (!unsubscribeIpc) {
            unsubscribeIpc = window.api.utils.onUpdateStateChange((nextState) => {
                receivedPushUpdate = true;
                notifyState(nextState);
            });
        }

        if (!initializedFromMain) {
            initializedFromMain = true;
            window.api.utils
                .getUpdateState()
                .then((initialState) => {
                    if (!receivedPushUpdate) {
                        notifyState(initialState);
                    }
                })
                .catch((err) => {
                    logger.error('Failed to read initial updater state', {
                        error: String(err),
                    });
                });
        }
    }

    return () => {
        stateListeners.delete(listener);
        if (stateListeners.size === 0 && unsubscribeIpc) {
            unsubscribeIpc();
            unsubscribeIpc = null;
            initializedFromMain = false;
            receivedPushUpdate = false;
        }
    };
}
