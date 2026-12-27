import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ipcEmitter = new EventEmitter();
const mockIpcRenderer = {
    invoke: vi.fn(),
    on: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
        ipcEmitter.on(channel, listener);
    }),
    removeListener: vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
        ipcEmitter.removeListener(channel, listener);
    }),
    send: vi.fn(),
};

vi.mock('electron', () => ({
    ipcRenderer: mockIpcRenderer,
}));

vi.mock('/@/renderer/store/player.store', () => ({
    subscribePlayerSpeed: () => () => {},
    subscribePlayerStatus: () => () => {},
    usePlayerStoreBase: {
        getState: () => ({
            player: {
                speed: 1,
                status: 'playing',
            },
        }),
    },
}));

vi.mock('/@/shared/types/types', () => ({
    PlayerStatus: { PAUSED: 'paused', PLAYING: 'playing' },
}));

vi.mock('/@/renderer/store/timestamp.store', () => ({
    subscribePlayerProgress: () => () => {},
    useTimestampStoreBase: {
        getState: () => ({ timestamp: 12 }),
    },
}));

describe('Phase 2 Batch A regressions', () => {
    beforeEach(() => {
        ipcEmitter.removeAllListeners();
        vi.clearAllMocks();
    });

    it('remote and mpris unsubscribe only their own listeners on shared IPC channels', async () => {
        const { remote } = await import('../src/preload/remote');
        const { mpris } = await import('../src/preload/mpris');

        const remotePos = vi.fn();
        const mprisPos = vi.fn();
        const remoteSeek = vi.fn();
        const mprisSeek = vi.fn();
        const remoteVol = vi.fn();
        const mprisVol = vi.fn();

        const unsubRemotePos = remote.requestPosition(remotePos);
        const unsubMprisPos = mpris.requestPosition(mprisPos);
        const unsubRemoteSeek = remote.requestSeek(remoteSeek);
        const unsubMprisSeek = mpris.requestSeek(mprisSeek);
        const unsubRemoteVol = remote.requestVolume(remoteVol);
        const unsubMprisVol = mpris.requestVolume(mprisVol);

        unsubRemotePos();
        unsubRemoteSeek();
        unsubRemoteVol();

        ipcEmitter.emit('request-position', {}, { position: 42 });
        ipcEmitter.emit('request-seek', {}, { offset: 10 });
        ipcEmitter.emit('request-volume', {}, { volume: 65 });

        expect(remotePos).not.toHaveBeenCalled();
        expect(remoteSeek).not.toHaveBeenCalled();
        expect(remoteVol).not.toHaveBeenCalled();
        expect(mprisPos).toHaveBeenCalledWith({ position: 42 });
        expect(mprisSeek).toHaveBeenCalledWith({ offset: 10 });
        expect(mprisVol).toHaveBeenCalledWith({ volume: 65 });

        unsubMprisPos();
        unsubMprisSeek();
        unsubMprisVol();

        ipcEmitter.emit('request-position', {}, { position: 99 });
        ipcEmitter.emit('request-seek', {}, { offset: -5 });
        ipcEmitter.emit('request-volume', {}, { volume: 10 });

        expect(mprisPos).toHaveBeenCalledTimes(1);
        expect(mprisSeek).toHaveBeenCalledTimes(1);
        expect(mprisVol).toHaveBeenCalledTimes(1);
    });

    it('feishin-clock throttles fallback querySelectorAll(audio) scans when no audio is active', async () => {
        const querySelectorAll = vi.fn(() => []);
        const addEventListener = vi.fn();
        let fakeNow = 1000;
        const origDocument = globalThis.document;
        const origPerfNow = performance.now.bind(performance);

        vi.stubGlobal('document', {
            addEventListener,
            querySelectorAll,
        });
        vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);

        try {
            const { createFeishinLyricsClock } =
                await import('../src/renderer/features/lyrics/canvas/feishin-clock');
            const controller = createFeishinLyricsClock({ delayMsRef: { current: 0 } });

            // Multiple calls within the 250ms cooldown should trigger only one DOM scan.
            controller.clock.playing();
            controller.clock.timeMs();
            fakeNow = 1050;
            controller.clock.playing();
            controller.clock.timeMs();
            fakeNow = 1200;
            controller.clock.timeMs();
            expect(querySelectorAll).toHaveBeenCalledTimes(1);
            expect(addEventListener).toHaveBeenCalledWith('play', expect.any(Function), true);

            // Once past cooldown, a single fallback scan runs again.
            fakeNow = 1300;
            controller.clock.timeMs();
            expect(querySelectorAll).toHaveBeenCalledTimes(2);

            controller.dispose();
        } finally {
            vi.spyOn(performance, 'now').mockImplementation(origPerfNow);
            if (origDocument === undefined) {
                // @ts-expect-error restoring undefined global
                delete globalThis.document;
            } else {
                vi.stubGlobal('document', origDocument);
            }
        }
    });

    it('feishin-clock prevents small backward jumps on coarse audio.currentTime steps while allowing real seeks', async () => {
        const audio = {
            currentTime: 12,
            ended: false,
            isConnected: true,
            paused: false,
            playbackRate: 1,
            readyState: 4,
        };
        const querySelectorAll = vi.fn(() => [audio]);
        const addEventListener = vi.fn();
        let fakeNow = 2000;
        const origDocument = globalThis.document;
        const origPerfNow = performance.now.bind(performance);

        vi.stubGlobal('document', {
            addEventListener,
            querySelectorAll,
        });
        vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);

        try {
            const { createFeishinLyricsClock } =
                await import('../src/renderer/features/lyrics/canvas/feishin-clock');
            const controller = createFeishinLyricsClock({ delayMsRef: { current: 0 } });

            // Initial anchor at 12000ms
            expect(controller.clock.timeMs()).toBe(12000);

            // Extrapolates while currentTime stalls
            fakeNow = 2048;
            expect(controller.clock.timeMs()).toBe(12048);

            // Coarse media tick arrives slightly behind extrapolation (12035 < 12048): hold monotonic
            fakeNow = 2050;
            audio.currentTime = 12.035;
            expect(controller.clock.timeMs()).toBe(12048);

            // Resumes advancing cleanly once extrapolated media time catches up
            fakeNow = 2066;
            expect(controller.clock.timeMs()).toBe(12051);

            // Genuine backward seek (>120ms) jumps immediately
            fakeNow = 2082;
            audio.currentTime = 8;
            expect(controller.clock.timeMs()).toBe(8000);

            controller.dispose();
        } finally {
            vi.spyOn(performance, 'now').mockImplementation(origPerfNow);
            if (origDocument === undefined) {
                // @ts-expect-error restoring undefined global
                delete globalThis.document;
            } else {
                vi.stubGlobal('document', origDocument);
            }
        }
    });
});
