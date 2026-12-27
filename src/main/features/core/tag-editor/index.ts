import type {
    ArtworkOp,
    ReadSongMetadataBatchResult,
    TagValue,
    WriteSongTagsBatchResult,
} from '/@/shared/types/tag-editor';

import { ipcMain, type IpcMainInvokeEvent } from 'electron';

import { readFilesMetadataBatch, readLocalImageFile, writeFilesTags } from './taglib-service';

import { getSavedLocalRoots } from '/@/main/backend/services/local-library.service';
import {
    ALLOWED_AUDIO_EXTENSIONS,
    ALLOWED_IMAGE_EXTENSIONS,
    assertAllowedLocalPath,
} from '/@/main/utils/path-guard';

const sendBatchProgress = (event: IpcMainInvokeEvent, processed: number, total: number) => {
    event.sender.send('batch-progress', { processed, total });
};

const filterAllowedAudioPaths = async (
    filePaths: unknown,
): Promise<{ allowed: string[]; rejected: Array<{ error: string; path: string }> }> => {
    if (!Array.isArray(filePaths)) {
        return { allowed: [], rejected: [] };
    }
    const roots = getSavedLocalRoots();
    const allowed: string[] = [];
    const rejected: Array<{ error: string; path: string }> = [];

    for (const candidate of filePaths) {
        try {
            const safe = await assertAllowedLocalPath(candidate, {
                allowedExtensions: ALLOWED_AUDIO_EXTENSIONS,
                requireFile: true,
                roots,
            });
            allowed.push(safe);
        } catch (err) {
            rejected.push({
                error: err instanceof Error ? err.message : 'Access denied',
                path: typeof candidate === 'string' ? candidate : '',
            });
        }
    }
    return { allowed, rejected };
};

let activeReadController: AbortController | null = null;

ipcMain.handle('cancel-read-song-metadata', () => {
    activeReadController?.abort();
    activeReadController = null;
});

ipcMain.handle(
    'read-song-metadata-batch',
    async (event, filePaths: string[]): Promise<ReadSongMetadataBatchResult> => {
        activeReadController?.abort();
        activeReadController = new AbortController();
        const { signal } = activeReadController;

        try {
            const { allowed, rejected } = await filterAllowedAudioPaths(filePaths);
            if (allowed.length === 0) {
                return {
                    artworkKind: 'none',
                    error: rejected[0]?.error ?? 'No allowed audio files in selection',
                    failedFiles: rejected.length > 0 ? rejected : undefined,
                    readCount: 0,
                    success: false,
                    totalCount: Array.isArray(filePaths) ? filePaths.length : 0,
                };
            }

            const result = await readFilesMetadataBatch(
                allowed,
                (processed, total) => sendBatchProgress(event, processed, total),
                signal,
            );

            if (signal.aborted) {
                return { artworkKind: 'none', success: false };
            }

            const combinedFailures = [...rejected, ...result.failedFiles];
            if (!result.success) {
                return {
                    artworkKind: 'none',
                    error: combinedFailures[0]?.error ?? 'No readable audio files in selection',
                    failedFiles: combinedFailures,
                    readCount: result.readCount,
                    success: false,
                    totalCount: allowed.length + rejected.length,
                };
            }

            return {
                artworkKind: result.artworkKind,
                failedFiles: combinedFailures.length > 0 ? combinedFailures : undefined,
                fileArtwork: result.fileArtwork,
                fileTags: result.fileTags,
                multiValueKeys: result.multiValueKeys,
                readCount: result.readCount,
                success: true,
                tagSummary: result.tagSummary,
                totalCount: allowed.length + rejected.length,
                ...(result.artworkData
                    ? {
                          artworkData: result.artworkData,
                          artworkMimeType: result.artworkMimeType,
                      }
                    : {}),
            };
        } catch (err) {
            return { artworkKind: 'none', error: String(err), success: false };
        } finally {
            activeReadController = null;
        }
    },
);

ipcMain.handle(
    'write-song-tags-batch',
    async (
        event,
        filePaths: string[],
        edits: Record<string, TagValue>,
        removed: string[],
        artworkOp?: ArtworkOp,
    ): Promise<WriteSongTagsBatchResult> => {
        try {
            const { allowed, rejected } = await filterAllowedAudioPaths(filePaths);
            if (allowed.length === 0) {
                return {
                    error: rejected[0]?.error ?? 'No allowed audio files in selection',
                    failedFiles: rejected.length > 0 ? rejected : undefined,
                    success: false,
                };
            }

            const result = await writeFilesTags(
                allowed,
                edits,
                removed,
                artworkOp,
                (processed, total) => sendBatchProgress(event, processed, total),
            );

            const combinedFailures = [...rejected, ...result.failedFiles];
            if (!result.success || rejected.length > 0) {
                return {
                    error: combinedFailures[0]?.error,
                    failedFiles: combinedFailures,
                    success: false,
                };
            }
            return { success: true };
        } catch (err) {
            return { error: String(err), success: false };
        }
    },
);

ipcMain.handle('read-local-image', async (_event, filePath: string) => {
    try {
        const safePath = await assertAllowedLocalPath(filePath, {
            allowedExtensions: ALLOWED_IMAGE_EXTENSIONS,
            requireFile: true,
            roots: getSavedLocalRoots(),
        });
        const { data, mimeType } = await readLocalImageFile(safePath);
        return { data, mimeType, success: true };
    } catch (err) {
        return { error: String(err), success: false };
    }
});
