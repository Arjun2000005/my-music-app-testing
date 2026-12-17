import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock(
    '/@/shared/api/jellyfin/jellyfin-types',
    async () => import('../src/shared/api/jellyfin/jellyfin-types'),
);
vi.mock(
    '/@/shared/api/navidrome/navidrome-types',
    async () => import('../src/shared/api/navidrome/navidrome-types'),
);
vi.mock('/@/shared/types/domain-types', async () => import('../src/shared/types/domain-types'));
vi.mock('/@/shared/types/features-types', async () => import('../src/shared/types/features-types'));
vi.mock('/@/shared/types/types', async () => import('../src/shared/types/types'));
vi.mock(
    '/@/shared/utils/youtube-video-id',
    async () => import('../src/shared/utils/youtube-video-id'),
);
vi.mock(
    '/@/renderer/features/lyrics/api/lyrics-utils',
    async () => import('../src/renderer/features/lyrics/api/lyrics-utils'),
);

import type { SearchSummaryResult, SongItem } from '../src/main/backend/types/music.types';

import { enrichSearchSummaryMetadata } from '../src/main/backend/controllers/music.controller';
import { mapEchoSongToFeishinSong } from '../src/renderer/api/echo/echo-data-adapter';
import { ExplicitStatus } from '../src/shared/types/domain-types';

const readWorkspaceFile = (relativePath: string) =>
    readFileSync(join(process.cwd(), relativePath), 'utf8');

describe('Search summary song metadata enrichment and bottom player propagation', () => {
    it('enriches search summary companion songs and song shelf entries from songs search and album browse lookups', async () => {
        const rawSummary: SearchSummaryResult = {
            summaries: [
                {
                    items: [
                        { id: 'UC_weeknd', title: 'The Weeknd', type: 'artist' },
                        {
                            album: { id: 'MPREb_phyP9K8SlD7', name: '' },
                            artists: [{ id: 'UC_weeknd', name: 'The Weeknd' }],
                            duration: 275,
                            durationText: '4:35',
                            explicit: true,
                            id: 'x0bRHmTQEsE',
                            isVideoSong: false,
                            thumbnail: 'https://lh3.googleusercontent.com/prisoner=w120-h120',
                            title: 'Prisoner (feat. Lana Del Rey)',
                            type: 'song',
                        },
                        {
                            album: { id: 'MPREb_Jepcp1cZqxm', name: '' },
                            artists: [{ id: 'UC_weeknd', name: 'The Weeknd' }],
                            duration: 189,
                            durationText: '3:09',
                            explicit: false,
                            id: 'DaPnuiSLZxE',
                            isVideoSong: false,
                            thumbnail: 'https://lh3.googleusercontent.com/sacrifice=w120-h120',
                            title: 'Sacrifice',
                            type: 'song',
                        },
                    ],
                    title: 'Top result',
                },
                {
                    items: [
                        {
                            album: { id: 'MPREb_TH6Wut5eTMQ', name: '' },
                            artists: [{ id: 'UC_weeknd', name: 'The Weeknd' }],
                            duration: null,
                            durationText: null,
                            explicit: false,
                            id: 'RmYCOm4ehKs',
                            isVideoSong: false,
                            thumbnail: 'https://lh3.googleusercontent.com/saveyourtears=w120-h120',
                            title: 'Save Your Tears',
                            type: 'song',
                        },
                    ],
                    title: 'Songs',
                },
            ],
            topResult: { id: 'UC_weeknd', title: 'The Weeknd', type: 'artist' },
        };

        const songFilterMatches: SongItem[] = [
            {
                album: { id: 'MPREb_phyP9K8SlD7', name: 'Beauty Behind The Madness' },
                artists: [{ id: 'UC_weeknd', name: 'The Weeknd' }],
                duration: 275,
                durationText: '4:35',
                explicit: true,
                id: 'x0bRHmTQEsE',
                isVideoSong: false,
                thumbnail: null,
                title: 'Prisoner (feat. Lana Del Rey)',
                type: 'song',
            },
        ];

        const albumLookupSpy = vi.fn(async (albumId: string) => {
            if (albumId === 'MPREb_Jepcp1cZqxm') {
                return { songsById: new Map(), title: 'Dawn FM' };
            }
            if (albumId === 'MPREb_TH6Wut5eTMQ') {
                return {
                    songsById: new Map([
                        [
                            'RmYCOm4ehKs',
                            {
                                album: { id: 'MPREb_TH6Wut5eTMQ', name: 'After Hours' },
                                artists: [{ id: 'UC_weeknd', name: 'The Weeknd' }],
                                duration: 215,
                                durationText: '3:35',
                                explicit: true,
                                id: 'RmYCOm4ehKs',
                                thumbnail: null,
                                title: 'Save Your Tears',
                                type: 'song' as const,
                            },
                        ],
                    ]),
                    title: 'After Hours',
                };
            }
            return null;
        });

        const enriched = await enrichSearchSummaryMetadata(
            rawSummary,
            songFilterMatches,
            albumLookupSpy,
        );

        const topSongs = enriched.summaries[0].items;
        const prisoner = topSongs[1] as SongItem;
        const sacrifice = topSongs[2] as SongItem;
        const saveYourTears = enriched.summaries[1].items[0] as SongItem;

        expect(prisoner.album).toEqual({
            id: 'MPREb_phyP9K8SlD7',
            name: 'Beauty Behind The Madness',
        });
        expect(sacrifice.album).toEqual({ id: 'MPREb_Jepcp1cZqxm', name: 'Dawn FM' });
        expect(saveYourTears.album).toEqual({ id: 'MPREb_TH6Wut5eTMQ', name: 'After Hours' });
        expect(saveYourTears.duration).toBe(215);
        expect(saveYourTears.durationText).toBe('3:35');
        expect(saveYourTears.explicit).toBe(true);

        // Should NOT redundantly look up Prisoner's album since songFilterMatches already supplied it
        expect(albumLookupSpy).toHaveBeenCalledTimes(2);

        const mappedForPlayer = mapEchoSongToFeishinSong(prisoner as any, 0);
        expect(mappedForPlayer.album).toBe('Beauty Behind The Madness');
        expect(mappedForPlayer.albumId).toBe('MPREb_phyP9K8SlD7');
        expect(mappedForPlayer.duration).toBe(275000);
        expect(mappedForPlayer.explicitStatus).toBe(ExplicitStatus.EXPLICIT);
    });

    it('avoids rendering a clickable empty album dash link when a playing track lacks an album', () => {
        const leftControls = readWorkspaceFile(
            'src/renderer/features/player/components/left-controls.tsx',
        );
        expect(leftControls).toContain('currentSong?.album ?');
        expect(leftControls).not.toContain("{currentSong?.album || '—'}");
    });
});
