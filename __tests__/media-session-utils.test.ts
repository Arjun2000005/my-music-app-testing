import { describe, expect, it } from 'vitest';

import {
    buildMediaSessionArtwork,
    buildMediaSessionPositionState,
    resolveMediaSessionDurationSeconds,
    resolveSeekTargetSeconds,
    shouldResyncMediaSessionPosition,
} from '../src/renderer/features/player/hooks/media-session-utils';

describe('Media Session SMTC position & seek helpers', () => {
    it('normalizes song duration from milliseconds or seconds to seconds', () => {
        expect(resolveMediaSessionDurationSeconds(undefined)).toBe(0);
        expect(resolveMediaSessionDurationSeconds(0)).toBe(0);
        expect(resolveMediaSessionDurationSeconds(180)).toBe(180);
        expect(resolveMediaSessionDurationSeconds(215_000)).toBe(215);
    });

    it('clamps seek target including exact 0:00 and bounds to track duration', () => {
        expect(resolveSeekTargetSeconds(0, 200)).toBe(0);
        expect(resolveSeekTargetSeconds(-12, 200)).toBe(0);
        expect(resolveSeekTargetSeconds(95.5, 200)).toBe(95.5);
        expect(resolveSeekTargetSeconds(250, 200)).toBe(200);
        expect(resolveSeekTargetSeconds(Number.NaN, 200)).toBe(0);
    });

    it('builds valid MediaPositionState only when duration > 0 and keeps position <= duration', () => {
        expect(
            buildMediaSessionPositionState({
                durationSeconds: 0,
                playbackRate: 1,
                positionSeconds: 10,
            }),
        ).toBeNull();

        expect(
            buildMediaSessionPositionState({
                durationSeconds: 180,
                playbackRate: 0,
                positionSeconds: 210,
            }),
        ).toEqual({
            duration: 180,
            playbackRate: 1,
            position: 180,
        });

        expect(
            buildMediaSessionPositionState({
                durationSeconds: 240,
                playbackRate: 1.25,
                positionSeconds: 42.5,
            }),
        ).toEqual({
            duration: 240,
            playbackRate: 1.25,
            position: 42.5,
        });
    });

    it('triggers resync only on drift, pause/play change, rate change, or duration update', () => {
        const baseSync = {
            duration: 200,
            playbackRate: 1,
            position: 10,
            status: 'playing',
            syncedAtMs: 1000,
        };

        // Smooth advance (~2.0s later -> expected 12.0s, actual 12.1s -> within 0.35s)
        expect(
            shouldResyncMediaSessionPosition({
                currentPositionSeconds: 12.1,
                currentStatus: 'playing',
                durationSeconds: 200,
                lastSync: baseSync,
                nowMs: 3000,
                playbackRate: 1,
            }),
        ).toBe(false);

        // Buffering stall drift (> 0.35s off expected 15.0s)
        expect(
            shouldResyncMediaSessionPosition({
                currentPositionSeconds: 13.5,
                currentStatus: 'playing',
                durationSeconds: 200,
                lastSync: baseSync,
                nowMs: 6000,
                playbackRate: 1,
            }),
        ).toBe(true);

        // Status changed from playing -> paused
        expect(
            shouldResyncMediaSessionPosition({
                currentPositionSeconds: 12,
                currentStatus: 'paused',
                durationSeconds: 200,
                lastSync: baseSync,
                nowMs: 3000,
                playbackRate: 1,
            }),
        ).toBe(true);
    });

    it('infers artwork MIME only for explicit extensions so JPEG/WebP covers work safely', () => {
        expect(buildMediaSessionArtwork(null)).toEqual([]);
        expect(buildMediaSessionArtwork('https://img.test/cover.png')).toEqual([
            { sizes: '512x512', src: 'https://img.test/cover.png', type: 'image/png' },
        ]);
        expect(buildMediaSessionArtwork('https://i.ytimg.com/vi/abc/hqdefault.jpg?v=1')).toEqual([
            {
                sizes: '512x512',
                src: 'https://i.ytimg.com/vi/abc/hqdefault.jpg?v=1',
                type: 'image/jpeg',
            },
        ]);
        expect(buildMediaSessionArtwork('https://lh3.googleusercontent.com/xyz=w544-h544')).toEqual(
            [
                {
                    sizes: '512x512',
                    src: 'https://lh3.googleusercontent.com/xyz=w544-h544',
                },
            ],
        );
    });
});
