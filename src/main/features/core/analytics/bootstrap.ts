import { app, BrowserWindow, ipcMain, powerMonitor } from 'electron';
import fs from 'node:fs';
import path from 'node:path';

import packageJson from '../../../../../package.json';
import { isWindowsStore } from '../../../env';
import log from '../../../logger';
import { store } from '../settings';
import { type AnalyticsUninstallCredentials, createAnalyticsClient } from './index';

declare const __OX_ANALYTICS_URL__: string | undefined;

const compiledAnalyticsUrl =
    typeof __OX_ANALYTICS_URL__ !== 'undefined' ? __OX_ANALYTICS_URL__ : '';

const SAFE_TOKEN_RE = /^[A-Za-z0-9_-]{32,256}$/;
const SAFE_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SAFE_URL_RE =
    /^https?:\/\/[A-Za-z0-9.-]+(?::\d+)?(?:\/[A-Za-z0-9._~:/?#[\]@!$&'()*+,;=-]*)?$/;

function broadcastAccessState(state: {
    accessDisabled: boolean;
    publicHandle: null | string;
}): void {
    const payload = {
        disabled: isWindowsStore() ? false : state.accessDisabled,
        publicHandle: state.publicHandle,
    };
    for (const win of BrowserWindow.getAllWindows()) {
        if (!win.isDestroyed()) {
            win.webContents.send('analytics-access-changed', payload);
        }
    }
}

function writeWindowsUninstallMarker(creds: AnalyticsUninstallCredentials | null): void {
    if (process.platform !== 'win32') {
        return;
    }
    try {
        const markerPath = path.join(app.getPath('userData'), 'ox-uninstall.txt');
        if (!creds) {
            if (fs.existsSync(markerPath)) {
                fs.unlinkSync(markerPath);
            }
            return;
        }
        const url = creds.baseUrl.replace(/\/+$/, '');
        if (
            !SAFE_URL_RE.test(url) ||
            url.includes('"') ||
            url.includes('&') ||
            !SAFE_UUID_RE.test(creds.installId) ||
            !SAFE_TOKEN_RE.test(creds.token)
        ) {
            return;
        }
        fs.mkdirSync(path.dirname(markerPath), { recursive: true });
        fs.writeFileSync(markerPath, `${url}\r\n${creds.installId}\r\n${creds.token}\r\n`, 'utf8');
    } catch {
        // Never block app startup or playback on optional uninstall marker I/O
    }
}

const analyticsClient = createAnalyticsClient({
    allowInsecureHttp: !app.isPackaged,
    appVersion: app.isPackaged ? app.getVersion() : packageJson.version || app.getVersion(),
    baseUrl: process.env.OX_ANALYTICS_URL || compiledAnalyticsUrl || '',
    logDebug: (message, meta) => {
        log.debug(message, meta);
    },
    logWarn: (message, meta) => {
        log.warn(message, meta);
    },
    onAccessChange: broadcastAccessState,
    onCredentialsChange: writeWindowsUninstallMarker,
    store: {
        delete: (key) => store.delete(key),
        get: (key) => store.get(key),
        set: (key, value) => store.set(key, value),
    },
});

let initialized = false;

export function initAnalytics(): void {
    if (initialized) {
        return;
    }
    initialized = true;

    ipcMain.handle('analytics-get-status', () => analyticsClient.getStatus());
    ipcMain.handle('analytics-get-access', () => {
        const state = analyticsClient.getAccessState();
        return {
            disabled: isWindowsStore() ? false : state.accessDisabled,
            publicHandle: state.publicHandle,
        };
    });
    ipcMain.handle('analytics-check-access', async () => {
        const state = await analyticsClient.checkAccess();
        return {
            disabled: isWindowsStore() ? false : state.accessDisabled,
            publicHandle: state.publicHandle,
        };
    });
    ipcMain.on('analytics-set-access-from-push', () => {
        if (isWindowsStore()) return;
        // Re-verify access state directly with the Worker so renderer IPC cannot spoof it.
        void analyticsClient.checkAccess();
    });
    ipcMain.handle('analytics-set-enabled', async (_event, enabled: boolean) => {
        const next = await analyticsClient.setEnabled(Boolean(enabled));
        return { ...analyticsClient.getStatus(), enabled: next };
    });
    ipcMain.on('analytics-set-nickname', (_event, nickname: string) => {
        analyticsClient.setNickname(nickname);
    });

    powerMonitor.on('suspend', () => {
        analyticsClient.onSuspend();
    });
    powerMonitor.on('resume', () => {
        analyticsClient.onResume();
    });
    powerMonitor.on('unlock-screen', () => {
        analyticsClient.onResume();
    });

    analyticsClient.start();
}

export function notifyAnalyticsPlayback(isPlaying: boolean): void {
    analyticsClient.setPlaying(isPlaying);
}

export function stopAnalytics(): void {
    analyticsClient.stop();
}
