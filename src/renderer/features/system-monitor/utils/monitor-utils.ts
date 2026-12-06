import type {
    AppPerformanceReport,
    LyricsMetricsSummary,
    MonitorHistoryPoint,
    OptimizationInsight,
    PerformancePerspectiveRating,
    PerformanceSnapshot,
    PerformanceTier,
    PerformanceTierLabel,
    RendererStorageKeyEntry,
    RendererStorageSnapshot,
    StorageScanResult,
} from '/@/shared/types/system-monitor';

import { get, keys } from 'idb-keyval';

const IDB_ESTIMATE_LIMIT_KEYS = 30;
const MAX_LOCAL_STORAGE_DETAILS = 25;

export const PERFORMANCE_SCALE: ReadonlyArray<{
    color: string;
    label: PerformanceTierLabel;
    minScore: number;
    tier: PerformanceTier;
}> = [
    { color: '#10b981', label: 'Best', minScore: 90, tier: 'best' },
    { color: '#06b6d4', label: 'Better', minScore: 75, tier: 'better' },
    { color: '#3b82f6', label: 'Good', minScore: 60, tier: 'good' },
    { color: '#f59e0b', label: 'OK', minScore: 45, tier: 'ok' },
    { color: '#f97316', label: 'Not Good', minScore: 25, tier: 'not_good' },
    { color: '#ef4444', label: 'Worst', minScore: 0, tier: 'worst' },
];

export function buildAppPerformanceReport(params: {
    history: MonitorHistoryPoint[];
    lyricsMetrics?: LyricsMetricsSummary | null;
    metrics: null | PerformanceSnapshot;
    rendererStorage: null | RendererStorageSnapshot;
    storage: null | StorageScanResult;
}): AppPerformanceReport {
    const { history, lyricsMetrics, metrics, rendererStorage, storage } = params;
    const perspectives: PerformancePerspectiveRating[] = [];

    // 1. CPU Efficiency & Stability
    let cpuScore = 92;
    let cpuDetail = 'Waiting for CPU sample...';
    let cpuMetricText = '--';
    if (metrics) {
        cpuScore = 100 - metrics.totalCpuPercent * 1.45;
        if (metrics.spikeDetected) cpuScore -= 14;
        if (metrics.highCpuSustained) cpuScore -= 22;
        cpuScore = clampScore(cpuScore);
        cpuMetricText = `${metrics.totalCpuPercent.toFixed(1)}% CPU (${metrics.processes.length} procs)`;
        if (metrics.highCpuSustained) {
            cpuDetail = `Sustained high CPU across Main (${metrics.mainCpuPercent.toFixed(1)}%), Renderer (${metrics.rendererCpuPercent.toFixed(1)}%), GPU (${metrics.gpuCpuPercent.toFixed(1)}%).`;
        } else if (metrics.spikeDetected) {
            cpuDetail = `Recent CPU spike detected (Renderer ${metrics.rendererCpuPercent.toFixed(1)}%, Main ${metrics.mainCpuPercent.toFixed(1)}%).`;
        } else {
            cpuDetail = `Main ${metrics.mainCpuPercent.toFixed(1)}% | Renderer ${metrics.rendererCpuPercent.toFixed(1)}% | GPU ${metrics.gpuCpuPercent.toFixed(1)}%`;
        }
    }
    perspectives.push({
        ...scoreToPerformanceTier(cpuScore),
        detail: cpuDetail,
        id: 'cpu',
        metricText: cpuMetricText,
        score: cpuScore,
        title: 'CPU Efficiency',
    });

    // 2. Memory & Leak Stability (RAM)
    let memScore = 92;
    let memDetail = 'Waiting for memory sample...';
    let memMetricText = '--';
    if (metrics) {
        const totalMb = metrics.totalMemoryBytes / (1024 * 1024);
        const rendererMb = metrics.rendererMemoryBytes / (1024 * 1024);
        memScore = 100 - Math.max(0, totalMb - 220) * 0.068;
        if (rendererMb > 650) memScore -= 12;

        let growthMb = 0;
        if (history.length >= 12) {
            const early = history.slice(0, 4).reduce((s, p) => s + p.totalMemoryBytes, 0) / 4;
            const recent = history.slice(-4).reduce((s, p) => s + p.totalMemoryBytes, 0) / 4;
            growthMb = (recent - early) / (1024 * 1024);
            if (growthMb > 120 && recent > early * 1.2) {
                memScore -= Math.min(24, (growthMb - 100) * 0.12);
            }
        }
        memScore = clampScore(memScore);
        memMetricText = `${formatBytes(metrics.totalMemoryBytes)} RAM`;
        memDetail =
            growthMb > 120
                ? `Renderer ${formatBytes(metrics.rendererMemoryBytes)}, Main ${formatBytes(metrics.mainMemoryBytes)}, upward growth +${Math.round(growthMb)} MB.`
                : `Main ${formatBytes(metrics.mainMemoryBytes)} | Renderer ${formatBytes(metrics.rendererMemoryBytes)} | GPU ${formatBytes(metrics.gpuMemoryBytes)}`;
    }
    perspectives.push({
        ...scoreToPerformanceTier(memScore),
        detail: memDetail,
        id: 'memory',
        metricText: memMetricText,
        score: memScore,
        title: 'Memory & RAM',
    });

    // 3. Disk & Cache Footprint
    let storageScore = 90;
    let storageDetail = 'Waiting for disk scan...';
    let storageMetricText = '--';
    if (storage) {
        const cacheMb = storage.regenerableCacheBytes / (1024 * 1024);
        storageScore = 100 - Math.max(0, cacheMb - 120) * 0.075;
        const motionCat = storage.categories.find((c) => c.id === 'motion_covers');
        if (motionCat?.limitBytes && motionCat.bytes >= motionCat.limitBytes * 0.9) {
            storageScore -= 8;
        }
        const logsCat = storage.categories.find((c) => c.id === 'logs');
        if (logsCat && logsCat.bytes > 10 * 1024 * 1024) {
            storageScore -= 8;
        }
        storageScore = clampScore(storageScore);
        storageMetricText = `${formatBytes(storage.regenerableCacheBytes)} caches`;
        storageDetail = `Installed ${formatBytes(storage.installedAppBytes)} | User data ${formatBytes(storage.userDataBytes)} | Reclaimable caches ${formatBytes(storage.regenerableCacheBytes)}`;
    }
    perspectives.push({
        ...scoreToPerformanceTier(storageScore),
        detail: storageDetail,
        id: 'storage',
        metricText: storageMetricText,
        score: storageScore,
        title: 'Storage & Caches',
    });

    // 4. Database & Browser Storage Health (SQLite WAL + IDB + LocalStorage)
    let dbScore = 94;
    const dbParts: string[] = [];
    if (storage) {
        const walMb = storage.lyricsStats.walBytes / (1024 * 1024);
        if (walMb > 2) {
            dbScore -= Math.min(35, (walMb - 2) * 3.5);
        }
        if (
            storage.lyricsStats.sqliteBytes > 0 &&
            storage.lyricsStats.walBytes > storage.lyricsStats.sqliteBytes
        ) {
            dbScore -= 10;
        }
        dbParts.push(`SQLite WAL: ${formatBytes(storage.lyricsStats.walBytes)}`);
    }
    if (rendererStorage) {
        const idbMb = rendererStorage.totalIdbApproxBytes / (1024 * 1024);
        if (idbMb > 15) {
            dbScore -= Math.min(28, (idbMb - 15) * 0.8);
        }
        if (rendererStorage.echoImageCacheEntries > 600) {
            dbScore -= Math.min(18, (rendererStorage.echoImageCacheEntries - 600) * 0.02);
        }
        dbParts.push(
            `IDB ~${formatBytes(rendererStorage.totalIdbApproxBytes)} | LS ~${formatBytes(rendererStorage.totalLocalStorageApproxBytes)}`,
        );
    }
    dbScore = clampScore(dbScore);
    perspectives.push({
        ...scoreToPerformanceTier(dbScore),
        detail: dbParts.join(' | ') || 'Database and browser storage metrics pending...',
        id: 'database',
        metricText: storage ? `WAL ${formatBytes(storage.lyricsStats.walBytes)}` : '--',
        score: dbScore,
        title: 'Database & State',
    });

    // 5. Lyrics Engine Latency & Cache Hit Efficiency
    let lyricsScore = 92;
    let lyricsMetricText = 'Ready';
    let lyricsDetail = 'SQLite and L1 cache ready';
    if (lyricsMetrics && lyricsMetrics.requests > 0) {
        const hitPct = Math.round(lyricsMetrics.cacheHitRate * 100);
        const p50 = lyricsMetrics.firstLyricsP50Ms;
        lyricsScore = 100 - Math.max(0, p50 - 350) * 0.015 - Math.max(0, 65 - hitPct) * 0.5;
        lyricsScore = clampScore(lyricsScore);
        lyricsMetricText = `${hitPct}% hit | ${p50} ms P50`;
        lyricsDetail = `${lyricsMetrics.requests} requests (L1: ${lyricsMetrics.cacheHitsL1}, L2: ${lyricsMetrics.cacheHitsL2}, Miss: ${lyricsMetrics.cacheMisses}), P95 ${lyricsMetrics.firstLyricsP95Ms} ms.`;
    } else if (storage) {
        lyricsMetricText = `${storage.lyricsStats.tracksCount} cached`;
        lyricsDetail = `${storage.lyricsStats.tracksCount} SQLite tracks, ${storage.lyricsStats.l1Count}/${storage.lyricsStats.l1MaxEntries} L1 LRU slots (${storage.lyricsStats.prefsCount} pinned prefs).`;
    }
    perspectives.push({
        ...scoreToPerformanceTier(lyricsScore),
        detail: lyricsDetail,
        id: 'lyrics',
        metricText: lyricsMetricText,
        score: lyricsScore,
        title: 'Lyrics Engine',
    });

    // 6. UI, Renderer & Disk IO Responsiveness
    let uiScore = 95;
    const uiParts: string[] = [];
    if (metrics) {
        const rendCpu = metrics.rendererCpuPercent;
        const rendMb = metrics.rendererMemoryBytes / (1024 * 1024);
        uiScore -= Math.max(0, rendCpu - 10) * 1.4;
        uiScore -= Math.max(0, rendMb - 300) * 0.05;
        uiParts.push(
            `Renderer: ${rendCpu.toFixed(1)}% CPU / ${formatBytes(metrics.rendererMemoryBytes)}`,
        );
    }
    if (storage) {
        if (storage.scanDurationMs > 300) {
            uiScore -= Math.min(20, (storage.scanDurationMs - 300) * 0.02);
        }
        uiParts.push(`Disk scan: ${storage.scanDurationMs} ms`);
    }
    uiScore = clampScore(uiScore);
    perspectives.push({
        ...scoreToPerformanceTier(uiScore),
        detail: uiParts.join(' | ') || 'Renderer telemetry pending...',
        id: 'renderer',
        metricText: storage ? `${storage.scanDurationMs} ms scan` : '--',
        score: uiScore,
        title: 'UI & Responsiveness',
    });

    const overallScore = clampScore(
        cpuScore * 0.24 +
            memScore * 0.24 +
            storageScore * 0.16 +
            dbScore * 0.14 +
            lyricsScore * 0.1 +
            uiScore * 0.12,
    );
    const overallTierInfo = scoreToPerformanceTier(overallScore);

    const weakest = [...perspectives].sort((a, b) => a.score - b.score)[0];
    const overallSummary =
        overallScore >= 90
            ? 'Application is running at peak efficiency across CPU, memory, caches, and storage.'
            : overallScore >= 75
              ? `Strong overall performance. Minor headroom available in ${weakest.title}.`
              : overallScore >= 60
                ? `Healthy overall, though ${weakest.title} (${weakest.label}) can be tuned.`
                : overallScore >= 45
                  ? `Moderate load detected. Focus optimization on ${weakest.title} (${weakest.metricText}).`
                  : `Heavy resource pressure in ${weakest.title} (${weakest.metricText}). Review Insights and Cache & Limits.`;

    return {
        overallColor: overallTierInfo.color,
        overallLabel: overallTierInfo.label,
        overallScore,
        overallSummary,
        overallTier: overallTierInfo.tier,
        perspectives,
    };
}

export function buildOptimizationInsights(params: {
    history: MonitorHistoryPoint[];
    metrics: null | PerformanceSnapshot;
    rendererStorage: null | RendererStorageSnapshot;
    storage: null | StorageScanResult;
}): OptimizationInsight[] {
    const { history, metrics, rendererStorage, storage } = params;
    const insights: OptimizationInsight[] = [];

    if (storage) {
        const motionCat = storage.categories.find((c) => c.id === 'motion_covers');
        if (motionCat && motionCat.limitBytes && motionCat.bytes >= motionCat.limitBytes * 0.8) {
            insights.push({
                categoryId: 'motion_covers',
                description: `Motion Covers cache is using ${formatBytes(motionCat.bytes)} of its ${formatBytes(motionCat.limitBytes)} limit. Consider lowering the limit or clearing old clips.`,
                id: 'motion-covers-limit',
                severity: motionCat.bytes >= motionCat.limitBytes ? 'warn' : 'info',
                title: 'Motion Covers cache nearing configured limit',
            });
        }

        if (
            storage.lyricsStats.walBytes >= 5 * 1024 * 1024 ||
            (storage.lyricsStats.sqliteBytes > 0 &&
                storage.lyricsStats.walBytes > storage.lyricsStats.sqliteBytes)
        ) {
            insights.push({
                categoryId: 'lyrics_v2_sqlite',
                description: `Lyrics V2 SQLite WAL file is ${formatBytes(storage.lyricsStats.walBytes)}. Running a WAL checkpoint folds uncommitted pages cleanly back into lyrics-v2.sqlite.`,
                id: 'lyrics-wal-large',
                severity: 'warn',
                title: 'Lyrics SQLite WAL file can be compacted',
            });
        }

        const artCat = storage.categories.find((c) => c.id === 'artwork_http_cache');
        if (artCat && artCat.bytes >= 200 * 1024 * 1024) {
            insights.push({
                categoryId: 'artwork_http_cache',
                description: `Chromium HTTP, code, and GPU artwork caches occupy ${formatBytes(artCat.bytes)}. Clearing safe caches can immediately reclaim disk space without affecting playlists or settings.`,
                id: 'chromium-cache-large',
                severity: 'warn',
                title: 'Large Chromium artwork & HTTP cache',
            });
        }

        const logsCat = storage.categories.find((c) => c.id === 'logs');
        if (logsCat && logsCat.bytes >= 10 * 1024 * 1024) {
            insights.push({
                categoryId: 'logs',
                description: `Application logs have grown to ${formatBytes(logsCat.bytes)}. Clear or truncate logs if you are done troubleshooting.`,
                id: 'logs-large',
                severity: 'info',
                title: 'Application log files exceed 10 MB',
            });
        }

        const tempCat = storage.categories.find((c) => c.id === 'temp_files');
        if (tempCat && tempCat.bytes >= 5 * 1024 * 1024) {
            insights.push({
                categoryId: 'temp_files',
                description: `Temporary transcode or diagnostic files occupy ${formatBytes(tempCat.bytes)} in the OS temp folder.`,
                id: 'temp-files-present',
                severity: 'info',
                title: 'Reclaimable temporary files detected',
            });
        }

        if (storage.regenerableCacheBytes >= 400 * 1024 * 1024) {
            insights.push({
                description: `Safe-to-clear caches account for ${formatBytes(storage.regenerableCacheBytes)} across disk caches.`,
                id: 'regenerable-total-high',
                severity: 'info',
                title: 'High regenerable cache footprint',
            });
        }
    }

    if (rendererStorage) {
        if (rendererStorage.echoImageCacheEntries >= 500) {
            insights.push({
                categoryId: 'local_storage',
                description: `Echo image URL cache holds ${rendererStorage.echoImageCacheEntries} entries in LocalStorage (~${formatBytes(rendererStorage.localStorageEntries.find((e) => e.key === 'echo_image_cache_v2')?.approxBytes ?? 0)}). Clearing artwork cache trims this cleanly.`,
                id: 'echo-image-map-large',
                severity: 'info',
                title: 'Echo artwork URL map has grown large',
            });
        }

        if (rendererStorage.totalIdbApproxBytes >= 25 * 1024 * 1024) {
            insights.push({
                categoryId: 'indexed_db',
                description: `IndexedDB holds ~${formatBytes(rendererStorage.totalIdbApproxBytes)} across queue & React Query caches. Clearing query cache can trim stale query payloads without touching playlists.`,
                id: 'idb-heavy',
                severity: 'info',
                title: 'IndexedDB state size is elevated',
            });
        }
    }

    if (metrics) {
        if (metrics.highCpuSustained) {
            insights.push({
                description: `Overall application CPU has remained above 25% across recent samples (currently ${metrics.totalCpuPercent.toFixed(1)}%). Heavy visualizers, animations, or background fetches may be active.`,
                id: 'cpu-sustained-high',
                severity: 'critical',
                title: 'Sustained high CPU consumption',
            });
        } else if (metrics.spikeDetected) {
            insights.push({
                description: `CPU jumped sharply to ${metrics.totalCpuPercent.toFixed(1)}% (Main: ${metrics.mainCpuPercent.toFixed(1)}%, Renderer: ${metrics.rendererCpuPercent.toFixed(1)}%, GPU: ${metrics.gpuCpuPercent.toFixed(1)}%).`,
                id: 'cpu-spike',
                severity: 'warn',
                title: 'Recent CPU usage spike detected',
            });
        }

        if (metrics.rendererMemoryBytes >= 700 * 1024 * 1024) {
            insights.push({
                description: `Renderer process working set is ${formatBytes(metrics.rendererMemoryBytes)}. Long-lived React Query entries or large queues can increase renderer RAM.`,
                id: 'renderer-ram-high',
                severity: 'warn',
                title: 'Elevated renderer memory usage',
            });
        }

        if (metrics.gpuMemoryBytes >= 450 * 1024 * 1024) {
            insights.push({
                description: `GPU process memory is ${formatBytes(metrics.gpuMemoryBytes)}. Motion Covers, video playback, or canvas visualizers may be holding GPU textures.`,
                id: 'gpu-ram-high',
                severity: 'info',
                title: 'Elevated GPU process memory',
            });
        }
    }

    if (history.length >= 12) {
        const early = history.slice(0, 4).reduce((s, p) => s + p.totalMemoryBytes, 0) / 4;
        const recent = history.slice(-4).reduce((s, p) => s + p.totalMemoryBytes, 0) / 4;
        if (early > 0 && recent - early > 150 * 1024 * 1024 && recent > early * 1.25) {
            insights.push({
                description: `Average total RAM grew from ${formatBytes(early)} to ${formatBytes(recent)} over the recorded history window. Watch the Performance History tab to check for steady retention.`,
                id: 'memory-growth-trend',
                severity: 'warn',
                title: 'Upward memory growth trend observed',
            });
        }
    }

    if (insights.length === 0) {
        insights.push({
            description:
                'Memory, CPU, and cache sizes are within healthy limits. No immediate cleanup or optimization needed.',
            id: 'healthy-baseline',
            severity: 'info',
            title: 'System health looks healthy',
        });
    }

    return insights;
}

export function formatBytes(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const exp = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    const value = bytes / 1024 ** exp;
    return `${value >= 100 || exp === 0 ? Math.round(value) : value.toFixed(exp >= 2 ? 2 : 1)} ${units[exp]}`;
}

export async function inspectRendererStorage(opts?: {
    idbGet?: (key: IDBValidKey) => Promise<unknown>;
    idbKeys?: () => Promise<IDBValidKey[]>;
    localStorageRef?: Storage;
    storageEstimate?: () => Promise<StorageEstimate>;
}): Promise<RendererStorageSnapshot> {
    const ls =
        opts?.localStorageRef ??
        (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
            ? window.localStorage
            : undefined);

    const localStorageEntries: RendererStorageKeyEntry[] = [];
    let totalLocalStorageApproxBytes = 0;
    let echoPlaylistsCount = 0;
    let echoFavoritesCount = 0;
    let echoImageCacheEntries = 0;

    if (ls) {
        for (let i = 0; i < ls.length; i++) {
            const k = ls.key(i);
            if (!k) continue;
            const raw = ls.getItem(k) ?? '';
            const approxBytes = (k.length + raw.length) * 2;
            totalLocalStorageApproxBytes += approxBytes;

            let summary: string | undefined;
            try {
                if (k === 'echo_user_playlists') {
                    const arr = JSON.parse(raw);
                    if (Array.isArray(arr)) {
                        echoPlaylistsCount = arr.length;
                        summary = `${arr.length} playlists`;
                    }
                } else if (k === 'echo_user_favorites') {
                    const arr = JSON.parse(raw);
                    if (Array.isArray(arr)) {
                        echoFavoritesCount = arr.length;
                        summary = `${arr.length} favorites`;
                    }
                } else if (k === 'echo_image_cache_v2') {
                    const obj = JSON.parse(raw);
                    if (obj && typeof obj === 'object') {
                        echoImageCacheEntries = Object.keys(obj).length;
                        summary = `${echoImageCacheEntries} URLs`;
                    }
                }
            } catch {
                // Skip JSON parse diagnostics cleanly
            }

            localStorageEntries.push({
                approxBytes,
                category: classifyLocalStorageKey(k),
                key: k,
                summary,
            });
        }
    }

    localStorageEntries.sort((a, b) => b.approxBytes - a.approxBytes);

    const idbEntries: RendererStorageKeyEntry[] = [];
    let totalIdbApproxBytes = 0;
    let reactQueryCount = 0;

    const getIdb = opts?.idbGet ?? get;
    const keysIdb = opts?.idbKeys ?? keys;

    try {
        const allKeys = await keysIdb();
        for (const rawKey of allKeys.slice(0, IDB_ESTIMATE_LIMIT_KEYS)) {
            const keyStr = String(rawKey);
            const val = await getIdb(rawKey).catch(() => undefined);
            const approxBytes = approxJsonUtf16Bytes(val) + keyStr.length * 2;
            totalIdbApproxBytes += approxBytes;

            let summary: string | undefined;
            if (keyStr === 'feishin' && val && typeof val === 'object') {
                const queries = (val as { clientState?: { queries?: unknown[] } }).clientState
                    ?.queries;
                if (Array.isArray(queries)) {
                    reactQueryCount = queries.length;
                    summary = `${queries.length} cached queries`;
                }
            } else if (keyStr === 'player-store-queue' && typeof val === 'string') {
                try {
                    const parsed = JSON.parse(val) as { default?: unknown[] };
                    if (Array.isArray(parsed?.default)) {
                        summary = `${parsed.default.length} queued songs`;
                    }
                } catch {
                    // Ignore malformed snapshot
                }
            }

            idbEntries.push({
                approxBytes,
                category: classifyIdbKey(keyStr),
                key: keyStr,
                summary,
            });
        }
    } catch {
        // IndexedDB unavailable in current test/private mode
    }

    idbEntries.sort((a, b) => b.approxBytes - a.approxBytes);

    let originUsageBytes: null | number = null;
    let originQuotaBytes: null | number = null;
    try {
        const estimator =
            opts?.storageEstimate ??
            (typeof navigator !== 'undefined' && navigator.storage?.estimate
                ? () => navigator.storage.estimate()
                : undefined);
        if (estimator) {
            const est = await estimator();
            originUsageBytes = typeof est.usage === 'number' ? est.usage : null;
            originQuotaBytes = typeof est.quota === 'number' ? est.quota : null;
        }
    } catch {
        // Ignore storage estimate unavailability
    }

    return {
        echoFavoritesCount,
        echoImageCacheEntries,
        echoPlaylistsCount,
        idbEntries,
        localStorageEntries: localStorageEntries.slice(0, MAX_LOCAL_STORAGE_DETAILS),
        originQuotaBytes,
        originUsageBytes,
        reactQueryCount,
        totalIdbApproxBytes,
        totalLocalStorageApproxBytes,
    };
}

export function scoreToPerformanceTier(rawScore: number): {
    color: string;
    label: PerformanceTierLabel;
    tier: PerformanceTier;
} {
    const score = clampScore(rawScore);
    for (const band of PERFORMANCE_SCALE) {
        if (score >= band.minScore) {
            return { color: band.color, label: band.label, tier: band.tier };
        }
    }
    return { color: '#ef4444', label: 'Worst', tier: 'worst' };
}

function approxJsonUtf16Bytes(value: unknown): number {
    if (typeof value === 'string') return value.length * 2;
    try {
        return JSON.stringify(value).length * 2;
    } catch {
        return 0;
    }
}

function clampScore(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.max(0, Math.min(100, Math.round(value)));
}

function classifyIdbKey(keyStr: string): RendererStorageKeyEntry['category'] {
    if (keyStr === 'feishin') return 'regenerable';
    if (keyStr.startsWith('playlist-backup-')) return 'user_library';
    return 'permanent';
}

function classifyLocalStorageKey(key: string): RendererStorageKeyEntry['category'] {
    if (
        key === 'echo_user_playlists' ||
        key === 'echo_user_favorites' ||
        key.startsWith('echo_playlist_songs_')
    ) {
        return 'user_library';
    }
    if (key === 'echo_image_cache_v2') {
        return 'regenerable';
    }
    return 'permanent';
}
