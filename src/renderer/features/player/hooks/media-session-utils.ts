export interface MediaSessionArtworkItem {
    sizes?: string;
    src: string;
    type?: string;
}

export interface MediaSessionPositionPayload {
    duration: number;
    playbackRate: number;
    position: number;
}

export interface MediaSessionSyncSnapshot {
    duration: number;
    playbackRate: number;
    position: number;
    status: string;
    syncedAtMs: number;
}

export function buildMediaSessionArtwork(imageUrl?: null | string): MediaSessionArtworkItem[] {
    if (!imageUrl || typeof imageUrl !== 'string') {
        return [];
    }

    const trimmed = imageUrl.trim();
    if (!trimmed) {
        return [];
    }

    const cleanPath = trimmed.split('?')[0].split('#')[0].toLowerCase();
    if (cleanPath.endsWith('.png')) {
        return [{ sizes: '512x512', src: trimmed, type: 'image/png' }];
    }
    if (cleanPath.endsWith('.webp')) {
        return [{ sizes: '512x512', src: trimmed, type: 'image/webp' }];
    }
    if (cleanPath.endsWith('.jpg') || cleanPath.endsWith('.jpeg')) {
        return [{ sizes: '512x512', src: trimmed, type: 'image/jpeg' }];
    }

    return [{ sizes: '512x512', src: trimmed }];
}

export function buildMediaSessionPositionState(args: {
    durationSeconds: number;
    playbackRate?: null | number;
    positionSeconds: number;
}): MediaSessionPositionPayload | null {
    const { durationSeconds, playbackRate, positionSeconds } = args;

    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        return null;
    }

    const safeRate =
        playbackRate != null && Number.isFinite(playbackRate) && playbackRate > 0
            ? playbackRate
            : 1;
    const safePosition = Number.isFinite(positionSeconds) ? positionSeconds : 0;

    return {
        duration: durationSeconds,
        playbackRate: safeRate,
        position: resolveSeekTargetSeconds(safePosition, durationSeconds),
    };
}

export function resolveMediaSessionDurationSeconds(duration?: null | number): number {
    if (!duration || !Number.isFinite(duration) || duration <= 0) {
        return 0;
    }

    return duration > 1000 ? duration / 1000 : duration;
}

export function resolveSeekTargetSeconds(targetTime: number, durationSeconds: number): number {
    if (!Number.isFinite(targetTime)) {
        return 0;
    }

    const nonNegative = Math.max(0, targetTime);
    if (durationSeconds > 0 && Number.isFinite(durationSeconds)) {
        return Math.min(durationSeconds, nonNegative);
    }

    return nonNegative;
}

export function shouldResyncMediaSessionPosition(args: {
    currentPositionSeconds: number;
    currentStatus: string;
    durationSeconds: number;
    lastSync: MediaSessionSyncSnapshot | null;
    nowMs: number;
    playbackRate?: null | number;
    playingStatus?: string;
    thresholdSeconds?: number;
}): boolean {
    const {
        currentPositionSeconds,
        currentStatus,
        durationSeconds,
        lastSync,
        nowMs,
        playbackRate,
        playingStatus = 'playing',
        thresholdSeconds = 0.35,
    } = args;

    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
        return false;
    }

    if (!lastSync) {
        return true;
    }

    if (lastSync.status !== currentStatus) {
        return true;
    }

    if (Math.abs(lastSync.duration - durationSeconds) > 0.5) {
        return true;
    }

    const safeRate =
        playbackRate != null && Number.isFinite(playbackRate) && playbackRate > 0
            ? playbackRate
            : 1;
    if (Math.abs(lastSync.playbackRate - safeRate) > 0.01) {
        return true;
    }

    const elapsedSec =
        currentStatus === playingStatus ? Math.max(0, (nowMs - lastSync.syncedAtMs) / 1000) : 0;
    const expectedPosition = Math.min(durationSeconds, lastSync.position + elapsedSec * safeRate);

    return Math.abs(currentPositionSeconds - expectedPosition) > thresholdSeconds;
}
