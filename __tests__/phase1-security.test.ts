import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const { ipcRemoveAllMock, ipcRemoveListenerMock, ipcSendMock } = vi.hoisted(() => ({
    ipcRemoveAllMock: vi.fn(),
    ipcRemoveListenerMock: vi.fn(),
    ipcSendMock: vi.fn(),
}));

vi.mock('electron', () => ({
    app: {
        getPath: () => os.tmpdir(),
        isPackaged: true,
    },
    ipcMain: {
        eventNames: () => [],
        handle: vi.fn(),
        on: vi.fn(),
    },
    ipcRenderer: {
        removeAllListeners: ipcRemoveAllMock,
        removeListener: ipcRemoveListenerMock,
        send: ipcSendMock,
    },
}));

vi.mock('electron-updater', () => ({
    AppImageUpdater: class {},
    autoUpdater: { on: vi.fn() },
    MacUpdater: class {},
    NsisUpdater: class {},
}));

vi.mock('../src/main/index', () => ({
    getMainWindow: () => null,
}));

vi.mock('/@/main/env', () => ({
    disableAutoUpdates: () => false,
    isLinux: () => false,
    isMacOS: () => false,
    isWindowsStore: () => false,
}));

vi.mock('/@/main/features/core/settings', () => ({
    store: { get: vi.fn(), set: vi.fn() },
}));

vi.mock('/@/main/logger', () => ({
    autoUpdaterLogInterface: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    default: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('/@/renderer/store', () => ({
    useAuthStore: {
        getState: () => ({
            actions: { logout: vi.fn(), updateServer: vi.fn() },
            currentServer: { id: 'srv-1', ndCredential: 'SECRET_ND_TOKEN_VALUE_123' },
        }),
    },
}));

vi.mock('/@/i18n/i18n', () => ({
    default: { t: (k: string) => k },
}));

vi.mock('/@/renderer/features/player/audio-player/utils/player-utils', () => ({
    convertToLogVolume: (v: number) => v,
}));

vi.mock('/@/renderer/store/network.store', () => ({
    isOfflineNow: () => false,
    showOfflinePlayToast: vi.fn(),
}));

vi.mock('/@/renderer/utils/logger', () => ({
    logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock('/@/shared/types/types', () => ({
    PlayerStatus: { PAUSED: 'paused', PLAYING: 'playing', STOPPED: 'stopped' },
}));

vi.mock('/@/shared/components/toast/toast', () => ({
    toast: { error: vi.fn() },
}));

import { createApp } from '../src/main/backend/app';
import { getDefaultLyricsDbPath } from '../src/main/backend/services/lyrics-v2/shared-engine';
import { ANALYTICS_STORE_KEYS, createAnalyticsClient } from '../src/main/features/core/analytics';
import { isValidDlnaMediaUrl, isValidDlnaSpeed } from '../src/main/features/core/dlna';
import {
    isValidMpvBinaryPath,
    sanitizeMpvExtraParameters,
} from '../src/main/features/core/player/mpv-security';
import {
    parseBasicAuthHeader,
    RemoteAuthLimiter,
    validateRemoteProxyUrl,
    verifyRemoteBasicAuth,
} from '../src/main/features/core/remote/remote-security';
import {
    isReadableSettingsKey,
    isSafeServerId,
    validateWritableSetting,
} from '../src/main/features/core/settings/settings-allowlist';
import { ALPHA_UPDATER_CONFIG, GITHUB_UPDATER_CONFIG } from '../src/main/features/core/updater';
import {
    isValidPlayerRepeat,
    isValidPlayerStatus,
    validateDlnaGroupMutePayload,
    validateGlobalShortcutsPayload,
} from '../src/main/utils/ipc-validators';
import {
    ALLOWED_AUDIO_EXTENSIONS,
    ALLOWED_IMAGE_EXTENSIONS,
    assertAllowedLocalPath,
    clearDialogGrantedPaths,
    detectImageMimeFromMagicBytes,
    grantDialogPaths,
} from '../src/main/utils/path-guard';
import { isAllowedNavigationUrl, validateExternalUrl } from '../src/main/utils/url-guard';
import { ipc } from '../src/preload/ipc';
import { authenticationFailure } from '../src/renderer/api/utils';
import { PlayerWrapper } from '../src/renderer/features/player/audio-player/engine/web-player-engine';

describe('Phase 1 security remediation guards', () => {
    beforeEach(() => {
        ipcSendMock.mockReset();
        ipcRemoveAllMock.mockReset();
        ipcRemoveListenerMock.mockReset();
        clearDialogGrantedPaths();
    });

    it('Finding #10: authenticationFailure never logs ndCredential', () => {
        const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            authenticationFailure({
                id: 'srv-1',
                ndCredential: 'SUPER_SECRET_TOKEN_987654',
            } as never);
            expect(errorSpy).toHaveBeenCalledTimes(1);
            const logged = JSON.stringify(errorSpy.mock.calls);
            expect(logged).not.toContain('SUPER_SECRET_TOKEN_987654');
            expect(logged).toContain('srv-1');
        } finally {
            errorSpy.mockRestore();
        }
    });

    it('Finding #8: getDefaultLyricsDbPath never defaults to os.tmpdir()', () => {
        const prev = process.env.FEISHIN_LYRICS_DB_PATH;
        delete process.env.FEISHIN_LYRICS_DB_PATH;
        try {
            const dbPath = getDefaultLyricsDbPath();
            const tmp = path.resolve(os.tmpdir());
            expect(path.resolve(dbPath).startsWith(`${tmp}${path.sep}`)).toBe(false);
            expect(dbPath.endsWith('lyrics-v2.sqlite')).toBe(true);
        } finally {
            if (prev !== undefined) process.env.FEISHIN_LYRICS_DB_PATH = prev;
        }
    });

    it('Finding #12: updater configs never point to upstream jeffvli/feishin', () => {
        expect(GITHUB_UPDATER_CONFIG.owner).not.toBe('jeffvli');
        expect(GITHUB_UPDATER_CONFIG.repo).not.toBe('feishin');
        expect(ALPHA_UPDATER_CONFIG.endpoint).toBe('');
    });

    it('Finding #6: DLNA validates URLs and playback speeds strictly', () => {
        expect(isValidDlnaMediaUrl('http://192.168.1.5:4533/rest/stream?id=1')).toBe(true);
        expect(isValidDlnaMediaUrl('https://cdn.example.com/song.mp3')).toBe(true);
        expect(isValidDlnaMediaUrl('file:///etc/passwd')).toBe(false);
        expect(isValidDlnaMediaUrl('concat:/etc/passwd')).toBe(false);
        expect(isValidDlnaMediaUrl('-re')).toBe(false);
        expect(isValidDlnaMediaUrl('not-a-url')).toBe(false);

        expect(isValidDlnaSpeed(1)).toBe(true);
        expect(isValidDlnaSpeed(1.5)).toBe(true);
        expect(isValidDlnaSpeed(0.25)).toBe(true);
        expect(isValidDlnaSpeed(4)).toBe(true);
        expect(isValidDlnaSpeed(0)).toBe(false);
        expect(isValidDlnaSpeed(10)).toBe(false);
        expect(isValidDlnaSpeed(Number.NaN)).toBe(false);
        expect(isValidDlnaSpeed(Number.POSITIVE_INFINITY)).toBe(false);
        expect(isValidDlnaSpeed('1.0' as unknown as number)).toBe(false);
    });

    it('Finding #2: preload ipc allowlists send and listener removal channels', () => {
        const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            for (const channel of [
                'logger-set-level',
                'set-global-shortcuts',
                'update-playback',
                'update-private-mode',
                'update-repeat',
                'update-shuffle',
                'update-sidebar-collapsed',
            ]) {
                ipc.send(channel, 'arg');
            }
            expect(ipcSendMock).toHaveBeenCalledTimes(7);

            // Sensitive/unallowlisted channels remain blocked (including generic settings-set)
            ipc.send('settings-set', { property: 'ignore_ssl', value: true });
            ipc.send('player-quit');
            ipc.send('app-restart');
            ipc.send('dlna-group-member-mute', { deviceId: 'd1', muted: true });
            expect(ipcSendMock).toHaveBeenCalledTimes(7);

            ipc.removeAllListeners('renderer-player-play');
            ipc.removeAllListeners('arbitrary-channel');
            expect(ipcRemoveAllMock).toHaveBeenCalledTimes(1);
            expect(ipcRemoveAllMock).toHaveBeenCalledWith('renderer-player-play');

            const fn = () => {};
            ipc.removeListener('renderer-open-settings', fn);
            ipc.removeListener('evil-channel', fn);
            expect(ipcRemoveListenerMock).toHaveBeenCalledTimes(1);
        } finally {
            warnSpy.mockRestore();
        }
    });

    it('IPC argument validators accept valid payloads and reject malformed ones', () => {
        expect(isValidPlayerStatus('playing')).toBe(true);
        expect(isValidPlayerStatus('paused')).toBe(true);
        expect(isValidPlayerStatus('invalid')).toBe(false);
        expect(isValidPlayerRepeat('all')).toBe(true);
        expect(isValidPlayerRepeat('bogus')).toBe(false);

        expect(validateDlnaGroupMutePayload({ deviceId: 'rincon-1', muted: true })).toEqual({
            deviceId: 'rincon-1',
            muted: true,
        });
        expect(validateDlnaGroupMutePayload({ deviceId: '', muted: true })).toBeNull();
        expect(validateDlnaGroupMutePayload({ deviceId: 'rincon-1', muted: 'yes' })).toBeNull();
        expect(validateDlnaGroupMutePayload(null)).toBeNull();

        const allowed = new Set(['next', 'playPause']);
        expect(
            validateGlobalShortcutsPayload(
                {
                    badKey: { allowGlobal: true, hotkey: 'ctrl+x', isGlobal: true },
                    next: { allowGlobal: true, hotkey: 'ctrl+right\n', isGlobal: true },
                    playPause: { allowGlobal: true, hotkey: 'space', isGlobal: false },
                },
                allowed,
            ),
        ).toEqual({
            playPause: { allowGlobal: true, hotkey: 'space', isGlobal: false },
        });
        expect(validateGlobalShortcutsPayload([], allowed)).toBeNull();
    });

    it('Issue 3: PlayerWrapper strips disableDeferredLoading before forwarding DOM props', () => {
        const element = PlayerWrapper({
            className: 'player-wrap',
            disableDeferredLoading: true,
            id: 'web-player-1',
        });
        expect(element.type).toBe('div');
        expect(element.props).toEqual({
            className: 'player-wrap',
            id: 'web-player-1',
        });
        expect('disableDeferredLoading' in element.props).toBe(false);
    });

    it('Finding #3: settings allowlist blocks sensitive, dotted, and prototype keys', () => {
        expect(validateWritableSetting('lyricsLocalOnly', true)).toEqual({
            ok: true,
            value: true,
        });
        expect(validateWritableSetting('password_store', 'gnome_libsecret').ok).toBe(true);
        expect(validateWritableSetting('password_store', 'basic').ok).toBe(false);
        expect(validateWritableSetting('server', {}).ok).toBe(false);
        expect(validateWritableSetting('server.foo', 'bar').ok).toBe(false);
        expect(validateWritableSetting('analytics_access_disabled', true).ok).toBe(false);
        expect(validateWritableSetting('ignore_ssl', true).ok).toBe(false);
        expect(validateWritableSetting('ignore_cors', true).ok).toBe(false);
        expect(validateWritableSetting('__proto__', {}).ok).toBe(false);
        expect(validateWritableSetting('lyricsLocalOnly', 'yes').ok).toBe(false);

        expect(isReadableSettingsKey('maximized')).toBe(true);
        expect(isReadableSettingsKey('server')).toBe(false);
        expect(isReadableSettingsKey('analytics_device_token')).toBe(false);
        expect(isSafeServerId('srv-1')).toBe(true);
        expect(isSafeServerId('__proto__')).toBe(false);
    });

    it('Finding #4: MPV parameter sanitizer blocks script/config/input injection flags', () => {
        const result = sanitizeMpvExtraParameters([
            '--audio-device=auto',
            '--gapless-audio=yes',
            '--script=/tmp/evil.lua',
            '--scripts=/tmp/scripts',
            '--include=/tmp/evil.conf',
            '--config-dir=/tmp',
            '--input-ipc-server=/tmp/pwn.sock',
            '--ytdl=yes',
            'positional-arg',
            '--audio-buffer=0.2\n--script=/tmp/x',
        ]);
        expect(result.params).toEqual(['--audio-device=auto', '--gapless-audio=yes']);
        expect(result.dropped).toHaveLength(8);
        expect(isValidMpvBinaryPath('/bin/sh')).toBe(false);
    });

    it('Finding #5: path-guard enforces realpath containment, dialog grants, and image magic bytes', async () => {
        const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'ox-guard-test-'));
        const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ox-guard-outside-'));
        try {
            const audioPath = path.join(tempRoot, 'track.mp3');
            const secretPath = path.join(outsideDir, 'secret.mp3');
            const symlinkPath = path.join(tempRoot, 'escape.mp3');
            const fakeImagePath = path.join(tempRoot, 'fake.png');
            await fs.writeFile(audioPath, 'audio');
            await fs.writeFile(secretPath, 'secret');
            await fs.writeFile(fakeImagePath, 'not actually a png');
            await fs.symlink(secretPath, symlinkPath);

            const resolved = await assertAllowedLocalPath(audioPath, {
                allowedExtensions: ALLOWED_AUDIO_EXTENSIONS,
                roots: [tempRoot],
            });
            expect(resolved).toBe(await fs.realpath(audioPath));

            await expect(
                assertAllowedLocalPath(symlinkPath, {
                    allowedExtensions: ALLOWED_AUDIO_EXTENSIONS,
                    roots: [tempRoot],
                }),
            ).rejects.toThrow(/outside allowed roots/i);

            await expect(
                assertAllowedLocalPath(secretPath, {
                    allowedExtensions: ALLOWED_AUDIO_EXTENSIONS,
                    roots: [tempRoot],
                }),
            ).rejects.toThrow(/outside allowed roots/i);

            grantDialogPaths([secretPath]);
            expect(
                await assertAllowedLocalPath(secretPath, {
                    allowedExtensions: ALLOWED_AUDIO_EXTENSIONS,
                    roots: [tempRoot],
                }),
            ).toBe(await fs.realpath(secretPath));

            expect(
                detectImageMimeFromMagicBytes(
                    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
                ),
            ).toBe('image/png');
            expect(detectImageMimeFromMagicBytes(Buffer.from('plain text'))).toBeNull();
            expect(ALLOWED_IMAGE_EXTENSIONS.has('.png')).toBe(true);
            expect(ALLOWED_IMAGE_EXTENSIONS.has('.svg')).toBe(false);
        } finally {
            await fs.rm(tempRoot, { force: true, recursive: true });
            await fs.rm(outsideDir, { force: true, recursive: true });
        }
    });

    it('Finding #7: remote Basic Auth handles colons, lockout, and proxy URL validation', () => {
        const header = `Basic ${Buffer.from('arjun:p@ss:with:colons').toString('base64')}`;
        expect(parseBasicAuthHeader(header)).toEqual({
            password: 'p@ss:with:colons',
            username: 'arjun',
        });
        expect(verifyRemoteBasicAuth(header, 'arjun', 'p@ss:with:colons')).toBe(true);
        expect(verifyRemoteBasicAuth(header, 'arjun', 'wrong')).toBe(false);

        const limiter = new RemoteAuthLimiter(3, 60_000);
        expect(limiter.isBlocked('1.2.3.4', 100)).toBe(false);
        expect(limiter.recordFailure('1.2.3.4', 100)).toBe(false);
        expect(limiter.recordFailure('1.2.3.4', 200)).toBe(false);
        expect(limiter.recordFailure('1.2.3.4', 300)).toBe(true);
        expect(limiter.isBlocked('1.2.3.4', 400)).toBe(true);
        limiter.reset('1.2.3.4');
        expect(limiter.isBlocked('1.2.3.4', 500)).toBe(false);

        expect(validateRemoteProxyUrl('https://img.example.com/a.jpg')).toBe(
            'https://img.example.com/a.jpg',
        );
        expect(validateRemoteProxyUrl('file:///etc/passwd')).toBeNull();
    });

    it('Finding #9: URL and navigation guards restrict protocols and origins', () => {
        expect(validateExternalUrl('https://example.com/page')).toBe(true);
        expect(validateExternalUrl('http://127.0.0.1:4533')).toBe(true);
        expect(validateExternalUrl('javascript:alert(1)')).toBe(false);
        expect(validateExternalUrl('file:///etc/passwd')).toBe(false);
        expect(validateExternalUrl('http://[invalid')).toBe(false);

        const opts = {
            devRendererUrl: 'http://127.0.0.1:5174',
            rendererFileUrl: 'file:///opt/ox/resources/app/out/renderer/index.html',
        };
        expect(isAllowedNavigationUrl('http://127.0.0.1:5174/#/home', opts)).toBe(true);
        expect(
            isAllowedNavigationUrl('file:///opt/ox/resources/app/out/renderer/index.html#/', opts),
        ).toBe(true);
        expect(isAllowedNavigationUrl('https://evil.example/phish', opts)).toBe(false);
    });

    it('Finding #11: analytics rejects http:// in prod and rejects malformed device tokens', () => {
        const store = {
            data: new Map<string, unknown>([
                [ANALYTICS_STORE_KEYS.deviceToken, 'invalid!token!with!spaces!and!bangs!!!!'],
            ]),
            delete: (k: string) => {
                store.data.delete(k);
            },
            get: (k: string) => store.data.get(k),
            set: (k: string, v: unknown) => {
                store.data.set(k, v);
            },
        };
        const prodHttpClient = createAnalyticsClient({
            allowInsecureHttp: false,
            appVersion: '1.17.3',
            baseUrl: 'http://ox-music-analytics.example.com',
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu' }),
            store,
        });
        expect(prodHttpClient.getStatus()).toEqual({ configured: false, enabled: false });

        const prodHttpsClient = createAnalyticsClient({
            allowInsecureHttp: false,
            appVersion: '1.17.3',
            baseUrl: 'https://ox-music-analytics.example.com',
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu' }),
            store,
        });
        expect(prodHttpsClient.getStatus()).toEqual({ configured: true, enabled: true });
    });
});

describe('Finding #1: embedded backend auth and CORS', () => {
    const TOKEN = 'test-backend-token-0123456789abcdef';
    let server: http.Server;
    let baseUrl = '';
    const prevToken = process.env.ECHO_BACKEND_TOKEN;

    beforeAll(async () => {
        process.env.ECHO_BACKEND_TOKEN = TOKEN;
        const app = createApp();
        server = await new Promise<http.Server>((resolve) => {
            const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
        });
        const addr = server.address();
        if (addr && typeof addr === 'object') {
            baseUrl = `http://127.0.0.1:${addr.port}`;
        }
    });

    afterAll(async () => {
        if (prevToken === undefined) {
            delete process.env.ECHO_BACKEND_TOKEN;
        } else {
            process.env.ECHO_BACKEND_TOKEN = prevToken;
        }
        await new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()));
        });
    });

    it('keeps /api/health open, rejects unauthenticated /api/local/library, and blocks evil origins', async () => {
        const health = await fetch(`${baseUrl}/api/health`);
        expect(health.status).toBe(200);

        const unauth = await fetch(`${baseUrl}/api/local/library`, {
            headers: { Origin: 'https://evil.example' },
        });
        expect(unauth.status).toBe(401);
        expect(unauth.headers.get('access-control-allow-origin')).toBeNull();

        const auth = await fetch(`${baseUrl}/api/local/library`, {
            headers: {
                Origin: 'http://127.0.0.1:5174',
                'X-OX-Backend-Token': TOKEN,
            },
        });
        expect(auth.status).toBe(200);
        expect(auth.headers.get('access-control-allow-origin')).toBe('http://127.0.0.1:5174');
    });
});
