import { describe, expect, it } from 'vitest';

import {
    appendMissingPlaylistIds,
    computeSiblingOffsetY,
    computeTargetDragIndex,
    movePlaylistByIndex,
    orderPlaylistsByIds,
} from '../src/renderer/features/sidebar/utils/playlist-rail-order';

describe('Sidebar Playlist Rail Ordering', () => {
    it('appends newly created playlists one by one in creation order even if server prepends newest', () => {
        let order: string[] = [];
        order = appendMissingPlaylistIds(order, ['pl_1']);
        // Echo returns [pl_2, pl_1] because of unshift
        order = appendMissingPlaylistIds(order, ['pl_2', 'pl_1']);
        // Echo returns [pl_3, pl_2, pl_1]
        order = appendMissingPlaylistIds(order, ['pl_3', 'pl_2', 'pl_1']);

        expect(order).toEqual(['pl_1', 'pl_2', 'pl_3']);

        const playlists = [
            { id: 'pl_3', name: 'Third' },
            { id: 'pl_2', name: 'Second' },
            { id: 'pl_1', name: 'First' },
        ];
        expect(orderPlaylistsByIds(playlists, order).map((p) => p.id)).toEqual([
            'pl_1',
            'pl_2',
            'pl_3',
        ]);
    });

    it('computes live visible box displacements and commits moves to first or last position', () => {
        const pitch = 48;
        const count = 4;

        // Dragging item 2 up by ~96px targets index 0 (first)
        const targetUp = computeTargetDragIndex(2, -92, pitch, count);
        expect(targetUp).toBe(0);
        expect(computeSiblingOffsetY(0, 2, targetUp, pitch)).toBe(pitch);
        expect(computeSiblingOffsetY(1, 2, targetUp, pitch)).toBe(pitch);
        expect(computeSiblingOffsetY(3, 2, targetUp, pitch)).toBe(0);
        expect(movePlaylistByIndex(['a', 'b', 'c', 'd'], 2, targetUp)).toEqual([
            'c',
            'a',
            'b',
            'd',
        ]);

        // Dragging item 0 down by ~144px targets index 3 (last)
        const targetDown = computeTargetDragIndex(0, 148, pitch, count);
        expect(targetDown).toBe(3);
        expect(computeSiblingOffsetY(1, 0, targetDown, pitch)).toBe(-pitch);
        expect(computeSiblingOffsetY(2, 0, targetDown, pitch)).toBe(-pitch);
        expect(computeSiblingOffsetY(3, 0, targetDown, pitch)).toBe(-pitch);
        expect(movePlaylistByIndex(['a', 'b', 'c', 'd'], 0, targetDown)).toEqual([
            'b',
            'c',
            'd',
            'a',
        ]);
    });
});
