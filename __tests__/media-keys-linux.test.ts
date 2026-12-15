import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockEnv, mockGlobalShortcut, mockStore, mockSystemPreferences } = vi.hoisted(() => ({
    mockEnv: {
        isLinux: vi.fn(() => true),
        isMacOS: vi.fn(() => false),
        isWindows: vi.fn(() => false),
    },
    mockGlobalShortcut: {
        register: vi.fn(),
        unregister: vi.fn(),
    },
    mockStore: {
        get: vi.fn((_key: string, defaultVal?: unknown) => defaultVal),
        set: vi.fn(),
    },
    mockSystemPreferences: {
        isTrustedAccessibilityClient: vi.fn(() => true),
    },
}));

vi.mock('electron', () => ({
    globalShortcut: mockGlobalShortcut,
    systemPreferences: mockSystemPreferences,
}));

vi.mock('../src/main/features/core/settings', () => ({
    store: mockStore,
}));

vi.mock(
    '/@/shared/api/jellyfin/jellyfin-types',
    async () => import('../src/shared/api/jellyfin/jellyfin-types'),
);
vi.mock(
    '/@/shared/api/navidrome/navidrome-types',
    async () => import('../src/shared/api/navidrome/navidrome-types'),
);
vi.mock('/@/shared/types/domain-types', async () => import('../src/shared/types/domain-types'));
vi.mock('/@/main/env', () => mockEnv);
vi.mock('/@/shared/types/types', async () => import('../src/shared/types/types'));

import { disableMediaKeys, enableMediaKeys } from '../src/main/features/core/player/media-keys';
import { PlayerType } from '../src/shared/types/types';

describe('Linux GlobalShortcuts Portal Prevention (media-keys)', () => {
    const fakeWindow = { webContents: { send: vi.fn() } } as any;

    beforeEach(() => {
        mockGlobalShortcut.register.mockReset();
        mockGlobalShortcut.unregister.mockReset();
        mockStore.get.mockReset();
        mockStore.get.mockImplementation((_key: string, defaultVal?: unknown) => defaultVal);
        mockEnv.isLinux.mockReturnValue(true);
        mockEnv.isMacOS.mockReturnValue(false);
        mockEnv.isWindows.mockReturnValue(false);
    });

    it('never calls globalShortcut.register or unregister on Linux (MPRIS handles media keys)', () => {
        enableMediaKeys(fakeWindow);
        disableMediaKeys();

        expect(mockGlobalShortcut.register).not.toHaveBeenCalled();
        expect(mockGlobalShortcut.unregister).not.toHaveBeenCalled();
    });

    it('still registers media keys on non-Linux platforms when MediaSession is off or MPV is active', () => {
        mockEnv.isLinux.mockReturnValue(false);
        mockEnv.isWindows.mockReturnValue(true);
        mockStore.get.mockImplementation((key: string, defaultVal?: unknown) => {
            if (key === 'mediaSession') return false;
            if (key === 'playbackType') return PlayerType.WEB;
            return defaultVal;
        });

        enableMediaKeys(fakeWindow);
        expect(mockGlobalShortcut.register).toHaveBeenCalledTimes(4);
        expect(mockGlobalShortcut.register).toHaveBeenCalledWith(
            'MediaPlayPause',
            expect.any(Function),
        );

        disableMediaKeys();
        expect(mockGlobalShortcut.unregister).toHaveBeenCalledTimes(4);
    });
});
