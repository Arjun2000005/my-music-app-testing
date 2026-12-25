import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('/@/shared/types/domain-types', async () => import('../src/shared/types/domain-types'));
vi.mock(
    '/@/shared/utils/youtube-video-id',
    async () => import('../src/shared/utils/youtube-video-id'),
);
vi.mock(
    '/@/renderer/features/player/engine/playback-history',
    async () => import('../src/renderer/features/player/engine/playback-history'),
);
vi.mock(
    '/@/renderer/features/player/engine/recommendation-engine',
    async () => import('../src/renderer/features/player/engine/recommendation-engine'),
);

import type {
    EchoAlbumHistoryEntry,
    EchoPlayHistoryEntry,
} from '../src/renderer/api/echo/echo-controller';
import type { PlaybackHistorySnapshot } from '../src/renderer/features/player/engine/playback-history';
import type { Album, Song } from '../src/shared/types/domain-types';

import {
    buildQuickPicksList,
    buildSongExcludeSet,
    buildUserTasteProfile,
    countQualifyingPlays,
    createDefaultHomeShelfMeta,
    extractArtistsFromSongs,
    FREQUENT_REFRESH_PLAY_DELTA,
    getLocalDayKey,
    getTimeContext,
    HOME_SHELF_TTL_MS,
    isAllLanguagesSelection,
    isExcludedHomeArtist,
    isExcludedHomeSong,
    pickSurpriseItem,
    rankMadeForYouCollections,
    rankQuickPicksPersonalized,
    readHomeSnapshot,
    resolveExploreTargetsForLanguages,
    scoreJumpBackInAlbum,
    scoreTasteEntry,
    selectForgottenFavorites,
    selectFrequentListeningSongs,
    selectJumpBackInAlbums,
    selectKeepListening,
    selectPersonalizedAlbums,
    selectTasteSeeds,
    shouldRefreshHomeShelf,
    stabilizeShelfWithHysteresis,
    writeHomeSnapshot,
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
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('builds a skip-aware UserTasteProfile with artist affinity and diverse multi-artist seeds', () => {
        const now = 1_700_000_000_000;
        const a1s1 = {
            ...makeSong('a1_s1', 'Artist A Song 1', 'MPREb_a1'),
            artistName: 'The Weeknd',
            artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
        };
        const a1s2 = {
            ...makeSong('a1_s2', 'Artist A Song 2', 'MPREb_a2'),
            artistName: 'The Weeknd',
            artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
        };
        const a2s1 = {
            ...makeSong('a2_s1', 'Artist B Song 1', 'MPREb_b1'),
            artistName: 'Anirudh',
            artists: [{ id: 'UC_ANIRUDH', imageUrl: null, name: 'Anirudh' }],
        };
        const skippedTrack = {
            ...makeSong('skip_1', 'Always Skipped', 'MPREb_skip'),
            artistName: 'Skipped Artist',
            artists: [{ id: 'UC_SKIP', imageUrl: null, name: 'Skipped Artist' }],
        };

        const playbackSnapshot: PlaybackHistorySnapshot = {
            recentPlayedIds: [],
            recentPlayedKeys: [],
            recentRecommendedIds: [],
            recentRecommendedKeys: [],
            statsById: {
                skip_1: {
                    artist: 'Skipped Artist',
                    id: 'skip_1',
                    lastPlayedAt: now - 30_000,
                    playCount: 0,
                    playedMs: 4_000,
                    skipCount: 3,
                    title: 'Always Skipped',
                    trackKey: 'always skipped|skipped artist',
                    videoId: null,
                },
            },
            statsByKey: {},
        };

        const profile = buildUserTasteProfile({
            favorites: [a1s1, a2s1],
            history: [
                {
                    firstPlayedAt: now - 80_000,
                    lastPlayedAt: now - 20_000,
                    playCount: 10,
                    song: a1s1,
                    totalPlayMs: 1_800_000,
                },
                {
                    firstPlayedAt: now - 70_000,
                    lastPlayedAt: now - 15_000,
                    playCount: 8,
                    song: a1s2,
                    totalPlayMs: 1_200_000,
                },
                {
                    firstPlayedAt: now - 60_000,
                    lastPlayedAt: now - 10_000,
                    playCount: 4,
                    song: a2s1,
                    totalPlayMs: 650_000,
                },
                {
                    firstPlayedAt: now - 50_000,
                    lastPlayedAt: now - 30_000,
                    playCount: 0,
                    song: skippedTrack,
                    totalPlayMs: 4_000,
                },
            ],
            now,
            playbackSnapshot,
            timeOfDay: 'evening',
        });

        expect(profile.stage).toBe('warming');
        expect(profile.skippedIds.has('skip_1')).toBe(true);
        expect(profile.topArtistIds).toEqual(['UC_WEEKND', 'UC_ANIRUDH']);
        // Diverse seeds pick distinct artists first (The Weeknd + Anirudh), never skipped tracks
        expect(profile.diverseSeeds.slice(0, 2).map((s) => s.id)).toEqual(['a1_s1', 'a2_s1']);
        expect(profile.diverseSeeds.some((s) => s.id === 'skip_1')).toBe(false);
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

    it('ranks personalized Albums for you, Frequent listening, Quick picks, and persists SWR snapshot', () => {
        const now = 1_700_000_000_000;
        const favTrack = {
            ...makeSong('trk_w1', 'Blinding Lights', 'MPREb_after_hours'),
            artistName: 'The Weeknd',
            artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
        };
        const freq2 = {
            ...makeSong('trk_d1', 'Around The World', 'MPREb_homework'),
            artistName: 'Daft Punk',
            artists: [{ id: 'UC_DAFT', imageUrl: null, name: 'Daft Punk' }],
        };
        const skipped = {
            ...makeSong('trk_bad', 'Unwanted Song', 'MPREb_bad'),
            artistName: 'Skipped Artist',
            artists: [{ id: 'UC_BAD', imageUrl: null, name: 'Skipped Artist' }],
        };

        const playbackSnapshot: PlaybackHistorySnapshot = {
            recentPlayedIds: [],
            recentPlayedKeys: [],
            recentRecommendedIds: ['trk_old_rec'],
            recentRecommendedKeys: [],
            statsById: {
                trk_bad: {
                    artist: 'Skipped Artist',
                    id: 'trk_bad',
                    lastPlayedAt: now - 10_000,
                    playCount: 0,
                    playedMs: 5_000,
                    skipCount: 3,
                    title: 'Unwanted Song',
                    trackKey: 'unwanted song|skipped artist',
                    videoId: null,
                },
            },
            statsByKey: {},
        };

        const history = Array.from({ length: 6 }, (_, i) => ({
            firstPlayedAt: now - 100_000,
            lastPlayedAt: now - i * 10_000,
            playCount: i === 0 ? 12 : 4,
            song: i === 0 ? favTrack : i === 1 ? freq2 : makeSong(`hist_${i}`, `Song ${i}`),
            totalPlayMs: i === 0 ? 2_200_000 : 500_000,
        }));

        const profile = buildUserTasteProfile({
            favorites: [favTrack],
            history,
            now,
            playbackSnapshot,
            timeOfDay: 'night',
        });
        expect(profile.stage).toBe('established');

        const frequent = selectFrequentListeningSongs({
            favorites: [favTrack],
            history: [
                ...history,
                {
                    firstPlayedAt: now - 20_000,
                    lastPlayedAt: now - 10_000,
                    playCount: 0,
                    song: skipped,
                    totalPlayMs: 5_000,
                },
            ],
            limit: 6,
            now,
            playbackSnapshot,
            skippedIds: profile.skippedIds,
        });
        expect(frequent[0].id).toBe('trk_w1');
        expect(frequent.some((s) => s.id === 'trk_bad')).toBe(false);

        const albumsForYou = selectPersonalizedAlbums({
            artistDiscographyAlbums: [
                {
                    artists: [{ id: 'UC_WEEKND', name: 'The Weeknd' }],
                    browseId: 'MPREb_dawn_fm',
                    explicit: false,
                    id: 'MPREb_dawn_fm',
                    playlistId: 'OLAK_dawn',
                    thumbnail: 'https://img.test/dawn.jpg',
                    title: 'Dawn FM',
                    year: 2022,
                },
                {
                    artists: [{ id: 'UC_WEEKND', name: 'The Weeknd' }],
                    browseId: 'MPREb_after_hours',
                    explicit: false,
                    id: 'MPREb_after_hours',
                    playlistId: 'OLAK_ah',
                    thumbnail: 'https://img.test/ah.jpg',
                    title: 'After Hours',
                    year: 2020,
                },
            ],
            excludeAlbumIds: new Set(['MPREb_after_hours']),
            homeAlbums: [
                {
                    artists: [{ id: 'UC_POP', name: 'Random Pop' }],
                    browseId: 'MPREb_random',
                    explicit: false,
                    id: 'MPREb_random',
                    playlistId: 'OLAK_r',
                    thumbnail: 'https://img.test/r.jpg',
                    title: 'Generic Album',
                    year: 2021,
                },
            ],
            limit: 4,
            tasteProfile: profile,
        });

        expect(albumsForYou.some((a) => a.id === 'album:MPREb_after_hours')).toBe(false);
        expect(albumsForYou[0].id).toBe('album:MPREb_dawn_fm');

        const quickPicks = rankQuickPicksPersonalized({
            avoidIds: new Set(['trk_w1']),
            editorialSongs: [skipped, makeSong('ed_1', 'Editorial Fresh')],
            favorites: [favTrack],
            history,
            limit: 8,
            now,
            playbackSnapshot,
            playlistSongs: [],
            relatedSongs: [
                {
                    ...makeSong('rel_w1', 'Less Than Zero', 'MPREb_dawn_fm'),
                    artistName: 'The Weeknd',
                    artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
                },
                {
                    ...makeSong('rel_other', 'Fresh Related', 'MPREb_rel'),
                    artistName: 'Other Artist',
                    artists: [{ id: 'UC_OTHER', imageUrl: null, name: 'Other Artist' }],
                },
            ],
            tasteProfile: profile,
        });
        expect(quickPicks.some((s) => s.id === 'trk_bad')).toBe(false);
        expect(quickPicks[0].id).toBe('rel_w1');

        const madeForYou = rankMadeForYouCollections({
            chartPlaylists: [
                {
                    id: 'PL_CHART',
                    songCountText: '100 songs',
                    thumbnail: 'https://img.test/chart.jpg',
                    title: 'Top 100 Global',
                },
            ],
            homePlaylists: [
                {
                    author: { id: 'UC_WEEKND', name: 'The Weeknd' },
                    id: 'PL_WEEKND',
                    songCountText: '20 songs',
                    thumbnail: 'https://img.test/wk.jpg',
                    title: 'The Weeknd Mix',
                },
            ],
            limit: 6,
            tasteProfile: profile,
        });
        expect(madeForYou[0].id).toBe('playlist:PL_WEEKND');

        const store = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.get(k) ?? null,
            removeItem: (k: string) => store.delete(k),
            setItem: (k: string, v: string) => {
                store.set(k, v);
            },
        });

        writeHomeSnapshot(
            '__all__',
            {
                albumsForYou,
                artists: profile.topArtists,
                forgottenFavorites: [],
                frequentSongs: frequent,
                jumpBackIn: [],
                madeForYou,
                quickPicks,
                stage: 'established',
            },
            now,
        );
        const restored = readHomeSnapshot('__all__');
        expect(restored?.updatedAt).toBe(now);
        expect(restored?.data.albumsForYou[0].id).toBe('album:MPREb_dawn_fm');
        expect(restored?.data.frequentSongs[0].id).toBe('trk_w1');
        expect(restored?.data.stage).toBe('established');
    });

    it('uses next radio and artist top songs before editorial backfill and avoids cross-section duplicates', () => {
        const now = 1_700_000_000_000;
        const seedTrack: Song = {
            ...makeSong('wk_seed', 'Starboy'),
            artistName: 'The Weeknd',
            artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
        };
        const olderFav: Song = {
            ...makeSong('fav_old', 'Save Your Tears'),
            artistName: 'The Weeknd',
            artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
        };
        const secondFav: Song = {
            ...makeSong('fav_old_2', 'Cruel Summer'),
            artistName: 'Taylor Swift',
            artists: [{ id: 'UC_TS', imageUrl: null, name: 'Taylor Swift' }],
        };

        const history = [
            {
                firstPlayedAt: now - 30_000,
                lastPlayedAt: now - 30_000,
                playCount: 6,
                song: seedTrack,
                totalPlayMs: 1_000_000,
            },
            {
                firstPlayedAt: now - 10 * 86_400_000,
                lastPlayedAt: now - 10 * 86_400_000,
                playCount: 1,
                song: olderFav,
                totalPlayMs: 150_000,
            },
        ];

        const tasteProfile = buildUserTasteProfile({
            favorites: [seedTrack, olderFav, secondFav],
            history,
            now,
            timeOfDay: 'evening',
        });
        const frequent = selectFrequentListeningSongs({
            favorites: [seedTrack, olderFav, secondFav],
            history,
            limit: 6,
            now,
        });
        const frequentExclude = buildSongExcludeSet(frequent);

        const nextSongs: Song[] = [
            {
                ...makeSong('next_1', 'After Hours'),
                artistName: 'The Weeknd',
                artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
            },
            {
                ...makeSong('next_2', 'Midnight City'),
                artistName: 'M83',
                artists: [{ id: 'UC_M83', imageUrl: null, name: 'M83' }],
            },
        ];
        const artistSongs: Song[] = [
            {
                ...makeSong('art_1', 'Out of Time'),
                artistName: 'The Weeknd',
                artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
            },
            {
                ...makeSong('art_2', 'Sacrifice'),
                artistName: 'The Weeknd',
                artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
            },
        ];
        const editorialSongs: Song[] = [
            {
                ...makeSong('ed_disco_1', 'Ma Baker'),
                artistName: 'Boney M.',
                artists: [{ id: 'UC_BONEY', imageUrl: null, name: 'Boney M.' }],
            },
        ];

        const quickPicks = rankQuickPicksPersonalized({
            artistSongs,
            avoidIds: frequentExclude,
            editorialSongs,
            favorites: [seedTrack, olderFav, secondFav],
            history,
            limit: 4,
            nextSongs,
            now,
            playlistSongs: [],
            relatedArtistNames: ['M83'],
            relatedSongs: [],
            tasteProfile,
        });

        expect(quickPicks.some((s) => frequentExclude.has(s.id))).toBe(false);
        expect(quickPicks.some((s) => s.id === 'ed_disco_1')).toBe(false);
        expect(quickPicks.some((s) => s.id === 'next_1' || s.id === 'next_2')).toBe(true);

        const forgotten = selectForgottenFavorites({
            excludeIds: buildSongExcludeSet([...frequent, ...quickPicks]),
            favorites: [seedTrack, olderFav, secondFav],
            history,
            limit: 6,
            now,
        });
        expect(forgotten.some((s) => s.id === 'wk_seed')).toBe(false);
        expect(forgotten.some((s) => quickPicks.some((qp) => qp.id === s.id))).toBe(false);
    });

    it('expands relaxed personalized slots up to 4 per artist before editorial backfill and prefers timed editorial fallback', () => {
        const now = 1_700_000_000_000;
        const seed: Song = {
            ...makeSong('wk_seed', 'Starboy'),
            artistName: 'The Weeknd',
            artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
        };
        const profile = buildUserTasteProfile({
            favorites: [seed],
            history: [
                {
                    firstPlayedAt: now - 10_000,
                    lastPlayedAt: now - 10_000,
                    playCount: 5,
                    song: seed,
                    totalPlayMs: 900_000,
                },
            ],
            now,
            timeOfDay: 'evening',
        });

        const artistTracks = [1, 2, 3, 4].map((idx) => ({
            ...makeSong(`wk_art_${idx}`, `Weeknd Track ${idx}`),
            artistName: 'The Weeknd',
            artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
            duration: 210_000,
        }));
        const untimedEditorial: Song = {
            ...makeSong('ed_untimed', 'Untimed Disco'),
            artistName: 'Disco Act',
            artists: [{ id: 'UC_DISCO', imageUrl: null, name: 'Disco Act' }],
            duration: 0,
        };
        const timedEditorial: Song = {
            ...makeSong('ed_timed', 'Timed Discovery'),
            artistName: 'Discovery Act',
            artists: [{ id: 'UC_DISC', imageUrl: null, name: 'Discovery Act' }],
            duration: 195_000,
        };

        const expanded = rankQuickPicksPersonalized({
            artistSongs: artistTracks,
            avoidIds: new Set(['wk_seed']),
            editorialSongs: [untimedEditorial, timedEditorial],
            favorites: [seed],
            history: [],
            limit: 5,
            now,
            playlistSongs: [],
            relatedSongs: [],
            tasteProfile: profile,
        });

        expect(expanded.slice(0, 4).every((s) => s.id.startsWith('wk_art_'))).toBe(true);
        expect(expanded[4]?.id).toBe('ed_timed');
    });

    it('excludes Downloads, Local Artist, local files, and user playlists across Home selectors and snapshots', () => {
        const now = 1_700_000_000_000;
        const localSong: Song = {
            ...makeSong('local_track_1', 'Downloaded Song.mp3', 'local_album_downloads'),
            album: 'Downloads',
            albumArtistName: 'Local Artist',
            artistName: 'Local Artist',
            artists: [{ id: 'local_artist_1', imageUrl: null, name: 'Local Artist' }],
        };
        const playlistAlbumSong: Song = {
            ...makeSong('trk_real_1', 'Real Track', 'pl_user_mix'),
            album: 'My Custom Playlist',
            albumArtistName: 'Me',
            artistName: 'The Weeknd',
            artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
        };
        const realSong: Song = {
            ...makeSong('trk_real_2', 'Dawn FM', 'MPREb_dawn_fm'),
            album: 'Dawn FM',
            albumArtistName: 'The Weeknd',
            artistName: 'The Weeknd',
            artists: [{ id: 'UC_WEEKND', imageUrl: null, name: 'The Weeknd' }],
        };

        expect(isExcludedHomeSong(localSong)).toBe(true);
        expect(isExcludedHomeSong(playlistAlbumSong)).toBe(true);
        expect(isExcludedHomeSong(realSong)).toBe(false);
        expect(isExcludedHomeArtist({ id: 'local_artist_1', title: 'Local Artist' })).toBe(true);
        expect(isExcludedHomeArtist({ id: 'pl_owner', title: 'Local Artist' })).toBe(true);
        expect(isExcludedHomeArtist({ id: 'UC_WEEKND', title: 'The Weeknd' })).toBe(false);

        const history: EchoPlayHistoryEntry[] = [
            {
                firstPlayedAt: now - 5_000,
                lastPlayedAt: now - 5_000,
                playCount: 10,
                song: localSong,
                totalPlayMs: 900_000,
            },
            {
                firstPlayedAt: now - 10_000,
                lastPlayedAt: now - 10_000,
                playCount: 4,
                song: realSong,
                totalPlayMs: 360_000,
            },
        ];

        const profile = buildUserTasteProfile({
            favorites: [],
            history,
            now,
            timeOfDay: 'evening',
        });
        expect(profile.topArtists.map((a) => a.title)).toEqual(['The Weeknd']);
        expect(extractArtistsFromSongs([localSong, realSong]).map((a) => a.title)).toEqual([
            'The Weeknd',
        ]);

        const frequent = selectFrequentListeningSongs({ history, limit: 8, now });
        expect(frequent.map((s) => s.id)).toEqual(['trk_real_2']);

        const quickPicks = rankQuickPicksPersonalized({
            editorialSongs: [],
            favorites: [],
            history,
            limit: 8,
            now,
            playlistSongs: [realSong],
            relatedSongs: [localSong],
            tasteProfile: profile,
        });
        expect(quickPicks.some((s) => s.id === 'local_track_1')).toBe(false);

        const jumpBackIn = selectJumpBackInAlbums({
            albumHistory: [
                {
                    albumArtistName: 'Local Artist',
                    albumId: 'local_album_downloads',
                    firstPlayedAt: now - 10_000,
                    imageUrl: null,
                    lastPlayedAt: now,
                    lastTrackId: 'local_track_1',
                    lastTrackName: 'Downloaded Song.mp3',
                    name: 'Downloads',
                    playCount: 8,
                    releaseYear: null,
                    sourceContext: 'track',
                    totalPlayMs: 600_000,
                },
                {
                    albumArtistName: 'The Weeknd',
                    albumId: 'MPREb_hist_real',
                    firstPlayedAt: now - 20_000,
                    imageUrl: 'https://img.test/ah.jpg',
                    lastPlayedAt: now - 1_000,
                    lastTrackId: 'trk_ah_1',
                    lastTrackName: 'After Hours',
                    name: 'After Hours',
                    playCount: 3,
                    releaseYear: 2020,
                    sourceContext: 'album',
                    totalPlayMs: 300_000,
                },
            ],
            fallbackAlbums: [
                {
                    albumArtistName: 'Local Artist',
                    id: 'local_album_folder',
                    imageUrl: null,
                    name: 'Local Files',
                } as Album,
            ],
            favoriteSongs: [localSong],
            history,
            limit: 8,
            now,
        });
        expect(jumpBackIn.map((a) => a.id)).toEqual(['MPREb_hist_real', 'MPREb_dawn_fm']);

        const albumsForYou = selectPersonalizedAlbums({
            artistDiscographyAlbums: [
                {
                    artists: [{ id: 'local_artist_1', name: 'Local Artist' }],
                    browseId: 'local_album_downloads',
                    explicit: false,
                    id: 'local_album_downloads',
                    playlistId: 'local_album_downloads',
                    thumbnail: '',
                    title: 'Downloads',
                },
                {
                    artists: [{ id: 'UC_WEEKND', name: 'The Weeknd' }],
                    browseId: 'MPREb_after_hours',
                    explicit: false,
                    id: 'MPREb_after_hours',
                    playlistId: 'OLAK_ah',
                    thumbnail: 'https://img.test/ah.jpg',
                    title: 'After Hours',
                    year: 2020,
                },
            ],
            homeAlbums: [
                {
                    artists: [{ id: 'UC_USER', name: 'Me' }],
                    browseId: 'pl_custom_1',
                    explicit: false,
                    id: 'pl_custom_1',
                    playlistId: 'pl_custom_1',
                    thumbnail: '',
                    title: 'Favorites',
                },
            ],
            limit: 8,
            tasteProfile: profile,
        });
        expect(albumsForYou.map((a) => a.id)).toEqual(['album:MPREb_after_hours']);

        const madeForYou = rankMadeForYouCollections({
            homePlaylists: [
                {
                    id: 'pl_user_owned',
                    songCountText: '12 songs',
                    thumbnail: '',
                    title: 'My Custom Playlist',
                },
                {
                    id: 'RDCLAK5uy_official',
                    songCountText: '50 songs',
                    thumbnail: 'https://img.test/mix.jpg',
                    title: 'Top Hits Mix',
                },
            ],
            limit: 8,
            tasteProfile: profile,
        });
        expect(madeForYou.map((e) => e.id)).toEqual(['playlist:RDCLAK5uy_official']);

        const store = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.get(k) ?? null,
            removeItem: (k: string) => store.delete(k),
            setItem: (k: string, v: string) => {
                store.set(k, v);
            },
        });
        store.set(
            'echo_home_snapshot_v3:__all__',
            JSON.stringify({
                data: {
                    albumsForYou: [
                        {
                            data: {
                                artists: [{ id: 'local_artist_1', name: 'Local Artist' }],
                                browseId: 'local_album_downloads',
                                explicit: false,
                                id: 'local_album_downloads',
                                playlistId: '',
                                thumbnail: '',
                                title: 'Downloads',
                            },
                            id: 'album:local_album_downloads',
                            kind: 'album',
                            subtitle: 'Local Artist',
                            thumbnail: '',
                            title: 'Downloads',
                        },
                        {
                            data: {
                                artists: [{ id: 'UC_WEEKND', name: 'The Weeknd' }],
                                browseId: 'MPREb_dawn_fm',
                                explicit: false,
                                id: 'MPREb_dawn_fm',
                                playlistId: 'OLAK_dawn',
                                thumbnail: 'https://img.test/dawn.jpg',
                                title: 'Dawn FM',
                            },
                            id: 'album:MPREb_dawn_fm',
                            kind: 'album',
                            subtitle: 'The Weeknd',
                            thumbnail: 'https://img.test/dawn.jpg',
                            title: 'Dawn FM',
                        },
                    ],
                    artists: [
                        { id: 'local_artist_1', thumbnail: '', title: 'Local Artist' },
                        {
                            id: 'UC_WEEKND',
                            thumbnail: 'https://img.test/wk.jpg',
                            title: 'The Weeknd',
                        },
                    ],
                    forgottenFavorites: [realSong],
                    frequentSongs: [localSong, realSong],
                    jumpBackIn: [
                        {
                            albumArtistName: 'Local Artist',
                            id: 'local_album_downloads',
                            imageUrl: null,
                            lastPlayedAt: now,
                            name: 'Downloads',
                            playCount: 5,
                            score: 100,
                            totalPlayMs: 1000,
                        },
                        {
                            albumArtistName: 'The Weeknd',
                            id: 'MPREb_dawn_fm',
                            imageUrl: 'https://img.test/dawn.jpg',
                            lastPlayedAt: now,
                            name: 'Dawn FM',
                            playCount: 2,
                            score: 50,
                            totalPlayMs: 1000,
                        },
                    ],
                    madeForYou: [
                        {
                            data: { id: 'pl_user_owned', thumbnail: '', title: 'Favorites' },
                            id: 'playlist:pl_user_owned',
                            kind: 'playlist',
                            subtitle: '10 songs',
                            thumbnail: '',
                            title: 'Favorites',
                        },
                    ],
                    quickPicks: [localSong, realSong],
                    stage: 'established',
                },
                updatedAt: now,
            }),
        );

        const sanitized = readHomeSnapshot('__all__');
        expect(sanitized?.data.albumsForYou.map((a) => a.id)).toEqual(['album:MPREb_dawn_fm']);
        expect(sanitized?.data.artists.map((a) => a.id)).toEqual(['UC_WEEKND']);
        expect(sanitized?.data.forgottenFavorites).toEqual([]);
        expect(sanitized?.data.frequentSongs.map((s) => s.id)).toEqual(['trk_real_2']);
        expect(sanitized?.data.jumpBackIn.map((a) => a.id)).toEqual(['MPREb_dawn_fm']);
        expect(sanitized?.data.madeForYou).toEqual([]);
        expect(sanitized?.data.quickPicks.map((s) => s.id)).toEqual(['trk_real_2']);

        const homeViewSource = readFileSync(
            join(process.cwd(), 'src/renderer/features/home/components/echo-home-view.tsx'),
            'utf8',
        ).replace(/\s+/g, ' ');
        expect(homeViewSource).toContain('readHomeTasteSignals');
        expect(homeViewSource).toContain(
            'getEchoFavoriteSongsList().filter((song) => !isExcludedHomeSong(song))',
        );
        expect(homeViewSource).toContain(
            'getEchoFavoriteArtistsList().filter( (artist) => !isExcludedHomeArtist(artist), )',
        );
        expect(homeViewSource).toContain(
            'getEchoAllPlaylistSongs().filter((song) => !isExcludedHomeSong(song))',
        );
    });

    it('keeps shelves frozen within their cadence windows and refreshes only when due', () => {
        const now = new Date(2026, 11, 22, 10, 0, 0).getTime();
        const meta = {
            ...createDefaultHomeShelfMeta(now, 'morning'),
            albumsForYouDay: getLocalDayKey(now),
            frequentSongsPlays: 10,
        };

        // Jump back in stays frozen until a newer qualifying play arrives
        expect(
            shouldRefreshHomeShelf({
                hasItems: true,
                latestContainerPlayAt: now,
                meta,
                now: now + 60_000,
                shelf: 'jumpBackIn',
                timeOfDay: 'morning',
            }),
        ).toBe(false);
        expect(
            shouldRefreshHomeShelf({
                hasItems: true,
                latestContainerPlayAt: now + 1000,
                meta,
                now: now + 60_000,
                shelf: 'jumpBackIn',
                timeOfDay: 'morning',
            }),
        ).toBe(true);

        // Quick picks stays frozen within 4h & same daypart, refreshes on daypart shift or TTL
        expect(
            shouldRefreshHomeShelf({
                hasItems: true,
                meta,
                now: now + 2 * 3_600_000,
                shelf: 'quickPicks',
                timeOfDay: 'morning',
            }),
        ).toBe(false);
        expect(
            shouldRefreshHomeShelf({
                hasItems: true,
                meta,
                now: now + 2 * 3_600_000,
                shelf: 'quickPicks',
                timeOfDay: 'afternoon',
            }),
        ).toBe(true);
        expect(
            shouldRefreshHomeShelf({
                hasItems: true,
                meta,
                now: now + HOME_SHELF_TTL_MS.quickPicks + 1,
                shelf: 'quickPicks',
                timeOfDay: 'morning',
            }),
        ).toBe(true);

        // Frequent listening ignores 1-4 new plays, refreshes at >=5 new plays or 12h
        expect(
            shouldRefreshHomeShelf({
                hasItems: true,
                meta,
                now: now + 3_600_000,
                qualifyingPlays: 10 + FREQUENT_REFRESH_PLAY_DELTA - 1,
                shelf: 'frequentSongs',
                timeOfDay: 'morning',
            }),
        ).toBe(false);
        expect(
            shouldRefreshHomeShelf({
                hasItems: true,
                meta,
                now: now + 3_600_000,
                qualifyingPlays: 10 + FREQUENT_REFRESH_PLAY_DELTA,
                shelf: 'frequentSongs',
                timeOfDay: 'morning',
            }),
        ).toBe(true);

        // Albums for you stays frozen on the same local day within 24h
        expect(
            shouldRefreshHomeShelf({
                hasItems: true,
                meta,
                now: now + 5 * 3_600_000,
                shelf: 'albumsForYou',
                timeOfDay: 'afternoon',
            }),
        ).toBe(false);
        expect(
            shouldRefreshHomeShelf({
                hasItems: true,
                meta,
                now: now + HOME_SHELF_TTL_MS.albumsForYou + 1,
                shelf: 'albumsForYou',
                timeOfDay: 'morning',
            }),
        ).toBe(true);
    });

    it('stabilizes refreshed shelf order with rank hysteresis and counts only qualifying plays', () => {
        const previous = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];
        // Minor shuffle stays pinned in exact prior order
        const slightShift = [{ id: 'b' }, { id: 'a' }, { id: 'd' }, { id: 'c' }, { id: 'e' }];
        expect(
            stabilizeShelfWithHysteresis({
                candidates: slightShift,
                getId: (x) => x.id,
                limit: 4,
                previous,
                swapRankThreshold: 2,
            }).map((x) => x.id),
        ).toEqual(['a', 'b', 'c', 'd']);

        // Incumbent still within threshold stays pinned; decisively outranked ones get replaced
        const partialShift = [{ id: 'x' }, { id: 'y' }, { id: 'a' }, { id: 'z' }, { id: 'b' }];
        expect(
            stabilizeShelfWithHysteresis({
                candidates: partialShift,
                getId: (x) => x.id,
                limit: 3,
                previous,
                swapRankThreshold: 2,
            }).map((x) => x.id),
        ).toEqual(['a', 'x', 'y']);

        // When all incumbents drop past threshold, top newcomers cleanly take over
        const majorShift = [
            { id: 'x' },
            { id: 'y' },
            { id: 'z' },
            { id: 'a' },
            { id: 'b' },
            { id: 'c' },
        ];
        expect(
            stabilizeShelfWithHysteresis({
                candidates: majorShift,
                getId: (x) => x.id,
                limit: 3,
                previous,
                swapRankThreshold: 2,
            }).map((x) => x.id),
        ).toEqual(['x', 'y', 'z']);

        expect(
            countQualifyingPlays([
                {
                    firstPlayedAt: 1,
                    lastPlayedAt: 1,
                    playCount: 1,
                    song: makeSong('short', 'Skip'),
                    totalPlayMs: 5_000,
                },
                {
                    firstPlayedAt: 1,
                    lastPlayedAt: 1,
                    playCount: 3,
                    song: makeSong('real', 'Real'),
                    totalPlayMs: 120_000,
                },
            ]),
        ).toBe(3);

        // Snapshot round-trips shelf metadata safely
        const now = 1_700_000_000_000;
        const store = new Map<string, string>();
        vi.stubGlobal('localStorage', {
            getItem: (k: string) => store.get(k) ?? null,
            removeItem: (k: string) => store.delete(k),
            setItem: (k: string, v: string) => {
                store.set(k, v);
            },
        });
        const meta = createDefaultHomeShelfMeta(now, 'evening');
        writeHomeSnapshot(
            '__all__',
            {
                albumsForYou: [],
                artists: [],
                forgottenFavorites: [],
                frequentSongs: [],
                jumpBackIn: [],
                madeForYou: [],
                quickPicks: [],
                stage: 'new',
            },
            now,
            meta,
        );
        expect(readHomeSnapshot('__all__')?.meta).toEqual(meta);
    });
});
