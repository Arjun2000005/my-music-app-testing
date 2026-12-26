import crypto from 'node:crypto';
import http from 'node:http';
import { createRequire } from 'node:module';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const {
    mockAutoUpdater,
    mockElectronAutoUpdater,
    mockIpcHandlers,
    mockSend,
    mockStoreData,
    MockUpdater,
    mockWindowsStore,
} = await vi.hoisted(async () => {
    const { EventEmitter } = await import('node:events');

    class HoistedMockUpdater extends EventEmitter {
        allowDowngrade = false;
        allowPrerelease = false;
        autoDownload = false;
        autoInstallOnAppQuit = false;
        autoRunAppAfterInstall = false;
        channel = 'latest';
        checkForUpdates = vi.fn();
        checkForUpdatesAndNotify = vi.fn();
        disableDifferentialDownload = false;
        downloadUpdate = vi.fn();
        forceDevUpdateConfig = false;
        logger: unknown = null;
        quitAndInstall = vi.fn();
        setFeedURL = vi.fn();
    }

    return {
        mockAutoUpdater: new HoistedMockUpdater(),
        mockElectronAutoUpdater: new EventEmitter(),
        mockIpcHandlers: new Map<string, (...args: unknown[]) => unknown>(),
        mockSend: vi.fn(),
        mockStoreData: new Map<string, unknown>(),
        MockUpdater: HoistedMockUpdater,
        mockWindowsStore: { value: false },
    };
});

vi.mock('electron', () => ({
    app: {
        isPackaged: true,
    },
    autoUpdater: mockElectronAutoUpdater,
    ipcMain: {
        eventNames: () => Array.from(mockIpcHandlers.keys()),
        handle: (channel: string, handler: (...args: unknown[]) => unknown) => {
            mockIpcHandlers.set(channel, handler);
        },
    },
}));

vi.mock('electron-updater', () => ({
    AppImageUpdater: MockUpdater,
    autoUpdater: mockAutoUpdater,
    MacUpdater: MockUpdater,
    NsisUpdater: MockUpdater,
}));

vi.mock('/@/main/env', () => ({
    disableAutoUpdates: () => mockWindowsStore.value,
    isLinux: () => false,
    isMacOS: () => false,
    isWindowsStore: () => mockWindowsStore.value,
}));

vi.mock('/@/main/features/core/settings', () => ({
    store: {
        get: (key: string) => mockStoreData.get(key),
        set: (key: string, value: unknown) => {
            mockStoreData.set(key, value);
        },
    },
}));

vi.mock('/@/main/logger', () => ({
    autoUpdaterLogInterface: {
        debug: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
    },
    default: {
        debug: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
    },
}));

vi.mock('/@/shared/types/types', () => ({}));

import {
    BETA_GITHUB_UPDATER_CONFIG,
    createUpdaterController,
    isBetaAppVersion,
    resolveUpdaterChannel,
} from '../src/main/features/core/updater';

describe('GitHub beta auto-updater architecture', () => {
    beforeEach(() => {
        mockStoreData.clear();
        mockIpcHandlers.clear();
        mockSend.mockReset();

        mockAutoUpdater.removeAllListeners();
        mockAutoUpdater.checkForUpdates.mockReset();
        mockAutoUpdater.checkForUpdatesAndNotify.mockReset();
        mockAutoUpdater.downloadUpdate.mockReset();
        mockAutoUpdater.quitAndInstall.mockReset();
        mockAutoUpdater.setFeedURL.mockReset();
        mockAutoUpdater.channel = 'latest';
        mockAutoUpdater.allowDowngrade = false;
        mockAutoUpdater.allowPrerelease = false;
        mockAutoUpdater.autoDownload = false;
        mockAutoUpdater.disableDifferentialDownload = false;
    });

    it('detects beta builds and preserves production GitHub/S3 routing', () => {
        expect(isBetaAppVersion('1.17.1-beta.1')).toBe(true);
        expect(isBetaAppVersion('1.17.0')).toBe(false);
        expect(isBetaAppVersion('1.17.0-alpha.1')).toBe(false);

        // Beta build always resolves to testing GitHub beta channel without tokens
        expect(resolveUpdaterChannel('1.17.1-beta.1', 'latest')).toEqual({
            channel: 'beta',
            provider: 'github',
        });
        expect(resolveUpdaterChannel('1.17.1-beta.1', 'alpha')).toEqual({
            channel: 'beta',
            provider: 'github',
        });
        expect('token' in BETA_GITHUB_UPDATER_CONFIG).toBe(false);
        expect(BETA_GITHUB_UPDATER_CONFIG).toEqual({
            channel: 'beta',
            owner: 'Arjun2000005',
            provider: 'github',
            repo: 'my-music-app-testing',
        });

        // Production builds keep GitHub latest/beta and R2 S3 alpha routing
        expect(resolveUpdaterChannel('1.17.0', 'latest')).toEqual({
            channel: 'latest',
            provider: 'github',
        });
        expect(resolveUpdaterChannel('1.17.0', 'beta')).toEqual({
            channel: 'beta',
            provider: 'github',
        });
        expect(resolveUpdaterChannel('1.17.0', 'alpha')).toEqual({
            channel: 'alpha',
            provider: 's3',
        });
    });

    it('executes full beta update flow: check -> progress -> downloaded -> restart & install with tray bypass', async () => {
        const onBeforeInstall = vi.fn();
        const controller = createUpdaterController({
            currentVersion: '1.17.1-beta.1',
            getMainWindow: () =>
                ({
                    isDestroyed: () => false,
                    webContents: { send: mockSend },
                }) as never,
            onBeforeInstall,
        });

        controller.registerIpcHandlers();

        mockAutoUpdater.checkForUpdates.mockImplementation(async () => {
            mockAutoUpdater.emit('checking-for-update');
            const info = { version: '1.17.1-beta.2' };
            mockAutoUpdater.emit('update-available', info);
            return { isUpdateAvailable: true, updateInfo: info };
        });

        const checkResult = await controller.checkForUpdates();

        expect(mockAutoUpdater.setFeedURL).toHaveBeenCalledWith(BETA_GITHUB_UPDATER_CONFIG);
        expect(mockAutoUpdater.channel).toBe('beta');
        expect(mockAutoUpdater.allowPrerelease).toBe(true);
        expect(mockAutoUpdater.allowDowngrade).toBe(true);
        expect(mockAutoUpdater.disableDifferentialDownload).toBe(true);
        expect(mockAutoUpdater.autoDownload).toBe(false);
        expect(mockAutoUpdater.autoInstallOnAppQuit).toBe(false);
        expect(mockStoreData.get('release_channel')).toBe('beta');

        expect(checkResult.updateAvailable).toBe(true);
        expect(checkResult.version).toBe('1.17.1-beta.2');
        expect(controller.getState().status).toBe('available');
        expect(mockSend).toHaveBeenCalledWith('update-available', '1.17.1-beta.2');

        // Start manual download and confirm duplicate download guard
        let resolveDownload!: () => void;
        mockAutoUpdater.downloadUpdate.mockImplementation(
            () =>
                new Promise<void>((resolve) => {
                    resolveDownload = resolve;
                }),
        );

        const firstDownload = controller.downloadUpdate();
        const duplicateDownload = controller.downloadUpdate();

        await Promise.resolve();
        expect(mockAutoUpdater.downloadUpdate).toHaveBeenCalledTimes(1);

        mockAutoUpdater.emit('download-progress', {
            bytesPerSecond: 2 * 1024 * 1024,
            delta: 1024,
            percent: 52.4,
            total: 100 * 1024 * 1024,
            transferred: 52.4 * 1024 * 1024,
        });
        expect(controller.getState().status).toBe('downloading');
        expect(controller.getState().progress?.percent).toBeCloseTo(52.4);

        mockAutoUpdater.emit('update-downloaded', { version: '1.17.1-beta.2' });
        resolveDownload();
        await Promise.all([firstDownload, duplicateDownload]);

        expect(controller.getState().status).toBe('downloaded');
        expect(controller.getState().downloadedVersion).toBe('1.17.1-beta.2');

        // Registered IPC handlers return consistent state
        const stateHandler = mockIpcHandlers.get('app-get-update-state');
        expect(stateHandler?.()).toMatchObject({
            downloadedVersion: '1.17.1-beta.2',
            status: 'downloaded',
        });

        // Install update sets installing flag + bypasses tray + uses non-silent assisted install on Windows
        const installStarted = controller.installUpdate();
        expect(installStarted).toBe(true);
        expect(onBeforeInstall).toHaveBeenCalledTimes(1);
        expect(controller.getState().status).toBe('installing');

        await new Promise((resolve) => setImmediate(resolve));
        expect(mockAutoUpdater.quitAndInstall).toHaveBeenCalledWith(false, true);
    });

    it('handles network errors, unavailable updates, and interrupted downloads cleanly', async () => {
        const controller = createUpdaterController({
            currentVersion: '1.17.1-beta.1',
            getMainWindow: () => null,
            onBeforeInstall: vi.fn(),
        });

        // Ignore install before download
        expect(controller.installUpdate()).toBe(false);

        // Network error on check
        mockAutoUpdater.checkForUpdates.mockRejectedValueOnce(
            new Error('net::ERR_CONNECTION_TIMED_OUT'),
        );
        const failedCheck = await controller.checkForUpdates();
        expect(failedCheck.updateAvailable).toBe(false);
        expect(failedCheck.error).toContain('ERR_CONNECTION_TIMED_OUT');
        expect(controller.getState().status).toBe('error');

        // Retry succeeds with update-not-available
        mockAutoUpdater.checkForUpdates.mockImplementationOnce(async () => {
            mockAutoUpdater.emit('checking-for-update');
            mockAutoUpdater.emit('update-not-available', { version: '1.17.1-beta.1' });
            return { isUpdateAvailable: false, updateInfo: { version: '1.17.1-beta.1' } };
        });
        const noUpdate = await controller.checkForUpdates();
        expect(noUpdate.updateAvailable).toBe(false);
        expect(controller.getState().status).toBe('not-available');

        // Update becomes available, download interrupts, then retry completes
        mockAutoUpdater.checkForUpdates.mockImplementationOnce(async () => {
            const info = { version: '1.17.1-beta.2' };
            mockAutoUpdater.emit('update-available', info);
            return { isUpdateAvailable: true, updateInfo: info };
        });
        await controller.checkForUpdates();

        mockAutoUpdater.downloadUpdate.mockRejectedValueOnce(new Error('socket hang up'));
        const failedDownload = await controller.downloadUpdate();
        expect(failedDownload.started).toBe(false);
        expect(failedDownload.error).toContain('socket hang up');
        expect(controller.getState().status).toBe('error');
        expect(controller.getState().availableVersion).toBe('1.17.1-beta.2');

        mockAutoUpdater.downloadUpdate.mockImplementationOnce(async () => {
            mockAutoUpdater.emit('update-downloaded', { version: '1.17.1-beta.2' });
        });
        const retriedDownload = await controller.downloadUpdate();
        expect(retriedDownload.started).toBe(true);
        expect(controller.getState().status).toBe('downloaded');
    });

    it('preserves production jeffvli/feishin checkForUpdatesAndNotify on launch', () => {
        mockStoreData.set('release_channel', 'latest');
        mockAutoUpdater.checkForUpdatesAndNotify.mockResolvedValue(null);

        const controller = createUpdaterController({
            currentVersion: '1.17.0',
            getMainWindow: () => null,
            onBeforeInstall: vi.fn(),
        });

        controller.startOnLaunch();

        expect(mockAutoUpdater.setFeedURL).not.toHaveBeenCalled();
        expect(mockAutoUpdater.channel).toBe('latest');
        expect(mockAutoUpdater.autoDownload).toBe(true);
        expect(mockAutoUpdater.checkForUpdatesAndNotify).toHaveBeenCalledTimes(1);
    });

    it('skips electron-updater completely in Microsoft Store builds', async () => {
        mockWindowsStore.value = true;
        try {
            const controller = createUpdaterController({
                currentVersion: '1.17.2',
                getMainWindow: () => null,
                onBeforeInstall: vi.fn(),
            });

            controller.startOnLaunch();
            const checkResult = await controller.checkForUpdates();
            const downloadResult = await controller.downloadUpdate();
            const installed = controller.installUpdate();

            expect(mockAutoUpdater.checkForUpdatesAndNotify).not.toHaveBeenCalled();
            expect(mockAutoUpdater.checkForUpdates).not.toHaveBeenCalled();
            expect(checkResult.updateAvailable).toBe(false);
            expect(downloadResult.started).toBe(false);
            expect(downloadResult.error).toContain('Microsoft Store');
            expect(installed).toBe(false);
        } finally {
            mockWindowsStore.value = false;
        }
    });
});

describe('Real electron-updater GitHubProvider beta prerelease resolution', () => {
    let server: http.Server;
    let baseUrl = '';
    const requestLog: Array<{ headers: http.IncomingHttpHeaders; url: string }> = [];

    const winContent = Buffer.from('mock-github-nsis-beta-installer');
    const winSha512 = crypto.createHash('sha512').update(winContent).digest('base64');
    const winFilename = 'Feishin-1.17.1-beta.2-win-x64.exe';

    const linuxContent = Buffer.from('mock-github-appimage-beta-installer');
    const linuxSha512 = crypto.createHash('sha512').update(linuxContent).digest('base64');
    const linuxFilename = 'Feishin-1.17.1-beta.2-linux-x86_64.AppImage';

    beforeAll(async () => {
        server = http.createServer((req, res) => {
            const fullUrl = req.url || '/';
            const urlPath = fullUrl.split('?')[0];
            requestLog.push({ headers: req.headers, url: fullUrl });

            const repoPath = '/Arjun2000005/my-music-app-testing/releases';

            if (urlPath === `${repoPath}.atom`) {
                res.writeHead(200, { 'Content-Type': 'application/atom+xml' });
                res.end(
                    [
                        '<?xml version="1.0" encoding="UTF-8"?>',
                        '<feed xmlns="http://www.w3.org/2005/Atom">',
                        '  <title>Release notes from my-music-app-testing</title>',
                        '  <entry>',
                        '    <title>Feishin v1.17.1-beta.2</title>',
                        `    <link rel="alternate" href="https://github.com${repoPath}/tag/v1.17.1-beta.2"/>`,
                        '    <content>Beta 2 notes</content>',
                        '  </entry>',
                        '  <entry>',
                        '    <title>Feishin v1.17.1-beta.1</title>',
                        `    <link rel="alternate" href="https://github.com${repoPath}/tag/v1.17.1-beta.1"/>`,
                        '    <content>Beta 1 notes</content>',
                        '  </entry>',
                        '</feed>',
                    ].join('\n'),
                );
                return;
            }

            if (urlPath === `${repoPath}/download/v1.17.1-beta.2/beta.yml`) {
                res.writeHead(200, { 'Content-Type': 'text/yaml' });
                res.end(
                    [
                        'version: 1.17.1-beta.2',
                        'files:',
                        `  - url: ${winFilename}`,
                        `    sha512: ${winSha512}`,
                        `    size: ${winContent.length}`,
                        `path: ${winFilename}`,
                        `sha512: ${winSha512}`,
                        "releaseDate: '2026-12-04T12:00:00.000Z'",
                        '',
                    ].join('\n'),
                );
                return;
            }

            if (urlPath === `${repoPath}/download/v1.17.1-beta.2/beta-linux.yml`) {
                res.writeHead(200, { 'Content-Type': 'text/yaml' });
                res.end(
                    [
                        'version: 1.17.1-beta.2',
                        'files:',
                        `  - url: ${linuxFilename}`,
                        `    sha512: ${linuxSha512}`,
                        `    size: ${linuxContent.length}`,
                        `path: ${linuxFilename}`,
                        `sha512: ${linuxSha512}`,
                        "releaseDate: '2026-12-04T12:00:00.000Z'",
                        '',
                    ].join('\n'),
                );
                return;
            }

            if (urlPath === `${repoPath}/download/v1.17.1-beta.2/${winFilename}`) {
                res.writeHead(200, { 'Content-Length': String(winContent.length) });
                res.end(winContent);
                return;
            }

            if (urlPath === `${repoPath}/download/v1.17.1-beta.2/${linuxFilename}`) {
                res.writeHead(200, { 'Content-Length': String(linuxContent.length) });
                res.end(linuxContent);
                return;
            }

            res.writeHead(404);
            res.end('Not found');
        });

        await new Promise<void>((resolve) => {
            server.listen(0, '127.0.0.1', () => {
                const address = server.address();
                if (address && typeof address === 'object') {
                    baseUrl = `http://127.0.0.1:${address.port}`;
                }
                resolve();
            });
        });
    });

    afterAll(async () => {
        await new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()));
        });
    });

    function createLocalHttpExecutor() {
        return {
            request: async (options: {
                headers?: Record<string, string>;
                hostname?: string;
                path?: string;
                port?: number | string;
                protocol?: string;
            }) => {
                const portSuffix = options.port ? `:${options.port}` : '';
                const targetUrl =
                    options.hostname === 'github.com' || options.hostname === 'api.github.com'
                        ? `${baseUrl}${options.path}`
                        : `${options.protocol}//${options.hostname}${portSuffix}${options.path}`;
                const response = await fetch(targetUrl, {
                    headers: options.headers,
                });
                if (!response.ok) {
                    throw new Error(`HTTP ${response.status}`);
                }
                return response.text();
            },
        };
    }

    it('resolves Windows beta.yml and Linux beta-linux.yml from GitHub releases atom feed anonymously', async () => {
        const nodeRequire = createRequire(import.meta.url);
        const { GitHubProvider } = nodeRequire('electron-updater/out/providers/GitHubProvider');
        const { findFile } = nodeRequire('electron-updater/out/providers/Provider');

        // 1. Windows NSIS client fetches beta.yml -> .exe
        requestLog.length = 0;
        const winProvider = new GitHubProvider(
            BETA_GITHUB_UPDATER_CONFIG,
            { allowPrerelease: true, channel: 'beta', currentVersion: '1.17.1-beta.1' },
            { executor: createLocalHttpExecutor(), platform: 'win32' },
        );
        expect(winProvider.channel).toBe('beta');

        const winInfo = await winProvider.getLatestVersion();
        expect(winInfo.version).toBe('1.17.1-beta.2');
        const winFile = findFile(winProvider.resolveFiles(winInfo), 'exe');
        expect(winFile.url.toString()).toBe(
            `https://github.com/Arjun2000005/my-music-app-testing/releases/download/v1.17.1-beta.2/${winFilename}`,
        );
        expect(requestLog.some((r) => r.url.endsWith('/releases.atom'))).toBe(true);
        expect(requestLog.some((r) => r.url.endsWith('/beta.yml'))).toBe(true);
        expect(requestLog.some((r) => r.url.endsWith('/beta-linux.yml'))).toBe(false);

        const localWinDownload = winFile.url.toString().replace('https://github.com', baseUrl);
        const winBuf = Buffer.from(await (await fetch(localWinDownload)).arrayBuffer());
        expect(crypto.createHash('sha512').update(winBuf).digest('base64')).toBe(winSha512);

        // 2. Linux AppImage client fetches beta-linux.yml -> .AppImage
        requestLog.length = 0;
        const linuxProvider = new GitHubProvider(
            BETA_GITHUB_UPDATER_CONFIG,
            { allowPrerelease: true, channel: 'beta', currentVersion: '1.17.1-beta.1' },
            { executor: createLocalHttpExecutor(), platform: 'linux' },
        );
        expect(linuxProvider.channel).toBe('beta-linux');

        const linuxInfo = await linuxProvider.getLatestVersion();
        expect(linuxInfo.version).toBe('1.17.1-beta.2');
        const linuxFile = findFile(linuxProvider.resolveFiles(linuxInfo), 'AppImage', [
            'rpm',
            'deb',
            'pacman',
        ]);
        expect(linuxFile.url.toString()).toBe(
            `https://github.com/Arjun2000005/my-music-app-testing/releases/download/v1.17.1-beta.2/${linuxFilename}`,
        );
        expect(requestLog.some((r) => r.url.endsWith('/beta-linux.yml'))).toBe(true);
        expect(requestLog.some((r) => r.url.endsWith('/beta.yml'))).toBe(false);

        const localLinuxDownload = linuxFile.url.toString().replace('https://github.com', baseUrl);
        const linuxBuf = Buffer.from(await (await fetch(localLinuxDownload)).arrayBuffer());
        expect(crypto.createHash('sha512').update(linuxBuf).digest('base64')).toBe(linuxSha512);

        for (const req of requestLog) {
            expect(req.headers.authorization).toBeUndefined();
        }
    });
});
