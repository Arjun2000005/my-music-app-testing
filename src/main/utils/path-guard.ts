import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';

export const ALLOWED_AUDIO_EXTENSIONS = new Set([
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

export const ALLOWED_IMAGE_EXTENSIONS = new Set(['.bmp', '.gif', '.jpeg', '.jpg', '.png', '.webp']);

export const MAX_LOCAL_IMAGE_BYTES = 15 * 1024 * 1024;

const MAX_GRANTED_PATHS = 500;
const dialogGrantedPaths = new Set<string>();

export interface AssertAllowedLocalPathOptions {
    allowedExtensions?: ReadonlySet<string>;
    extraAllowedDirs?: readonly string[];
    requireFile?: boolean;
    roots: readonly string[];
}

export async function assertAllowedLocalPath(
    candidatePath: unknown,
    options: AssertAllowedLocalPathOptions,
): Promise<string> {
    if (
        typeof candidatePath !== 'string' ||
        !candidatePath.trim() ||
        candidatePath.includes('\0')
    ) {
        throw new Error('Invalid file path');
    }

    const realCandidate = await fs.realpath(candidatePath.trim());
    const stat = await fs.stat(realCandidate);
    if (options.requireFile !== false && !stat.isFile()) {
        throw new Error('Path is not a regular file');
    }

    if (options.allowedExtensions) {
        const ext = path.extname(realCandidate).toLowerCase();
        if (!options.allowedExtensions.has(ext)) {
            throw new Error(`Disallowed file extension: ${ext || '(none)'}`);
        }
    }

    if (dialogGrantedPaths.has(realCandidate)) {
        return realCandidate;
    }

    const allowedDirs = [...options.roots, ...(options.extraAllowedDirs ?? [])];
    for (const dir of allowedDirs) {
        if (!dir || typeof dir !== 'string') continue;
        const realDir = await safeRealpath(dir);
        if (realDir && isPathInsideDir(realCandidate, realDir)) {
            return realCandidate;
        }
    }

    throw new Error('Access denied: path is outside allowed roots');
}

export function clearDialogGrantedPaths(): void {
    dialogGrantedPaths.clear();
}

export function detectImageMimeFromMagicBytes(buf: Buffer): null | string {
    if (buf.length >= 8) {
        // PNG: 89 50 4E 47 0D 0A 1A 0A
        if (
            buf[0] === 0x89 &&
            buf[1] === 0x50 &&
            buf[2] === 0x4e &&
            buf[3] === 0x47 &&
            buf[4] === 0x0d &&
            buf[5] === 0x0a &&
            buf[6] === 0x1a &&
            buf[7] === 0x0a
        ) {
            return 'image/png';
        }
    }
    if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
        return 'image/jpeg';
    }
    if (
        buf.length >= 6 &&
        buf[0] === 0x47 &&
        buf[1] === 0x49 &&
        buf[2] === 0x46 &&
        buf[3] === 0x38 &&
        (buf[4] === 0x37 || buf[4] === 0x39) &&
        buf[5] === 0x61
    ) {
        return 'image/gif';
    }
    if (
        buf.length >= 12 &&
        buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        buf.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
        return 'image/webp';
    }
    if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) {
        return 'image/bmp';
    }
    return null;
}

export function grantDialogPaths(filePaths: readonly string[]): void {
    for (const raw of filePaths) {
        if (typeof raw !== 'string' || !raw.trim()) continue;
        const canonical = safeRealpathSync(raw.trim());
        if (!canonical) continue;
        if (dialogGrantedPaths.size >= MAX_GRANTED_PATHS) {
            const oldest = dialogGrantedPaths.values().next().value;
            if (oldest !== undefined) {
                dialogGrantedPaths.delete(oldest);
            }
        }
        dialogGrantedPaths.add(canonical);
    }
}

export function isAllowedLocalPathSync(
    candidatePath: unknown,
    roots: readonly string[],
): null | string {
    if (
        typeof candidatePath !== 'string' ||
        !candidatePath.trim() ||
        candidatePath.includes('\0')
    ) {
        return null;
    }
    const realCandidate = safeRealpathSync(candidatePath.trim());
    if (!realCandidate) return null;

    for (const root of roots) {
        if (!root || typeof root !== 'string') continue;
        const realRoot = safeRealpathSync(root);
        if (realRoot && isPathInsideDir(realCandidate, realRoot)) {
            return realCandidate;
        }
    }
    return null;
}

export function isDialogGrantedPath(canonicalPath: string): boolean {
    return dialogGrantedPaths.has(canonicalPath);
}

export function isPathInsideDir(realCandidate: string, realDir: string): boolean {
    const normalizedCandidate = path.resolve(realCandidate);
    const normalizedDir = path.resolve(realDir);
    if (normalizedCandidate === normalizedDir) return true;
    const prefix = normalizedDir.endsWith(path.sep) ? normalizedDir : `${normalizedDir}${path.sep}`;
    return normalizedCandidate.startsWith(prefix);
}

async function safeRealpath(targetPath: string): Promise<null | string> {
    try {
        return await fs.realpath(targetPath);
    } catch {
        return null;
    }
}

function safeRealpathSync(targetPath: string): null | string {
    try {
        return fsSync.realpathSync(targetPath);
    } catch {
        return null;
    }
}
