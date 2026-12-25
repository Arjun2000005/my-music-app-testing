import { onlineManager } from '@tanstack/react-query';
import { createWithEqualityFn } from 'zustand/traditional';

import { toast } from '/@/shared/components/toast/toast';

export type NetworkSource = 'browser' | 'request';

export interface NetworkState {
    actions: {
        checkConnection: () => Promise<boolean>;
        setOnline: (online: boolean, source: NetworkSource) => void;
    };
    isChecking: boolean;
    isOnline: boolean;
    lastChangedAt: number;
    source: NetworkSource;
}

const NETWORK_ERROR_CODES = new Set([
    'EAI_AGAIN',
    'ECONNABORTED',
    'ECONNREFUSED',
    'ENETUNREACH',
    'ENOTFOUND',
    'ERR_INTERNET_DISCONNECTED',
    'ERR_NETWORK',
    'ETIMEDOUT',
]);

const CONNECTIVITY_PROBE_URL = 'https://clients3.google.com/generate_204';
const CONNECTIVITY_PROBE_TIMEOUT_MS = 4000;
const OFFLINE_TOAST_COOLDOWN_MS = 1800;

let lastOfflineToastAt = 0;

export function isLocalSongId(id?: null | string): boolean {
    return Boolean(id && id.startsWith('local_'));
}

export function isNetworkUnreachableError(error: unknown): boolean {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return true;
    }
    if (!error || typeof error !== 'object') {
        return false;
    }

    const err = error as {
        code?: string;
        message?: string;
        name?: string;
        response?: { status?: number };
    };

    if (err.name === 'CanceledError' || err.name === 'AbortError') {
        return false;
    }
    if (err.code && NETWORK_ERROR_CODES.has(err.code)) {
        return true;
    }
    if (!err.response && typeof err.message === 'string') {
        const msg = err.message.toLowerCase();
        if (
            msg.includes('network error') ||
            msg.includes('failed to fetch') ||
            msg.includes('err_internet_disconnected') ||
            msg.includes('enotfound') ||
            msg.includes('eai_again') ||
            msg.includes('timeout')
        ) {
            return true;
        }
    }
    return false;
}

function getBrowserOnline(): boolean {
    return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

export const useNetworkStore = createWithEqualityFn<NetworkState>()((set, get) => ({
    actions: {
        checkConnection: async () => {
            if (!getBrowserOnline()) {
                get().actions.setOnline(false, 'browser');
                return false;
            }
            if (get().isChecking) {
                return get().isOnline;
            }
            set({ isChecking: true });
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), CONNECTIVITY_PROBE_TIMEOUT_MS);
            try {
                await fetch(CONNECTIVITY_PROBE_URL, {
                    cache: 'no-store',
                    method: 'GET',
                    mode: 'no-cors',
                    signal: controller.signal,
                });
                get().actions.setOnline(true, 'request');
                return true;
            } catch {
                get().actions.setOnline(false, 'request');
                return false;
            } finally {
                clearTimeout(timer);
                set({ isChecking: false });
            }
        },
        setOnline: (online, source) => {
            const prev = get().isOnline;
            onlineManager.setOnline(online);
            if (prev === online) {
                return;
            }
            set({
                isOnline: online,
                lastChangedAt: Date.now(),
                source,
            });
            if (online) {
                toast.success({ message: 'Back online' });
            }
        },
    },
    isChecking: false,
    isOnline: getBrowserOnline(),
    lastChangedAt: Date.now(),
    source: 'browser',
}));

export function initNetworkListeners(): () => void {
    if (typeof window === 'undefined') {
        return () => {};
    }

    const syncInitial = () => {
        const browserOnline = getBrowserOnline();
        onlineManager.setOnline(browserOnline);
        if (!browserOnline) {
            useNetworkStore.setState({
                isOnline: false,
                lastChangedAt: Date.now(),
                source: 'browser',
            });
        } else {
            // Confirm real WAN access quietly if booted on questionable Wi-Fi
            void useNetworkStore.getState().actions.checkConnection();
        }
    };

    const handleOffline = () => {
        useNetworkStore.getState().actions.setOnline(false, 'browser');
    };

    const handleOnline = () => {
        void useNetworkStore.getState().actions.checkConnection();
    };

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);
    syncInitial();

    return () => {
        window.removeEventListener('offline', handleOffline);
        window.removeEventListener('online', handleOnline);
    };
}

export function isOfflineNow(): boolean {
    return !useNetworkStore.getState().isOnline || !getBrowserOnline();
}

export function markUpstreamFailure(error: unknown): void {
    if (isNetworkUnreachableError(error)) {
        useNetworkStore.getState().actions.setOnline(false, 'request');
    }
}

export function markUpstreamSuccess(): void {
    if (!useNetworkStore.getState().isOnline) {
        useNetworkStore.getState().actions.setOnline(true, 'request');
    }
}

export function showOfflinePlayToast(message = 'Offline - only local music can play'): void {
    const now = Date.now();
    if (now - lastOfflineToastAt < OFFLINE_TOAST_COOLDOWN_MS) {
        return;
    }
    lastOfflineToastAt = now;
    toast.warn({ message });
}

export function useIsOnline(): boolean {
    return useNetworkStore((state) => state.isOnline);
}
