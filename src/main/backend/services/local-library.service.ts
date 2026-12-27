import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

import { isAllowedLocalPathSync, isPathInsideDir } from '../../utils/path-guard';

export interface LocalFolderNode {
    fileCount: number;
    id: string;
    name: string;
    path: string;
    subfolders: LocalFolderNode[];
}

export interface LocalScannedSong {
    album: string;
    albumArtist: string;
    artist: string;
    artists: string[];
    bitRate: null | number;
    channels: null | number;
    codec: null | string;
    container: string;
    discNumber: number;
    durationMs: number;
    fileName: string;
    folderId: string;
    folderName: string;
    folderPath: string;
    genres: string[];
    hasArtwork: boolean;
    id: string;
    modifiedAt: string;
    path: string;
    rootPath: string;
    sampleRate: null | number;
    size: number;
    title: string;
    trackNumber: number;
    year: null | number;
}

export interface LocalScanResult {
    folders: LocalFolderNode[];
    roots: string[];
    scannedAt: string;
    songs: LocalScannedSong[];
}

const SUPPORTED_AUDIO_EXTENSIONS = new Set([
    '.aac',
    '.aiff',
    '.alac',
    '.flac',
    '.m4a',
    '.m4b',
    '.mp3',
    '.ogg',
    '.opus',
    '.wav',
    '.webm',
    '.wma',
]);

const MIME_BY_EXT: Record<string, string> = {
    '.aac': 'audio/aac',
    '.aiff': 'audio/aiff',
    '.alac': 'audio/mp4',
    '.flac': 'audio/flac',
    '.m4a': 'audio/mp4',
    '.m4b': 'audio/mp4',
    '.mp3': 'audio/mpeg',
    '.ogg': 'audio/ogg',
    '.opus': 'audio/opus',
    '.wav': 'audio/wav',
    '.webm': 'audio/webm',
    '.wma': 'audio/x-ms-wma',
};

const SIDECAR_ARTWORK_NAMES = [
    'cover.jpg',
    'cover.jpeg',
    'cover.png',
    'cover.webp',
    'folder.jpg',
    'folder.jpeg',
    'folder.png',
    'folder.webp',
    'front.jpg',
    'front.jpeg',
    'front.png',
    'album.jpg',
    'album.png',
];

const SIDECAR_MIME_BY_EXT: Record<string, string> = {
    '.jpeg': 'image/jpeg',
    '.jpg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
};

const MAX_SCAN_DEPTH = 10;
const ARTWORK_CACHE_LIMIT = 240;

let rootsConfigPath: null | string = null;
const allowedRoots = new Set<string>();
const excludedFiles = new Set<string>();
const trackPathById = new Map<string, string>();
const artworkCache = new Map<string, null | { buffer: Buffer; mimeType: string }>();

export async function addLocalRoots(pathsToAdd: string[]): Promise<string[]> {
    for (const raw of pathsToAdd) {
        if (typeof raw === 'string' && raw.trim()) {
            const resolved = normalizeResolvedPath(raw.trim());
            try {
                await fs.access(resolved);
                allowedRoots.add(resolved);
                for (const excluded of Array.from(excludedFiles)) {
                    if (isSameOrInsideDir(excluded, resolved)) {
                        excludedFiles.delete(excluded);
                    }
                }
            } catch {
                // Skip nonexistent paths
            }
        }
    }
    await persistRoots();
    return getSavedLocalRoots();
}

export async function clearLocalLibrary(): Promise<{ roots: string[] }> {
    allowedRoots.clear();
    excludedFiles.clear();
    trackPathById.clear();
    artworkCache.clear();
    await persistRoots();
    return { roots: [] };
}

export function getAudioMimeType(filePath: string): string {
    const ext = path.extname(filePath).toLowerCase();
    return MIME_BY_EXT[ext] || 'application/octet-stream';
}

export function getSavedLocalRoots(): string[] {
    return Array.from(allowedRoots);
}

export async function initializeLocalLibraryConfig(configFilePath: string): Promise<void> {
    rootsConfigPath = normalizeResolvedPath(configFilePath);
    let raw: string;
    try {
        raw = await fs.readFile(rootsConfigPath, 'utf8');
    } catch {
        // First run or missing config file
        return;
    }

    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.roots)) {
            allowedRoots.clear();
            for (const entry of parsed.roots) {
                if (typeof entry === 'string' && entry.trim()) {
                    allowedRoots.add(normalizeResolvedPath(entry));
                }
            }
        }
        excludedFiles.clear();
        if (Array.isArray(parsed?.excludedFiles)) {
            for (const entry of parsed.excludedFiles) {
                if (typeof entry === 'string' && entry.trim()) {
                    excludedFiles.add(normalizeResolvedPath(entry));
                }
            }
        }
    } catch {
        // Preserve corrupted config before subsequent saves replace it
        try {
            await fs.writeFile(`${rootsConfigPath}.corrupt.bak`, raw, 'utf8');
        } catch {
            // Ignore backup error in restricted environments
        }
    }
}

export function isAllowedLocalPath(candidatePath: string): boolean {
    return isAllowedLocalPathSync(candidatePath, Array.from(allowedRoots)) !== null;
}

export function isSupportedAudioFile(filePath: string): boolean {
    const ext = path.extname(filePath).toLowerCase();
    return SUPPORTED_AUDIO_EXTENSIONS.has(ext);
}

export async function readLocalTrackArtwork(
    pathOrId: string,
): Promise<null | { buffer: Buffer; mimeType: string }> {
    const resolved = resolveLocalFilePath(pathOrId);
    if (!resolved) return null;

    if (artworkCache.has(resolved)) {
        return artworkCache.get(resolved) ?? null;
    }

    try {
        const mm = await import('music-metadata');
        const meta = await mm.parseFile(resolved, { duration: false, skipCovers: false });
        const cover =
            typeof mm.selectCover === 'function'
                ? mm.selectCover(meta.common.picture)
                : meta.common.picture?.[0];
        if (cover && cover.data?.length) {
            const result = {
                buffer: Buffer.from(cover.data),
                mimeType: cover.format || 'image/jpeg',
            };
            cacheArtworkEntry(resolved, result);
            return result;
        }
    } catch {
        // Fallback to folder artwork
    }

    const sidecar = await findSidecarArtwork(path.dirname(resolved));
    cacheArtworkEntry(resolved, sidecar);
    return sidecar;
}

export async function removeLocalRoot(targetPath: string): Promise<string[]> {
    const resolved = normalizeResolvedPath(targetPath);
    allowedRoots.delete(resolved);

    // Clear tracks associated exclusively with the removed root
    for (const [id, filePath] of trackPathById.entries()) {
        if (isSameOrInsideDir(filePath, resolved) && !isAllowedLocalPath(filePath)) {
            trackPathById.delete(id);
            artworkCache.delete(filePath);
        }
    }

    await persistRoots();
    return getSavedLocalRoots();
}

export async function removeLocalTrack(pathOrId: string): Promise<{ removed: boolean }> {
    const resolved = resolveLocalFilePath(pathOrId);
    if (!resolved) {
        return { removed: false };
    }

    if (allowedRoots.has(resolved)) {
        allowedRoots.delete(resolved);
    } else {
        excludedFiles.add(resolved);
    }

    for (const [id, filePath] of trackPathById.entries()) {
        if (normalizeResolvedPath(filePath) === resolved) {
            trackPathById.delete(id);
        }
    }
    artworkCache.delete(resolved);
    await persistRoots();
    return { removed: true };
}

export function resolveLocalFilePath(pathOrId: string): null | string {
    if (!pathOrId) return null;
    const roots = Array.from(allowedRoots);
    if (pathOrId.startsWith('local_')) {
        const mapped = trackPathById.get(pathOrId);
        return mapped ? isAllowedLocalPathSync(mapped, roots) : null;
    }

    return isAllowedLocalPathSync(pathOrId, roots);
}

export function resolveLocalStreamInfo(
    pathOrId: string,
): null | { filePath: string; mimeType: string; size: number } {
    const resolved = resolveLocalFilePath(pathOrId);
    if (!resolved || !isSupportedAudioFile(resolved)) return null;

    try {
        const stat = fsSync.statSync(resolved);
        if (!stat.isFile()) return null;
        return {
            filePath: resolved,
            mimeType: getAudioMimeType(resolved),
            size: stat.size,
        };
    } catch {
        return null;
    }
}

export async function scanLocalSources(rootsOverride?: string[]): Promise<LocalScanResult> {
    const roots = rootsOverride
        ? rootsOverride.filter((r) => isAllowedLocalPath(r)).map(normalizeResolvedPath)
        : getSavedLocalRoots();

    const seenFiles = new Set<string>();
    const dirArtworkMap = new Map<string, boolean>();
    const folderTreeMap = new Map<string, LocalFolderNode>();
    const allFiles: Array<{ filePath: string; rootPath: string }> = [];
    const rootNodes: LocalFolderNode[] = [];

    for (const rootPath of roots) {
        const collected = await collectAudioFiles(
            rootPath,
            rootPath,
            0,
            seenFiles,
            dirArtworkMap,
            folderTreeMap,
        );
        allFiles.push(
            ...collected.filter(
                (entry) => !excludedFiles.has(normalizeResolvedPath(entry.filePath)),
            ),
        );
        const node = folderTreeMap.get(rootPath);
        if (node) {
            rootNodes.push(node);
        }
    }

    const mm = await import('music-metadata');
    const songs: LocalScannedSong[] = [];
    const seenTrackIds = rootsOverride ? null : new Set<string>();
    const concurrency = 8;

    for (let i = 0; i < allFiles.length; i += concurrency) {
        const batch = allFiles.slice(i, i + concurrency);
        const parsedBatch = await Promise.all(
            batch.map(async ({ filePath, rootPath }): Promise<LocalScannedSong | null> => {
                try {
                    const stat = await fs.stat(filePath);
                    const ext = path.extname(filePath).toLowerCase();
                    const fileName = path.basename(filePath);
                    const stemTitle =
                        path.basename(filePath, ext).replace(/^\d+[\s._-]+/, '') ||
                        path.basename(filePath, ext);
                    const folderPath = path.dirname(filePath);
                    const folderName = path.basename(folderPath) || 'Local Music';
                    const id = hashId('local', filePath);
                    seenTrackIds?.add(id);

                    let title = stemTitle;
                    let artistList: string[] = [];
                    let album = folderName;
                    let albumArtist = '';
                    let year: null | number = null;
                    let trackNumber = 0;
                    let discNumber = 1;
                    let genres: string[] = [];
                    let durationMs = 0;
                    let bitRate: null | number = null;
                    let sampleRate: null | number = null;
                    let codec: null | string = null;
                    let hasArtwork = Boolean(dirArtworkMap.get(folderPath));

                    try {
                        const meta = await mm.parseFile(filePath, {
                            duration: true,
                            skipCovers: false,
                        });
                        const common = meta.common;
                        const format = meta.format;

                        if (common.title?.trim()) {
                            title = common.title.trim();
                        }
                        if (Array.isArray(common.artists) && common.artists.length > 0) {
                            artistList = common.artists
                                .flatMap((entry) => entry.split(/[;,]/))
                                .map((s) => s.trim())
                                .filter(Boolean);
                        } else if (common.artist?.trim()) {
                            artistList = [common.artist.trim()];
                        }
                        if (common.album?.trim()) {
                            album = common.album.trim();
                        }
                        if (common.albumartist?.trim()) {
                            albumArtist = common.albumartist.trim();
                        } else if (artistList.length > 0) {
                            albumArtist = artistList[0];
                        }
                        if (typeof common.year === 'number' && common.year > 0) {
                            year = common.year;
                        }
                        if (typeof common.track?.no === 'number' && common.track.no > 0) {
                            trackNumber = common.track.no;
                        }
                        if (typeof common.disk?.no === 'number' && common.disk.no > 0) {
                            discNumber = common.disk.no;
                        }
                        if (Array.isArray(common.genre)) {
                            genres = common.genre.filter(Boolean);
                        }
                        if (typeof format.duration === 'number' && format.duration > 0) {
                            durationMs = Math.round(format.duration * 1000);
                        }
                        if (typeof format.bitrate === 'number' && format.bitrate > 0) {
                            bitRate = Math.round(format.bitrate / 1000);
                        }
                        if (typeof format.sampleRate === 'number' && format.sampleRate > 0) {
                            sampleRate = format.sampleRate;
                        }
                        if (format.codec) {
                            codec = format.codec;
                        }
                        if (Array.isArray(common.picture) && common.picture.length > 0) {
                            hasArtwork = true;
                            const cover = mm.selectCover(common.picture);
                            if (cover?.data?.length) {
                                cacheArtworkEntry(filePath, {
                                    buffer: Buffer.from(cover.data),
                                    mimeType: cover.format || 'image/jpeg',
                                });
                            }
                        }
                    } catch {
                        // Fall back cleanly to filename metadata when a file lacks readable tags
                    }

                    if (artistList.length === 0) {
                        artistList = ['Local Artist'];
                    }
                    if (!albumArtist) {
                        albumArtist = artistList[0];
                    }

                    trackPathById.set(id, filePath);

                    return {
                        album,
                        albumArtist,
                        artist: artistList.join(', '),
                        artists: artistList,
                        bitRate,
                        channels: 2,
                        codec,
                        container: ext.replace(/^\./, ''),
                        discNumber,
                        durationMs,
                        fileName,
                        folderId: hashId('folder', folderPath),
                        folderName,
                        folderPath,
                        genres,
                        hasArtwork,
                        id,
                        modifiedAt: stat.mtime.toISOString(),
                        path: filePath,
                        rootPath,
                        sampleRate,
                        size: stat.size,
                        title,
                        trackNumber,
                        year,
                    };
                } catch {
                    return null;
                }
            }),
        );

        for (const item of parsedBatch) {
            if (item) songs.push(item);
        }
    }

    if (seenTrackIds) {
        for (const cachedId of trackPathById.keys()) {
            if (!seenTrackIds.has(cachedId)) {
                trackPathById.delete(cachedId);
            }
        }
    }

    songs.sort((a, b) => {
        const albumCmp = a.album.localeCompare(b.album);
        if (albumCmp !== 0) return albumCmp;
        if (a.discNumber !== b.discNumber) return a.discNumber - b.discNumber;
        if (a.trackNumber !== b.trackNumber) return a.trackNumber - b.trackNumber;
        return a.title.localeCompare(b.title);
    });

    return {
        folders: rootNodes,
        roots,
        scannedAt: new Date().toISOString(),
        songs,
    };
}

function cacheArtworkEntry(
    filePath: string,
    value: null | { buffer: Buffer; mimeType: string },
): void {
    if (artworkCache.size >= ARTWORK_CACHE_LIMIT) {
        const oldestKey = artworkCache.keys().next().value;
        if (oldestKey !== undefined) {
            artworkCache.delete(oldestKey);
        }
    }
    artworkCache.set(filePath, value);
}

async function collectAudioFiles(
    entryPath: string,
    rootPath: string,
    depth: number,
    seenFiles: Set<string>,
    dirArtworkMap: Map<string, boolean>,
    folderTreeMap: Map<string, LocalFolderNode>,
): Promise<Array<{ filePath: string; rootPath: string }>> {
    if (depth > MAX_SCAN_DEPTH) return [];
    const results: Array<{ filePath: string; rootPath: string }> = [];

    let stats;
    try {
        stats = await fs.stat(entryPath);
    } catch {
        return results;
    }

    if (stats.isFile()) {
        if (isSupportedAudioFile(entryPath) && !seenFiles.has(entryPath)) {
            seenFiles.add(entryPath);
            results.push({ filePath: entryPath, rootPath });
        }
        return results;
    }

    if (!stats.isDirectory()) return results;

    const baseName = path.basename(entryPath);
    if (depth > 0 && (baseName.startsWith('.') || baseName === 'node_modules')) {
        return results;
    }

    let entries;
    try {
        entries = await fs.readdir(entryPath, { withFileTypes: true });
    } catch {
        return results;
    }

    // Track whether this directory contains a cover/folder image
    const hasSidecar = entries.some(
        (e) => e.isFile() && SIDECAR_ARTWORK_NAMES.includes(e.name.toLowerCase()),
    );
    dirArtworkMap.set(entryPath, hasSidecar);

    const folderId = hashId('folder', entryPath);
    if (!folderTreeMap.has(entryPath)) {
        folderTreeMap.set(entryPath, {
            fileCount: 0,
            id: folderId,
            name: baseName || entryPath,
            path: entryPath,
            subfolders: [],
        });
    }

    for (const dirent of entries) {
        if (dirent.name.startsWith('.') || dirent.name === 'node_modules') continue;
        const childPath = path.join(entryPath, dirent.name);
        if (dirent.isSymbolicLink()) {
            try {
                const real = await fs.realpath(childPath);
                if (!isSameOrInsideDir(real, rootPath)) continue;
            } catch {
                continue;
            }
        }

        if (dirent.isDirectory()) {
            const subFiles = await collectAudioFiles(
                childPath,
                rootPath,
                depth + 1,
                seenFiles,
                dirArtworkMap,
                folderTreeMap,
            );
            const childNode = folderTreeMap.get(childPath);
            if (childNode && (subFiles.length > 0 || childNode.subfolders.length > 0)) {
                folderTreeMap.get(entryPath)!.subfolders.push(childNode);
            }
            results.push(...subFiles);
        } else if (dirent.isFile() && isSupportedAudioFile(childPath)) {
            if (!seenFiles.has(childPath)) {
                seenFiles.add(childPath);
                folderTreeMap.get(entryPath)!.fileCount += 1;
                results.push({ filePath: childPath, rootPath });
            }
        }
    }

    return results;
}

async function findSidecarArtwork(
    dirPath: string,
): Promise<null | { buffer: Buffer; mimeType: string }> {
    try {
        const realDir = await fs.realpath(dirPath);
        if (!isAllowedLocalPath(realDir)) return null;
        const entries = await fs.readdir(realDir);
        const lowerToActual = new Map<string, string>();
        for (const name of entries) {
            lowerToActual.set(name.toLowerCase(), name);
        }
        for (const candidate of SIDECAR_ARTWORK_NAMES) {
            const actual = lowerToActual.get(candidate);
            if (!actual) continue;
            const fullPath = path.join(realDir, actual);
            const realFull = await fs.realpath(fullPath);
            if (!isPathInsideDir(realFull, realDir) || !isAllowedLocalPath(realFull)) {
                continue;
            }
            const ext = path.extname(realFull).toLowerCase();
            const buffer = await fs.readFile(realFull);
            return {
                buffer,
                mimeType: SIDECAR_MIME_BY_EXT[ext] || 'image/jpeg',
            };
        }
    } catch {
        // Ignore directory read error
    }
    return null;
}

function hashId(prefix: string, filePath: string): string {
    return `${prefix}_${crypto.createHash('sha1').update(filePath).digest('hex').slice(0, 16)}`;
}

function isSameOrInsideDir(candidatePath: string, rootPath: string): boolean {
    const resolvedCandidate = normalizeResolvedPath(candidatePath);
    const resolvedRoot = normalizeResolvedPath(rootPath);
    if (resolvedCandidate === resolvedRoot) return true;
    const prefix = resolvedRoot.endsWith(path.sep) ? resolvedRoot : `${resolvedRoot}${path.sep}`;
    return resolvedCandidate.startsWith(prefix);
}

function normalizeResolvedPath(rawPath: string): string {
    return path.resolve(rawPath);
}

async function persistRoots(): Promise<void> {
    if (!rootsConfigPath) return;
    const tmpPath = `${rootsConfigPath}.${process.pid}.${Date.now()}.tmp`;
    try {
        await fs.mkdir(path.dirname(rootsConfigPath), { recursive: true });
        await fs.writeFile(
            tmpPath,
            JSON.stringify(
                {
                    excludedFiles: Array.from(excludedFiles),
                    roots: Array.from(allowedRoots),
                },
                null,
                2,
            ),
            'utf8',
        );
        await fs.rename(tmpPath, rootsConfigPath);
    } catch {
        try {
            await fs.unlink(tmpPath);
        } catch {
            // Ignore cleanup errors
        }
    }
}
