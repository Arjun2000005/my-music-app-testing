import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { parseFileMock } = vi.hoisted(() => ({
    parseFileMock: vi.fn(),
}));

vi.mock('music-metadata', () => ({
    parseFile: parseFileMock,
    selectCover: (pictures?: Array<{ data: Uint8Array; format?: string }>) => pictures?.[0] ?? null,
}));

import {
    addLocalRoots,
    getAudioMimeType,
    getSavedLocalRoots,
    initializeLocalLibraryConfig,
    isAllowedLocalPath,
    isSupportedAudioFile,
    readLocalTrackArtwork,
    removeLocalRoot,
    resolveLocalFilePath,
    resolveLocalStreamInfo,
    scanLocalSources,
} from '../src/main/backend/services/local-library.service';

describe('Local Library Backend Service', () => {
    let tempRoot = '';
    let musicDir = '';
    let subAlbumDir = '';
    let outsideDir = '';
    let configFile = '';

    beforeEach(async () => {
        parseFileMock.mockReset();
        tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'echo-local-lib-'));
        musicDir = path.join(tempRoot, 'Music');
        subAlbumDir = path.join(musicDir, 'Ambient Album');
        outsideDir = path.join(tempRoot, 'Private');
        configFile = path.join(tempRoot, 'config', 'local-library-roots.json');

        await fs.mkdir(subAlbumDir, { recursive: true });
        await fs.mkdir(outsideDir, { recursive: true });

        await fs.writeFile(path.join(musicDir, '01-intro.mp3'), Buffer.from('0123456789abcdef'));
        await fs.writeFile(path.join(musicDir, 'notes.txt'), 'not audio');
        await fs.writeFile(path.join(subAlbumDir, '02-deep-lake.flac'), Buffer.from('flacbytes'));
        await fs.writeFile(path.join(subAlbumDir, 'cover.jpg'), Buffer.from([0xff, 0xd8, 0xff]));
        await fs.writeFile(path.join(outsideDir, 'secret.mp3'), Buffer.from('outside'));

        await initializeLocalLibraryConfig(configFile);
    });

    afterEach(async () => {
        for (const root of getSavedLocalRoots()) {
            await removeLocalRoot(root);
        }
        if (tempRoot) {
            await fs.rm(tempRoot, { force: true, recursive: true });
        }
    });

    it('validates supported audio extensions and MIME types', () => {
        expect(isSupportedAudioFile('track.mp3')).toBe(true);
        expect(isSupportedAudioFile('track.FLAC')).toBe(true);
        expect(isSupportedAudioFile('track.opus')).toBe(true);
        expect(isSupportedAudioFile('readme.txt')).toBe(false);
        expect(getAudioMimeType('song.mp3')).toBe('audio/mpeg');
        expect(getAudioMimeType('song.flac')).toBe('audio/flac');
        expect(getAudioMimeType('song.m4a')).toBe('audio/mp4');
    });

    it('persists allowlisted roots, scans nested audio files, and ignores non-audio files', async () => {
        parseFileMock.mockImplementation(async (filePath: string) => {
            if (filePath.endsWith('02-deep-lake.flac')) {
                return {
                    common: {
                        album: 'Still Waters',
                        albumartist: 'Echo Ensemble',
                        artist: 'Echo Ensemble',
                        disk: { no: 1 },
                        genre: ['Ambient'],
                        picture: [
                            {
                                data: Uint8Array.from([0x89, 0x50, 0x4e, 0x47]),
                                format: 'image/png',
                            },
                        ],
                        title: 'Deep Lake',
                        track: { no: 2 },
                        year: 2025,
                    },
                    format: {
                        bitrate: 960000,
                        codec: 'FLAC',
                        container: 'FLAC',
                        duration: 215,
                        numberOfChannels: 2,
                        sampleRate: 48000,
                    },
                };
            }
            return {
                common: {
                    album: 'Singles',
                    artist: 'Solo Act',
                    title: 'Intro Drift',
                    track: { no: 1 },
                },
                format: {
                    bitrate: 320000,
                    codec: 'MP3',
                    container: 'MPEG',
                    duration: 142,
                    numberOfChannels: 2,
                    sampleRate: 44100,
                },
            };
        });

        await addLocalRoots([musicDir, path.join(tempRoot, 'does-not-exist')]);
        expect(getSavedLocalRoots()).toEqual([path.resolve(musicDir)]);

        // Re-initializing reads persisted config back
        await initializeLocalLibraryConfig(configFile);
        expect(getSavedLocalRoots()).toEqual([path.resolve(musicDir)]);

        const result = await scanLocalSources();
        expect(result.songs).toHaveLength(2);
        expect(result.folders).toHaveLength(1);
        expect(result.folders[0].subfolders).toHaveLength(1);
        expect(result.folders[0].subfolders[0].name).toBe('Ambient Album');

        const intro = result.songs.find((s) => s.title === 'Intro Drift')!;
        expect(intro.bitRate).toBe(320);
        expect(intro.durationMs).toBe(142000);
        expect(intro.hasArtwork).toBe(false);

        const flac = result.songs.find((s) => s.title === 'Deep Lake')!;
        expect(flac.album).toBe('Still Waters');
        expect(flac.hasArtwork).toBe(true);
        expect(flac.id).toMatch(/^local_/);

        // Artwork lookup prefers embedded artwork and clears cleanly
        const art = await readLocalTrackArtwork(flac.path);
        expect(art?.mimeType).toBe('image/png');
        expect(art?.buffer.byteLength).toBe(4);

        // Stream info resolves for scanned tracks
        const streamInfo = resolveLocalStreamInfo(intro.id);
        expect(streamInfo).toEqual({
            filePath: path.resolve(musicDir, '01-intro.mp3'),
            mimeType: 'audio/mpeg',
            size: 16,
        });
    });

    it('falls back to sidecar folder artwork when track has no embedded cover', async () => {
        const bareTrack = path.join(subAlbumDir, '03-sidecar.mp3');
        await fs.writeFile(bareTrack, Buffer.from('mp3data'));
        parseFileMock.mockResolvedValue({
            common: { album: 'Still Waters', artist: 'Echo', title: 'Sidecar Track' },
            format: { codec: 'MP3', container: 'MPEG', duration: 90 },
        });

        await addLocalRoots([subAlbumDir]);
        const art = await readLocalTrackArtwork(bareTrack);
        expect(art?.mimeType).toBe('image/jpeg');
        expect(Array.from(art?.buffer || [])).toEqual([0xff, 0xd8, 0xff]);
    });

    it('enforces path containment and rejects traversal or outside files', async () => {
        await addLocalRoots([musicDir]);

        const secretPath = path.join(outsideDir, 'secret.mp3');
        const traversalPath = path.join(musicDir, '..', 'Private', 'secret.mp3');

        expect(isAllowedLocalPath(secretPath)).toBe(false);
        expect(isAllowedLocalPath(traversalPath)).toBe(false);
        expect(resolveLocalFilePath(secretPath)).toBeNull();
        expect(resolveLocalStreamInfo(secretPath)).toBeNull();
        expect(resolveLocalStreamInfo(path.join(musicDir, 'notes.txt'))).toBeNull();
        expect(await readLocalTrackArtwork(secretPath)).toBeNull();

        await removeLocalRoot(musicDir);
        expect(getSavedLocalRoots()).toEqual([]);
        expect(isAllowedLocalPath(path.join(musicDir, '01-intro.mp3'))).toBe(false);
    });

    it('prunes deleted files from trackPathById on full rescan', async () => {
        parseFileMock.mockResolvedValue({
            common: { album: 'Test', artist: 'Echo', title: 'Track' },
            format: { codec: 'MP3', container: 'MPEG', duration: 60 },
        });
        await addLocalRoots([musicDir]);

        const first = await scanLocalSources();
        expect(first.songs).toHaveLength(2);
        const intro = first.songs.find((s) => s.fileName === '01-intro.mp3')!;
        const flac = first.songs.find((s) => s.fileName === '02-deep-lake.flac')!;
        expect(resolveLocalFilePath(intro.id)).toBe(intro.path);

        await fs.unlink(intro.path);

        // Partial rootsOverride scan should not prune unrelated tracked IDs
        await scanLocalSources([subAlbumDir]);
        await fs.writeFile(intro.path, Buffer.from('0123456789abcdef'));
        expect(resolveLocalFilePath(intro.id)).toBe(intro.path);

        // Full rescan removes deleted track IDs while keeping surviving files
        await fs.unlink(intro.path);
        const second = await scanLocalSources();
        expect(second.songs).toHaveLength(1);
        await fs.writeFile(intro.path, Buffer.from('0123456789abcdef'));
        expect(resolveLocalFilePath(intro.id)).toBeNull();
        expect(resolveLocalFilePath(flac.id)).toBe(flac.path);
    });
});
