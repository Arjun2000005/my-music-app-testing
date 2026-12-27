import { afterEach, describe, expect, it, vi } from 'vitest';

const storeState = vi.hoisted(() => ({
    progressListeners: new Set<(state: { timestamp: number }) => void>(),
    speed: 1,
    speedListeners: new Set<(state: { speed: number }) => void>(),
    status: 'PLAYING',
    statusListeners: new Set<(state: { status: string }) => void>(),
    timestamp: 40,
}));

vi.mock('/@/shared/types/types', () => ({
    PlayerStatus: {
        PAUSED: 'PAUSED',
        PLAYING: 'PLAYING',
    },
}));

vi.mock('/@/renderer/store/player.store', () => ({
    subscribePlayerSpeed: (cb: (state: { speed: number }) => void) => {
        storeState.speedListeners.add(cb);
        return () => storeState.speedListeners.delete(cb);
    },
    subscribePlayerStatus: (cb: (state: { status: string }) => void) => {
        storeState.statusListeners.add(cb);
        return () => storeState.statusListeners.delete(cb);
    },
    usePlayerStoreBase: {
        getState: () => ({
            player: {
                speed: storeState.speed,
                status: storeState.status,
            },
        }),
    },
}));

vi.mock('/@/renderer/store/timestamp.store', () => ({
    subscribePlayerProgress: (cb: (state: { timestamp: number }) => void) => {
        storeState.progressListeners.add(cb);
        return () => storeState.progressListeners.delete(cb);
    },
    useTimestampStoreBase: {
        getState: () => ({
            timestamp: storeState.timestamp,
        }),
    },
}));

import { createFeishinLyricsClock } from '../src/renderer/features/lyrics/canvas/feishin-clock';

describe('createFeishinLyricsClock syncFromStore', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        storeState.progressListeners.clear();
        storeState.speedListeners.clear();
        storeState.statusListeners.clear();
        storeState.status = 'PLAYING';
        storeState.speed = 1;
        storeState.timestamp = 40;
    });

    it('preserves active extrapolation on syncFromStore when store timestamp is unchanged, and reanchors on seeks or status changes', () => {
        let now = 1000;
        vi.spyOn(performance, 'now').mockImplementation(() => now);
        const onSeekOrStatusChange = vi.fn();

        const controller = createFeishinLyricsClock({
            delayMsRef: { current: 0 },
            onSeekOrStatusChange,
        });

        expect(controller.clock.timeMs()).toBe(40000);

        // Simulate 400ms elapsed between discrete store progress polls (~500ms in MPV)
        now = 1400;
        expect(controller.clock.timeMs()).toBe(40400);

        // Unsuspending/unpausing while playing must not rewind clock back to stale discrete 40000ms
        controller.syncFromStore();
        expect(controller.clock.timeMs()).toBe(40400);

        // Actual store timestamp jump (seek) or pause transitions reanchor cleanly
        storeState.timestamp = 80;
        now = 1450;
        controller.syncFromStore();
        expect(controller.clock.timeMs()).toBe(80000);

        storeState.status = 'PAUSED';
        now = 2000;
        controller.syncFromStore();
        expect(controller.clock.timeMs()).toBe(80000);

        controller.dispose();
    });
});
