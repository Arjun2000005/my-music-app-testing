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
    disableAutoUpdates: () => false,
    isLinux: () => false,
    isMacOS: () => false,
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
    createUpdaterController,
    GITLAB_BETA_UPDATER_CONFIG,
    isBetaAppVersion,
    resolveUpdaterChannel,
} from '../src/main/features/core/updater';

describe('GitLab beta auto-updater architecture', () => {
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
        expect(isBetaAppVersion('1.17.0-beta.1')).toBe(true);
        expect(isBetaAppVersion('1.17.0')).toBe(false);
        expect(isBetaAppVersion('1.17.0-alpha.1')).toBe(false);

        // Beta build always resolves to GitLab beta channel without tokens
        expect(resolveUpdaterChannel('1.17.0-beta.1', 'latest')).toEqual({
            channel: 'beta',
            provider: 'gitlab',
        });
        expect(resolveUpdaterChannel('1.17.0-beta.1', 'alpha')).toEqual({
            channel: 'beta',
            provider: 'gitlab',
        });
        expect('token' in GITLAB_BETA_UPDATER_CONFIG).toBe(false);
        expect(GITLAB_BETA_UPDATER_CONFIG).toEqual({
            channel: 'beta',
            host: 'gitlab.com',
            projectId: '89871662',
            provider: 'gitlab',
            uploadTarget: 'generic_package',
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
            currentVersion: '1.17.0-beta.1',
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
            const info = { version: '1.17.0-beta.2' };
            mockAutoUpdater.emit('update-available', info);
            return { isUpdateAvailable: true, updateInfo: info };
        });

        const checkResult = await controller.checkForUpdates();

        expect(mockAutoUpdater.setFeedURL).toHaveBeenCalledWith(GITLAB_BETA_UPDATER_CONFIG);
        expect(mockAutoUpdater.channel).toBe('beta');
        expect(mockAutoUpdater.allowPrerelease).toBe(true);
        expect(mockAutoUpdater.allowDowngrade).toBe(true);
        expect(mockAutoUpdater.disableDifferentialDownload).toBe(true);
        expect(mockAutoUpdater.autoDownload).toBe(false);
        expect(mockStoreData.get('release_channel')).toBe('beta');

        expect(checkResult.updateAvailable).toBe(true);
        expect(checkResult.version).toBe('1.17.0-beta.2');
        expect(controller.getState().status).toBe('available');
        expect(mockSend).toHaveBeenCalledWith('update-available', '1.17.0-beta.2');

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

        mockAutoUpdater.emit('update-downloaded', { version: '1.17.0-beta.2' });
        resolveDownload();
        await Promise.all([firstDownload, duplicateDownload]);

        expect(controller.getState().status).toBe('downloaded');
        expect(controller.getState().downloadedVersion).toBe('1.17.0-beta.2');

        // Registered IPC handlers return consistent state
        const stateHandler = mockIpcHandlers.get('app-get-update-state');
        expect(stateHandler?.()).toMatchObject({
            downloadedVersion: '1.17.0-beta.2',
            status: 'downloaded',
        });

        // Install update sets installing flag + bypasses tray + calls quitAndInstall(true, true)
        const installStarted = controller.installUpdate();
        expect(installStarted).toBe(true);
        expect(onBeforeInstall).toHaveBeenCalledTimes(1);
        expect(controller.getState().status).toBe('installing');

        await new Promise((resolve) => setImmediate(resolve));
        expect(mockAutoUpdater.quitAndInstall).toHaveBeenCalledWith(true, true);
    });

    it('handles network errors, unavailable updates, and interrupted downloads cleanly', async () => {
        const controller = createUpdaterController({
            currentVersion: '1.17.0-beta.1',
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
            mockAutoUpdater.emit('update-not-available', { version: '1.17.0-beta.1' });
            return { isUpdateAvailable: false, updateInfo: { version: '1.17.0-beta.1' } };
        });
        const noUpdate = await controller.checkForUpdates();
        expect(noUpdate.updateAvailable).toBe(false);
        expect(controller.getState().status).toBe('not-available');

        // Update becomes available, download interrupts, then retry completes
        mockAutoUpdater.checkForUpdates.mockImplementationOnce(async () => {
            const info = { version: '1.17.0-beta.2' };
            mockAutoUpdater.emit('update-available', info);
            return { isUpdateAvailable: true, updateInfo: info };
        });
        await controller.checkForUpdates();

        mockAutoUpdater.downloadUpdate.mockRejectedValueOnce(new Error('socket hang up'));
        const failedDownload = await controller.downloadUpdate();
        expect(failedDownload.started).toBe(false);
        expect(failedDownload.error).toContain('socket hang up');
        expect(controller.getState().status).toBe('error');
        expect(controller.getState().availableVersion).toBe('1.17.0-beta.2');

        mockAutoUpdater.downloadUpdate.mockImplementationOnce(async () => {
            mockAutoUpdater.emit('update-downloaded', { version: '1.17.0-beta.2' });
        });
        const retriedDownload = await controller.downloadUpdate();
        expect(retriedDownload.started).toBe(true);
        expect(controller.getState().status).toBe('downloaded');
    });

    it('preserves GitHub checkForUpdatesAndNotify on launch for production builds', () => {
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
});

describe('Real electron-updater GitLabProvider Generic Package Registry resolution', () => {
    let server: http.Server;
    let baseUrl = '';
    const requestLog: Array<{ headers: http.IncomingHttpHeaders; url: string }> = [];
    const installerContent = Buffer.from('mock-nsis-beta-installer-binary-payload');
    const installerSha512 = crypto.createHash('sha512').update(installerContent).digest('base64');
    const installerFilename = 'Feishin-1.17.0-beta.2-win-x64.exe';

    beforeAll(async () => {
        server = http.createServer((req, res) => {
            const urlPath = req.url || '/';
            requestLog.push({ headers: req.headers, url: urlPath });

            const packageBase = `/api/v4/projects/89871662/packages/generic/releases/1.17.0-beta.2`;

            if (urlPath === '/api/v4/projects/89871662/releases/permalink/latest') {
                res.writeHead(200, { 'Content-Type': 'application/json' });
                res.end(
                    JSON.stringify({
                        assets: {
                            links: [
                                {
                                    direct_asset_url: `${baseUrl}${packageBase}/beta.yml`,
                                    name: 'beta.yml',
                                },
                                {
                                    direct_asset_url: `${baseUrl}${packageBase}/${installerFilename}`,
                                    name: installerFilename,
                                },
                                {
                                    direct_asset_url: `${baseUrl}${packageBase}/${installerFilename}.blockmap`,
                                    name: `${installerFilename}.blockmap`,
                                },
                            ],
                        },
                        description: 'Beta release notes',
                        name: 'v1.17.0-beta.2',
                        tag_name: 'v1.17.0-beta.2',
                        upcoming_release: false,
                    }),
                );
                return;
            }

            if (urlPath === `${packageBase}/beta.yml`) {
                res.writeHead(200, { 'Content-Type': 'text/yaml' });
                res.end(
                    [
                        'version: 1.17.0-beta.2',
                        'files:',
                        `  - url: ${installerFilename}`,
                        `    sha512: ${installerSha512}`,
                        `    size: ${installerContent.length}`,
                        `path: ${installerFilename}`,
                        `sha512: ${installerSha512}`,
                        "releaseDate: '2026-12-04T12:00:00.000Z'",
                        '',
                    ].join('\n'),
                );
                return;
            }

            if (urlPath === `${packageBase}/${installerFilename}`) {
                res.writeHead(200, {
                    'Content-Length': String(installerContent.length),
                    'Content-Type': 'application/octet-stream',
                });
                res.end(installerContent);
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

    it('fetches beta.yml and resolves unauthenticated Generic Package download URLs', async () => {
        const nodeRequire = createRequire(import.meta.url);
        const { GitLabProvider } = nodeRequire('electron-updater/out/providers/GitLabProvider');

        const httpExecutor = {
            request: async (options: {
                headers?: Record<string, string>;
                hostname?: string;
                path?: string;
                port?: number | string;
                protocol?: string;
            }) => {
                const portSuffix = options.port ? `:${options.port}` : '';
                const targetUrl =
                    options.hostname === 'gitlab.com'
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

        const provider = new GitLabProvider(
            GITLAB_BETA_UPDATER_CONFIG,
            { channel: 'beta' },
            { executor: httpExecutor, platform: 'win32' },
        );

        const updateInfo = await provider.getLatestVersion();
        expect(updateInfo.version).toBe('1.17.0-beta.2');
        expect(updateInfo.path).toBe(installerFilename);

        const resolvedFiles = provider.resolveFiles(updateInfo);
        expect(resolvedFiles).toHaveLength(1);
        expect(resolvedFiles[0].url.toString()).toBe(
            `${baseUrl}/api/v4/projects/89871662/packages/generic/releases/1.17.0-beta.2/${installerFilename}`,
        );
        expect(resolvedFiles[0].info.sha512).toBe(installerSha512);

        // Download anonymously and verify payload integrity
        const installerRes = await fetch(resolvedFiles[0].url.toString());
        expect(installerRes.status).toBe(200);
        const downloadedBuf = Buffer.from(await installerRes.arrayBuffer());
        expect(crypto.createHash('sha512').update(downloadedBuf).digest('base64')).toBe(
            installerSha512,
        );

        // Confirm zero auth tokens were ever sent on public beta metadata/package requests
        for (const req of requestLog) {
            expect(req.headers['private-token']).toBeUndefined();
            expect(req.headers.authorization).toBeUndefined();
        }
    });
});
