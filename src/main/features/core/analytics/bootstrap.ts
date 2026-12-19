import { app, ipcMain, powerMonitor } from 'electron';

import packageJson from '../../../../../package.json';
import log from '../../../logger';
import { store } from '../settings';
import { createAnalyticsClient } from './index';

declare const __OX_ANALYTICS_URL__: string | undefined;

const compiledAnalyticsUrl =
    typeof __OX_ANALYTICS_URL__ !== 'undefined' ? __OX_ANALYTICS_URL__ : '';

const analyticsClient = createAnalyticsClient({
    appVersion: app.isPackaged ? app.getVersion() : packageJson.version || app.getVersion(),
    baseUrl: process.env.OX_ANALYTICS_URL || compiledAnalyticsUrl || '',
    logDebug: (message, meta) => {
        log.debug(message, meta);
    },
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

    analyticsClient.start();
}

export function notifyAnalyticsPlayback(isPlaying: boolean): void {
    analyticsClient.setPlaying(isPlaying);
}

export function stopAnalytics(): void {
    analyticsClient.stop();
}
