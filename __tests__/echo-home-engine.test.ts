import { describe, expect, it } from 'vitest';

import type { EchoAlbumHistoryEntry } from '../src/renderer/api/echo/echo-controller';
import type { Album, Song } from '../src/shared/types/domain-types';

import {
    buildQuickPicksList,
    extractArtistsFromSongs,
    getTimeContext,
    isAllLanguagesSelection,
    pickSurpriseItem,
    resolveExploreTargetsForLanguages,
    scoreJumpBackInAlbum,
    scoreTasteEntry,
    selectForgottenFavorites,
    selectHeroSpotlightSongs,
    selectJumpBackInAlbums,
    selectKeepListening,
    selectTasteSeeds,
} from '../src/renderer/features/home/utils/echo-home-engine';

const makeSong = (id: string, title: string, albumId?: string, imageUrl?: string): Song =>
    ({
        _itemType: 'song',
        _serverId: 'echo-music',
        _serverType: 'subsonic',
        album: albumId ? `Album ${albumId}` : null,
        albumArtists: [],
        albumId: albumId || null,
        artistName: `Artist ${id}`,
        artists: [{ id: `ar_${id}`, imageUrl: null, name: `Artist ${id}` }],
        bitDepth: null,
        bitRate: 256,
        bpm: null,
        channels: null,
        comment: null,
        compilation: null,
        container: 'webm',
        createdAt: '2026-01-01T00:00:00Z',
        discNumber: 1,
        discSubtitle: null,
        duration: 180000,
        explicitStatus: null,
        gain: null,
        genres: [],
        id,
        imageId: id,
        imageUrl: imageUrl ?? `https://lh3.googleusercontent.com/${id}=w544-h544`,
        lastPlayedAt: null,
        lyrics: null,
        name: title,
        participants: null,
        path: null,
        peak: null,
        playCount: 0,
        releaseDate: null,
        releaseYear: null,
        sampleRate: null,
        size: 0,
        sortName: title,
        tags: null,
        trackNumber: 1,
        updatedAt: '2026-01-01T00:00:00Z',
        userFavorite: false,
        userRating: null,
    }) as Song;

describe('Echo Home Recommendation Engine', () => {
    it('interleaves Hero Spotlight sources and deduplicates repeated album artwork', () => {
        const recent = [
            makeSong('r1', 'Recent 1', 'alb_1', 'https://img.test/a=w544'),
            makeSong('r2', 'Recent 2', 'alb_1', 'https://img.test/a=w226'),
        ];
        const library = [makeSong('l1', 'Fav 1', 'alb_2', 'https://img.test/b=w544')];
        const discovered = [makeSong('d1', 'Discover 1', 'alb_3', 'https://img.test/c=w544')];

        const hero = selectHeroSpotlightSongs({
            discoveredSongs: discovered,
            excludedIds: new Set(),
            librarySongs: library,
            limit: 4,
            recentSongs: recent,
        });

        expect(hero.map((h) => h.song.id)).toEqual(['r1', 'l1', 'd1', 'r2']);
        expect(hero[0].badge).toBe('Recently Played');
        expect(hero[1].badge).toBe('From Your Library');
        expect(hero[2].badge).toBe('Picked For You');
    });

    it('ranks taste seeds with Echo play-time, recency, and favorite bonuses', () => {
        const now = 1_700_000_000_000;
        const s1 = makeSong('s1', 'Played Lightly');
        const s2 = makeSong('s2', 'Played Heavily & Liked');

        const history = [
            {
                firstPlayedAt: now - 10_000,
                lastPlayedAt: now - 10_000,
                playCount: 1,
                song: s1,
                totalPlayMs: 30_000,
            },
            {
                firstPlayedAt: now - 20_000,
                lastPlayedAt: now - 5_000,
                playCount: 6,
                song: s2,
                totalPlayMs: 900_000,
            },
        ];

        const likedIds = new Set(['s2']);
        expect(scoreTasteEntry(history[1], likedIds, 'night', now)).toBeGreaterThan(
            scoreTasteEntry(history[0], likedIds, 'night', now),
        );

        const seeds = selectTasteSeeds({
            favorites: [s2, makeSong('s3', 'Saved Fav')],
            history,
            limit: 3,
            now,
            timeOfDay: 'evening',
        });
        expect(seeds[0].id).toBe('s2');
        expect(seeds.map((s) => s.id)).toContain('s3');
    });

    it('finds forgotten favorites outside recent plays and filters hidden quick picks', () => {
        const now = 1_700_000_000_000;
        const fresh = makeSong('f1', 'Fresh Song');
        const stale = makeSong('f2', 'Old Gem');
        const hidden = makeSong('h1', 'Hidden Pick');
        const editorial = makeSong('e1', 'Editorial Hit');

        const history = [
            {
                firstPlayedAt: now - 60_000,
                lastPlayedAt: now - 60_000,
                playCount: 4,
                song: fresh,
                totalPlayMs: 180_000,
            },
            {
                firstPlayedAt: now - 10 * 86_400_000,
                lastPlayedAt: now - 6 * 86_400_000,
                playCount: 2,
                song: stale,
                totalPlayMs: 120_000,
            },
        ];

        const forgotten = selectForgottenFavorites({
            favorites: [fresh, stale],
            history,
            now,
        });
        expect(forgotten.map((s) => s.id)).toEqual(['f2']);

        const picks = buildQuickPicksList({
            editorialSongs: [hidden, editorial],
            excludedIds: new Set(['h1']),
            favorites: [fresh],
            history,
            limit: 10,
            playlistSongs: [],
            relatedSongs: [],
        });
        expect(picks.some((s) => s.id === 'h1')).toBe(false);
        expect(picks.some((s) => s.id === 'e1')).toBe(true);
    });

    it('provides greetings and 80/20 surprise selection', () => {
        expect(getTimeContext(9).timeOfDay).toBe('morning');
        expect(getTimeContext(23).timeOfDay).toBe('night');

        const song = makeSong('p1', 'Personal');
        const pick = pickSurpriseItem({
            editorialItems: [],
            personalSongs: [song],
            randomFn: () => 0.5,
        });
        expect(pick).toEqual({ kind: 'song', song });
    });

    it('resolves selected languages to InnerTube categories and extracts unique artists', () => {
        expect(isAllLanguagesSelection([])).toBe(true);
        expect(isAllLanguagesSelection(['all'])).toBe(true);
        expect(isAllLanguagesSelection(['tamil'])).toBe(false);

        const exploreItems = [
            { browseId: 'FEmusic_moods_and_genres_category', params: 'p_ta', title: 'Tamil' },
            { browseId: 'FEmusic_moods_and_genres_category', params: 'p_pop', title: 'Pop' },
            {
                browseId: 'FEmusic_moods_and_genres_category',
                params: 'p_indie',
                title: 'Indie & alternative',
            },
        ];

        const targets = resolveExploreTargetsForLanguages(['tamil', 'english'], exploreItems);
        expect(targets.map((t) => t.title)).toEqual(['Tamil', 'Pop', 'Indie & alternative']);

        const songs = [
            {
                ...makeSong('x1', 'Song One'),
                artists: [{ id: 'UC_ani', imageUrl: null, name: 'Anirudh' }],
            },
            {
                ...makeSong('x2', 'Song Two'),
                artists: [
                    { id: 'UC_ani', imageUrl: null, name: 'Anirudh' },
                    { id: 'UC_sid', imageUrl: null, name: 'Sid Sriram' },
                ],
            },
        ];
        expect(extractArtistsFromSongs(songs).map((a) => a.id)).toEqual(['UC_ani', 'UC_sid']);
    });

    it('ranks Jump back in by most listened play count first', () => {
        const lowPlays = makeSong('s1', 'Once Played');
        const highPlays = makeSong('s2', 'Top Played');
        const midPlays = makeSong('s3', 'Mid Played');
        const favOnly = makeSong('s4', 'Favorite Only');

        const history = [
            {
                firstPlayedAt: 1000,
                lastPlayedAt: 9000,
                playCount: 1,
                song: lowPlays,
                totalPlayMs: 30_000,
            },
            {
                firstPlayedAt: 1000,
                lastPlayedAt: 5000,
                playCount: 14,
                song: highPlays,
                totalPlayMs: 2_400_000,
            },
            {
                firstPlayedAt: 1000,
                lastPlayedAt: 7000,
                playCount: 5,
                song: midPlays,
                totalPlayMs: 600_000,
            },
        ];

        const keepListening = selectKeepListening({
            favorites: [favOnly],
            history,
            limit: 8,
        });

        expect(keepListening.map((s) => s.id)).toEqual(['s2', 's3', 's1', 's4']);

        expect(selectKeepListening({ history, limit: 8 }).map((s) => s.id)).toEqual([
            's2',
            's3',
            's1',
        ]);
        expect(selectKeepListening({ history: [], limit: 8 })).toEqual([]);
    });

    it('surfaces recently played parent albums upfront and rejects loose non-album tracks', () => {
        const now = 1_700_000_000_000;

        const albumHistory: EchoAlbumHistoryEntry[] = [
            {
                albumArtistName: 'Old Favorite Artist',
                albumId: 'MPREb_old_heavy',
                firstPlayedAt: now - 10 * 86_400_000,
                imageUrl: 'https://img.test/old.jpg',
                lastPlayedAt: now - 5 * 86_400_000,
                lastTrackId: 'old_t1',
                lastTrackName: 'Old Track 1',
                name: 'Old Heavy Album',
                playCount: 30,
                releaseYear: 2022,
                sourceContext: 'album',
                totalPlayMs: 3_600_000,
            },
            {
                albumArtistName: 'Searched Artist',
                albumId: 'MPREb_just_opened',
                firstPlayedAt: now - 60_000,
                imageUrl: 'https://img.test/new.jpg',
                lastPlayedAt: now - 30_000,
                lastTrackId: 'new_t1',
                lastTrackName: 'Searched Song',
                name: 'Just Opened Album',
                playCount: 1,
                releaseYear: 2025,
                sourceContext: 'album',
                totalPlayMs: 45_000,
            },
        ];

        const songHistory = [
            // Loose song without real album (synthetic fallback album_id + null album)
            {
                firstPlayedAt: now - 5_000,
                lastPlayedAt: now - 5_000,
                playCount: 5,
                song: {
                    ...makeSong('loose_1', 'Loose YouTube Video'),
                    album: null,
                    albumId: 'album_loose_1',
                },
                totalPlayMs: 120_000,
            },
            // Two songs from the same older album that should consolidate into 1 album container
            {
                firstPlayedAt: now - 3_600_000,
                lastPlayedAt: now - 1_800_000,
                playCount: 2,
                song: {
                    ...makeSong('mid_t1', 'Mid Track 1', 'MPREb_mid_album'),
                    album: 'Middle Session Album',
                    albumArtistName: 'Mid Artist',
                },
                totalPlayMs: 200_000,
            },
            {
                firstPlayedAt: now - 1_200_000,
                lastPlayedAt: now - 900_000,
                playCount: 3,
                song: {
                    ...makeSong('mid_t2', 'Mid Track 2', 'MPREb_mid_album'),
                    album: 'Middle Session Album',
                    albumArtistName: 'Mid Artist',
                },
                totalPlayMs: 300_000,
            },
            // Duplicate song already accounted for in albumHistory
            {
                firstPlayedAt: now - 60_000,
                lastPlayedAt: now - 30_000,
                playCount: 1,
                song: {
                    ...makeSong('new_t1', 'Searched Song', 'MPREb_just_opened'),
                    album: 'Just Opened Album',
                    albumArtistName: 'Searched Artist',
                },
                totalPlayMs: 45_000,
            },
        ];

        const albums = selectJumpBackInAlbums({
            albumHistory,
            history: songHistory,
            limit: 8,
            now,
        });

        expect(albums.map((a) => a.id)).toEqual([
            'MPREb_just_opened',
            'MPREb_mid_album',
            'MPREb_old_heavy',
        ]);
        expect(albums.some((a) => a.id === 'album_loose_1')).toBe(false);
        expect(albums[0].playCount).toBe(1);
        expect(albums[1].playCount).toBe(5);
        expect(albums[1].lastTrackId).toBe('mid_t2');
    });

    it('deduplicates alternate album IDs and fills sparse history with fallback albums', () => {
        const now = 1_700_000_000_000;
        const favSong = {
            ...makeSong('fs1', 'Fav Track', 'MPREb_fav_alb'),
            album: 'Favorite Album',
            albumArtistName: 'Fav Artist',
        };
        const fallbackAlbums = [
            {
                albumArtistName: 'Fav Artist',
                id: 'ALT_ID_DUP',
                imageUrl: 'https://img.test/fav_alt.jpg',
                name: 'Favorite Album',
            } as Album,
            {
                albumArtistName: 'Home Artist',
                id: 'MPREb_home_suggest',
                imageUrl: 'https://img.test/home.jpg',
                name: 'Suggested Home Album',
            } as Album,
        ];

        const result = selectJumpBackInAlbums({
            fallbackAlbums,
            favoriteSongs: [favSong],
            history: [],
            limit: 4,
            now,
        });

        expect(result.map((a) => a.id)).toEqual(['MPREb_fav_alb', 'MPREb_home_suggest']);
        expect(
            scoreJumpBackInAlbum(
                { lastPlayedAt: now, playCount: 1, sourceContext: 'album', totalPlayMs: 1000 },
                now,
            ),
        ).toBeGreaterThan(
            scoreJumpBackInAlbum(
                { lastPlayedAt: now, playCount: 1, sourceContext: 'track', totalPlayMs: 1000 },
                now,
            ),
        );
    });
});
