import type { CacheLimitsConfig, ClearCacheTarget } from '/@/shared/types/system-monitor';

import { app, BrowserWindow, ipcMain, session, shell } from 'electron';
import { existsSync, promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { isPathWithinRoots, SystemMonitorService } from './system-monitor.service';

import { cache as backendMetadataCache } from '/@/main/backend/services/cache/cache.service';
import {
    clearMotionCoverCache,
    getMotionCoverCacheLimitMb,
    setMotionCoverCacheLimitMb,
} from '/@/main/features/core/artwork/motion-cover';
import { getLyricsEngine } from '/@/main/features/core/lyrics';
import { store } from '/@/main/features/core/settings';
import log from '/@/main/logger';

const MOTION_COVER_LIMIT_STORE_KEY = 'motionCoverCacheMaxMb';

function resolveAppInstallPath(): string {
    if (app.isPackaged) {
        if (process.env.APPIMAGE) {
            return process.env.APPIMAGE;
        }
        if (process.platform === 'darwin') {
            const bundleRoot = path.resolve(process.execPath, '../..');
            if (bundleRoot.endsWith('.app')) {
                return bundleRoot;
            }
        }
        return path.dirname(process.execPath);
    }

    const devOutDir = path.resolve(app.getAppPath(), 'out');
    if (existsSync(devOutDir)) {
        return devOutDir;
    }
    return app.getAppPath();
}

const storedMotionLimit = Number(store.get(MOTION_COVER_LIMIT_STORE_KEY, 250));
if (Number.isFinite(storedMotionLimit) && storedMotionLimit > 0) {
    void setMotionCoverCacheLimitMb(storedMotionLimit);
}

const systemMonitorService = new SystemMonitorService({
    appInstallPath: resolveAppInstallPath(),
    checkpointLyricsWal: () => {
        getLyricsEngine().getCache().checkpointWal();
    },
    clearArtworkHttpCache: async () => {
        backendMetadataCache.clear();
        await session.defaultSession.clearCache();
        await Promise.all(
            BrowserWindow.getAllWindows()
                .filter((w) => !w.isDestroyed())
                .map((w) => w.webContents.session.clearCache()),
        );
    },
    clearLyricsCacheKeepingPrefs: () => {
        getLyricsEngine().clearAllCache();
    },
    clearMotionCovers: clearMotionCoverCache,
    getAppMetrics: () => app.getAppMetrics(),
    getArtistPortraitCacheSize: () => backendMetadataCache.size(),
    getLogFilePath: () => {
        try {
            return log.transports.file.getFile().path;
        } catch {
            return path.join(app.getPath('userData'), 'logs', 'main.log');
        }
    },
    getLyricsStats: () => getLyricsEngine().getCache().getStats(),
    getMotionCoverLimitMb: () => getMotionCoverCacheLimitMb(),
    isPackaged: app.isPackaged,
    logger: log,
    setMotionCoverLimitMb: async (limitMb: number) => {
        const applied = await setMotionCoverCacheLimitMb(limitMb);
        store.set(MOTION_COVER_LIMIT_STORE_KEY, applied);
        return applied;
    },
    tmpDir: os.tmpdir(),
    userDataPath: app.getPath('userData'),
});

const VALID_CLEAR_TARGETS = new Set<ClearCacheTarget>([
    'artwork_http_cache',
    'logs',
    'lyrics_v2',
    'lyrics_wal_checkpoint',
    'motion_covers',
    'temp_files',
]);

ipcMain.handle('system-monitor:get-storage', async (_event, opts?: { forceRefresh?: boolean }) => {
    return systemMonitorService.scanStorage(Boolean(opts?.forceRefresh));
});

ipcMain.handle('system-monitor:get-metrics', () => {
    return systemMonitorService.collectPerformanceSnapshot();
});

ipcMain.handle('system-monitor:get-history', async () => {
    return systemMonitorService.getHistory();
});

ipcMain.handle('system-monitor:list-dir', async (_event, dirPath: string) => {
    if (typeof dirPath !== 'string' || !dirPath.trim()) {
        throw new Error('Invalid directory path');
    }
    return systemMonitorService.listDirectory(dirPath);
});

ipcMain.handle('system-monitor:open-path', async (_event, targetPath: string) => {
    if (
        typeof targetPath !== 'string' ||
        !isPathWithinRoots(targetPath, systemMonitorService.getAllowedRoots())
    ) {
        return { error: 'Path outside allowed application directories', ok: false };
    }

    const resolved = path.resolve(targetPath);
    try {
        const st = await fs.lstat(resolved);
        if (st.isFile()) {
            shell.showItemInFolder(resolved);
            return { ok: true };
        }
        const errMsg = await shell.openPath(resolved);
        return errMsg ? { error: errMsg, ok: false } : { ok: true };
    } catch {
        // Fallback to parent directory if target file/subfolder does not exist yet
        const parent = path.dirname(resolved);
        if (isPathWithinRoots(parent, systemMonitorService.getAllowedRoots())) {
            const errMsg = await shell.openPath(parent);
            return errMsg ? { error: errMsg, ok: false } : { ok: true };
        }
        return { error: 'Path does not exist', ok: false };
    }
});

ipcMain.handle('system-monitor:get-limits', () => {
    return systemMonitorService.getCacheLimits();
});

ipcMain.handle('system-monitor:set-limits', async (_event, limits: Partial<CacheLimitsConfig>) => {
    return systemMonitorService.setCacheLimits(limits ?? {});
});

ipcMain.handle('system-monitor:clear-cache', async (_event, target: ClearCacheTarget) => {
    if (!VALID_CLEAR_TARGETS.has(target)) {
        throw new Error(`Unsupported cache clear target: ${String(target)}`);
    }
    return systemMonitorService.clearCache(target);
});
