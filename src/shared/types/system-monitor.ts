export type AppPerformanceReport = {
    overallColor: string;
    overallLabel: PerformanceTierLabel;
    overallScore: number;
    overallSummary: string;
    overallTier: PerformanceTier;
    perspectives: PerformancePerspectiveRating[];
};

export type CacheLimitsConfig = {
    lyricsL1MaxEntries: number;
    lyricsWalTruncateOnClear: boolean;
    motionCoverCacheMaxMb: number;
    motionCoverIndexMaxEntries: number;
};

export type ClearCacheResult = {
    freedBytes: number;
    message: string;
    ok: boolean;
    target: ClearCacheTarget;
};

export type ClearCacheTarget =
    | 'artwork_http_cache'
    | 'logs'
    | 'lyrics_v2'
    | 'lyrics_wal_checkpoint'
    | 'motion_covers'
    | 'temp_files';

export type LyricsMetricsSummary = {
    averageFirstLyricsMs: number;
    cacheHitRate: number;
    cacheHitsL1: number;
    cacheHitsL2: number;
    cacheMisses: number;
    firstLyricsP50Ms: number;
    firstLyricsP95Ms: number;
    requests: number;
};

export type MonitorHistoryPoint = {
    gpuCpuPercent: number;
    gpuMemoryBytes: number;
    installedAppBytes: number;
    mainCpuPercent: number;
    mainMemoryBytes: number;
    regenerableCacheBytes: number;
    rendererCpuPercent: number;
    rendererMemoryBytes: number;
    timestamp: number;
    totalCpuPercent: number;
    totalMemoryBytes: number;
    userDataBytes: number;
};

export type OptimizationInsight = {
    categoryId?: string;
    description: string;
    id: string;
    severity: 'critical' | 'info' | 'warn';
    title: string;
};

export type PerformancePerspectiveRating = {
    color: string;
    detail: string;
    id: 'cpu' | 'database' | 'lyrics' | 'memory' | 'renderer' | 'storage';
    label: PerformanceTierLabel;
    metricText: string;
    score: number;
    tier: PerformanceTier;
    title: string;
};

export type PerformanceSnapshot = {
    gpuCpuPercent: number;
    gpuMemoryBytes: number;
    highCpuSustained: boolean;
    mainCpuPercent: number;
    mainMemoryBytes: number;
    processes: ProcessMetricSample[];
    rendererCpuPercent: number;
    rendererMemoryBytes: number;
    spikeDetected: boolean;
    timestamp: number;
    totalCpuPercent: number;
    totalMemoryBytes: number;
    utilityMemoryBytes: number;
};

export type PerformanceTier = 'best' | 'better' | 'good' | 'not_good' | 'ok' | 'worst';

export type PerformanceTierLabel = 'Best' | 'Better' | 'Good' | 'Not Good' | 'OK' | 'Worst';

export type ProcessMetricSample = {
    cpuPercent: number;
    idleWakeupsPerSecond: number;
    memoryBytes: number;
    name?: string;
    pid: number;
    privateBytes?: number;
    role: 'gpu' | 'main' | 'renderer' | 'utility';
    type: string;
};

export type RendererStorageKeyEntry = {
    approxBytes: number;
    category: 'permanent' | 'regenerable' | 'user_library';
    key: string;
    summary?: string;
};

export type RendererStorageSnapshot = {
    echoFavoritesCount: number;
    echoImageCacheEntries: number;
    echoPlaylistsCount: number;
    idbEntries: RendererStorageKeyEntry[];
    localStorageEntries: RendererStorageKeyEntry[];
    originQuotaBytes: null | number;
    originUsageBytes: null | number;
    reactQueryCount: number;
    totalIdbApproxBytes: number;
    totalLocalStorageApproxBytes: number;
};

export type StorageBucket = 'installed_app' | 'regenerable_cache' | 'user_data';

export type StorageCategory = {
    bucket: StorageBucket;
    bytes: number;
    details?: string;
    fileCount: null | number;
    id:
        | 'artwork_http_cache'
        | 'electron_app'
        | 'indexed_db'
        | 'local_storage'
        | 'logs'
        | 'lyrics_v2_sqlite'
        | 'motion_covers'
        | 'other_userdata'
        | 'settings_config'
        | 'temp_files'
        | 'themes_and_css';
    label: string;
    limitBytes: null | number;
    path: string;
    permanence: 'permanent' | 'temporary';
    safeToClear: boolean;
};

export type StorageExplorerEntry = {
    bytes: number;
    categoryId?: StorageCategory['id'];
    fileCount: number;
    isDirectory: boolean;
    name: string;
    path: string;
};

export type StorageScanResult = {
    appInstallPath: string;
    artistPortraitMemEntries: number;
    categories: StorageCategory[];
    errors: string[];
    explorerRoots: StorageExplorerEntry[];
    installedAppBytes: number;
    isPackaged: boolean;
    lyricsStats: {
        candidatesCount: number;
        l1Count: number;
        l1MaxEntries: number;
        prefsCount: number;
        shmBytes: number;
        sqliteBytes: number;
        tracksCount: number;
        walBytes: number;
    };
    regenerableCacheBytes: number;
    scanDurationMs: number;
    scannedAt: number;
    topEntries: StorageExplorerEntry[];
    totalDiskBytes: number;
    userDataBytes: number;
    userDataPath: string;
};
