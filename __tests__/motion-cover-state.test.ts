import { afterEach, describe, expect, it } from 'vitest';

import {
    getMotionCoversEnabled,
    isSingleReleaseAlbum,
    resetMotionCoversForTests,
    setMotionCoversEnabledState,
    shouldKeepMotionCoverOnTrackChange,
    shouldSkipMotionCover,
} from '../src/renderer/components/motion-cover/motion-cover-state';

describe('Motion cover default & album scope state', () => {
    afterEach(() => {
        resetMotionCoversForTests();
    });

    it('defaults to off and updates cleanly without redundant notifications', () => {
        expect(getMotionCoversEnabled()).toBe(false);
        expect(setMotionCoversEnabledState(false)).toBe(false);
        expect(setMotionCoversEnabledState(true)).toBe(true);
        expect(getMotionCoversEnabled()).toBe(true);
        expect(setMotionCoversEnabledState(true)).toBe(false);
        expect(setMotionCoversEnabledState(false)).toBe(true);
        expect(getMotionCoversEnabled()).toBe(false);
    });

    it('keeps animated cover enabled within the same real album or same song metadata update', () => {
        const trackOne = {
            album: 'After Hours',
            albumArtistName: 'The Weeknd',
            albumId: 'MPREb_after_hours',
            artistName: 'The Weeknd',
            id: 'song-1',
            name: 'Alone Again',
        };
        const trackTwo = {
            album: 'After Hours',
            albumArtistName: 'The Weeknd',
            albumId: 'MPREb_after_hours',
            artistName: 'The Weeknd',
            id: 'song-2',
            name: 'Too Late',
        };
        const trackOneHydrated = {
            ...trackOne,
            albumId: 'MPREb_after_hours_deluxe',
        };

        expect(shouldKeepMotionCoverOnTrackChange(trackOne, trackTwo)).toBe(true);
        expect(shouldKeepMotionCoverOnTrackChange(trackOne, trackOneHydrated)).toBe(true);
    });

    it('resets animated cover off when switching to a different album, single, standalone track, or radio', () => {
        const albumTrack = {
            album: 'After Hours',
            albumArtistName: 'The Weeknd',
            albumId: 'MPREb_after_hours',
            artistName: 'The Weeknd',
            id: 'song-1',
            name: 'Alone Again',
        };
        const otherAlbumTrack = {
            album: 'Starboy',
            albumArtistName: 'The Weeknd',
            albumId: 'MPREb_starboy',
            artistName: 'The Weeknd',
            id: 'song-3',
            name: 'Starboy',
        };
        const standaloneTrack = {
            album: null,
            albumId: 'album_standalone_1',
            artistName: 'The Weeknd',
            id: 'standalone_1',
            name: 'Loose Song',
        };
        const syntheticAlbumTrack = {
            album: 'After Hours',
            albumId: 'album_song-4',
            artistName: 'The Weeknd',
            id: 'song-4',
            name: 'After Hours',
        };
        const singleReleaseTrack = {
            album: 'Wake Me Up (Single Version)',
            albumArtistName: 'The Weeknd',
            albumId: 'MPREb_single_1',
            artistName: 'The Weeknd',
            id: 'single-1',
            name: 'Wake Me Up',
        };
        const singleInstrumentalTrack = {
            album: 'Wake Me Up (Single Version)',
            albumArtistName: 'The Weeknd',
            albumId: 'MPREb_single_1',
            artistName: 'The Weeknd',
            id: 'single-2',
            name: 'Wake Me Up (Instrumental)',
        };

        expect(shouldKeepMotionCoverOnTrackChange(albumTrack, otherAlbumTrack)).toBe(false);
        expect(shouldKeepMotionCoverOnTrackChange(albumTrack, standaloneTrack)).toBe(false);
        expect(shouldKeepMotionCoverOnTrackChange(albumTrack, syntheticAlbumTrack)).toBe(false);
        expect(shouldKeepMotionCoverOnTrackChange(albumTrack, singleReleaseTrack)).toBe(false);
        expect(shouldKeepMotionCoverOnTrackChange(singleReleaseTrack, albumTrack)).toBe(false);
        expect(
            shouldKeepMotionCoverOnTrackChange(singleReleaseTrack, singleInstrumentalTrack),
        ).toBe(false);
        expect(shouldKeepMotionCoverOnTrackChange(albumTrack, null)).toBe(false);
        expect(shouldKeepMotionCoverOnTrackChange(null, albumTrack)).toBe(false);
    });

    it('requires matching artist in album fallback when albumId is absent', () => {
        const artistATrack = {
            album: 'Greatest Hits',
            albumArtistName: 'Artist A',
            albumId: null,
            artistName: 'Artist A',
            id: 'a1',
        };
        const artistATrackTwo = {
            album: 'Greatest Hits',
            albumArtistName: 'Artist A',
            albumId: null,
            artistName: 'Artist A',
            id: 'a2',
        };
        const artistBTrack = {
            album: 'Greatest Hits',
            albumArtistName: 'Artist B',
            albumId: null,
            artistName: 'Artist B',
            id: 'b1',
        };

        expect(shouldKeepMotionCoverOnTrackChange(artistATrack, artistATrackTwo)).toBe(true);
        expect(shouldKeepMotionCoverOnTrackChange(artistATrack, artistBTrack)).toBe(false);
    });

    it('skips animated covers for singles and standalone tracks while allowing full albums and title tracks', () => {
        expect(isSingleReleaseAlbum('Single')).toBe(true);
        expect(isSingleReleaseAlbum('Timeless - Single')).toBe(true);
        expect(isSingleReleaseAlbum('Timeless - Single (feat. Playboi Carti)')).toBe(true);
        expect(isSingleReleaseAlbum('Wake Me Up (Single Version)')).toBe(true);
        expect(isSingleReleaseAlbum('Track [Single]')).toBe(true);
        expect(isSingleReleaseAlbum('Single Ladies')).toBe(false);

        expect(shouldSkipMotionCover({ album: 'Timeless - Single', albumId: 'MPREb_1' })).toBe(
            true,
        );
        expect(shouldSkipMotionCover({ album: null, albumId: 'album_abc' })).toBe(true);
        expect(shouldSkipMotionCover({ album: 'Starboy', albumId: 'album_abc' })).toBe(true);
        expect(shouldSkipMotionCover({ album: 'Starboy', albumId: 'MPREb_starboy' })).toBe(false);
        expect(shouldSkipMotionCover({ album: 'After Hours', albumId: null })).toBe(false);
    });
});
