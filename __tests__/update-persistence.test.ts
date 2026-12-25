import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    addLocalRoots,
    clearLocalLibrary,
    getSavedLocalRoots,
    initializeLocalLibraryConfig,
} from '../src/main/backend/services/local-library.service';
import { LyricsCache } from '../src/main/backend/services/lyrics-v2/cache';

describe('update persistence safeguards', () => {
    const tempDirs: string[] = [];

    afterEach(async () => {
        await clearLocalLibrary();
        while (tempDirs.length > 0) {
            const dir = tempDirs.pop()!;
            await fs.rm(dir, { force: true, recursive: true });
        }
        vi.restoreAllMocks();
    });

    it('backs up corrupt local-library-roots.json without crashing', async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ox-update-test-'));
        tempDirs.push(dir);
        const configPath = path.join(dir, 'local-library-roots.json');
        const corrupt = '{"roots": ["/music"';
        await fs.writeFile(configPath, corrupt, 'utf8');

        await expect(initializeLocalLibraryConfig(configPath)).resolves.toBeUndefined();
        await expect(fs.readFile(`${configPath}.corrupt.bak`, 'utf8')).resolves.toBe(corrupt);
        expect(getSavedLocalRoots()).toEqual([]);
    });

    it('persists local library roots atomically without leaving tmp files behind', async () => {
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ox-update-test-'));
        tempDirs.push(dir);
        const musicDir = path.join(dir, 'music');
        await fs.mkdir(musicDir, { recursive: true });
        const configPath = path.join(dir, 'local-library-roots.json');

        await initializeLocalLibraryConfig(configPath);
        await addLocalRoots([musicDir]);

        const raw = await fs.readFile(configPath, 'utf8');
        expect(JSON.parse(raw).roots).toEqual([musicDir]);

        const files = await fs.readdir(dir);
        expect(files.some((f) => f.endsWith('.tmp'))).toBe(false);
    });

    it('checkpoints SQLite WAL before closing lyrics cache', () => {
        const cache = new LyricsCache(':memory:');
        const checkpointSpy = vi.spyOn(cache, 'checkpointWal');

        cache.close();

        expect(checkpointSpy).toHaveBeenCalledTimes(1);
    });
});
