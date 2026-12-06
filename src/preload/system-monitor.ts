import { ipcRenderer } from 'electron';

import type {
    CacheLimitsConfig,
    ClearCacheResult,
    ClearCacheTarget,
    MonitorHistoryPoint,
    PerformanceSnapshot,
    StorageExplorerEntry,
    StorageScanResult,
} from '../shared/types/system-monitor';

const getStorage = (opts?: { forceRefresh?: boolean }): Promise<StorageScanResult> => {
    return ipcRenderer.invoke('system-monitor:get-storage', opts);
};

const getMetrics = (): Promise<PerformanceSnapshot> => {
    return ipcRenderer.invoke('system-monitor:get-metrics');
};

const getHistory = (): Promise<MonitorHistoryPoint[]> => {
    return ipcRenderer.invoke('system-monitor:get-history');
};

const listDirectory = (dirPath: string): Promise<StorageExplorerEntry[]> => {
    return ipcRenderer.invoke('system-monitor:list-dir', dirPath);
};

const openPath = (targetPath: string): Promise<{ error?: string; ok: boolean }> => {
    return ipcRenderer.invoke('system-monitor:open-path', targetPath);
};

const getLimits = (): Promise<CacheLimitsConfig> => {
    return ipcRenderer.invoke('system-monitor:get-limits');
};

const setLimits = (limits: Partial<CacheLimitsConfig>): Promise<CacheLimitsConfig> => {
    return ipcRenderer.invoke('system-monitor:set-limits', limits);
};

const clearCache = (target: ClearCacheTarget): Promise<ClearCacheResult> => {
    return ipcRenderer.invoke('system-monitor:clear-cache', target);
};

export const systemMonitor = {
    clearCache,
    getHistory,
    getLimits,
    getMetrics,
    getStorage,
    listDirectory,
    openPath,
    setLimits,
};
