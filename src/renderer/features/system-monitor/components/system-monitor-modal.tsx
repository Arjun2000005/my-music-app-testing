import { closeModal, openModal } from '@mantine/modals';
import { useQueryClient } from '@tanstack/react-query';
import { del } from 'idb-keyval';
import isElectron from 'is-electron';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import styles from './system-monitor-modal.module.css';

import {
    MediaRowsSkeleton,
    SystemMonitorOverviewSkeleton,
} from '/@/renderer/features/shared/components/page-skeletons';
import {
    CHART_PALETTE,
    PerformanceHistoryChart,
    StorageDonutChart,
} from '/@/renderer/features/system-monitor/components/monitor-charts';
import {
    buildAppPerformanceReport,
    buildOptimizationInsights,
    formatBytes,
    inspectRendererStorage,
    PERFORMANCE_SCALE,
} from '/@/renderer/features/system-monitor/utils/monitor-utils';
import { logger } from '/@/renderer/utils/logger';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Badge } from '/@/shared/components/badge/badge';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { ConfirmModal } from '/@/shared/components/modal/modal';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Progress } from '/@/shared/components/progress/progress';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { Table } from '/@/shared/components/table/table';
import { Tabs } from '/@/shared/components/tabs/tabs';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import {
    CacheLimitsConfig,
    ClearCacheTarget,
    LyricsMetricsSummary,
    MonitorHistoryPoint,
    PerformanceSnapshot,
    RendererStorageSnapshot,
    StorageCategory,
    StorageExplorerEntry,
    StorageScanResult,
} from '/@/shared/types/system-monitor';

const SYSTEM_MONITOR_MODAL_ID = 'system-monitor-dashboard';
const CONFIRM_CACHE_MODAL_ID = 'system-monitor-confirm-cache';
const POLL_INTERVAL_MS = 2000;
const ECHO_IMAGE_CACHE_KEY = 'echo_image_cache_v2';

type MonitorTab = 'cache' | 'explorer' | 'overview' | 'processes';

function getParentPath(current: string, roots: StorageExplorerEntry[]): null | string {
    const normalized = current.replace(/[\\/]+$/, '');
    const isRoot = roots.some((r) => r.path.replace(/[\\/]+$/, '') === normalized);
    if (isRoot) return null;
    const sepIdx = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));
    if (sepIdx <= 0) return null;
    const parent = normalized.slice(0, sepIdx);
    const parentAllowed = roots.some((r) => {
        const rootNorm = r.path.replace(/[\\/]+$/, '');
        return (
            parent === rootNorm ||
            parent.startsWith(`${rootNorm}/`) ||
            parent.startsWith(`${rootNorm}\\`)
        );
    });
    return parentAllowed ? parent : null;
}

export const SystemMonitorDashboard = () => {
    const queryClient = useQueryClient();
    const monitorApi = isElectron() ? window.api?.systemMonitor : undefined;
    const lyricsApi = isElectron() ? window.api?.lyrics : undefined;

    const [activeTab, setActiveTab] = useState<MonitorTab>('overview');
    const [storage, setStorage] = useState<null | StorageScanResult>(null);
    const [rendererStorage, setRendererStorage] = useState<null | RendererStorageSnapshot>(null);
    const [lyricsMetrics, setLyricsMetrics] = useState<LyricsMetricsSummary | null>(null);
    const [metrics, setMetrics] = useState<null | PerformanceSnapshot>(null);
    const [history, setHistory] = useState<MonitorHistoryPoint[]>([]);
    const [limits, setLimits] = useState<CacheLimitsConfig | null>(null);
    const [motionLimitDraft, setMotionLimitDraft] = useState<number>(250);

    const [isScanningStorage, setIsScanningStorage] = useState(false);
    const [isLivePolling, setIsLivePolling] = useState(true);
    const [busyAction, setBusyAction] = useState<null | string>(null);
    const [selectedCategoryId, setSelectedCategoryId] = useState<null | string>(null);

    const [explorerPath, setExplorerPath] = useState<string>('');
    const [explorerEntries, setExplorerEntries] = useState<StorageExplorerEntry[]>([]);
    const [isLoadingExplorer, setIsLoadingExplorer] = useState(false);

    const mountedRef = useRef(true);
    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
        };
    }, []);

    const loadExplorerDir = useCallback(
        async (dirPath: string) => {
            if (!monitorApi || !dirPath) return;
            setIsLoadingExplorer(true);
            try {
                const list = await monitorApi.listDirectory(dirPath);
                if (!mountedRef.current) return;
                setExplorerPath(dirPath);
                setExplorerEntries(list);
            } catch (err) {
                logger.warn('Failed to list directory in storage explorer', {
                    dirPath,
                    error: String(err),
                });
                toast.error({
                    message: err instanceof Error ? err.message : 'Unable to open directory',
                });
            } finally {
                if (mountedRef.current) {
                    setIsLoadingExplorer(false);
                }
            }
        },
        [monitorApi],
    );

    const refreshStorage = useCallback(
        async (forceRefresh = false) => {
            setIsScanningStorage(true);
            try {
                const [rendStats, diskStats, cfgLimits, hist, lyrMetrics] = await Promise.all([
                    inspectRendererStorage(),
                    monitorApi ? monitorApi.getStorage({ forceRefresh }) : Promise.resolve(null),
                    monitorApi ? monitorApi.getLimits() : Promise.resolve(null),
                    monitorApi
                        ? monitorApi.getHistory()
                        : Promise.resolve([] as MonitorHistoryPoint[]),
                    lyricsApi?.getMetricsV2
                        ? lyricsApi.getMetricsV2().catch(() => null)
                        : Promise.resolve(null),
                ]);

                if (!mountedRef.current) return;
                setRendererStorage(rendStats);
                if (lyrMetrics) {
                    setLyricsMetrics(lyrMetrics as LyricsMetricsSummary);
                }
                if (diskStats) {
                    setStorage(diskStats);
                    if (!explorerPath && diskStats.userDataPath) {
                        void loadExplorerDir(diskStats.userDataPath);
                    }
                }
                if (cfgLimits) {
                    setLimits(cfgLimits);
                    setMotionLimitDraft(cfgLimits.motionCoverCacheMaxMb);
                }
                if (hist.length) {
                    setHistory(hist);
                }
            } catch (err) {
                logger.error('Failed to scan application storage', { error: String(err) });
                toast.error({ message: 'Failed to scan application storage' });
            } finally {
                if (mountedRef.current) {
                    setIsScanningStorage(false);
                }
            }
        },
        [explorerPath, loadExplorerDir, lyricsApi, monitorApi],
    );

    const sampleMetrics = useCallback(async () => {
        if (!monitorApi) return;
        try {
            const snap = await monitorApi.getMetrics();
            if (!mountedRef.current) return;
            setMetrics(snap);
            setHistory((prev) => {
                const nextPoint: MonitorHistoryPoint = {
                    gpuCpuPercent: snap.gpuCpuPercent,
                    gpuMemoryBytes: snap.gpuMemoryBytes,
                    installedAppBytes:
                        storage?.installedAppBytes ?? prev[prev.length - 1]?.installedAppBytes ?? 0,
                    mainCpuPercent: snap.mainCpuPercent,
                    mainMemoryBytes: snap.mainMemoryBytes,
                    regenerableCacheBytes:
                        storage?.regenerableCacheBytes ??
                        prev[prev.length - 1]?.regenerableCacheBytes ??
                        0,
                    rendererCpuPercent: snap.rendererCpuPercent,
                    rendererMemoryBytes: snap.rendererMemoryBytes,
                    timestamp: snap.timestamp,
                    totalCpuPercent: snap.totalCpuPercent,
                    totalMemoryBytes: snap.totalMemoryBytes,
                    userDataBytes:
                        storage?.userDataBytes ?? prev[prev.length - 1]?.userDataBytes ?? 0,
                };
                const updated = [...prev, nextPoint];
                return updated.length > 180 ? updated.slice(updated.length - 180) : updated;
            });
        } catch (err) {
            logger.warn('Failed to sample Electron process metrics', { error: String(err) });
        }
    }, [
        monitorApi,
        storage?.installedAppBytes,
        storage?.regenerableCacheBytes,
        storage?.userDataBytes,
    ]);

    // Initial load when dashboard opens
    useEffect(() => {
        void refreshStorage(false);
        void sampleMetrics();
        // Run initial CPU baseline follow-up after 400ms so first CPU reading isn't stuck at 0%
        const warmup = setTimeout(() => {
            void sampleMetrics();
        }, 400);
        return () => clearTimeout(warmup);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- run once on mount
    }, []);

    // Live 2-second CPU/RAM polling while modal is open and polling enabled
    useEffect(() => {
        if (!isLivePolling || !monitorApi) return undefined;
        const timer = setInterval(() => {
            void sampleMetrics();
        }, POLL_INTERVAL_MS);
        return () => clearInterval(timer);
    }, [isLivePolling, monitorApi, sampleMetrics]);

    const handleOpenPath = useCallback(
        async (targetPath: string) => {
            if (!monitorApi || !targetPath) return;
            const res = await monitorApi.openPath(targetPath);
            if (!res.ok) {
                toast.error({ message: res.error || 'Could not open path' });
            }
        },
        [monitorApi],
    );

    const runSafeClearAction = useCallback(
        (params: { description: string; onConfirmRun: () => Promise<string>; title: string }) => {
            openModal({
                children: (
                    <ConfirmModal
                        onCancel={() => closeModal(CONFIRM_CACHE_MODAL_ID)}
                        onConfirm={async () => {
                            closeModal(CONFIRM_CACHE_MODAL_ID);
                            setBusyAction(params.title);
                            try {
                                const msg = await params.onConfirmRun();
                                toast.success({ message: msg });
                                await refreshStorage(true);
                                if (explorerPath) {
                                    await loadExplorerDir(explorerPath);
                                }
                            } catch (err) {
                                logger.error('Cache clear failed', {
                                    error: String(err),
                                    title: params.title,
                                });
                                toast.error({
                                    message:
                                        err instanceof Error ? err.message : 'Cache cleanup failed',
                                });
                            } finally {
                                if (mountedRef.current) {
                                    setBusyAction(null);
                                }
                            }
                        }}
                    >
                        <Text size="sm">{params.description}</Text>
                    </ConfirmModal>
                ),
                id: CONFIRM_CACHE_MODAL_ID,
                title: params.title,
            });
        },
        [explorerPath, loadExplorerDir, refreshStorage],
    );

    const clearBackendTarget = useCallback(
        async (target: ClearCacheTarget, alsoClearEchoImages = false): Promise<string> => {
            if (!monitorApi) return 'Desktop IPC unavailable';
            const res = await monitorApi.clearCache(target);
            if (alsoClearEchoImages && typeof window !== 'undefined' && window.localStorage) {
                window.localStorage.removeItem(ECHO_IMAGE_CACHE_KEY);
            }
            return `${res.message} Freed ${formatBytes(res.freedBytes)}.`;
        },
        [monitorApi],
    );

    const handleClearReactQueryCache = useCallback(() => {
        runSafeClearAction({
            description:
                'This clears cached TanStack Query payloads and the IndexedDB query cache (key "feishin"). Your play queue, playlists, favorites, settings, and login credentials will NOT be touched.',
            onConfirmRun: async () => {
                queryClient.clear();
                await del('feishin').catch(() => {});
                return 'Cleared React Query in-memory and IndexedDB cache.';
            },
            title: 'Clear React Query Cache',
        });
    }, [queryClient, runSafeClearAction]);

    const handleSaveLimits = useCallback(async () => {
        if (!monitorApi) return;
        setBusyAction('save-limits');
        try {
            const updated = await monitorApi.setLimits({
                motionCoverCacheMaxMb: motionLimitDraft,
            });
            if (!mountedRef.current) return;
            setLimits(updated);
            setMotionLimitDraft(updated.motionCoverCacheMaxMb);
            toast.success({
                message: `Motion Covers limit updated to ${updated.motionCoverCacheMaxMb} MB.`,
            });
            await refreshStorage(true);
        } catch (err) {
            toast.error({ message: err instanceof Error ? err.message : 'Failed to save limits' });
        } finally {
            if (mountedRef.current) {
                setBusyAction(null);
            }
        }
    }, [monitorApi, motionLimitDraft, refreshStorage]);

    const insights = useMemo(
        () =>
            buildOptimizationInsights({
                history,
                metrics,
                rendererStorage,
                storage,
            }),
        [history, metrics, rendererStorage, storage],
    );

    const performanceReport = useMemo(
        () =>
            buildAppPerformanceReport({
                history,
                lyricsMetrics,
                metrics,
                rendererStorage,
                storage,
            }),
        [history, lyricsMetrics, metrics, rendererStorage, storage],
    );

    const donutSlices = useMemo(() => {
        if (!storage) return [];
        return storage.categories
            .filter((c) => c.bytes > 0)
            .map((cat, idx) => ({
                bytes: cat.bytes,
                color: CHART_PALETTE[idx % CHART_PALETTE.length],
                id: cat.id,
                label: cat.label,
            }));
    }, [storage]);

    const categoryById = useMemo(() => {
        const map = new Map<string, StorageCategory>();
        for (const cat of storage?.categories ?? []) {
            map.set(cat.id, cat);
        }
        return map;
    }, [storage]);

    const timestamps = useMemo(() => history.map((h) => h.timestamp), [history]);
    const ramSeries = useMemo(
        () => [
            {
                color: '#fa2d48',
                key: 'total',
                label: 'Total',
                value: (i: number) => history[i]?.totalMemoryBytes ?? 0,
            },
            {
                color: '#3b82f6',
                key: 'renderer',
                label: 'Renderer',
                value: (i: number) => history[i]?.rendererMemoryBytes ?? 0,
            },
            {
                color: '#10b981',
                key: 'main',
                label: 'Main',
                value: (i: number) => history[i]?.mainMemoryBytes ?? 0,
            },
            {
                color: '#f59e0b',
                key: 'gpu',
                label: 'GPU',
                value: (i: number) => history[i]?.gpuMemoryBytes ?? 0,
            },
        ],
        [history],
    );
    const cpuSeries = useMemo(
        () => [
            {
                color: '#fa2d48',
                key: 'totalCpu',
                label: 'Total %',
                value: (i: number) => history[i]?.totalCpuPercent ?? 0,
            },
            {
                color: '#3b82f6',
                key: 'rendererCpu',
                label: 'Renderer %',
                value: (i: number) => history[i]?.rendererCpuPercent ?? 0,
            },
            {
                color: '#10b981',
                key: 'mainCpu',
                label: 'Main %',
                value: (i: number) => history[i]?.mainCpuPercent ?? 0,
            },
            {
                color: '#f59e0b',
                key: 'gpuCpu',
                label: 'GPU %',
                value: (i: number) => history[i]?.gpuCpuPercent ?? 0,
            },
        ],
        [history],
    );
    const storageHistorySeries = useMemo(
        () => [
            {
                color: '#a855f7',
                key: 'userData',
                label: 'User Data',
                value: (i: number) => history[i]?.userDataBytes ?? 0,
            },
            {
                color: '#06b6d4',
                key: 'cache',
                label: 'Regenerable Caches',
                value: (i: number) => history[i]?.regenerableCacheBytes ?? 0,
            },
            {
                color: '#64748b',
                key: 'installed',
                label: 'Installed App',
                value: (i: number) => history[i]?.installedAppBytes ?? 0,
            },
        ],
        [history],
    );

    const parentExplorerPath = storage ? getParentPath(explorerPath, storage.explorerRoots) : null;

    return (
        <div className={styles.root}>
            <div className={styles.toolbar}>
                <Group gap="xs">
                    <span
                        className={styles.tierPill}
                        style={{ backgroundColor: performanceReport.overallColor }}
                    >
                        App Rating: {performanceReport.overallLabel} (
                        {performanceReport.overallScore}
                        /100)
                    </span>
                    <Badge variant={metrics?.highCpuSustained ? 'filled' : 'default'}>
                        {metrics?.highCpuSustained
                            ? 'High Sustained CPU'
                            : metrics?.spikeDetected
                              ? 'CPU Spike Detected'
                              : 'Healthy Telemetry'}
                    </Badge>
                    {storage ? (
                        <Text isMuted size="xs">
                            Last disk scan: {storage.scanDurationMs} ms
                        </Text>
                    ) : null}
                    {busyAction ? <Badge variant="default">Running: {busyAction}...</Badge> : null}
                </Group>

                <Group gap="md">
                    <Switch
                        checked={isLivePolling}
                        label="Live 2s polling"
                        onChange={(e) => setIsLivePolling(e.currentTarget.checked)}
                    />
                    <Button
                        disabled={isScanningStorage}
                        leftSection={<Icon icon="refresh" size="sm" />}
                        onClick={() => void refreshStorage(true)}
                        size="compact-sm"
                        variant="default"
                    >
                        {isScanningStorage ? 'Scanning...' : 'Rescan Storage'}
                    </Button>
                </Group>
            </div>

            <div className={styles.overviewGrid}>
                <div className={styles.statCard}>
                    <Text fw={600} isMuted size="xs">
                        TOTAL APP FOOTPRINT
                    </Text>
                    <div className={styles.statValue}>
                        {storage ? formatBytes(storage.totalDiskBytes) : 'Scanning...'}
                    </div>
                    <Text isMuted size="xs">
                        Installed + User Data + Caches (no double-counting)
                    </Text>
                </div>

                <div className={styles.statCard}>
                    <Text fw={600} isMuted size="xs">
                        INSTALLED APP
                    </Text>
                    <div className={styles.statValue}>
                        {storage ? formatBytes(storage.installedAppBytes) : '--'}
                    </div>
                    <Text isMuted size="xs">
                        {storage?.isPackaged ? 'Packaged executable/bundle' : 'Dev out/ build'}
                    </Text>
                </div>

                <div className={styles.statCard}>
                    <Text fw={600} isMuted size="xs">
                        PERMANENT USER DATA
                    </Text>
                    <div className={styles.statValue}>
                        {storage ? formatBytes(storage.userDataBytes) : '--'}
                    </div>
                    <Text isMuted size="xs">
                        Settings, playlists, IDB, LocalStorage
                    </Text>
                </div>

                <div className={styles.statCard}>
                    <Text fw={600} isMuted size="xs">
                        REGENERABLE CACHES
                    </Text>
                    <div className={styles.statValue}>
                        {storage ? formatBytes(storage.regenerableCacheBytes) : '--'}
                    </div>
                    <Text isMuted size="xs">
                        Motion covers, lyrics, artwork, logs, tmp
                    </Text>
                </div>

                <div className={styles.statCard}>
                    <Text fw={600} isMuted size="xs">
                        LIVE RAM & CPU
                    </Text>
                    <div className={styles.statValue}>
                        {metrics ? formatBytes(metrics.totalMemoryBytes) : '--'}
                    </div>
                    <Text isMuted size="xs">
                        CPU: {metrics ? `${metrics.totalCpuPercent.toFixed(1)}%` : '--'} (
                        {metrics?.processes.length ?? 0} processes)
                    </Text>
                </div>
            </div>

            <Tabs onChange={(v) => setActiveTab((v as MonitorTab) || 'overview')} value={activeTab}>
                <Tabs.List>
                    <Tabs.Tab value="overview">Storage & Insights</Tabs.Tab>
                    <Tabs.Tab value="processes">Processes & History</Tabs.Tab>
                    <Tabs.Tab value="explorer">Storage Explorer</Tabs.Tab>
                    <Tabs.Tab value="cache">Cache & Limits</Tabs.Tab>
                </Tabs.List>

                <Tabs.Panel pt="md" value="overview">
                    {!storage && isScanningStorage ? (
                        <SystemMonitorOverviewSkeleton />
                    ) : (
                        <Stack gap="md">
                            <div className={styles.scorecardPanel}>
                                <div className={styles.scorecardHeader}>
                                    <Stack gap={2}>
                                        <Group gap="xs">
                                            <Text fw={700} size="sm">
                                                Application Performance Scorecard
                                            </Text>
                                            <span
                                                className={styles.tierPill}
                                                style={{
                                                    backgroundColor: performanceReport.overallColor,
                                                }}
                                            >
                                                {performanceReport.overallLabel} -{' '}
                                                {performanceReport.overallScore}/100
                                            </span>
                                        </Group>
                                        <Text isMuted size="xs">
                                            {performanceReport.overallSummary}
                                        </Text>
                                    </Stack>
                                </div>

                                <div className={styles.scaleStrip}>
                                    {PERFORMANCE_SCALE.map((band) => (
                                        <div
                                            className={styles.scaleStep}
                                            data-active={
                                                performanceReport.overallTier === band.tier
                                            }
                                            key={band.tier}
                                        >
                                            <span
                                                className={styles.scaleDot}
                                                style={{ backgroundColor: band.color }}
                                            />
                                            <span>{band.label}</span>
                                        </div>
                                    ))}
                                </div>

                                <div className={styles.perspectiveGrid}>
                                    {performanceReport.perspectives.map((p) => (
                                        <div className={styles.perspectiveCard} key={p.id}>
                                            <Group justify="space-between" wrap="nowrap">
                                                <Text fw={600} size="xs">
                                                    {p.title}
                                                </Text>
                                                <span
                                                    className={styles.tierPill}
                                                    style={{ backgroundColor: p.color }}
                                                >
                                                    {p.label} ({p.score})
                                                </span>
                                            </Group>
                                            <Progress color={p.color} size="sm" value={p.score} />
                                            <Group justify="space-between">
                                                <Text className={styles.monoNum} fw={600} size="xs">
                                                    {p.metricText}
                                                </Text>
                                            </Group>
                                            <Text isMuted size="xs">
                                                {p.detail}
                                            </Text>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            <div className={styles.twoCol}>
                                <div className={styles.panelCard}>
                                    <Text fw={600} size="sm">
                                        Storage Distribution
                                    </Text>
                                    <StorageDonutChart
                                        onSelectCategory={(id) =>
                                            setSelectedCategoryId((cur) => (cur === id ? null : id))
                                        }
                                        selectedId={selectedCategoryId}
                                        slices={donutSlices}
                                    />
                                </div>

                                <div className={styles.panelCard}>
                                    <Text fw={600} size="sm">
                                        Optimization Insights
                                    </Text>
                                    <Stack gap="xs">
                                        {insights.map((ins) => (
                                            <div
                                                className={styles.insightCard}
                                                data-severity={ins.severity}
                                                key={ins.id}
                                            >
                                                <Group justify="space-between" wrap="nowrap">
                                                    <Text fw={600} size="xs">
                                                        {ins.title}
                                                    </Text>
                                                    <Badge size="xs">{ins.severity}</Badge>
                                                </Group>
                                                <Text isMuted size="xs">
                                                    {ins.description}
                                                </Text>
                                            </div>
                                        ))}
                                    </Stack>
                                </div>
                            </div>

                            <div className={styles.panelCard}>
                                <Group justify="space-between">
                                    <Text fw={600} size="sm">
                                        Category Breakdown
                                    </Text>
                                    <Text isMuted size="xs">
                                        IndexedDB & LocalStorage disk folders are counted once in
                                        userData
                                    </Text>
                                </Group>
                                <div className={styles.categoryList}>
                                    {(storage?.categories ?? []).map((cat) => {
                                        const totalShare =
                                            storage && storage.totalDiskBytes > 0
                                                ? (cat.bytes / storage.totalDiskBytes) * 100
                                                : 0;
                                        const limitPct =
                                            cat.limitBytes && cat.limitBytes > 0
                                                ? Math.min(100, (cat.bytes / cat.limitBytes) * 100)
                                                : null;
                                        return (
                                            <div
                                                className={styles.categoryRow}
                                                data-selected={selectedCategoryId === cat.id}
                                                key={cat.id}
                                            >
                                                <div className={styles.categoryTop}>
                                                    <Group gap="xs">
                                                        <Text fw={600} size="sm">
                                                            {cat.label}
                                                        </Text>
                                                        <Badge size="xs">
                                                            {cat.permanence === 'permanent'
                                                                ? 'Permanent'
                                                                : 'Temporary'}
                                                        </Badge>
                                                        {cat.safeToClear ? (
                                                            <Badge size="xs">Safe to Clear</Badge>
                                                        ) : null}
                                                    </Group>
                                                    <Group gap="xs">
                                                        <Text
                                                            className={styles.monoNum}
                                                            fw={700}
                                                            size="sm"
                                                        >
                                                            {formatBytes(cat.bytes)}
                                                        </Text>
                                                        <Text isMuted size="xs">
                                                            ({cat.fileCount ?? 0} files)
                                                        </Text>
                                                        {monitorApi ? (
                                                            <ActionIcon
                                                                aria-label={`Open ${cat.label} location`}
                                                                icon="folder"
                                                                onClick={() =>
                                                                    void handleOpenPath(cat.path)
                                                                }
                                                                size="sm"
                                                                tooltip={{ label: 'Open location' }}
                                                                variant="subtle"
                                                            />
                                                        ) : null}
                                                    </Group>
                                                </div>

                                                <Progress
                                                    size="sm"
                                                    value={
                                                        limitPct !== null
                                                            ? limitPct
                                                            : Math.max(
                                                                  totalShare,
                                                                  cat.bytes > 0 ? 1 : 0,
                                                              )
                                                    }
                                                />

                                                <Group justify="space-between" wrap="wrap">
                                                    <Text isMuted size="xs">
                                                        {cat.details}
                                                        {cat.limitBytes
                                                            ? ` - Limit: ${formatBytes(cat.bytes)} / ${formatBytes(cat.limitBytes)}`
                                                            : ''}
                                                    </Text>
                                                    <span
                                                        className={styles.pathText}
                                                        title={cat.path}
                                                    >
                                                        {cat.path}
                                                    </span>
                                                </Group>
                                            </div>
                                        );
                                    })}
                                </div>

                                {rendererStorage ? (
                                    <div className={styles.twoCol}>
                                        <div className={styles.panelCard}>
                                            <Text fw={600} size="xs">
                                                IndexedDB Sub-Breakdown (~
                                                {formatBytes(
                                                    rendererStorage.totalIdbApproxBytes,
                                                )}{' '}
                                                logical, counted inside IndexedDB/ disk row above)
                                            </Text>
                                            {rendererStorage.idbEntries.slice(0, 6).map((entry) => (
                                                <Group justify="space-between" key={entry.key}>
                                                    <Text size="xs">
                                                        {entry.key}{' '}
                                                        {entry.summary ? `(${entry.summary})` : ''}
                                                    </Text>
                                                    <Text
                                                        className={styles.monoNum}
                                                        isMuted
                                                        size="xs"
                                                    >
                                                        ~{formatBytes(entry.approxBytes)}
                                                    </Text>
                                                </Group>
                                            ))}
                                            {rendererStorage.originUsageBytes !== null ? (
                                                <Text isMuted size="xs">
                                                    Chromium origin estimate:{' '}
                                                    {formatBytes(rendererStorage.originUsageBytes)}
                                                    {rendererStorage.originQuotaBytes
                                                        ? ` / ${formatBytes(rendererStorage.originQuotaBytes)}`
                                                        : ''}
                                                </Text>
                                            ) : null}
                                        </div>

                                        <div className={styles.panelCard}>
                                            <Text fw={600} size="xs">
                                                LocalStorage Sub-Breakdown (~
                                                {formatBytes(
                                                    rendererStorage.totalLocalStorageApproxBytes,
                                                )}{' '}
                                                logical, counted inside Local Storage/ disk row
                                                above)
                                            </Text>
                                            {rendererStorage.localStorageEntries
                                                .slice(0, 6)
                                                .map((entry) => (
                                                    <Group justify="space-between" key={entry.key}>
                                                        <Text size="xs">
                                                            {entry.key}{' '}
                                                            {entry.summary
                                                                ? `(${entry.summary})`
                                                                : ''}
                                                        </Text>
                                                        <Text
                                                            className={styles.monoNum}
                                                            isMuted
                                                            size="xs"
                                                        >
                                                            ~{formatBytes(entry.approxBytes)}
                                                        </Text>
                                                    </Group>
                                                ))}
                                        </div>
                                    </div>
                                ) : null}
                            </div>
                        </Stack>
                    )}
                </Tabs.Panel>

                <Tabs.Panel pt="md" value="processes">
                    <Stack gap="md">
                        <div className={styles.overviewGrid}>
                            <div className={styles.statCard}>
                                <Text isMuted size="xs">
                                    MAIN PROCESS
                                </Text>
                                <div className={styles.statValue}>
                                    {metrics ? formatBytes(metrics.mainMemoryBytes) : '--'}
                                </div>
                                <Text isMuted size="xs">
                                    CPU: {metrics ? `${metrics.mainCpuPercent.toFixed(1)}%` : '--'}
                                </Text>
                            </div>
                            <div className={styles.statCard}>
                                <Text isMuted size="xs">
                                    RENDERER PROCESS(ES)
                                </Text>
                                <div className={styles.statValue}>
                                    {metrics ? formatBytes(metrics.rendererMemoryBytes) : '--'}
                                </div>
                                <Text isMuted size="xs">
                                    CPU:{' '}
                                    {metrics ? `${metrics.rendererCpuPercent.toFixed(1)}%` : '--'}
                                </Text>
                            </div>
                            <div className={styles.statCard}>
                                <Text isMuted size="xs">
                                    GPU PROCESS
                                </Text>
                                <div className={styles.statValue}>
                                    {metrics ? formatBytes(metrics.gpuMemoryBytes) : '--'}
                                </div>
                                <Text isMuted size="xs">
                                    CPU: {metrics ? `${metrics.gpuCpuPercent.toFixed(1)}%` : '--'}
                                </Text>
                            </div>
                            <div className={styles.statCard}>
                                <Text isMuted size="xs">
                                    UTILITY / OTHER
                                </Text>
                                <div className={styles.statValue}>
                                    {metrics ? formatBytes(metrics.utilityMemoryBytes) : '--'}
                                </div>
                                <Text isMuted size="xs">
                                    Combined Electron helpers
                                </Text>
                            </div>
                        </div>

                        <div className={styles.panelCard}>
                            <Text fw={600} size="sm">
                                Electron Process Breakdown (app.getAppMetrics)
                            </Text>
                            <Table>
                                <Table.Thead>
                                    <Table.Tr>
                                        <Table.Th>PID</Table.Th>
                                        <Table.Th>Role</Table.Th>
                                        <Table.Th>Type / Name</Table.Th>
                                        <Table.Th>Working Set RAM</Table.Th>
                                        <Table.Th>Private RAM</Table.Th>
                                        <Table.Th>CPU %</Table.Th>
                                        <Table.Th>Wakeups/s</Table.Th>
                                    </Table.Tr>
                                </Table.Thead>
                                <Table.Tbody>
                                    {(metrics?.processes ?? []).map((proc) => (
                                        <Table.Tr key={`${proc.pid}-${proc.type}`}>
                                            <Table.Td className={styles.monoNum}>
                                                {proc.pid}
                                            </Table.Td>
                                            <Table.Td>
                                                <Badge size="xs">{proc.role}</Badge>
                                            </Table.Td>
                                            <Table.Td>
                                                {proc.type}
                                                {proc.name ? ` (${proc.name})` : ''}
                                            </Table.Td>
                                            <Table.Td className={styles.monoNum}>
                                                {formatBytes(proc.memoryBytes)}
                                            </Table.Td>
                                            <Table.Td className={styles.monoNum}>
                                                {proc.privateBytes
                                                    ? formatBytes(proc.privateBytes)
                                                    : '--'}
                                            </Table.Td>
                                            <Table.Td className={styles.monoNum}>
                                                {proc.cpuPercent.toFixed(1)}%
                                            </Table.Td>
                                            <Table.Td className={styles.monoNum}>
                                                {proc.idleWakeupsPerSecond}
                                            </Table.Td>
                                        </Table.Tr>
                                    ))}
                                </Table.Tbody>
                            </Table>
                        </div>

                        <div className={styles.twoCol}>
                            <PerformanceHistoryChart
                                formatValue={formatBytes}
                                series={ramSeries}
                                timestamps={timestamps}
                                title="RAM Consumption History"
                            />
                            <PerformanceHistoryChart
                                formatValue={(v) => `${v.toFixed(1)}%`}
                                series={cpuSeries}
                                timestamps={timestamps}
                                title="CPU Usage History"
                            />
                        </div>

                        <PerformanceHistoryChart
                            formatValue={formatBytes}
                            series={storageHistorySeries}
                            timestamps={timestamps}
                            title="Disk & Cache Growth History"
                        />
                    </Stack>
                </Tabs.Panel>

                <Tabs.Panel pt="md" value="explorer">
                    <Stack gap="md">
                        <div className={styles.panelCard}>
                            <Group justify="space-between" wrap="wrap">
                                <Group gap="xs">
                                    {(storage?.explorerRoots ?? []).map((root) => (
                                        <Button
                                            key={root.path}
                                            onClick={() => void loadExplorerDir(root.path)}
                                            size="compact-sm"
                                            variant={
                                                explorerPath === root.path ? 'filled' : 'default'
                                            }
                                        >
                                            {root.name} ({formatBytes(root.bytes)})
                                        </Button>
                                    ))}
                                </Group>
                                <Group gap="xs">
                                    {parentExplorerPath ? (
                                        <Button
                                            leftSection={<Icon icon="arrowLeft" size="sm" />}
                                            onClick={() => void loadExplorerDir(parentExplorerPath)}
                                            size="compact-sm"
                                            variant="default"
                                        >
                                            Up
                                        </Button>
                                    ) : null}
                                    {explorerPath && monitorApi ? (
                                        <Button
                                            leftSection={<Icon icon="folder" size="sm" />}
                                            onClick={() => void handleOpenPath(explorerPath)}
                                            size="compact-sm"
                                            variant="default"
                                        >
                                            Open Folder
                                        </Button>
                                    ) : null}
                                </Group>
                            </Group>

                            <span className={styles.pathText} title={explorerPath}>
                                Browsing: {explorerPath || '--'}
                            </span>

                            {isLoadingExplorer ? (
                                <MediaRowsSkeleton compact count={6} withThumb={false} />
                            ) : (
                                <Table>
                                    <Table.Thead>
                                        <Table.Tr>
                                            <Table.Th>Name</Table.Th>
                                            <Table.Th>Type</Table.Th>
                                            <Table.Th>Files</Table.Th>
                                            <Table.Th>Size</Table.Th>
                                            <Table.Th />
                                        </Table.Tr>
                                    </Table.Thead>
                                    <Table.Tbody>
                                        {explorerEntries.map((entry) => (
                                            <Table.Tr
                                                className={
                                                    entry.isDirectory
                                                        ? styles.explorerRow
                                                        : undefined
                                                }
                                                key={entry.path}
                                                onClick={() => {
                                                    if (entry.isDirectory) {
                                                        void loadExplorerDir(entry.path);
                                                    }
                                                }}
                                            >
                                                <Table.Td>
                                                    <Group gap="xs">
                                                        <Icon
                                                            icon={
                                                                entry.isDirectory
                                                                    ? 'folder'
                                                                    : 'fileJson'
                                                            }
                                                            size="sm"
                                                        />
                                                        <Text
                                                            fw={entry.isDirectory ? 600 : 400}
                                                            size="sm"
                                                        >
                                                            {entry.name}
                                                        </Text>
                                                    </Group>
                                                </Table.Td>
                                                <Table.Td>
                                                    {entry.isDirectory ? 'Directory' : 'File'}
                                                </Table.Td>
                                                <Table.Td className={styles.monoNum}>
                                                    {entry.fileCount}
                                                </Table.Td>
                                                <Table.Td className={styles.monoNum}>
                                                    {formatBytes(entry.bytes)}
                                                </Table.Td>
                                                <Table.Td>
                                                    <ActionIcon
                                                        aria-label={`Reveal ${entry.name}`}
                                                        icon="externalLink"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            void handleOpenPath(entry.path);
                                                        }}
                                                        size="sm"
                                                        variant="subtle"
                                                    />
                                                </Table.Td>
                                            </Table.Tr>
                                        ))}
                                    </Table.Tbody>
                                </Table>
                            )}
                        </div>

                        <div className={styles.panelCard}>
                            <Text fw={600} size="sm">
                                Largest Top-Level Folders & Files
                            </Text>
                            <Table>
                                <Table.Thead>
                                    <Table.Tr>
                                        <Table.Th>Name</Table.Th>
                                        <Table.Th>Category</Table.Th>
                                        <Table.Th>Files</Table.Th>
                                        <Table.Th>Size</Table.Th>
                                    </Table.Tr>
                                </Table.Thead>
                                <Table.Tbody>
                                    {(storage?.topEntries ?? []).slice(0, 12).map((entry) => (
                                        <Table.Tr
                                            className={
                                                entry.isDirectory ? styles.explorerRow : undefined
                                            }
                                            key={entry.path}
                                            onClick={() => {
                                                if (entry.isDirectory) {
                                                    void loadExplorerDir(entry.path);
                                                }
                                            }}
                                        >
                                            <Table.Td>{entry.name}</Table.Td>
                                            <Table.Td>
                                                <Badge size="xs">
                                                    {entry.categoryId
                                                        ? (categoryById.get(entry.categoryId)
                                                              ?.label ?? entry.categoryId)
                                                        : 'Other'}
                                                </Badge>
                                            </Table.Td>
                                            <Table.Td className={styles.monoNum}>
                                                {entry.fileCount}
                                            </Table.Td>
                                            <Table.Td className={styles.monoNum}>
                                                {formatBytes(entry.bytes)}
                                            </Table.Td>
                                        </Table.Tr>
                                    ))}
                                </Table.Tbody>
                            </Table>
                        </div>
                    </Stack>
                </Tabs.Panel>

                <Tabs.Panel pt="md" value="cache">
                    <Stack gap="md">
                        <div className={styles.protectedBanner}>
                            <Text fw={600} size="sm">
                                Protected Permanent Data (Never Automatically Deleted)
                            </Text>
                            <Text isMuted size="xs">
                                Cleanup actions only target regenerable caches and temporary files.
                                User playlists, favorite songs, music files, settings (config.json),
                                encrypted auth credentials, and pinned lyrics preferences/offsets
                                are always preserved.
                            </Text>
                        </div>

                        <div className={styles.panelCard}>
                            <Text fw={600} size="sm">
                                Cache Limits Configuration
                            </Text>
                            <Group align="flex-end" gap="md" wrap="wrap">
                                <NumberInput
                                    label="Motion Covers Cache Limit (MB)"
                                    max={2048}
                                    min={25}
                                    onChange={(v) => setMotionLimitDraft(Number(v) || 250)}
                                    value={motionLimitDraft}
                                    width={220}
                                />
                                <Button
                                    disabled={Boolean(busyAction) || !monitorApi}
                                    onClick={() => void handleSaveLimits()}
                                    size="sm"
                                    variant="filled"
                                >
                                    Save & Trim Now
                                </Button>
                                <Text isMuted size="xs">
                                    Active limits - Motion index:{' '}
                                    {limits?.motionCoverIndexMaxEntries ?? 2000} entries | Lyrics L1
                                    LRU: {limits?.lyricsL1MaxEntries ?? 250} tracks | Log cap: 10
                                    MB/file
                                </Text>
                            </Group>
                        </div>

                        <div className={styles.cacheActionGrid}>
                            <div className={styles.panelCard}>
                                <Group justify="space-between">
                                    <Text fw={600} size="sm">
                                        Motion Covers Cache
                                    </Text>
                                    <Badge size="xs">
                                        {formatBytes(categoryById.get('motion_covers')?.bytes ?? 0)}
                                    </Badge>
                                </Group>
                                <Text isMuted size="xs">
                                    Deletes cached canvas MP4 clips and lookup index. Clips
                                    re-download automatically on demand.
                                </Text>
                                <Button
                                    disabled={Boolean(busyAction) || !monitorApi}
                                    onClick={() =>
                                        runSafeClearAction({
                                            description:
                                                'Delete all cached Motion Covers MP4 clips and lookup index?',
                                            onConfirmRun: () => clearBackendTarget('motion_covers'),
                                            title: 'Clear Motion Covers Cache',
                                        })
                                    }
                                    size="compact-md"
                                    variant="default"
                                >
                                    Clear Motion Covers
                                </Button>
                            </div>

                            <div className={styles.panelCard}>
                                <Group justify="space-between">
                                    <Text fw={600} size="sm">
                                        Artwork & Image Cache
                                    </Text>
                                    <Badge size="xs">
                                        {formatBytes(
                                            categoryById.get('artwork_http_cache')?.bytes ?? 0,
                                        )}
                                    </Badge>
                                </Group>
                                <Text isMuted size="xs">
                                    Clears Chromium HTTP/GPU image cache, backend artist portrait
                                    memory cache, and Echo image URL map (playlists/favorites
                                    untouched).
                                </Text>
                                <Button
                                    disabled={Boolean(busyAction) || !monitorApi}
                                    onClick={() =>
                                        runSafeClearAction({
                                            description:
                                                'Clear Chromium HTTP/image caches, artist portrait cache, and Echo image URL map? Playlists and favorites are preserved.',
                                            onConfirmRun: () =>
                                                clearBackendTarget('artwork_http_cache', true),
                                            title: 'Clear Artwork & Image Cache',
                                        })
                                    }
                                    size="compact-md"
                                    variant="default"
                                >
                                    Clear Artwork Cache
                                </Button>
                            </div>

                            <div className={styles.panelCard}>
                                <Group justify="space-between">
                                    <Text fw={600} size="sm">
                                        Lyrics V2 SQLite Cache
                                    </Text>
                                    <Badge size="xs">
                                        {formatBytes(
                                            categoryById.get('lyrics_v2_sqlite')?.bytes ?? 0,
                                        )}
                                    </Badge>
                                </Group>
                                <Text isMuted size="xs">
                                    DB: {formatBytes(storage?.lyricsStats.sqliteBytes ?? 0)} | WAL:{' '}
                                    {formatBytes(storage?.lyricsStats.walBytes ?? 0)} |{' '}
                                    {storage?.lyricsStats.tracksCount ?? 0} tracks,{' '}
                                    {storage?.lyricsStats.prefsCount ?? 0} pinned prefs.
                                </Text>
                                <Group gap="xs">
                                    <Button
                                        disabled={Boolean(busyAction) || !monitorApi}
                                        onClick={() =>
                                            runSafeClearAction({
                                                description:
                                                    'Run SQLite WAL checkpoint (TRUNCATE) to shrink -wal disk usage without removing cached lyrics?',
                                                onConfirmRun: () =>
                                                    clearBackendTarget('lyrics_wal_checkpoint'),
                                                title: 'Checkpoint Lyrics SQLite WAL',
                                            })
                                        }
                                        size="compact-md"
                                        variant="default"
                                    >
                                        Checkpoint WAL
                                    </Button>
                                    <Button
                                        disabled={Boolean(busyAction) || !monitorApi}
                                        onClick={() =>
                                            runSafeClearAction({
                                                description:
                                                    'Clear cached Lyrics V2 rows and candidates? Your per-track provider pins and lyric timing offsets are preserved.',
                                                onConfirmRun: () => clearBackendTarget('lyrics_v2'),
                                                title: 'Clear Lyrics V2 Cache',
                                            })
                                        }
                                        size="compact-md"
                                        variant="default"
                                    >
                                        Clear Lyrics Cache
                                    </Button>
                                </Group>
                            </div>

                            <div className={styles.panelCard}>
                                <Group justify="space-between">
                                    <Text fw={600} size="sm">
                                        React Query IDB Cache
                                    </Text>
                                    <Badge size="xs">
                                        {rendererStorage?.reactQueryCount ?? 0} queries
                                    </Badge>
                                </Group>
                                <Text isMuted size="xs">
                                    Clears persisted query payloads (&quot;feishin&quot; IDB key)
                                    and in-memory React Query cache without touching queue or
                                    playlists.
                                </Text>
                                <Button
                                    disabled={Boolean(busyAction)}
                                    onClick={handleClearReactQueryCache}
                                    size="compact-md"
                                    variant="default"
                                >
                                    Clear Query Cache
                                </Button>
                            </div>

                            <div className={styles.panelCard}>
                                <Group justify="space-between">
                                    <Text fw={600} size="sm">
                                        Temporary Files
                                    </Text>
                                    <Badge size="xs">
                                        {formatBytes(categoryById.get('temp_files')?.bytes ?? 0)}
                                    </Badge>
                                </Group>
                                <Text isMuted size="xs">
                                    Deletes Echo Music DLNA transcode MP3s and temporary artifacts
                                    from the OS temp directory.
                                </Text>
                                <Button
                                    disabled={Boolean(busyAction) || !monitorApi}
                                    onClick={() =>
                                        runSafeClearAction({
                                            description:
                                                'Delete Echo Music temporary files from OS tmpdir?',
                                            onConfirmRun: () => clearBackendTarget('temp_files'),
                                            title: 'Clear Temporary Files',
                                        })
                                    }
                                    size="compact-md"
                                    variant="default"
                                >
                                    Clear Temp Files
                                </Button>
                            </div>

                            <div className={styles.panelCard}>
                                <Group justify="space-between">
                                    <Text fw={600} size="sm">
                                        Application Logs
                                    </Text>
                                    <Badge size="xs">
                                        {formatBytes(categoryById.get('logs')?.bytes ?? 0)}
                                    </Badge>
                                </Group>
                                <Text isMuted size="xs">
                                    Truncates active main.log and deletes rotated log files safely.
                                </Text>
                                <Button
                                    disabled={Boolean(busyAction) || !monitorApi}
                                    onClick={() =>
                                        runSafeClearAction({
                                            description:
                                                'Truncate current application logs and remove old log files?',
                                            onConfirmRun: () => clearBackendTarget('logs'),
                                            title: 'Clear Application Logs',
                                        })
                                    }
                                    size="compact-md"
                                    variant="default"
                                >
                                    Clear Logs
                                </Button>
                            </div>
                        </div>
                    </Stack>
                </Tabs.Panel>
            </Tabs>
        </div>
    );
};

export function openSystemMonitorModal(): void {
    openModal({
        children: <SystemMonitorDashboard />,
        id: SYSTEM_MONITOR_MODAL_ID,
        size: 'min(94vw, 1180px)',
        title: 'System Storage & Performance Monitor',
    });
}
