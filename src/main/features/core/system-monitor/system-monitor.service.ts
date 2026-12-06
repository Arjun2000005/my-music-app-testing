import type {
    CacheLimitsConfig,
    ClearCacheResult,
    ClearCacheTarget,
    MonitorHistoryPoint,
    PerformanceSnapshot,
    ProcessMetricSample,
    StorageCategory,
    StorageExplorerEntry,
    StorageScanResult,
} from '/@/shared/types/system-monitor';
import type { ProcessMetric } from 'electron';
import type { Dirent } from 'node:fs';

import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MAX_SCAN_DEPTH = 10;
const MAX_TOP_ENTRIES = 25;
const LIVE_HISTORY_LIMIT = 180;
const DISK_HISTORY_LIMIT = 120;
const DISK_HISTORY_FLUSH_MS = 30_000;
const MONITOR_HISTORY_FILENAME = 'monitor-history.json';

const CHROMIUM_CACHE_DIRS = new Set([
    'Cache',
    'Code Cache',
    'DawnGraphiteCache',
    'DawnWebGPUCache',
    'GPUCache',
    'Shared Dictionary',
    'VideoDecodeStats',
]);

const LYRICS_SQLITE_FILES = new Set([
    'lyrics-v2.sqlite',
    'lyrics-v2.sqlite-journal',
    'lyrics-v2.sqlite-shm',
    'lyrics-v2.sqlite-wal',
]);

const SETTINGS_AND_AUTH_ENTRIES = new Set([
    'config.json',
    'Cookies',
    'Cookies-journal',
    'Local State',
    'Network Persistent State',
    'Preferences',
]);

const THEMES_AND_CSS_ENTRIES = new Set(['custom.css', 'Themes']);

const APP_TEMP_PREFIXES = ['dlna-speed-', 'feishin-diagnostics-', 'feishin-lyrics-v2.sqlite'];

export interface SystemMonitorDeps {
    appInstallPath: string;
    checkpointLyricsWal: () => void;
    clearArtworkHttpCache: () => Promise<void>;
    clearLyricsCacheKeepingPrefs: () => void;
    clearMotionCovers: () => Promise<{ freedBytes: number }>;
    getAppMetrics: () => ProcessMetric[];
    getArtistPortraitCacheSize: () => number;
    getLogFilePath: () => string;
    getLyricsStats: () => {
        candidatesCount: number;
        l1Count: number;
        l1MaxEntries: number;
        prefsCount: number;
        tracksCount: number;
    };
    getMotionCoverLimitMb: () => number;
    isPackaged: boolean;
    logger?: {
        debug: (msg: string, meta?: unknown) => void;
        info: (msg: string, meta?: unknown) => void;
        warn: (msg: string, meta?: unknown) => void;
    };
    setMotionCoverLimitMb: (mb: number) => Promise<number>;
    tmpDir?: string;
    userDataPath: string;
}

interface StatTotals {
    bytes: number;
    errors: string[];
    fileCount: number;
}

export class SystemMonitorService {
    private deps: SystemMonitorDeps;
    private historyLoaded = false;
    private inFlightScan: null | Promise<StorageScanResult> = null;
    private lastDiskFlushAt = 0;
    private lastStorageScan: null | StorageScanResult = null;
    private liveHistory: MonitorHistoryPoint[] = [];

    constructor(deps: SystemMonitorDeps) {
        this.deps = deps;
    }

    public async clearCache(target: ClearCacheTarget): Promise<ClearCacheResult> {
        const beforeScan = await this.scanStorage(true);
        const beforeBytes =
            target === 'motion_covers'
                ? this.categoryBytes(beforeScan, 'motion_covers')
                : target === 'artwork_http_cache'
                  ? this.categoryBytes(beforeScan, 'artwork_http_cache')
                  : target === 'lyrics_v2' || target === 'lyrics_wal_checkpoint'
                    ? this.categoryBytes(beforeScan, 'lyrics_v2_sqlite')
                    : target === 'temp_files'
                      ? this.categoryBytes(beforeScan, 'temp_files')
                      : this.categoryBytes(beforeScan, 'logs');

        let message = '';

        switch (target) {
            case 'artwork_http_cache': {
                await this.deps.clearArtworkHttpCache();
                message = 'Cleared Chromium artwork/HTTP cache and in-memory portrait cache.';
                break;
            }
            case 'logs': {
                await this.clearLogFiles();
                message = 'Truncated active application log file and cleared old logs.';
                break;
            }
            case 'lyrics_v2': {
                this.deps.clearLyricsCacheKeepingPrefs();
                message =
                    'Cleared cached Lyrics V2 entries while preserving pinned providers and lyric offsets.';
                break;
            }
            case 'lyrics_wal_checkpoint': {
                this.deps.checkpointLyricsWal();
                message = 'Checkpointed SQLite WAL back into lyrics-v2.sqlite.';
                break;
            }
            case 'motion_covers': {
                await this.deps.clearMotionCovers();
                message = 'Cleared Motion Covers MP4 clips and lookup index.';
                break;
            }
            case 'temp_files': {
                await this.clearAppTempFiles();
                message = 'Cleared Echo Music temporary files from OS temp directory.';
                break;
            }
        }

        const afterScan = await this.scanStorage(true);
        const afterBytes =
            target === 'motion_covers'
                ? this.categoryBytes(afterScan, 'motion_covers')
                : target === 'artwork_http_cache'
                  ? this.categoryBytes(afterScan, 'artwork_http_cache')
                  : target === 'lyrics_v2' || target === 'lyrics_wal_checkpoint'
                    ? this.categoryBytes(afterScan, 'lyrics_v2_sqlite')
                    : target === 'temp_files'
                      ? this.categoryBytes(afterScan, 'temp_files')
                      : this.categoryBytes(afterScan, 'logs');

        this.deps.logger?.info('System monitor cache action completed', {
            afterBytes,
            beforeBytes,
            target,
        });

        return {
            freedBytes: Math.max(0, beforeBytes - afterBytes),
            message,
            ok: true,
            target,
        };
    }

    public collectPerformanceSnapshot(): PerformanceSnapshot {
        const metrics = this.deps.getAppMetrics();
        const processes: ProcessMetricSample[] = metrics.map((m) => ({
            cpuPercent: Number((m.cpu?.percentCPUUsage ?? 0).toFixed(2)),
            idleWakeupsPerSecond: m.cpu?.idleWakeupsPerSecond ?? 0,
            memoryBytes: Math.round((m.memory?.workingSetSize ?? 0) * 1024),
            name: m.name || undefined,
            pid: m.pid,
            privateBytes:
                typeof m.memory?.privateBytes === 'number'
                    ? Math.round(m.memory.privateBytes * 1024)
                    : undefined,
            role: mapProcessRole(m.type),
            type: m.type,
        }));

        let mainMemoryBytes = 0;
        let rendererMemoryBytes = 0;
        let gpuMemoryBytes = 0;
        let utilityMemoryBytes = 0;
        let mainCpuPercent = 0;
        let rendererCpuPercent = 0;
        let gpuCpuPercent = 0;
        let utilityCpuPercent = 0;

        for (const p of processes) {
            if (p.role === 'main') {
                mainMemoryBytes += p.memoryBytes;
                mainCpuPercent += p.cpuPercent;
            } else if (p.role === 'renderer') {
                rendererMemoryBytes += p.memoryBytes;
                rendererCpuPercent += p.cpuPercent;
            } else if (p.role === 'gpu') {
                gpuMemoryBytes += p.memoryBytes;
                gpuCpuPercent += p.cpuPercent;
            } else {
                utilityMemoryBytes += p.memoryBytes;
                utilityCpuPercent += p.cpuPercent;
            }
        }

        const totalMemoryBytes =
            mainMemoryBytes + rendererMemoryBytes + gpuMemoryBytes + utilityMemoryBytes;
        const totalCpuPercent = Number(
            (mainCpuPercent + rendererCpuPercent + gpuCpuPercent + utilityCpuPercent).toFixed(2),
        );

        const recentCpus = this.liveHistory.slice(-10).map((pt) => pt.totalCpuPercent);
        const baseline =
            recentCpus.length > 0 ? recentCpus.reduce((a, b) => a + b, 0) / recentCpus.length : 0;
        const spikeDetected =
            totalCpuPercent >= 35 && recentCpus.length >= 3 && totalCpuPercent - baseline >= 20;
        const tailFive = [
            ...this.liveHistory.slice(-4).map((p) => p.totalCpuPercent),
            totalCpuPercent,
        ];
        const highCpuSustained = tailFive.length >= 5 && tailFive.every((v) => v >= 25);

        const now = Date.now();
        const point: MonitorHistoryPoint = {
            gpuCpuPercent: Number(gpuCpuPercent.toFixed(2)),
            gpuMemoryBytes,
            installedAppBytes: this.lastStorageScan?.installedAppBytes ?? 0,
            mainCpuPercent: Number(mainCpuPercent.toFixed(2)),
            mainMemoryBytes,
            regenerableCacheBytes: this.lastStorageScan?.regenerableCacheBytes ?? 0,
            rendererCpuPercent: Number(rendererCpuPercent.toFixed(2)),
            rendererMemoryBytes,
            timestamp: now,
            totalCpuPercent,
            totalMemoryBytes,
            userDataBytes: this.lastStorageScan?.userDataBytes ?? 0,
        };

        this.pushHistoryPoint(point);

        return {
            gpuCpuPercent: Number(gpuCpuPercent.toFixed(2)),
            gpuMemoryBytes,
            highCpuSustained,
            mainCpuPercent: Number(mainCpuPercent.toFixed(2)),
            mainMemoryBytes,
            processes: [...processes].sort((a, b) => b.memoryBytes - a.memoryBytes),
            rendererCpuPercent: Number(rendererCpuPercent.toFixed(2)),
            rendererMemoryBytes,
            spikeDetected,
            timestamp: now,
            totalCpuPercent,
            totalMemoryBytes,
            utilityMemoryBytes,
        };
    }

    public getAllowedRoots(): string[] {
        const tmp = this.deps.tmpDir ?? os.tmpdir();
        return [
            this.deps.userDataPath,
            this.deps.appInstallPath,
            path.dirname(this.deps.appInstallPath),
            tmp,
        ].filter(Boolean);
    }

    public getCacheLimits(): CacheLimitsConfig {
        return {
            lyricsL1MaxEntries: this.deps.getLyricsStats().l1MaxEntries,
            lyricsWalTruncateOnClear: true,
            motionCoverCacheMaxMb: this.deps.getMotionCoverLimitMb(),
            motionCoverIndexMaxEntries: 2000,
        };
    }

    public async getHistory(): Promise<MonitorHistoryPoint[]> {
        await this.ensureHistoryLoaded();
        return [...this.liveHistory];
    }

    public async listDirectory(dirPath: string): Promise<StorageExplorerEntry[]> {
        const roots = [
            this.deps.userDataPath,
            this.deps.appInstallPath,
            this.deps.tmpDir ?? os.tmpdir(),
        ];
        if (!isPathWithinRoots(dirPath, roots)) {
            throw new Error('Access denied: path outside allowed application directories');
        }

        const entries = await fs.readdir(dirPath, { withFileTypes: true }).catch(() => []);
        const resolvedTmp = path.resolve(this.deps.tmpDir ?? os.tmpdir());
        const isTmpRoot = path.resolve(dirPath) === resolvedTmp;

        const out: StorageExplorerEntry[] = [];
        for (const entry of entries) {
            if (isTmpRoot && !isAppTempFilename(entry.name)) continue;
            if (entry.isSymbolicLink()) continue;
            const fullPath = path.join(dirPath, entry.name);
            const totals = await statPathRecursive(fullPath);
            out.push({
                bytes: totals.bytes,
                fileCount: totals.fileCount,
                isDirectory: entry.isDirectory(),
                name: entry.name,
                path: fullPath,
            });
        }

        return out.sort((a, b) => b.bytes - a.bytes);
    }

    public async scanStorage(forceRefresh = false): Promise<StorageScanResult> {
        await this.ensureHistoryLoaded();
        if (
            !forceRefresh &&
            this.lastStorageScan &&
            Date.now() - this.lastStorageScan.scannedAt < 10_000
        ) {
            return this.lastStorageScan;
        }
        if (this.inFlightScan) {
            return this.inFlightScan;
        }

        this.inFlightScan = this.performStorageScan().finally(() => {
            this.inFlightScan = null;
        });
        return this.inFlightScan;
    }

    public async setCacheLimits(partial: Partial<CacheLimitsConfig>): Promise<CacheLimitsConfig> {
        if (
            typeof partial.motionCoverCacheMaxMb === 'number' &&
            Number.isFinite(partial.motionCoverCacheMaxMb)
        ) {
            await this.deps.setMotionCoverLimitMb(partial.motionCoverCacheMaxMb);
        }
        // Refresh cached storage summary so limits reflect immediately
        if (this.lastStorageScan) {
            await this.scanStorage(true);
        }
        return this.getCacheLimits();
    }

    private categoryBytes(scan: StorageScanResult, id: StorageCategory['id']): number {
        return scan.categories.find((c) => c.id === id)?.bytes ?? 0;
    }

    private async clearAppTempFiles(): Promise<void> {
        const tmpDir = this.deps.tmpDir ?? os.tmpdir();
        const entries = await fs.readdir(tmpDir, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            if (!APP_TEMP_PREFIXES.some((prefix) => entry.name.startsWith(prefix))) continue;
            if (!isAppTempFilename(entry.name)) continue;
            await fs.unlink(path.join(tmpDir, entry.name)).catch(() => {});
        }
    }

    private async clearLogFiles(): Promise<void> {
        const activeLogPath = this.deps.getLogFilePath();
        const logsDir = activeLogPath
            ? path.dirname(activeLogPath)
            : path.join(this.deps.userDataPath, 'logs');
        const entries = await fs.readdir(logsDir, { withFileTypes: true }).catch(() => []);
        for (const entry of entries) {
            if (!entry.isFile()) continue;
            const fullPath = path.join(logsDir, entry.name);
            if (activeLogPath && path.resolve(fullPath) === path.resolve(activeLogPath)) {
                await fs.truncate(fullPath, 0).catch(() => {});
            } else if (entry.name.endsWith('.log') || entry.name.includes('.old.')) {
                await fs.unlink(fullPath).catch(() => {});
            }
        }
    }

    private async ensureHistoryLoaded(): Promise<void> {
        if (this.historyLoaded) return;
        this.historyLoaded = true;
        const historyPath = path.join(this.deps.userDataPath, MONITOR_HISTORY_FILENAME);
        try {
            const raw = await fs.readFile(historyPath, 'utf8');
            const parsed = JSON.parse(raw) as unknown;
            if (Array.isArray(parsed)) {
                this.liveHistory = parsed
                    .filter((item): item is MonitorHistoryPoint =>
                        Boolean(item && typeof item.timestamp === 'number'),
                    )
                    .slice(-LIVE_HISTORY_LIMIT);
            }
        } catch {
            // Missing or unreadable history starts clean
        }
    }

    private async flushHistoryToDisk(): Promise<void> {
        const now = Date.now();
        if (now - this.lastDiskFlushAt < DISK_HISTORY_FLUSH_MS) return;
        this.lastDiskFlushAt = now;

        const historyPath = path.join(this.deps.userDataPath, MONITOR_HISTORY_FILENAME);
        const compacted = this.liveHistory.slice(-DISK_HISTORY_LIMIT);
        try {
            await fs.mkdir(this.deps.userDataPath, { recursive: true });
            await fs.writeFile(historyPath, JSON.stringify(compacted), 'utf8');
        } catch (err) {
            this.deps.logger?.warn('Failed to persist system monitor history', err);
        }
    }

    private async performStorageScan(): Promise<StorageScanResult> {
        const startedAt = Date.now();
        const errors: string[] = [];
        const userDataPath = this.deps.userDataPath;
        const appInstallPath = this.deps.appInstallPath;
        const tmpDir = this.deps.tmpDir ?? os.tmpdir();

        const categoryAgg = new Map<StorageCategory['id'], { bytes: number; fileCount: number }>([
            ['artwork_http_cache', { bytes: 0, fileCount: 0 }],
            ['electron_app', { bytes: 0, fileCount: 0 }],
            ['indexed_db', { bytes: 0, fileCount: 0 }],
            ['local_storage', { bytes: 0, fileCount: 0 }],
            ['logs', { bytes: 0, fileCount: 0 }],
            ['lyrics_v2_sqlite', { bytes: 0, fileCount: 0 }],
            ['motion_covers', { bytes: 0, fileCount: 0 }],
            ['other_userdata', { bytes: 0, fileCount: 0 }],
            ['settings_config', { bytes: 0, fileCount: 0 }],
            ['temp_files', { bytes: 0, fileCount: 0 }],
            ['themes_and_css', { bytes: 0, fileCount: 0 }],
        ]);

        let sqliteBytes = 0;
        let walBytes = 0;
        let shmBytes = 0;
        const topEntries: StorageExplorerEntry[] = [];

        // 1. Walk Electron userData cleanly once so every child enters exactly one bucket
        let userDataEntries: Dirent[] = [];
        try {
            userDataEntries = await fs.readdir(userDataPath, { withFileTypes: true });
        } catch (err) {
            const code = (err as NodeJS.ErrnoException)?.code;
            if (code !== 'ENOENT') {
                errors.push(`${userDataPath}: ${code || String(err)}`);
            }
        }

        const userDataTotals = await Promise.all(
            userDataEntries.map(async (entry) => {
                const fullPath = path.join(userDataPath, entry.name);
                const totals = await statPathRecursive(fullPath);
                return { entry, fullPath, totals };
            }),
        );

        let userDataTotalAllBytes = 0;
        let userDataTotalFiles = 0;

        for (const { entry, fullPath, totals } of userDataTotals) {
            if (totals.errors.length) errors.push(...totals.errors);
            const catId = classifyUserDataEntry(entry.name);
            const agg = categoryAgg.get(catId)!;
            agg.bytes += totals.bytes;
            agg.fileCount += totals.fileCount;
            userDataTotalAllBytes += totals.bytes;
            userDataTotalFiles += totals.fileCount;

            if (entry.name === 'lyrics-v2.sqlite') sqliteBytes = totals.bytes;
            if (entry.name === 'lyrics-v2.sqlite-wal') walBytes = totals.bytes;
            if (entry.name === 'lyrics-v2.sqlite-shm') shmBytes = totals.bytes;

            topEntries.push({
                bytes: totals.bytes,
                categoryId: catId,
                fileCount: totals.fileCount,
                isDirectory: entry.isDirectory(),
                name: entry.name,
                path: fullPath,
            });
        }

        // 2. Installed application size (never walks into userData if portable)
        const skipPaths = new Set([path.resolve(userDataPath)]);
        const appTotals = await statPathRecursive(appInstallPath, { skipResolvedPaths: skipPaths });
        if (appTotals.errors.length) errors.push(...appTotals.errors);
        categoryAgg.set('electron_app', {
            bytes: appTotals.bytes,
            fileCount: appTotals.fileCount,
        });

        // 3. Echo Music / Feishin temporary files inside OS tmpdir
        let tmpEntries: Dirent[] = [];
        try {
            tmpEntries = await fs.readdir(tmpDir, { withFileTypes: true });
        } catch (err) {
            const code = (err as NodeJS.ErrnoException)?.code;
            if (code !== 'ENOENT') {
                errors.push(`${tmpDir}: ${code || String(err)}`);
            }
        }
        const tempAgg = categoryAgg.get('temp_files')!;
        for (const entry of tmpEntries) {
            if (!entry.isFile() || !isAppTempFilename(entry.name)) continue;
            const fullPath = path.join(tmpDir, entry.name);
            try {
                const st = await fs.lstat(fullPath);
                tempAgg.bytes += st.size;
                tempAgg.fileCount += 1;
                topEntries.push({
                    bytes: st.size,
                    categoryId: 'temp_files',
                    fileCount: 1,
                    isDirectory: false,
                    name: entry.name,
                    path: fullPath,
                });
            } catch (err) {
                const code = (err as NodeJS.ErrnoException)?.code;
                if (code !== 'ENOENT') errors.push(`${fullPath}: ${code || String(err)}`);
            }
        }

        const lyricsStats = this.deps.getLyricsStats();
        const motionLimitBytes = this.deps.getMotionCoverLimitMb() * 1024 * 1024;
        const portraitMemEntries = this.deps.getArtistPortraitCacheSize();

        const categories: StorageCategory[] = [
            {
                bucket: 'installed_app',
                bytes: categoryAgg.get('electron_app')!.bytes,
                details: this.deps.isPackaged
                    ? 'Packaged application binary/bundle'
                    : 'Development build output (out/)',
                fileCount: categoryAgg.get('electron_app')!.fileCount,
                id: 'electron_app',
                label: 'Electron Application Files',
                limitBytes: null,
                path: appInstallPath,
                permanence: 'permanent',
                safeToClear: false,
            },
            {
                bucket: 'regenerable_cache',
                bytes: categoryAgg.get('motion_covers')!.bytes,
                details: 'Cached canvas MP4 clips & index JSON',
                fileCount: categoryAgg.get('motion_covers')!.fileCount,
                id: 'motion_covers',
                label: 'Motion Covers Cache',
                limitBytes: motionLimitBytes,
                path: path.join(userDataPath, 'motion-covers'),
                permanence: 'temporary',
                safeToClear: true,
            },
            {
                bucket: 'regenerable_cache',
                bytes: categoryAgg.get('lyrics_v2_sqlite')!.bytes,
                details: `${lyricsStats.tracksCount} tracks, ${lyricsStats.candidatesCount} candidates, ${lyricsStats.prefsCount} pinned prefs (DB + WAL + SHM)`,
                fileCount: categoryAgg.get('lyrics_v2_sqlite')!.fileCount,
                id: 'lyrics_v2_sqlite',
                label: 'Lyrics V2 SQLite Cache',
                limitBytes: null,
                path: path.join(userDataPath, 'lyrics-v2.sqlite'),
                permanence: 'temporary',
                safeToClear: true,
            },
            {
                bucket: 'regenerable_cache',
                bytes: categoryAgg.get('artwork_http_cache')!.bytes,
                details: `Chromium Cache/Code/GPU caches + ${portraitMemEntries} portrait metadata entries in RAM`,
                fileCount: categoryAgg.get('artwork_http_cache')!.fileCount,
                id: 'artwork_http_cache',
                label: 'Artwork & Chromium Cache',
                limitBytes: null,
                path: path.join(userDataPath, 'Cache'),
                permanence: 'temporary',
                safeToClear: true,
            },
            {
                bucket: 'user_data',
                bytes: categoryAgg.get('indexed_db')!.bytes,
                details: 'Play queue, playback timestamps, React Query cache, playlist backups',
                fileCount: categoryAgg.get('indexed_db')!.fileCount,
                id: 'indexed_db',
                label: 'IndexedDB',
                limitBytes: null,
                path: path.join(userDataPath, 'IndexedDB'),
                permanence: 'permanent',
                safeToClear: false,
            },
            {
                bucket: 'user_data',
                bytes: categoryAgg.get('local_storage')!.bytes,
                details: 'App settings, Echo playlists & favorites, auth state, Echo image map',
                fileCount: categoryAgg.get('local_storage')!.fileCount,
                id: 'local_storage',
                label: 'LocalStorage',
                limitBytes: null,
                path: path.join(userDataPath, 'Local Storage'),
                permanence: 'permanent',
                safeToClear: false,
            },
            {
                bucket: 'user_data',
                bytes: categoryAgg.get('settings_config')!.bytes,
                details:
                    'electron-store config.json, encrypted server credentials (safeStorage), cookies',
                fileCount: categoryAgg.get('settings_config')!.fileCount,
                id: 'settings_config',
                label: 'Settings & Credentials',
                limitBytes: null,
                path: path.join(userDataPath, 'config.json'),
                permanence: 'permanent',
                safeToClear: false,
            },
            {
                bucket: 'user_data',
                bytes: categoryAgg.get('themes_and_css')!.bytes,
                details: 'User custom themes JSON and custom.css stylesheet',
                fileCount: categoryAgg.get('themes_and_css')!.fileCount,
                id: 'themes_and_css',
                label: 'Custom Themes & CSS',
                limitBytes: null,
                path: path.join(userDataPath, 'Themes'),
                permanence: 'permanent',
                safeToClear: false,
            },
            {
                bucket: 'regenerable_cache',
                bytes: categoryAgg.get('logs')!.bytes,
                details: 'Rotating electron-log files (10 MB cap per log file)',
                fileCount: categoryAgg.get('logs')!.fileCount,
                id: 'logs',
                label: 'Application Logs',
                limitBytes: 10 * 1024 * 1024,
                path: path.join(userDataPath, 'logs'),
                permanence: 'temporary',
                safeToClear: true,
            },
            {
                bucket: 'regenerable_cache',
                bytes: categoryAgg.get('temp_files')!.bytes,
                details: 'DLNA transcode MP3s and temporary artifacts in OS temp directory',
                fileCount: categoryAgg.get('temp_files')!.fileCount,
                id: 'temp_files',
                label: 'Temporary Files',
                limitBytes: null,
                path: tmpDir,
                permanence: 'temporary',
                safeToClear: true,
            },
            {
                bucket: 'user_data',
                bytes: categoryAgg.get('other_userdata')!.bytes,
                details:
                    'Chromium Crashpad, Sentry, Session Storage, Dictionaries, DIPS & profile state',
                fileCount: categoryAgg.get('other_userdata')!.fileCount,
                id: 'other_userdata',
                label: 'Chromium Profile & Other Data',
                limitBytes: null,
                path: userDataPath,
                permanence: 'permanent',
                safeToClear: false,
            },
        ];

        const installedAppBytes = categories
            .filter((c) => c.bucket === 'installed_app')
            .reduce((sum, c) => sum + c.bytes, 0);
        const userDataBytes = categories
            .filter((c) => c.bucket === 'user_data')
            .reduce((sum, c) => sum + c.bytes, 0);
        const regenerableCacheBytes = categories
            .filter((c) => c.bucket === 'regenerable_cache')
            .reduce((sum, c) => sum + c.bytes, 0);
        const totalDiskBytes = installedAppBytes + userDataBytes + regenerableCacheBytes;

        const explorerRoots: StorageExplorerEntry[] = [
            {
                bytes: userDataTotalAllBytes,
                fileCount: userDataTotalFiles,
                isDirectory: true,
                name: 'User Data Root',
                path: userDataPath,
            },
            {
                bytes: appTotals.bytes,
                categoryId: 'electron_app',
                fileCount: appTotals.fileCount,
                isDirectory: !this.deps.isPackaged || !process.env.APPIMAGE,
                name: 'Installed Application',
                path: appInstallPath,
            },
            {
                bytes: categoryAgg.get('temp_files')!.bytes,
                categoryId: 'temp_files',
                fileCount: categoryAgg.get('temp_files')!.fileCount,
                isDirectory: true,
                name: 'OS Temp (App Artifacts)',
                path: tmpDir,
            },
        ];

        const result: StorageScanResult = {
            appInstallPath,
            artistPortraitMemEntries: portraitMemEntries,
            categories: categories.sort((a, b) => b.bytes - a.bytes),
            errors,
            explorerRoots,
            installedAppBytes,
            isPackaged: this.deps.isPackaged,
            lyricsStats: {
                ...lyricsStats,
                shmBytes,
                sqliteBytes,
                walBytes,
            },
            regenerableCacheBytes,
            scanDurationMs: Date.now() - startedAt,
            scannedAt: Date.now(),
            topEntries: topEntries.sort((a, b) => b.bytes - a.bytes).slice(0, MAX_TOP_ENTRIES),
            totalDiskBytes,
            userDataBytes,
            userDataPath,
        };

        this.lastStorageScan = result;

        // Record latest disk snapshot on existing or new history point without spamming writes
        if (this.liveHistory.length > 0) {
            const latest = this.liveHistory[this.liveHistory.length - 1];
            latest.installedAppBytes = installedAppBytes;
            latest.userDataBytes = userDataBytes;
            latest.regenerableCacheBytes = regenerableCacheBytes;
            void this.flushHistoryToDisk();
        }

        return result;
    }

    private pushHistoryPoint(point: MonitorHistoryPoint): void {
        this.liveHistory.push(point);
        if (this.liveHistory.length > LIVE_HISTORY_LIMIT) {
            this.liveHistory.splice(0, this.liveHistory.length - LIVE_HISTORY_LIMIT);
        }
        void this.flushHistoryToDisk();
    }
}

export function isAppTempFilename(filename: string): boolean {
    if (filename.startsWith('dlna-speed-') && filename.endsWith('.mp3')) return true;
    if (filename.startsWith('feishin-diagnostics-') && filename.endsWith('.zip')) return true;
    if (filename.startsWith('feishin-lyrics-v2.sqlite')) return true;
    return false;
}

export function isPathWithinRoots(targetPath: string, allowedRoots: string[]): boolean {
    const resolvedTarget = path.resolve(targetPath);
    for (const root of allowedRoots) {
        if (!root) continue;
        const resolvedRoot = path.resolve(root);
        const rel = path.relative(resolvedRoot, resolvedTarget);
        if (rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))) {
            return true;
        }
    }
    return false;
}

function classifyUserDataEntry(name: string): StorageCategory['id'] {
    if (LYRICS_SQLITE_FILES.has(name)) return 'lyrics_v2_sqlite';
    if (name === 'motion-covers') return 'motion_covers';
    if (name === 'IndexedDB') return 'indexed_db';
    if (name === 'Local Storage') return 'local_storage';
    if (name === 'logs') return 'logs';
    if (CHROMIUM_CACHE_DIRS.has(name)) return 'artwork_http_cache';
    if (THEMES_AND_CSS_ENTRIES.has(name)) return 'themes_and_css';
    if (SETTINGS_AND_AUTH_ENTRIES.has(name)) return 'settings_config';
    return 'other_userdata';
}

function mapProcessRole(type: string): ProcessMetricSample['role'] {
    if (type === 'Browser') return 'main';
    if (type === 'Tab') return 'renderer';
    if (type === 'GPU') return 'gpu';
    return 'utility';
}

async function statPathRecursive(
    targetPath: string,
    opts: { depth?: number; skipResolvedPaths?: Set<string> } = {},
): Promise<StatTotals> {
    const depth = opts.depth ?? 0;
    const errors: string[] = [];

    if (opts.skipResolvedPaths?.has(path.resolve(targetPath))) {
        return { bytes: 0, errors, fileCount: 0 };
    }

    let lstat;
    try {
        lstat = await fs.lstat(targetPath);
    } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        if (code !== 'ENOENT') {
            errors.push(`${targetPath}: ${code || String(err)}`);
        }
        return { bytes: 0, errors, fileCount: 0 };
    }

    // Never follow symlinks so directory scans cannot loop or escape roots
    if (lstat.isSymbolicLink()) {
        return { bytes: 0, errors, fileCount: 0 };
    }

    if (!lstat.isDirectory()) {
        return { bytes: lstat.size, errors, fileCount: 1 };
    }

    if (depth >= MAX_SCAN_DEPTH) {
        return { bytes: 0, errors, fileCount: 0 };
    }

    let entries;
    try {
        entries = await fs.readdir(targetPath, { withFileTypes: true });
    } catch (err) {
        const code = (err as NodeJS.ErrnoException)?.code;
        errors.push(`${targetPath}: ${code || String(err)}`);
        return { bytes: 0, errors, fileCount: 0 };
    }

    let totalBytes = 0;
    let totalFiles = 0;

    // Scan children in small parallel batches to stay responsive without flooding handles
    const BATCH_SIZE = 16;
    for (let i = 0; i < entries.length; i += BATCH_SIZE) {
        const batch = entries.slice(i, i + BATCH_SIZE);
        const results = await Promise.all(
            batch.map(async (entry) => {
                const full = path.join(targetPath, entry.name);
                if (entry.isSymbolicLink()) {
                    return { bytes: 0, errors: [] as string[], fileCount: 0 };
                }
                if (entry.isFile()) {
                    try {
                        const st = await fs.lstat(full);
                        return { bytes: st.size, errors: [] as string[], fileCount: 1 };
                    } catch (err) {
                        const code = (err as NodeJS.ErrnoException)?.code;
                        return {
                            bytes: 0,
                            errors: code === 'ENOENT' ? [] : [`${full}: ${code || String(err)}`],
                            fileCount: 0,
                        };
                    }
                }
                if (entry.isDirectory()) {
                    return statPathRecursive(full, {
                        depth: depth + 1,
                        skipResolvedPaths: opts.skipResolvedPaths,
                    });
                }
                return { bytes: 0, errors: [] as string[], fileCount: 0 };
            }),
        );

        for (const r of results) {
            totalBytes += r.bytes;
            totalFiles += r.fileCount;
            if (r.errors.length) errors.push(...r.errors);
        }
    }

    return { bytes: totalBytes, errors, fileCount: totalFiles };
}
