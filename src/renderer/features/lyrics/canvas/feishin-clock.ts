import type { LyricsClock } from './types';

import {
    subscribePlayerSpeed,
    subscribePlayerStatus,
    usePlayerStoreBase,
} from '/@/renderer/store/player.store';
import { subscribePlayerProgress, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { PlayerStatus } from '/@/shared/types/types';

// Bridge up to 850ms between discrete store updates (e.g. MPV polls every 500ms)
// so word-by-word canvas sweeps stay smooth across both WebPlayer and desktop MPV.
const MAX_CARRY_MS = 850;
const SEEK_JUMP_THRESHOLD_MS = 220;
const JITTER_BACKWARD_TOLERANCE_MS = 35;
const AUDIO_BACKWARD_TOLERANCE_MS = 120;

export interface FeishinClockController {
    clock: LyricsClock;
    dispose: () => void;
    seekTo: (seekMs: number) => void;
    syncFromStore: () => void;
}

interface AudioAnchor {
    frameMs: number;
    mediaMs: number;
    rate: number;
}

export function createFeishinLyricsClock(options: {
    delayMsRef: React.RefObject<number>;
    onSeekOrStatusChange?: () => void;
}): FeishinClockController {
    const { delayMsRef, onSeekOrStatusChange } = options;

    let status = usePlayerStoreBase.getState().player.status;
    let speed = usePlayerStoreBase.getState().player.speed || 1;
    let anchorTimeMs = useTimestampStoreBase.getState().timestamp * 1000;
    let anchorPerfMs = performance.now();
    let lastDeliveredMs = anchorTimeMs;
    let lastStoreMs = anchorTimeMs;
    let audioAnchor: AudioAnchor | null = null;

    const rawTimeMs = (): number => {
        const audio = findRunningAudio();
        if (audio) {
            const mediaMs = audio.currentTime * 1000;
            const frameMs = performance.now();
            if (!audioAnchor || audioAnchor.mediaMs !== mediaMs) {
                audioAnchor = { frameMs, mediaMs, rate: audio.playbackRate || 1 };
                // Hold lastDeliveredMs across small extrapolation overshoots while staying locked to mediaMs.
                if (
                    mediaMs >= lastDeliveredMs ||
                    lastDeliveredMs - mediaMs > AUDIO_BACKWARD_TOLERANCE_MS
                ) {
                    lastDeliveredMs = mediaMs;
                }
                return lastDeliveredMs;
            }
            const carried = Math.min(Math.max(frameMs - audioAnchor.frameMs, 0), 100);
            const extrapolated = audioAnchor.mediaMs + carried * audioAnchor.rate;
            lastDeliveredMs = Math.max(lastDeliveredMs, extrapolated);
            return lastDeliveredMs;
        }

        audioAnchor = null;
        if (status !== PlayerStatus.PLAYING) {
            return anchorTimeMs;
        }
        const elapsed = Math.min(Math.max(0, performance.now() - anchorPerfMs), MAX_CARRY_MS);
        const extrapolated = anchorTimeMs + elapsed * speed;
        if (extrapolated >= lastDeliveredMs) {
            lastDeliveredMs = extrapolated;
            return extrapolated;
        }
        return lastDeliveredMs;
    };

    const reanchor = (timeMs: number) => {
        anchorTimeMs = timeMs;
        anchorPerfMs = performance.now();
        lastDeliveredMs = timeMs;
        lastStoreMs = timeMs;
        audioAnchor = null;
        lastAudioScanMs = 0;
    };

    const unsubscribeProgress = subscribePlayerProgress(({ timestamp }) => {
        const incomingMs = timestamp * 1000;
        lastStoreMs = incomingMs;
        if (status !== PlayerStatus.PLAYING) {
            reanchor(incomingMs);
            onSeekOrStatusChange?.();
            return;
        }

        const currentMs = rawTimeMs();
        const delta = incomingMs - currentMs;
        if (Math.abs(delta) > SEEK_JUMP_THRESHOLD_MS) {
            reanchor(incomingMs);
            onSeekOrStatusChange?.();
            return;
        }

        // Ignore tiny backwards jitter caused by async IPC latency while still preventing drift
        if (delta >= -JITTER_BACKWARD_TOLERANCE_MS) {
            anchorTimeMs = Math.max(incomingMs, lastDeliveredMs);
            anchorPerfMs = performance.now();
            lastDeliveredMs = anchorTimeMs;
        }
    });

    const unsubscribeStatus = subscribePlayerStatus(({ status: nextStatus }) => {
        status = nextStatus;
        reanchor(useTimestampStoreBase.getState().timestamp * 1000);
        onSeekOrStatusChange?.();
    });

    const unsubscribeSpeed = subscribePlayerSpeed(({ speed: nextSpeed }) => {
        const currentMs = rawTimeMs();
        speed = nextSpeed || 1;
        reanchor(currentMs);
        onSeekOrStatusChange?.();
    });

    return {
        clock: {
            playing: () => {
                const audio = findRunningAudio();
                if (audio) return !audio.paused;
                return status === PlayerStatus.PLAYING;
            },
            timeMs: () => rawTimeMs() + (delayMsRef.current ?? 0),
        },
        dispose: () => {
            unsubscribeProgress();
            unsubscribeStatus();
            unsubscribeSpeed();
        },
        seekTo: (seekMs: number) => {
            reanchor(seekMs);
            onSeekOrStatusChange?.();
        },
        syncFromStore: () => {
            const prevStatus = status;
            status = usePlayerStoreBase.getState().player.status;
            speed = usePlayerStoreBase.getState().player.speed || 1;
            const storeMs = useTimestampStoreBase.getState().timestamp * 1000;
            // While continuously playing with an unchanged store poll, keep elapsed extrapolation so unsuspending never rewinds.
            if (
                prevStatus !== status ||
                status !== PlayerStatus.PLAYING ||
                storeMs !== lastStoreMs
            ) {
                reanchor(storeMs);
            }
            onSeekOrStatusChange?.();
        },
    };
}

const AUDIO_SCAN_COOLDOWN_MS = 250;
let cachedAudioEl: HTMLAudioElement | null = null;
let lastAudioScanMs = 0;
let audioPlayListenerAttached = false;

function ensureAudioPlayListener() {
    if (audioPlayListenerAttached || typeof document === 'undefined') return;
    audioPlayListenerAttached = true;
    document.addEventListener(
        'play',
        (event) => {
            if (event.target instanceof HTMLAudioElement) {
                cachedAudioEl = event.target;
                lastAudioScanMs = 0;
            }
        },
        true,
    );
}

function findRunningAudio(): HTMLAudioElement | null {
    if (typeof document === 'undefined') return null;
    ensureAudioPlayListener();
    if (
        cachedAudioEl &&
        cachedAudioEl.isConnected &&
        !cachedAudioEl.paused &&
        !cachedAudioEl.ended &&
        cachedAudioEl.readyState > 2 &&
        !Number.isNaN(cachedAudioEl.currentTime)
    ) {
        return cachedAudioEl;
    }
    const now = performance.now();
    if (lastAudioScanMs > 0 && now - lastAudioScanMs < AUDIO_SCAN_COOLDOWN_MS) {
        return null;
    }
    lastAudioScanMs = now;
    const audios = document.querySelectorAll('audio');
    for (let i = 0; i < audios.length; i += 1) {
        const a = audios[i];
        if (!a.paused && !a.ended && a.readyState > 2 && !Number.isNaN(a.currentTime)) {
            cachedAudioEl = a;
            return a;
        }
    }
    cachedAudioEl = null;
    return null;
}
