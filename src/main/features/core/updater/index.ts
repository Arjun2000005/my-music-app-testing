import type { BrowserWindow } from 'electron';
import type { ProgressInfo, UpdateCheckResult, UpdateInfo } from 'electron-updater';

import { app, ipcMain } from 'electron';
import { AppImageUpdater, autoUpdater, MacUpdater, NsisUpdater } from 'electron-updater';
import semver from 'semver';

import { disableAutoUpdates, isLinux, isMacOS, isWindowsStore } from '/@/main/env';
import { store } from '/@/main/features/core/settings';
import log, { autoUpdaterLogInterface } from '/@/main/logger';
import {
    AppUpdateCheckResult,
    AppUpdateDownloadResult,
    AppUpdateProvider,
    AppUpdateState,
} from '/@/shared/types/types';

export const BETA_GITHUB_OWNER = 'Arjun2000005';
export const BETA_GITHUB_REPO = 'my-music-app-testing';

export const BETA_GITHUB_UPDATER_CONFIG = {
    channel: 'beta',
    owner: BETA_GITHUB_OWNER,
    provider: 'github' as const,
    repo: BETA_GITHUB_REPO,
};

export const ALPHA_UPDATER_CONFIG: {
    bucket: string;
    channel: string;
    endpoint: string;
    provider: 's3';
} = {
    bucket: '',
    channel: 'alpha',
    endpoint: '',
    provider: 's3',
};

export const GITHUB_UPDATER_CONFIG = {
    owner: BETA_GITHUB_OWNER,
    provider: 'github' as const,
    repo: BETA_GITHUB_REPO,
};

export type UpdaterChannel = 'alpha' | 'beta' | 'latest';
export interface UpdaterControllerOptions {
    currentVersion: string;
    getMainWindow: () => BrowserWindow | null;
    onBeforeInstall: () => void;
    onInstallAborted?: () => void;
}

export type UpdaterInstance = AppImageUpdater | MacUpdater | NsisUpdater | typeof autoUpdater;

export function createUpdaterController(options: UpdaterControllerOptions) {
    const attachedUpdaters = new WeakSet<UpdaterInstance>();
    const { currentVersion, getMainWindow, onBeforeInstall, onInstallAborted } = options;
    const isBetaBuild = isBetaAppVersion(currentVersion);
    const initialResolution = resolveUpdaterChannel(currentVersion, store.get('release_channel'));

    let state: AppUpdateState = {
        availableVersion: null,
        currentVersion,
        downloadedVersion: null,
        error: null,
        isBetaBuild,
        progress: null,
        provider: initialResolution.provider,
        status: 'idle',
    };

    let activeUpdater: null | UpdaterInstance = null;
    let activeCheckPromise: null | Promise<AppUpdateCheckResult> = null;
    let activeDownloadPromise: null | Promise<AppUpdateDownloadResult> = null;

    const emitState = () => {
        const win = getMainWindow();
        if (win && !win.isDestroyed()) {
            win.webContents.send('update-state-changed', state);
            if (state.status === 'available' && state.availableVersion) {
                win.webContents.send('update-available', state.availableVersion);
            }
        }
    };

    const setState = (patch: Partial<AppUpdateState>) => {
        state = { ...state, ...patch };
        emitState();
    };

    const attachListeners = (updater: UpdaterInstance) => {
        if (attachedUpdaters.has(updater)) {
            return;
        }
        attachedUpdaters.add(updater);

        updater.on('checking-for-update', () => {
            log.info('Updater checking for update', {
                channel: updater.channel,
                provider: state.provider,
            });
            setState({
                error: null,
                status: 'checking',
            });
        });

        updater.on('update-available', (info: UpdateInfo) => {
            log.info('Updater update available', {
                provider: state.provider,
                version: info.version,
            });
            setState({
                availableVersion: info.version,
                downloadedVersion: null,
                error: null,
                progress: null,
                status: 'available',
            });
        });

        updater.on('update-not-available', (info: UpdateInfo) => {
            log.info('Updater update not available', {
                currentVersion,
                latestVersion: info.version,
                provider: state.provider,
            });
            setState({
                availableVersion: null,
                downloadedVersion: null,
                error: null,
                progress: null,
                status: 'not-available',
            });
        });

        updater.on('download-progress', (progress: ProgressInfo) => {
            if (state.status !== 'downloading') {
                log.info('Updater download starting', { version: state.availableVersion });
            }
            setState({
                error: null,
                progress: {
                    bytesPerSecond: progress.bytesPerSecond,
                    percent: progress.percent,
                    total: progress.total,
                    transferred: progress.transferred,
                },
                status: 'downloading',
            });
        });

        updater.on('update-downloaded', (info: UpdateInfo) => {
            log.info('Updater download complete', { version: info.version });
            setState({
                availableVersion: info.version,
                downloadedVersion: info.version,
                error: null,
                progress: state.progress
                    ? { ...state.progress, percent: 100 }
                    : { bytesPerSecond: 0, percent: 100, total: 0, transferred: 0 },
                status: 'downloaded',
            });
        });

        updater.on('update-cancelled', (info: UpdateInfo) => {
            log.warn('Updater download cancelled', { version: info?.version });
            setState({
                error: 'Update download cancelled',
                progress: null,
                status: 'error',
            });
        });

        updater.on('error', (error: Error) => {
            log.error('Updater error', error);
            if (state.status === 'installing') {
                onInstallAborted?.();
            }
            setState({
                error: formatUpdaterError(error),
                progress: null,
                status: 'error',
            });
        });
    };

    const createAlphaUpdaterInstance = (probeOnly = false): UpdaterInstance => {
        const updater = isMacOS()
            ? new MacUpdater(ALPHA_UPDATER_CONFIG)
            : isLinux()
              ? new AppImageUpdater(ALPHA_UPDATER_CONFIG)
              : new NsisUpdater(ALPHA_UPDATER_CONFIG);

        updater.logger = autoUpdaterLogInterface;
        updater.channel = ALPHA_UPDATER_CONFIG.channel;
        updater.allowPrerelease = true;
        updater.disableDifferentialDownload = true;
        updater.allowDowngrade = false;
        updater.autoDownload = !probeOnly;
        updater.autoInstallOnAppQuit = isLinux() || isMacOS();
        updater.autoRunAppAfterInstall = true;

        return updater;
    };

    const createGithubUpdaterInstance = (
        channel: 'beta' | 'latest',
        probeOnly = false,
    ): UpdaterInstance => {
        const updater = isMacOS()
            ? new MacUpdater(GITHUB_UPDATER_CONFIG)
            : isLinux()
              ? new AppImageUpdater(GITHUB_UPDATER_CONFIG)
              : new NsisUpdater(GITHUB_UPDATER_CONFIG);

        updater.logger = autoUpdaterLogInterface;
        updater.autoDownload = !probeOnly;
        updater.autoInstallOnAppQuit = isLinux() || isMacOS();
        updater.autoRunAppAfterInstall = true;
        updater.channel = channel;

        if (channel === 'beta') {
            updater.allowDowngrade = false;
            updater.allowPrerelease = true;
            updater.disableDifferentialDownload = true;
        } else {
            updater.allowDowngrade = false;
            updater.allowPrerelease = false;
        }

        return updater;
    };

    const configureAutoUpdaterForChannel = (
        channel: 'beta' | 'latest',
        autoDownload: boolean,
    ): UpdaterInstance => {
        autoUpdater.logger = autoUpdaterLogInterface;
        autoUpdater.autoInstallOnAppQuit = isLinux() || isMacOS();
        autoUpdater.autoRunAppAfterInstall = true;
        autoUpdater.autoDownload = autoDownload;

        if (channel === 'beta') {
            autoUpdater.channel = 'beta';
            autoUpdater.allowDowngrade = false;
            autoUpdater.allowPrerelease = true;
            autoUpdater.disableDifferentialDownload = true;
        } else {
            autoUpdater.channel = 'latest';
            autoUpdater.allowDowngrade = false;
            autoUpdater.allowPrerelease = false;
        }

        return autoUpdater;
    };

    const configureBetaGithubUpdater = (): UpdaterInstance => {
        if (store.get('release_channel') !== 'beta') {
            store.set('release_channel', 'beta');
        }

        autoUpdater.logger = autoUpdaterLogInterface;
        autoUpdater.channel = 'beta';
        autoUpdater.allowPrerelease = true;
        autoUpdater.allowDowngrade = false;
        autoUpdater.disableDifferentialDownload = true;
        autoUpdater.autoDownload = false;
        autoUpdater.autoInstallOnAppQuit = isLinux() || isMacOS();
        autoUpdater.autoRunAppAfterInstall = true;
        autoUpdater.setFeedURL(BETA_GITHUB_UPDATER_CONFIG);

        attachListeners(autoUpdater);
        return autoUpdater;
    };

    const ensureConfiguredUpdater = (): UpdaterInstance => {
        if (isBetaBuild) {
            state.provider = 'github';
            activeUpdater = configureBetaGithubUpdater();
            return activeUpdater;
        }

        const storedChannel = store.get('release_channel');
        if (!storedChannel) {
            const defaultChannel: UpdaterChannel = currentVersion.includes('-alpha')
                ? 'alpha'
                : 'latest';
            store.set('release_channel', defaultChannel);
        }

        const resolved = resolveUpdaterChannel(currentVersion, store.get('release_channel'));
        state.provider = resolved.provider;

        if (resolved.channel === 'alpha') {
            if (!activeUpdater || activeUpdater === autoUpdater) {
                activeUpdater = createAlphaUpdaterInstance();
            }
            attachListeners(activeUpdater);
            return activeUpdater;
        }

        activeUpdater = configureAutoUpdaterForChannel(resolved.channel, !isMacOS());
        attachListeners(activeUpdater);
        return activeUpdater;
    };

    const checkAlphaAndLatest = async (): Promise<{
        result: null | UpdateCheckResult;
        updater: UpdaterInstance;
    }> => {
        const alphaUpdater = createAlphaUpdaterInstance(true);
        const candidates: Array<{
            channel: 'alpha' | 'latest';
            result: UpdateCheckResult;
            updater: UpdaterInstance;
        }> = [];

        if (ALPHA_UPDATER_CONFIG.endpoint) {
            try {
                log.info('Checking for updates on alpha channel');
                const alphaResult = await alphaUpdater.checkForUpdates();
                if (
                    alphaResult?.updateInfo?.version &&
                    alphaResult.isUpdateAvailable &&
                    semver.valid(alphaResult.updateInfo.version) &&
                    semver.gt(alphaResult.updateInfo.version, currentVersion)
                ) {
                    candidates.push({
                        channel: 'alpha',
                        result: alphaResult,
                        updater: alphaUpdater,
                    });
                }
            } catch (err) {
                log.warn('Alpha channel check failed', err);
            }
        }

        try {
            log.info('Checking for updates on latest channel (GitHub)');
            const latestUpdater = createGithubUpdaterInstance('latest', true);
            const latestResult = await latestUpdater.checkForUpdates();
            if (
                latestResult?.updateInfo?.version &&
                latestResult.isUpdateAvailable &&
                semver.valid(latestResult.updateInfo.version) &&
                semver.gt(latestResult.updateInfo.version, currentVersion)
            ) {
                candidates.push({
                    channel: 'latest',
                    result: latestResult,
                    updater: latestUpdater,
                });
            }
        } catch (err) {
            log.warn('Latest channel check failed', err);
        }

        if (candidates.length === 0) {
            return { result: null, updater: alphaUpdater };
        }

        const best = candidates.reduce((a, b) =>
            semver.gt(a.result.updateInfo.version, b.result.updateInfo.version) ? a : b,
        );

        if (best.channel === 'latest') {
            return {
                result: best.result,
                updater: configureAutoUpdaterForChannel('latest', !isMacOS()),
            };
        }

        return { result: best.result, updater: best.updater };
    };

    const isUpdaterEnvironmentActive = (updater: UpdaterInstance): boolean => {
        return app.isPackaged || Boolean(updater.forceDevUpdateConfig);
    };

    const checkForUpdates = async (): Promise<AppUpdateCheckResult> => {
        if (disableAutoUpdates()) {
            return { state, updateAvailable: false };
        }

        if (state.status === 'downloading' || state.status === 'downloaded') {
            return {
                state,
                updateAvailable: Boolean(state.availableVersion),
                version: state.availableVersion ?? undefined,
            };
        }

        if (activeCheckPromise) {
            return activeCheckPromise;
        }

        activeCheckPromise = (async (): Promise<AppUpdateCheckResult> => {
            const updater = ensureConfiguredUpdater();
            if (!isUpdaterEnvironmentActive(updater)) {
                log.info('Skipping update check in unpackaged mode');
                setState({
                    availableVersion: null,
                    error: null,
                    progress: null,
                    status: 'not-available',
                });
                return { state, updateAvailable: false };
            }

            setState({ error: null, progress: null, status: 'checking' });

            try {
                if (
                    !isBetaBuild &&
                    resolveUpdaterChannel(currentVersion, store.get('release_channel')).channel ===
                        'alpha'
                ) {
                    const { result, updater: winner } = await checkAlphaAndLatest();
                    activeUpdater = winner;
                    attachListeners(winner);
                    const available = Boolean(result?.isUpdateAvailable);
                    const version = result?.updateInfo?.version;
                    if (available && version) {
                        setState({ availableVersion: version, error: null, status: 'available' });
                    } else {
                        setState({
                            availableVersion: null,
                            error: null,
                            status: 'not-available',
                        });
                    }
                    return { state, updateAvailable: available, version };
                }

                const result = await updater.checkForUpdates();
                const available = Boolean(result?.isUpdateAvailable);
                const version = available ? result?.updateInfo?.version : undefined;

                if (available && version) {
                    setState({
                        availableVersion: version,
                        error: null,
                        status: 'available',
                    });
                } else if (state.status === 'checking') {
                    setState({
                        availableVersion: null,
                        error: null,
                        status: 'not-available',
                    });
                }

                return {
                    state,
                    updateAvailable: available,
                    version,
                };
            } catch (error) {
                const message = formatUpdaterError(error);
                log.error('Check for updates failed', error);
                setState({
                    error: message,
                    progress: null,
                    status: 'error',
                });
                return {
                    error: message,
                    state,
                    updateAvailable: false,
                };
            } finally {
                activeCheckPromise = null;
            }
        })();

        return activeCheckPromise;
    };

    const downloadUpdate = async (): Promise<AppUpdateDownloadResult> => {
        if (disableAutoUpdates()) {
            return {
                error: isWindowsStore()
                    ? 'Updates are managed by the Microsoft Store'
                    : 'Updates are disabled',
                started: false,
                state,
            };
        }

        if (state.status === 'downloaded' && state.downloadedVersion) {
            return { started: false, state };
        }

        if (activeDownloadPromise) {
            return activeDownloadPromise;
        }

        activeDownloadPromise = (async (): Promise<AppUpdateDownloadResult> => {
            try {
                const updater = ensureConfiguredUpdater();
                if (!isUpdaterEnvironmentActive(updater)) {
                    return {
                        error: 'Updates can only be downloaded in packaged builds',
                        started: false,
                        state,
                    };
                }

                if (!state.availableVersion) {
                    const checkResult = await checkForUpdates();
                    if (!checkResult.updateAvailable) {
                        return {
                            error: checkResult.error || 'No update available to download',
                            started: false,
                            state,
                        };
                    }
                }

                setState({
                    error: null,
                    progress: { bytesPerSecond: 0, percent: 0, total: 0, transferred: 0 },
                    status: 'downloading',
                });

                await updater.downloadUpdate();
                return { started: true, state };
            } catch (error) {
                const message = formatUpdaterError(error);
                log.error('Update download failed', error);
                setState({
                    error: message,
                    progress: null,
                    status: 'error',
                });
                return {
                    error: message,
                    started: false,
                    state,
                };
            } finally {
                activeDownloadPromise = null;
            }
        })();

        return activeDownloadPromise;
    };

    const installUpdate = (): boolean => {
        if (disableAutoUpdates()) {
            return false;
        }

        if (state.status !== 'downloaded' || !state.downloadedVersion) {
            log.warn('Ignoring install request without a downloaded update', {
                status: state.status,
            });
            return false;
        }

        const updater = activeUpdater ?? ensureConfiguredUpdater();
        if (!isUpdaterEnvironmentActive(updater)) {
            return false;
        }

        log.info('Installing downloaded update and restarting', {
            version: state.downloadedVersion,
        });
        setState({ error: null, status: 'installing' });
        onBeforeInstall();

        setImmediate(() => {
            try {
                // Assisted (oneClick: false) NSIS installers must not run silently on Windows,
                // otherwise UAC elevation skips CHECK_APP_RUNNING and hides errors/relaunch.
                const isSilentInstall = isLinux() || isMacOS();
                updater.quitAndInstall(isSilentInstall, true);
            } catch (error) {
                log.error('quitAndInstall failed', error);
                onInstallAborted?.();
                setState({
                    error: formatUpdaterError(error),
                    status: 'error',
                });
            }
        });

        return true;
    };

    const startOnLaunch = () => {
        if (isWindowsStore()) {
            log.info('Skipping auto-updater in Microsoft Store build');
            return;
        }

        if (disableAutoUpdates() || store.get('disable_auto_updates') === true) {
            return;
        }

        if (isBetaBuild) {
            log.info('Starting GitHub beta updater check on launch', { currentVersion });
            void checkForUpdates();
            return;
        }

        const resolved = resolveUpdaterChannel(currentVersion, store.get('release_channel'));
        log.info('Effective update channel:', resolved.channel);

        if (resolved.channel === 'alpha') {
            void checkAlphaAndLatest().then(({ result, updater: winner }) => {
                activeUpdater = winner;
                attachListeners(winner);

                if (!result?.isUpdateAvailable) {
                    return;
                }

                if (isMacOS()) {
                    setState({ availableVersion: result.updateInfo.version, status: 'available' });
                } else {
                    log.info('Updater download starting', { version: result.updateInfo.version });
                    winner.autoDownload = true;
                    void winner.checkForUpdatesAndNotify();
                }
            });
            return;
        }

        const updater = configureAutoUpdaterForChannel(resolved.channel, !isMacOS());
        activeUpdater = updater;
        attachListeners(updater);

        if (isMacOS()) {
            void updater
                .checkForUpdates()
                .catch((err) => log.error('Check for updates failed', err));
        } else {
            void updater
                .checkForUpdatesAndNotify()
                .catch((err) => log.error('Check for updates failed', err));
        }
    };

    const registerIpcHandlers = () => {
        if (!ipcMain.eventNames().includes('app-check-for-updates')) {
            ipcMain.handle('app-check-for-updates', () => checkForUpdates());
        }
        if (!ipcMain.eventNames().includes('app-download-update')) {
            ipcMain.handle('app-download-update', () => downloadUpdate());
        }
        if (!ipcMain.eventNames().includes('app-install-update')) {
            ipcMain.handle('app-install-update', () => installUpdate());
        }
        if (!ipcMain.eventNames().includes('app-get-update-state')) {
            ipcMain.handle('app-get-update-state', () => state);
        }
    };

    return {
        checkForUpdates,
        downloadUpdate,
        getState: () => state,
        installUpdate,
        registerIpcHandlers,
        startOnLaunch,
    };
}

export function isBetaAppVersion(version: string): boolean {
    return version.includes('-beta');
}

export function resolveUpdaterChannel(
    currentVersion: string,
    storedChannel: unknown,
): { channel: UpdaterChannel; provider: AppUpdateProvider } {
    if (isBetaAppVersion(currentVersion)) {
        return { channel: 'beta', provider: 'github' };
    }

    if (storedChannel === 'alpha' || currentVersion.includes('-alpha')) {
        return { channel: 'alpha', provider: 's3' };
    }

    if (storedChannel === 'beta') {
        return { channel: 'beta', provider: 'github' };
    }

    return { channel: 'latest', provider: 'github' };
}

function formatUpdaterError(err: unknown): string {
    const raw = err instanceof Error ? err.message : String(err);
    const firstLine = raw.split(/\r?\n/)[0]?.trim() || 'Update failed';
    return firstLine.slice(0, 240);
}
