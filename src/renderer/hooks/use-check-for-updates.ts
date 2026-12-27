import isElectron from 'is-electron';
import { useEffect, useRef, useState } from 'react';

import { IS_BETA_BUILD, useAppUpdater } from '/@/renderer/hooks/use-app-updater';
import { parseVersionFromTag, useGithubLatestRelease } from '/@/renderer/hooks/use-github-releases';
import { useAppStore, useWindowSettings } from '/@/renderer/store';
import { useAccessStore, useAnalyticsPublicHandle } from '/@/renderer/store/access.store';
import { logger } from '/@/renderer/utils/logger';

// 6 hours fallback interval
const CHECK_FOR_UPDATES_INTERVAL_MS = 6 * 60 * 60 * 1000;
const WS_PING_INTERVAL_MS = 5 * 60 * 1000;
const WS_BACKOFF_STEPS_MS = [5_000, 15_000, 30_000, 60_000, 180_000, 300_000] as const;
const PUSH_CHECK_INITIAL_DELAY_MS = 2_000;
const PUSH_CHECK_CDN_RETRY_MS = 12_000;

const compiledAnalyticsUrl =
    typeof __OX_ANALYTICS_URL__ !== 'undefined' ? __OX_ANALYTICS_URL__ : '';

interface ParsedVersion {
    core: [number, number, number];
    prerelease: Array<number | string>;
}

interface ReleasePushMessage {
    channel?: string;
    disabled?: boolean;
    publishedAt?: number;
    type?: string;
    version?: string;
}

export function closeWebSocketSafely(
    socket: null | Pick<WebSocket, 'addEventListener' | 'close' | 'readyState'>,
): void {
    if (!socket) {
        return;
    }
    if (socket.readyState === WebSocket.OPEN) {
        try {
            socket.close();
        } catch {
            // Ignore close errors during unmount
        }
        return;
    }
    if (socket.readyState === WebSocket.CONNECTING) {
        socket.addEventListener(
            'open',
            () => {
                try {
                    socket.close();
                } catch {
                    // Ignore close errors on stale socket
                }
            },
            { once: true },
        );
    }
}

export function isNewerBetaVersion(candidate: string, current: string): boolean {
    const a = parseSemver(candidate);
    const b = parseSemver(current);
    if (!a || !b) {
        return false;
    }

    for (let i = 0; i < 3; i += 1) {
        if (a.core[i] !== b.core[i]) {
            return a.core[i] > b.core[i];
        }
    }

    if (a.prerelease.length === 0 && b.prerelease.length === 0) {
        return false;
    }
    if (a.prerelease.length === 0) {
        return true;
    }
    if (b.prerelease.length === 0) {
        return false;
    }

    const len = Math.max(a.prerelease.length, b.prerelease.length);
    for (let i = 0; i < len; i += 1) {
        const partA = a.prerelease[i];
        const partB = b.prerelease[i];
        if (partA === undefined) return false;
        if (partB === undefined) return true;
        if (partA === partB) continue;

        const aNum = typeof partA === 'number';
        const bNum = typeof partB === 'number';
        if (aNum && bNum) return partA > partB;
        if (aNum) return false;
        if (bNum) return true;
        return partA > partB;
    }

    return false;
}

export function toUpdateWsUrl(
    baseUrl: string,
    channel: 'beta' | 'latest' = 'beta',
    handle?: null | string,
): null | string {
    const trimmed = baseUrl.trim().replace(/\/+$/, '');
    if (!trimmed) {
        return null;
    }
    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === 'https:') {
            parsed.protocol = 'wss:';
        } else if (parsed.protocol === 'http:') {
            parsed.protocol = 'ws:';
        } else {
            return null;
        }
        parsed.pathname = `${parsed.pathname.replace(/\/+$/, '')}/v1/updates/ws`;
        const params = new URLSearchParams({ channel });
        const cleanHandle = handle?.trim().toLowerCase() ?? '';
        if (/^ox-[0-9a-f]{8}$/.test(cleanHandle)) {
            params.set('handle', cleanHandle);
        }
        parsed.search = `?${params.toString()}`;
        return parsed.toString();
    } catch {
        return null;
    }
}

export const useCheckForUpdates = () => {
    const setLatestVersion = useAppStore((state) => state.actions.setLatestVersion);
    const { disableAutoUpdate } = useWindowSettings();
    const { checkForUpdates, state } = useAppUpdater();
    const publicHandle = useAnalyticsPublicHandle();
    const isWindowsStoreBuild = isElectron() && Boolean(window.api.utils?.isWindowsStore?.());
    const [accessLoaded, setAccessLoaded] = useState(
        () => !isElectron() || isWindowsStoreBuild || !window.api?.utils?.getAnalyticsAccess,
    );
    const lastPushVersionRef = useRef<string>('');
    const currentVersionRef = useRef(state.currentVersion);
    currentVersionRef.current = state.currentVersion;

    const query = useGithubLatestRelease({
        enabled: !IS_BETA_BUILD && !isWindowsStoreBuild,
        refetchInterval: CHECK_FOR_UPDATES_INTERVAL_MS,
        refetchIntervalInBackground: true,
    });

    useEffect(() => {
        if (!IS_BETA_BUILD && !isWindowsStoreBuild && query.data) {
            setLatestVersion(parseVersionFromTag(query.data.tag_name));
        }
    }, [isWindowsStoreBuild, query.data, setLatestVersion]);

    useEffect(() => {
        if (!IS_BETA_BUILD || !isElectron() || disableAutoUpdate || isWindowsStoreBuild) {
            return undefined;
        }

        const interval = setInterval(() => {
            void checkForUpdates();
        }, CHECK_FOR_UPDATES_INTERVAL_MS);

        return () => clearInterval(interval);
    }, [checkForUpdates, disableAutoUpdate, isWindowsStoreBuild]);

    useEffect(() => {
        if (!isElectron() || isWindowsStoreBuild || !window.api?.utils?.getAnalyticsAccess) {
            return undefined;
        }

        let active = true;
        const setAccessState = useAccessStore.getState().setAccessState;
        void window.api.utils
            .getAnalyticsAccess()
            .then((initial) => {
                setAccessState(initial);
            })
            .catch(() => {
                // Keep default enabled state if IPC unavailable
            })
            .finally(() => {
                if (active) {
                    setAccessLoaded(true);
                }
            });

        const unsubscribe = window.api.utils.onAnalyticsAccessChange((next) => {
            setAccessState(next);
        });
        return () => {
            active = false;
            unsubscribe();
        };
    }, [isWindowsStoreBuild]);

    useEffect(() => {
        if (
            !accessLoaded ||
            !IS_BETA_BUILD ||
            !isElectron() ||
            disableAutoUpdate ||
            isWindowsStoreBuild
        ) {
            return undefined;
        }

        const wsUrl = toUpdateWsUrl(compiledAnalyticsUrl, 'beta', publicHandle);
        if (!wsUrl || typeof WebSocket === 'undefined') {
            return undefined;
        }

        let disposed = false;
        let ws: null | WebSocket = null;
        let reconnectAttempt = 0;
        let reconnectTimer: null | ReturnType<typeof setTimeout> = null;
        let pingTimer: null | ReturnType<typeof setInterval> = null;
        let pushCheckTimer: null | ReturnType<typeof setTimeout> = null;
        let cdnRetryTimer: null | ReturnType<typeof setTimeout> = null;

        const clearPing = () => {
            if (pingTimer) {
                clearInterval(pingTimer);
                pingTimer = null;
            }
        };

        const clearReconnect = () => {
            if (reconnectTimer) {
                clearTimeout(reconnectTimer);
                reconnectTimer = null;
            }
        };

        const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false;
        const isHidden = () => typeof document !== 'undefined' && Boolean(document.hidden);

        const scheduleReconnect = () => {
            if (disposed || !isOnline() || isHidden()) return;
            clearReconnect();
            const baseDelay =
                WS_BACKOFF_STEPS_MS[Math.min(reconnectAttempt, WS_BACKOFF_STEPS_MS.length - 1)];
            reconnectAttempt += 1;
            const jitter = 0.8 + Math.random() * 0.4;
            reconnectTimer = setTimeout(connect, Math.round(baseDelay * jitter));
        };

        const handleReleasePush = (version: string) => {
            const cleanVersion = version.trim().replace(/^v/, '');
            if (!cleanVersion || !isNewerBetaVersion(cleanVersion, currentVersionRef.current)) {
                return;
            }
            if (lastPushVersionRef.current === cleanVersion) {
                return;
            }
            lastPushVersionRef.current = cleanVersion;

            if (pushCheckTimer) clearTimeout(pushCheckTimer);
            if (cdnRetryTimer) clearTimeout(cdnRetryTimer);

            pushCheckTimer = setTimeout(() => {
                pushCheckTimer = null;
                void checkForUpdates().then((result) => {
                    if (disposed || result?.updateAvailable) {
                        return;
                    }
                    // Retry once in case GitHub CDN is still propagating latest-beta.yml
                    cdnRetryTimer = setTimeout(() => {
                        cdnRetryTimer = null;
                        if (!disposed) {
                            void checkForUpdates();
                        }
                    }, PUSH_CHECK_CDN_RETRY_MS);
                });
            }, PUSH_CHECK_INITIAL_DELAY_MS);
        };

        const connect = () => {
            if (disposed || !isOnline() || isHidden()) return;
            clearReconnect();
            clearPing();

            try {
                ws = new WebSocket(wsUrl);
            } catch (err) {
                logger.debug('Update push socket creation failed', { error: String(err) });
                scheduleReconnect();
                return;
            }

            const socket = ws;

            socket.addEventListener('open', () => {
                if (disposed || ws !== socket) return;
                reconnectAttempt = 0;
                if (!isHidden()) {
                    pingTimer = setInterval(() => {
                        if (socket.readyState === WebSocket.OPEN && isOnline() && !isHidden()) {
                            socket.send('ping');
                        }
                    }, WS_PING_INTERVAL_MS);
                }
            });

            socket.addEventListener('message', (event) => {
                if (disposed || typeof event.data !== 'string' || event.data === 'pong') {
                    return;
                }
                try {
                    const parsed = JSON.parse(event.data) as ReleasePushMessage;
                    if (parsed.type === 'release' && typeof parsed.version === 'string') {
                        handleReleasePush(parsed.version);
                    } else if (parsed.type === 'access' && typeof parsed.disabled === 'boolean') {
                        window.api.utils?.setAnalyticsAccessFromPush?.(parsed.disabled);
                        useAccessStore.getState().setAccessState({
                            disabled: parsed.disabled,
                            publicHandle: useAccessStore.getState().publicHandle,
                        });
                    }
                } catch {
                    // Ignore malformed push frames
                }
            });

            socket.addEventListener('close', () => {
                if (ws === socket) {
                    ws = null;
                }
                clearPing();
                scheduleReconnect();
            });

            socket.addEventListener('error', () => {
                try {
                    socket.close();
                } catch {
                    // Ignore close error on broken socket
                }
            });
        };

        const ensureConnected = () => {
            if (disposed || !isOnline() || isHidden()) return;
            if (!ws || ws.readyState === WebSocket.CLOSED || ws.readyState === WebSocket.CLOSING) {
                reconnectAttempt = 0;
                connect();
            } else if (ws.readyState === WebSocket.OPEN && !pingTimer) {
                const activeSocket = ws;
                pingTimer = setInterval(() => {
                    if (activeSocket.readyState === WebSocket.OPEN && isOnline() && !isHidden()) {
                        activeSocket.send('ping');
                    }
                }, WS_PING_INTERVAL_MS);
            }
        };

        const handleOnline = () => {
            ensureConnected();
        };

        const handleOffline = () => {
            clearReconnect();
            clearPing();
        };

        const handleVisibilityChange = () => {
            if (isHidden()) {
                clearReconnect();
                clearPing();
                return;
            }
            ensureConnected();
        };

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);
        document.addEventListener('visibilitychange', handleVisibilityChange);
        connect();

        return () => {
            disposed = true;
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
            document.removeEventListener('visibilitychange', handleVisibilityChange);
            clearReconnect();
            clearPing();
            if (pushCheckTimer) clearTimeout(pushCheckTimer);
            if (cdnRetryTimer) clearTimeout(cdnRetryTimer);
            if (ws) {
                closeWebSocketSafely(ws);
                ws = null;
            }
        };
    }, [accessLoaded, checkForUpdates, disableAutoUpdate, isWindowsStoreBuild, publicHandle]);

    return query;
};

function parseSemver(raw: string): null | ParsedVersion {
    const cleaned = raw.trim().replace(/^v/, '');
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(cleaned);
    if (!match) {
        return null;
    }
    const core: [number, number, number] = [Number(match[1]), Number(match[2]), Number(match[3])];
    const prerelease = match[4]
        ? match[4].split('.').map((part) => (/^\d+$/.test(part) ? Number(part) : part))
        : [];
    return { core, prerelease };
}
