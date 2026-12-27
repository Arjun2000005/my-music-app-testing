import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('/@/renderer/hooks/use-app-updater', () => ({
    IS_BETA_BUILD: true,
    useAppUpdater: () => ({ checkForUpdates: vi.fn(), state: { currentVersion: '1.17.2-beta.8' } }),
}));
vi.mock('/@/renderer/hooks/use-github-releases', () => ({
    parseVersionFromTag: (tag: string) => tag.replace(/^v/, ''),
    useGithubLatestRelease: () => ({ data: null }),
}));
vi.mock('/@/renderer/store', () => ({
    useAppStore: () => vi.fn(),
    useWindowSettings: () => ({ disableAutoUpdate: false }),
}));
vi.mock('/@/renderer/store/access.store', () => ({
    useAccessStore: { getState: () => ({ publicHandle: null, setAccessState: vi.fn() }) },
    useAnalyticsPublicHandle: () => null,
}));
vi.mock('/@/renderer/utils/logger', () => ({
    logger: { debug: vi.fn() },
}));

import {
    closeWebSocketSafely,
    isNewerBetaVersion,
    toUpdateWsUrl,
} from '../src/renderer/hooks/use-check-for-updates';

describe('update push helpers', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });
    it('compares beta and stable semver versions accurately', () => {
        expect(isNewerBetaVersion('1.17.2-beta.9', '1.17.2-beta.8')).toBe(true);
        expect(isNewerBetaVersion('1.17.2-beta.10', '1.17.2-beta.9')).toBe(true);
        expect(isNewerBetaVersion('v1.18.0-beta.1', '1.17.2-beta.9')).toBe(true);
        expect(isNewerBetaVersion('1.17.2', '1.17.2-beta.9')).toBe(true);
        expect(isNewerBetaVersion('1.17.2-beta.8', '1.17.2-beta.8')).toBe(false);
        expect(isNewerBetaVersion('1.17.2-beta.7', '1.17.2-beta.8')).toBe(false);
        expect(isNewerBetaVersion('1.17.2-beta.9', '1.17.2')).toBe(false);
        expect(isNewerBetaVersion('invalid', '1.17.2-beta.8')).toBe(false);
    });

    it('converts analytics base URLs to WebSocket update endpoints', () => {
        expect(toUpdateWsUrl('https://ox-music-analytics.ox-music.workers.dev/', 'beta')).toBe(
            'wss://ox-music-analytics.ox-music.workers.dev/v1/updates/ws?channel=beta',
        );
        expect(
            toUpdateWsUrl(
                'https://ox-music-analytics.ox-music.workers.dev/',
                'beta',
                'ox-12ab34cd',
            ),
        ).toBe(
            'wss://ox-music-analytics.ox-music.workers.dev/v1/updates/ws?channel=beta&handle=ox-12ab34cd',
        );
        expect(toUpdateWsUrl('http://localhost:8787', 'latest', 'bad-handle')).toBe(
            'ws://localhost:8787/v1/updates/ws?channel=latest',
        );
        expect(toUpdateWsUrl('', 'beta')).toBeNull();
        expect(toUpdateWsUrl('ftp://example.com', 'beta')).toBeNull();
    });

    it('closes CONNECTING WebSockets only after open to avoid handshake warnings', () => {
        vi.stubGlobal('WebSocket', { CONNECTING: 0, OPEN: 1 });
        const listeners = new Map<string, () => void>();
        const connectingClose = vi.fn();
        const connectingSocket = {
            addEventListener: vi.fn((event: string, cb: () => void) => {
                listeners.set(event, cb);
            }),
            close: connectingClose,
            readyState: 0,
        };

        closeWebSocketSafely(connectingSocket);
        expect(connectingClose).not.toHaveBeenCalled();
        listeners.get('open')?.();
        expect(connectingClose).toHaveBeenCalledTimes(1);

        const openClose = vi.fn();
        closeWebSocketSafely({
            addEventListener: vi.fn(),
            close: openClose,
            readyState: 1,
        });
        expect(openClose).toHaveBeenCalledTimes(1);
    });
});
