import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
    isPathWithinRoots,
    SystemMonitorService,
} from '../src/main/features/core/system-monitor/system-monitor.service';
import {
    buildAppPerformanceReport,
    buildOptimizationInsights,
    formatBytes,
    inspectRendererStorage,
    scoreToPerformanceTier,
} from '../src/renderer/features/system-monitor/utils/monitor-utils';

async function writeSizedFile(filePath: string, sizeBytes: number): Promise<void> {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, Buffer.alloc(sizeBytes, 1));
}

describe('System Storage & Performance Monitor', () => {
    const tempDirs: string[] = [];

    afterEach(async () => {
        await Promise.all(
            tempDirs.splice(0).map((dir) => fs.rm(dir, { force: true, recursive: true })),
        );
    });

    async function createFixture() {
        const root = await fs.mkdtemp(path.join(os.tmpdir(), 'echo-sysmon-'));
        tempDirs.push(root);

        const userDataPath = path.join(root, 'userData');
        const appInstallPath = path.join(root, 'app');
        const tmpDir = path.join(root, 'tmp');

        await fs.mkdir(userDataPath, { recursive: true });
        await fs.mkdir(appInstallPath, { recursive: true });
        await fs.mkdir(tmpDir, { recursive: true });

        // Installed app files
        await writeSizedFile(path.join(appInstallPath, 'resources', 'app.asar'), 4000);

        // Permanent user data
        await writeSizedFile(path.join(userDataPath, 'config.json'), 500);
        await writeSizedFile(path.join(userDataPath, 'Themes', 'dark.json'), 700);
        await writeSizedFile(path.join(userDataPath, 'custom.css'), 300);
        await writeSizedFile(path.join(userDataPath, 'IndexedDB', '000001.ldb'), 1500);
        await writeSizedFile(
            path.join(userDataPath, 'Local Storage', 'leveldb', '000003.log'),
            1200,
        );
        await writeSizedFile(path.join(userDataPath, 'Cookies'), 200);

        // Regenerable caches & SQLite WAL/SHM
        await writeSizedFile(path.join(userDataPath, 'lyrics-v2.sqlite'), 2000);
        await writeSizedFile(path.join(userDataPath, 'lyrics-v2.sqlite-wal'), 800);
        await writeSizedFile(path.join(userDataPath, 'lyrics-v2.sqlite-shm'), 100);
        await writeSizedFile(path.join(userDataPath, 'motion-covers', 'abc123.mp4'), 3000);
        await writeSizedFile(path.join(userDataPath, 'Cache', 'Cache_Data', 'f_0001'), 2500);
        await writeSizedFile(path.join(userDataPath, 'logs', 'main.log'), 600);
        await writeSizedFile(path.join(userDataPath, 'logs', 'main.old.log'), 400);

        // App temp files vs unrelated OS temp file (must NOT touch unrelated file)
        await writeSizedFile(path.join(tmpDir, 'dlna-speed-123.mp3'), 900);
        await writeSizedFile(path.join(tmpDir, 'unrelated-other-app.tmp'), 9999);

        let motionLimitMb = 250;
        let lyricsTracksCount = 12;
        const logPath = path.join(userDataPath, 'logs', 'main.log');

        const clearMotionCovers = vi.fn(async () => {
            const dir = path.join(userDataPath, 'motion-covers');
            await fs.rm(dir, { force: true, recursive: true });
            await fs.mkdir(dir, { recursive: true });
            return { freedBytes: 3000 };
        });

        const clearLyricsCacheKeepingPrefs = vi.fn(() => {
            lyricsTracksCount = 0;
        });

        const checkpointLyricsWal = vi.fn(() => {
            // Simulate checkpoint emptying WAL file
            void fs.truncate(path.join(userDataPath, 'lyrics-v2.sqlite-wal'), 0);
        });

        const clearArtworkHttpCache = vi.fn(async () => {
            await fs.rm(path.join(userDataPath, 'Cache'), { force: true, recursive: true });
            await fs.mkdir(path.join(userDataPath, 'Cache'), { recursive: true });
        });

        const service = new SystemMonitorService({
            appInstallPath,
            checkpointLyricsWal,
            clearArtworkHttpCache,
            clearLyricsCacheKeepingPrefs,
            clearMotionCovers,
            getAppMetrics: () => [
                {
                    cpu: { idleWakeupsPerSecond: 2, percentCPUUsage: 4.5 },
                    memory: { privateBytes: 60_000, workingSetSize: 100_000 },
                    name: 'Main',
                    pid: 1,
                    type: 'Browser',
                } as any,
                {
                    cpu: { idleWakeupsPerSecond: 12, percentCPUUsage: 18.2 },
                    memory: { privateBytes: 180_000, workingSetSize: 220_000 },
                    name: 'Renderer',
                    pid: 2,
                    type: 'Tab',
                } as any,
                {
                    cpu: { idleWakeupsPerSecond: 5, percentCPUUsage: 7.3 },
                    memory: { workingSetSize: 50_000 },
                    name: 'GPU',
                    pid: 3,
                    type: 'GPU',
                } as any,
            ],
            getArtistPortraitCacheSize: () => 14,
            getLogFilePath: () => logPath,
            getLyricsStats: () => ({
                candidatesCount: 40,
                l1Count: 5,
                l1MaxEntries: 250,
                prefsCount: 3,
                tracksCount: lyricsTracksCount,
            }),
            getMotionCoverLimitMb: () => motionLimitMb,
            isPackaged: true,
            setMotionCoverLimitMb: async (mb) => {
                motionLimitMb = Math.min(2048, Math.max(25, Math.round(mb)));
                return motionLimitMb;
            },
            tmpDir,
            userDataPath,
        });

        return {
            appInstallPath,
            checkpointLyricsWal,
            clearArtworkHttpCache,
            clearLyricsCacheKeepingPrefs,
            clearMotionCovers,
            root,
            service,
            tmpDir,
            userDataPath,
        };
    }

    it('partitions storage cleanly without double-counting browser data or unrelated tmp files', async () => {
        const { service } = await createFixture();
        const scan = await service.scanStorage(true);

        expect(scan.installedAppBytes).toBe(4000);
        // Permanent userData: config(500) + Themes(700) + css(300) + IndexedDB(1500) + LocalStorage(1200) + Cookies(200) = 4400
        expect(scan.userDataBytes).toBe(4400);
        // Regenerable: sqlite(2000+800+100=2900) + motion(3000) + Cache(2500) + logs(1000) + tmp(900) = 10300
        expect(scan.regenerableCacheBytes).toBe(10300);
        expect(scan.totalDiskBytes).toBe(4000 + 4400 + 10300);

        const sumCategories = scan.categories.reduce((acc, c) => acc + c.bytes, 0);
        expect(sumCategories).toBe(scan.totalDiskBytes);

        expect(scan.lyricsStats.sqliteBytes).toBe(2000);
        expect(scan.lyricsStats.walBytes).toBe(800);
        expect(scan.lyricsStats.shmBytes).toBe(100);
        expect(scan.artistPortraitMemEntries).toBe(14);
    });

    it('enforces directory containment and safely handles missing directories', async () => {
        const { service, userDataPath } = await createFixture();

        expect(isPathWithinRoots(path.join(userDataPath, 'logs'), [userDataPath])).toBe(true);
        expect(isPathWithinRoots(path.join(userDataPath, '..', '..', 'etc'), [userDataPath])).toBe(
            false,
        );

        await expect(service.listDirectory('/etc')).rejects.toThrow(/Access denied/);

        const entries = await service.listDirectory(userDataPath);
        expect(entries.some((e) => e.name === 'motion-covers')).toBe(true);

        // Missing userData should cleanly return 0 bytes without throwing
        const missingService = new SystemMonitorService({
            appInstallPath: path.join(userDataPath, 'missing-app'),
            checkpointLyricsWal: () => {},
            clearArtworkHttpCache: async () => {},
            clearLyricsCacheKeepingPrefs: () => {},
            clearMotionCovers: async () => ({ freedBytes: 0 }),
            getAppMetrics: () => [],
            getArtistPortraitCacheSize: () => 0,
            getLogFilePath: () => '',
            getLyricsStats: () => ({
                candidatesCount: 0,
                l1Count: 0,
                l1MaxEntries: 250,
                prefsCount: 0,
                tracksCount: 0,
            }),
            getMotionCoverLimitMb: () => 250,
            isPackaged: false,
            setMotionCoverLimitMb: async (mb) => mb,
            tmpDir: path.join(userDataPath, 'missing-tmp'),
            userDataPath: path.join(userDataPath, 'missing-userdata'),
        });

        const emptyScan = await missingService.scanStorage(true);
        expect(emptyScan.totalDiskBytes).toBe(0);
    });

    it('clears regenerable caches safely while preserving playlists, config, themes, and unrelated tmp files', async () => {
        const {
            clearArtworkHttpCache,
            clearLyricsCacheKeepingPrefs,
            clearMotionCovers,
            service,
            tmpDir,
            userDataPath,
        } = await createFixture();

        const motionRes = await service.clearCache('motion_covers');
        expect(clearMotionCovers).toHaveBeenCalledTimes(1);
        expect(motionRes.freedBytes).toBe(3000);

        const artRes = await service.clearCache('artwork_http_cache');
        expect(clearArtworkHttpCache).toHaveBeenCalledTimes(1);
        expect(artRes.freedBytes).toBe(2500);

        await service.clearCache('lyrics_v2');
        expect(clearLyricsCacheKeepingPrefs).toHaveBeenCalledTimes(1);

        const tmpRes = await service.clearCache('temp_files');
        expect(tmpRes.freedBytes).toBe(900);
        // Unrelated OS temp file remains untouched
        const unrelatedStat = await fs.stat(path.join(tmpDir, 'unrelated-other-app.tmp'));
        expect(unrelatedStat.size).toBe(9999);

        const logRes = await service.clearCache('logs');
        expect(logRes.freedBytes).toBe(1000);
        const mainLogStat = await fs.stat(path.join(userDataPath, 'logs', 'main.log'));
        expect(mainLogStat.size).toBe(0);

        // Permanent user files remain intact
        expect((await fs.stat(path.join(userDataPath, 'config.json'))).size).toBe(500);
        expect((await fs.stat(path.join(userDataPath, 'Themes', 'dark.json'))).size).toBe(700);
        expect((await fs.stat(path.join(userDataPath, 'IndexedDB', '000001.ldb'))).size).toBe(1500);
        expect(
            (await fs.stat(path.join(userDataPath, 'Local Storage', 'leveldb', '000003.log'))).size,
        ).toBe(1200);

        // Configuring cache limits updates & clamps safely
        const updatedLimits = await service.setCacheLimits({ motionCoverCacheMaxMb: 120 });
        expect(updatedLimits.motionCoverCacheMaxMb).toBe(120);
        const clamped = await service.setCacheLimits({ motionCoverCacheMaxMb: 5 });
        expect(clamped.motionCoverCacheMaxMb).toBe(25);
    });

    it('collects Electron CPU/RAM metrics, detects spikes/sustained CPU, and retains bounded history', async () => {
        let cpuToggle = 2;
        const { userDataPath } = await createFixture();
        const metricService = new SystemMonitorService({
            appInstallPath: userDataPath,
            checkpointLyricsWal: () => {},
            clearArtworkHttpCache: async () => {},
            clearLyricsCacheKeepingPrefs: () => {},
            clearMotionCovers: async () => ({ freedBytes: 0 }),
            getAppMetrics: () => [
                {
                    cpu: { idleWakeupsPerSecond: 1, percentCPUUsage: cpuToggle },
                    memory: { workingSetSize: 100_000 },
                    pid: 10,
                    type: 'Browser',
                } as any,
                {
                    cpu: { idleWakeupsPerSecond: 2, percentCPUUsage: cpuToggle * 2 },
                    memory: { workingSetSize: 200_000 },
                    pid: 11,
                    type: 'Tab',
                } as any,
            ],
            getArtistPortraitCacheSize: () => 0,
            getLogFilePath: () => path.join(userDataPath, 'logs', 'main.log'),
            getLyricsStats: () => ({
                candidatesCount: 0,
                l1Count: 0,
                l1MaxEntries: 250,
                prefsCount: 0,
                tracksCount: 0,
            }),
            getMotionCoverLimitMb: () => 250,
            isPackaged: false,
            setMotionCoverLimitMb: async (mb) => mb,
            tmpDir: userDataPath,
            userDataPath,
        });

        // Establish low baseline then trigger spike
        metricService.collectPerformanceSnapshot();
        metricService.collectPerformanceSnapshot();
        metricService.collectPerformanceSnapshot();
        const baseline = metricService.collectPerformanceSnapshot();
        expect(baseline.totalMemoryBytes).toBe(300_000 * 1024);
        expect(baseline.mainMemoryBytes).toBe(100_000 * 1024);
        expect(baseline.rendererMemoryBytes).toBe(200_000 * 1024);
        expect(baseline.spikeDetected).toBe(false);

        cpuToggle = 15; // Total = 45% -> spike over baseline
        const spike = metricService.collectPerformanceSnapshot();
        expect(spike.totalCpuPercent).toBe(45);
        expect(spike.spikeDetected).toBe(true);

        // 5 consecutive >=25% samples triggers highCpuSustained
        for (let i = 0; i < 4; i++) {
            metricService.collectPerformanceSnapshot();
        }
        const sustained = metricService.collectPerformanceSnapshot();
        expect(sustained.highCpuSustained).toBe(true);
        expect((await metricService.getHistory()).length).toBeGreaterThanOrEqual(8);
    });

    it('inspects renderer IndexedDB/LocalStorage breakdown and builds optimization insights', async () => {
        const lsMap = new Map<string, string>([
            [
                'echo_image_cache_v2',
                JSON.stringify(
                    Object.fromEntries(Array.from({ length: 520 }, (_, i) => [String(i), 'url'])),
                ),
            ],
            ['echo_user_favorites', JSON.stringify([{ id: 's1' }, { id: 's2' }])],
            ['echo_user_playlists', JSON.stringify([{ id: 'pl_1' }])],
            ['store_settings_general', '{"theme":"dark"}'],
        ]);
        const mockStorage = {
            getItem: (k: string) => lsMap.get(k) ?? null,
            key: (idx: number) => Array.from(lsMap.keys())[idx] ?? null,
            get length() {
                return lsMap.size;
            },
        } as unknown as Storage;

        const rendererStats = await inspectRendererStorage({
            idbGet: async (k) =>
                k === 'feishin' ? { clientState: { queries: [1, 2, 3] } } : '{"default":["s1"]}',
            idbKeys: async () => ['feishin', 'player-store-queue'],
            localStorageRef: mockStorage,
            storageEstimate: async () => ({ quota: 1_000_000, usage: 50_000 }),
        });

        expect(rendererStats.echoPlaylistsCount).toBe(1);
        expect(rendererStats.echoFavoritesCount).toBe(2);
        expect(rendererStats.echoImageCacheEntries).toBe(520);
        expect(rendererStats.reactQueryCount).toBe(3);
        expect(rendererStats.originUsageBytes).toBe(50_000);

        const insights = buildOptimizationInsights({
            history: [],
            metrics: {
                gpuCpuPercent: 2,
                gpuMemoryBytes: 100 * 1024 * 1024,
                highCpuSustained: false,
                mainCpuPercent: 5,
                mainMemoryBytes: 120 * 1024 * 1024,
                processes: [],
                rendererCpuPercent: 35,
                rendererMemoryBytes: 750 * 1024 * 1024,
                spikeDetected: true,
                timestamp: Date.now(),
                totalCpuPercent: 42,
                totalMemoryBytes: 970 * 1024 * 1024,
                utilityMemoryBytes: 0,
            },
            rendererStorage: rendererStats,
            storage: {
                appInstallPath: '/app',
                artistPortraitMemEntries: 5,
                categories: [
                    {
                        bucket: 'regenerable_cache',
                        bytes: 220 * 1024 * 1024,
                        fileCount: 10,
                        id: 'motion_covers',
                        label: 'Motion Covers Cache',
                        limitBytes: 250 * 1024 * 1024,
                        path: '/u/motion-covers',
                        permanence: 'temporary',
                        safeToClear: true,
                    },
                ],
                errors: [],
                explorerRoots: [],
                installedAppBytes: 100 * 1024 * 1024,
                isPackaged: true,
                lyricsStats: {
                    candidatesCount: 10,
                    l1Count: 2,
                    l1MaxEntries: 250,
                    prefsCount: 1,
                    shmBytes: 32_768,
                    sqliteBytes: 1024 * 1024,
                    tracksCount: 5,
                    walBytes: 6 * 1024 * 1024,
                },
                regenerableCacheBytes: 220 * 1024 * 1024,
                scanDurationMs: 12,
                scannedAt: Date.now(),
                topEntries: [],
                totalDiskBytes: 350 * 1024 * 1024,
                userDataBytes: 30 * 1024 * 1024,
                userDataPath: '/u',
            },
        });

        expect(insights.some((i) => i.id === 'motion-covers-limit')).toBe(true);
        expect(insights.some((i) => i.id === 'lyrics-wal-large')).toBe(true);
        expect(insights.some((i) => i.id === 'echo-image-map-large')).toBe(true);
        expect(insights.some((i) => i.id === 'cpu-spike')).toBe(true);
        expect(insights.some((i) => i.id === 'renderer-ram-high')).toBe(true);

        expect(formatBytes(0)).toBe('0 B');
        expect(formatBytes(1024 * 1024)).toBe('1.00 MB');
    });

    it('rates app performance across Best, Better, Good, OK, Not Good, and Worst from every perspective', () => {
        expect(scoreToPerformanceTier(95).label).toBe('Best');
        expect(scoreToPerformanceTier(82).label).toBe('Better');
        expect(scoreToPerformanceTier(68).label).toBe('Good');
        expect(scoreToPerformanceTier(50).label).toBe('OK');
        expect(scoreToPerformanceTier(32).label).toBe('Not Good');
        expect(scoreToPerformanceTier(10).label).toBe('Worst');

        const healthyReport = buildAppPerformanceReport({
            history: [],
            lyricsMetrics: {
                averageFirstLyricsMs: 180,
                cacheHitRate: 0.92,
                cacheHitsL1: 10,
                cacheHitsL2: 12,
                cacheMisses: 2,
                firstLyricsP50Ms: 150,
                firstLyricsP95Ms: 400,
                requests: 24,
            },
            metrics: {
                gpuCpuPercent: 1,
                gpuMemoryBytes: 40 * 1024 * 1024,
                highCpuSustained: false,
                mainCpuPercent: 1,
                mainMemoryBytes: 80 * 1024 * 1024,
                processes: [
                    {
                        cpuPercent: 1,
                        idleWakeupsPerSecond: 1,
                        memoryBytes: 80 * 1024 * 1024,
                        pid: 1,
                        role: 'main',
                        type: 'Browser',
                    },
                ],
                rendererCpuPercent: 2,
                rendererMemoryBytes: 120 * 1024 * 1024,
                spikeDetected: false,
                timestamp: Date.now(),
                totalCpuPercent: 4,
                totalMemoryBytes: 240 * 1024 * 1024,
                utilityMemoryBytes: 0,
            },
            rendererStorage: {
                echoFavoritesCount: 5,
                echoImageCacheEntries: 40,
                echoPlaylistsCount: 2,
                idbEntries: [],
                localStorageEntries: [],
                originQuotaBytes: 1_000_000_000,
                originUsageBytes: 2_000_000,
                reactQueryCount: 5,
                totalIdbApproxBytes: 2 * 1024 * 1024,
                totalLocalStorageApproxBytes: 512 * 1024,
            },
            storage: {
                appInstallPath: '/app',
                artistPortraitMemEntries: 2,
                categories: [
                    {
                        bucket: 'regenerable_cache',
                        bytes: 20 * 1024 * 1024,
                        fileCount: 3,
                        id: 'motion_covers',
                        label: 'Motion Covers Cache',
                        limitBytes: 250 * 1024 * 1024,
                        path: '/u/motion-covers',
                        permanence: 'temporary',
                        safeToClear: true,
                    },
                ],
                errors: [],
                explorerRoots: [],
                installedAppBytes: 100 * 1024 * 1024,
                isPackaged: true,
                lyricsStats: {
                    candidatesCount: 15,
                    l1Count: 5,
                    l1MaxEntries: 250,
                    prefsCount: 1,
                    shmBytes: 32_768,
                    sqliteBytes: 1024 * 1024,
                    tracksCount: 8,
                    walBytes: 256 * 1024,
                },
                regenerableCacheBytes: 30 * 1024 * 1024,
                scanDurationMs: 25,
                scannedAt: Date.now(),
                topEntries: [],
                totalDiskBytes: 150 * 1024 * 1024,
                userDataBytes: 20 * 1024 * 1024,
                userDataPath: '/u',
            },
        });

        expect(healthyReport.overallLabel).toBe('Best');
        expect(healthyReport.perspectives).toHaveLength(6);
        expect(healthyReport.perspectives.every((p) => p.label === 'Best')).toBe(true);

        const stressedReport = buildAppPerformanceReport({
            history: [],
            lyricsMetrics: {
                averageFirstLyricsMs: 4200,
                cacheHitRate: 0.15,
                cacheHitsL1: 0,
                cacheHitsL2: 1,
                cacheMisses: 8,
                firstLyricsP50Ms: 4100,
                firstLyricsP95Ms: 7500,
                requests: 9,
            },
            metrics: {
                gpuCpuPercent: 18,
                gpuMemoryBytes: 500 * 1024 * 1024,
                highCpuSustained: true,
                mainCpuPercent: 20,
                mainMemoryBytes: 250 * 1024 * 1024,
                processes: [],
                rendererCpuPercent: 52,
                rendererMemoryBytes: 950 * 1024 * 1024,
                spikeDetected: true,
                timestamp: Date.now(),
                totalCpuPercent: 90,
                totalMemoryBytes: 1700 * 1024 * 1024,
                utilityMemoryBytes: 0,
            },
            rendererStorage: {
                echoFavoritesCount: 0,
                echoImageCacheEntries: 1500,
                echoPlaylistsCount: 0,
                idbEntries: [],
                localStorageEntries: [],
                originQuotaBytes: 1_000_000_000,
                originUsageBytes: 100_000_000,
                reactQueryCount: 25,
                totalIdbApproxBytes: 60 * 1024 * 1024,
                totalLocalStorageApproxBytes: 5 * 1024 * 1024,
            },
            storage: {
                appInstallPath: '/app',
                artistPortraitMemEntries: 50,
                categories: [
                    {
                        bucket: 'regenerable_cache',
                        bytes: 245 * 1024 * 1024,
                        fileCount: 40,
                        id: 'motion_covers',
                        label: 'Motion Covers Cache',
                        limitBytes: 250 * 1024 * 1024,
                        path: '/u/motion-covers',
                        permanence: 'temporary',
                        safeToClear: true,
                    },
                ],
                errors: [],
                explorerRoots: [],
                installedAppBytes: 100 * 1024 * 1024,
                isPackaged: true,
                lyricsStats: {
                    candidatesCount: 100,
                    l1Count: 50,
                    l1MaxEntries: 250,
                    prefsCount: 2,
                    shmBytes: 32_768,
                    sqliteBytes: 5 * 1024 * 1024,
                    tracksCount: 80,
                    walBytes: 20 * 1024 * 1024,
                },
                regenerableCacheBytes: 1300 * 1024 * 1024,
                scanDurationMs: 1400,
                scannedAt: Date.now(),
                topEntries: [],
                totalDiskBytes: 1500 * 1024 * 1024,
                userDataBytes: 100 * 1024 * 1024,
                userDataPath: '/u',
            },
        });

        expect(['Not Good', 'Worst']).toContain(stressedReport.overallLabel);
        expect(stressedReport.perspectives.find((p) => p.id === 'cpu')?.label).toBe('Worst');
        expect(stressedReport.perspectives.find((p) => p.id === 'memory')?.label).toBe('Worst');
    });
});
