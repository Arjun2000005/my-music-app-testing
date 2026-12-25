import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    appendMissingPlaylistIds,
    computeSiblingOffsetY,
    computeTargetDragIndex,
    isArtistRailId,
    movePlaylistByIndex,
    orderPlaylistsByIds,
    syncRailOrder,
    toArtistRailId,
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

    it('prepends liked artists before playlists, preserves dragged inter-playlist order, and prunes unliked artists', () => {
        const artistA = toArtistRailId('uc_artist_a');
        const artistB = toArtistRailId('uc_artist_b');
        expect(isArtistRailId(artistA)).toBe(true);
        expect(isArtistRailId('pl_1')).toBe(false);

        // User starts with playlists [pl_1, pl_2]
        let order = syncRailOrder({
            artistIds: [],
            currentOrder: [],
            playlistIds: ['pl_1', 'pl_2'],
            pruneMissingArtists: true,
        });
        expect(order).toEqual(['pl_1', 'pl_2']);

        // Liking Artist A places it at the start of the playlist area
        order = syncRailOrder({
            artistIds: [artistA],
            currentOrder: order,
            playlistIds: ['pl_1', 'pl_2'],
            pruneMissingArtists: true,
        });
        expect(order).toEqual([artistA, 'pl_1', 'pl_2']);

        // Dragging Artist A between pl_1 and pl_2 persists inside playlists
        order = movePlaylistByIndex(order, 0, 1);
        expect(order).toEqual(['pl_1', artistA, 'pl_2']);

        // Liking a second artist prepends B at the start without disturbing A's dragged slot
        order = syncRailOrder({
            artistIds: [artistB, artistA],
            currentOrder: order,
            playlistIds: ['pl_1', 'pl_2'],
            pruneMissingArtists: true,
        });
        expect(order).toEqual([artistB, 'pl_1', artistA, 'pl_2']);

        // Creating a new playlist still appends at the end
        order = syncRailOrder({
            artistIds: [artistB, artistA],
            currentOrder: order,
            playlistIds: ['pl_1', 'pl_2', 'pl_3'],
            pruneMissingArtists: true,
        });
        expect(order).toEqual([artistB, 'pl_1', artistA, 'pl_2', 'pl_3']);

        // Unliking Artist A removes it and allows re-liking later to place it back at start
        order = syncRailOrder({
            artistIds: [artistB],
            currentOrder: order,
            playlistIds: ['pl_1', 'pl_2', 'pl_3'],
            pruneMissingArtists: true,
        });
        expect(order).toEqual([artistB, 'pl_1', 'pl_2', 'pl_3']);

        order = syncRailOrder({
            artistIds: [artistA, artistB],
            currentOrder: order,
            playlistIds: ['pl_1', 'pl_2', 'pl_3'],
            pruneMissingArtists: true,
        });
        expect(order).toEqual([artistA, artistB, 'pl_1', 'pl_2', 'pl_3']);

        // Keep round artist CSS and sidebar sync wiring intact
        const sidebarCss = readFileSync(
            join(
                process.cwd(),
                'src/renderer/features/sidebar/components/collapsed-sidebar.module.css',
            ),
            'utf8',
        );
        const sidebarTsx = readFileSync(
            join(process.cwd(), 'src/renderer/features/sidebar/components/collapsed-sidebar.tsx'),
            'utf8',
        );
        const leftSidebarCss = readFileSync(
            join(process.cwd(), 'src/renderer/layouts/default-layout/left-sidebar.module.css'),
            'utf8',
        );
        expect(sidebarCss).toContain('.artist-tile {\n    border-radius: 9999px;');
        expect(sidebarCss).toContain('.playlist-scroll-section');
        expect(sidebarCss).toContain('.playlist-scroll-fade-top');
        expect(sidebarCss).toContain('.playlist-scroll-fade-bottom');
        expect(sidebarCss).toContain('backdrop-filter: blur(');
        expect(leftSidebarCss).toContain('height: 100%;');
        expect(leftSidebarCss).toContain('min-height: 0;');
        expect(sidebarTsx.replace(/\s+/g, ' ')).toContain(
            "[styles.artistTile]: entry.kind === 'artist'",
        );
        expect(sidebarTsx).toContain('echo:favorites-updated');
    });
});
