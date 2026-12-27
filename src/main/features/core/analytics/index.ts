import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';

export interface AnalyticsClientDeps {
    allowInsecureHttp?: boolean;
    appVersion: string;
    baseUrl: string;
    fetchImpl?: typeof fetch;
    logDebug?: (message: string, meta?: Record<string, unknown>) => void;
    logWarn?: (message: string, meta?: Record<string, unknown>) => void;
    now?: () => number;
    onAccessChange?: (state: { accessDisabled: boolean; publicHandle: null | string }) => void;
    onCredentialsChange?: (creds: AnalyticsUninstallCredentials | null) => void;
    osInfo?: () => { os: AnalyticsOs; osVersion: string };
    store: AnalyticsStoreAdapter;
}

export type AnalyticsOs = 'Linux' | 'macOS' | 'Other' | 'Windows';
export type AnalyticsPingEvent = 'heartbeat' | 'launch' | 'playback' | 'stop';

export interface AnalyticsStoreAdapter {
    delete: (key: string) => void;
    get: (key: string) => unknown;
    set: (key: string, value: unknown) => void;
}

export interface AnalyticsUninstallCredentials {
    baseUrl: string;
    installId: string;
    token: string;
}

export const ANALYTICS_STORE_KEYS = {
    accessDisabled: 'analytics_access_disabled',
    deviceToken: 'analytics_device_token',
    enabled: 'analytics_enabled',
    installId: 'analytics_install_id',
    nickname: 'analytics_nickname',
    publicHandle: 'analytics_public_handle',
} as const;

const PUBLIC_HANDLE_REGEX = /^ox-[0-9a-f]{8}$/;
const SAFE_TOKEN_REGEX = /^[A-Za-z0-9_-]{32,256}$/;

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/g;

const LAUNCH_DELAY_MS = 8_000;
const PLAYBACK_DEBOUNCE_MS = 5_000;
const DEFAULT_HEARTBEAT_SEC = 600;
const MIN_HEARTBEAT_SEC = 60;
const MAX_HEARTBEAT_SEC = 3_600;
const NORMAL_TIMEOUT_MS = 5_000;
const QUIT_TIMEOUT_MS = 1_500;
const LAUNCH_DEDUP_MS = 10 * 60_000;
const BACKOFF_STEPS_MS = [2 * 60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000];

let cachedLinuxVersion: null | string = null;

export function createAnalyticsClient(deps: AnalyticsClientDeps) {
    const baseUrl = normalizeBaseUrl(deps.baseUrl, Boolean(deps.allowInsecureHttp));
    const fetchFn = deps.fetchImpl ?? fetch;
    const getNow = deps.now ?? (() => Date.now());
    const getOsInfo = deps.osInfo ?? resolveAnalyticsOsInfo;
    const logDebug = deps.logDebug ?? (() => {});
    const logWarn = deps.logWarn ?? (() => {});
    const onAccessChange = deps.onAccessChange ?? (() => {});
    const onCredentialsChange = deps.onCredentialsChange ?? (() => {});

    const syncUninstallMarker = () => {
        const installId = getStoredInstallId();
        const token = getStoredToken();
        if (isEnabled() && installId && token) {
            onCredentialsChange({ baseUrl, installId, token });
        } else {
            onCredentialsChange(null);
        }
    };

    let launchTimer: null | ReturnType<typeof setTimeout> = null;
    let playbackDebounceTimer: null | ReturnType<typeof setTimeout> = null;
    let heartbeatTimer: null | ReturnType<typeof setInterval> = null;
    let retryTimer: null | ReturnType<typeof setTimeout> = null;

    let isPlaying = false;
    let isSuspended = false;
    let inFlight = false;
    let pendingSync: null | { event: AnalyticsPingEvent; force: boolean } = null;
    let heartbeatIntervalSec = DEFAULT_HEARTBEAT_SEC;
    let backoffLevel = 0;
    let nextAllowedAtMs = 0;

    let lastSent: null | {
        dayUtc: string;
        isPlaying: boolean;
        nickname: null | string;
        sentAt: number;
    } = null;

    const isConfigured = () => baseUrl.length > 0;
    const isEnabled = () =>
        isConfigured() && deps.store.get(ANALYTICS_STORE_KEYS.enabled) !== false;

    const getStoredInstallId = (): null | string => {
        const raw = deps.store.get(ANALYTICS_STORE_KEYS.installId);
        return typeof raw === 'string' && UUID_V4_REGEX.test(raw) ? raw : null;
    };

    const getStoredToken = (): null | string => {
        const raw = deps.store.get(ANALYTICS_STORE_KEYS.deviceToken);
        return typeof raw === 'string' && SAFE_TOKEN_REGEX.test(raw) ? raw : null;
    };

    const getStoredNickname = (): null | string =>
        sanitizeAnalyticsNickname(deps.store.get(ANALYTICS_STORE_KEYS.nickname));

    const getStoredPublicHandle = (): null | string => {
        const raw = deps.store.get(ANALYTICS_STORE_KEYS.publicHandle);
        if (typeof raw !== 'string') return null;
        const normalized = raw.trim().toLowerCase();
        return PUBLIC_HANDLE_REGEX.test(normalized) ? normalized : null;
    };

    const getStoredAccessDisabled = (): boolean =>
        deps.store.get(ANALYTICS_STORE_KEYS.accessDisabled) === true;

    const getAccessState = () => ({
        accessDisabled: getStoredAccessDisabled(),
        publicHandle: getStoredPublicHandle(),
    });

    const emitAccessState = () => {
        onAccessChange(getAccessState());
    };

    const setPublicHandle = (raw: unknown) => {
        if (typeof raw !== 'string') return;
        const normalized = raw.trim().toLowerCase();
        if (!PUBLIC_HANDLE_REGEX.test(normalized)) return;
        if (getStoredPublicHandle() === normalized) return;
        deps.store.set(ANALYTICS_STORE_KEYS.publicHandle, normalized);
        emitAccessState();
    };

    const setAccessDisabled = (disabled: boolean) => {
        const next = Boolean(disabled);
        if (getStoredAccessDisabled() === next) return;
        deps.store.set(ANALYTICS_STORE_KEYS.accessDisabled, next);
        emitAccessState();
    };

    const clearTimers = () => {
        pendingSync = null;
        if (launchTimer) {
            clearTimeout(launchTimer);
            launchTimer = null;
        }
        if (playbackDebounceTimer) {
            clearTimeout(playbackDebounceTimer);
            playbackDebounceTimer = null;
        }
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
        }
        if (retryTimer) {
            clearTimeout(retryTimer);
            retryTimer = null;
        }
    };

    const clearLocalCredentials = () => {
        deps.store.delete(ANALYTICS_STORE_KEYS.installId);
        deps.store.delete(ANALYTICS_STORE_KEYS.deviceToken);
        lastSent = null;
        onCredentialsChange(null);
    };

    const recordFailure = () => {
        const delay = BACKOFF_STEPS_MS[Math.min(backoffLevel, BACKOFF_STEPS_MS.length - 1)];
        backoffLevel = Math.min(backoffLevel + 1, BACKOFF_STEPS_MS.length);
        nextAllowedAtMs = getNow() + delay;
    };

    const recordSuccess = () => {
        backoffLevel = 0;
        nextAllowedAtMs = 0;
        if (retryTimer) {
            clearTimeout(retryTimer);
            retryTimer = null;
        }
    };

    const scheduleRetry = (event: AnalyticsPingEvent, delayMs: number) => {
        if (!isEnabled() || isSuspended || event === 'launch' || retryTimer) {
            return;
        }
        const boundedDelay = Math.max(1_000, delayMs);
        retryTimer = setTimeout(() => {
            retryTimer = null;
            if (!isEnabled() || isSuspended) {
                return;
            }
            const resolvedEvent: AnalyticsPingEvent = isPlaying
                ? event === 'heartbeat'
                    ? 'heartbeat'
                    : 'playback'
                : 'stop';
            void sendPing(resolvedEvent);
        }, boundedDelay);
        retryTimer.unref?.();
    };

    const syncHeartbeatTimer = () => {
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
        }
        if (!isEnabled() || !isPlaying || isSuspended) {
            return;
        }
        heartbeatTimer = setInterval(() => {
            void sendPing('heartbeat');
        }, heartbeatIntervalSec * 1000);
        heartbeatTimer.unref?.();
    };

    const postJson = async (
        path: string,
        body: Record<string, unknown>,
        headers: Record<string, string>,
        timeoutMs: number,
    ): Promise<null | Response> => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
            return await fetchFn(`${baseUrl}${path}`, {
                body: JSON.stringify(body),
                headers: {
                    'content-type': 'application/json',
                    ...headers,
                },
                method: 'POST',
                signal: controller.signal,
            });
        } catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            logDebug('Analytics request failed', { error, path });
            logWarn('Analytics request failed', { error, path });
            return null;
        } finally {
            clearTimeout(timer);
        }
    };

    const ensureRegistered = async (timeoutMs: number): Promise<boolean> => {
        if (getStoredInstallId() && getStoredToken()) {
            return true;
        }
        const installId = getStoredInstallId() ?? randomUUID();
        deps.store.set(ANALYTICS_STORE_KEYS.installId, installId);

        const osMeta = getOsInfo();
        const nickname = getStoredNickname();
        const res = await postJson(
            '/v1/register',
            {
                appVersion: deps.appVersion,
                installId,
                nickname,
                os: osMeta.os,
                osVersion: osMeta.osVersion,
            },
            {},
            timeoutMs,
        );
        if (!res) {
            recordFailure();
            return false;
        }
        if (res.status === 409) {
            // Rare collision or lost token: rotate to a fresh anonymous UUID once
            logWarn('Analytics registration conflicted; rotating install id', {
                path: '/v1/register',
                status: res.status,
            });
            deps.store.set(ANALYTICS_STORE_KEYS.installId, randomUUID());
            recordFailure();
            return false;
        }
        if (!res.ok) {
            logWarn('Analytics registration failed', {
                path: '/v1/register',
                status: res.status,
            });
            recordFailure();
            return false;
        }

        try {
            const data = (await res.json()) as {
                deviceToken?: string;
                nextHeartbeatSec?: number;
                publicHandle?: string;
            };
            if (typeof data.deviceToken !== 'string' || !SAFE_TOKEN_REGEX.test(data.deviceToken)) {
                recordFailure();
                return false;
            }
            if (!isEnabled()) {
                return false;
            }
            deps.store.set(ANALYTICS_STORE_KEYS.deviceToken, data.deviceToken);
            if (data.publicHandle) {
                setPublicHandle(data.publicHandle);
            }
            syncUninstallMarker();
            const nextSec = clampHeartbeatSec(data.nextHeartbeatSec);
            if (nextSec !== null && nextSec !== heartbeatIntervalSec) {
                heartbeatIntervalSec = nextSec;
                syncHeartbeatTimer();
            }
            const nowMs = getNow();
            lastSent = {
                dayUtc: new Date(nowMs).toISOString().slice(0, 10),
                isPlaying: false,
                nickname,
                sentAt: nowMs,
            };
            recordSuccess();
            return true;
        } catch {
            recordFailure();
            return false;
        }
    };

    const queuePendingSync = (event: AnalyticsPingEvent, force = true) => {
        if (!pendingSync) {
            pendingSync = { event, force };
            return;
        }
        pendingSync = {
            event: event === 'launch' ? pendingSync.event : event,
            force: pendingSync.force || force,
        };
    };

    const sendPing = async (
        event: AnalyticsPingEvent,
        options: { force?: boolean; immediate?: boolean; timeoutMs?: number } = {},
    ): Promise<void> => {
        if (!isEnabled() || isSuspended) {
            return;
        }
        const nowMs = getNow();
        if (!options.force && nowMs < nextAllowedAtMs) {
            if (!options.immediate) {
                scheduleRetry(event, nextAllowedAtMs - nowMs);
            }
            return;
        }
        if (inFlight && !options.immediate) {
            queuePendingSync(event, Boolean(options.force));
            return;
        }

        const todayUtc = new Date(nowMs).toISOString().slice(0, 10);
        const nickname = getStoredNickname();
        const playingState = event === 'stop' ? false : isPlaying;

        if (
            !options.force &&
            event === 'launch' &&
            lastSent &&
            lastSent.dayUtc === todayUtc &&
            lastSent.isPlaying === playingState &&
            lastSent.nickname === nickname &&
            nowMs - lastSent.sentAt < LAUNCH_DEDUP_MS
        ) {
            return;
        }

        if (!options.immediate) {
            inFlight = true;
        }
        try {
            const timeoutMs = options.timeoutMs ?? NORMAL_TIMEOUT_MS;
            const registered = await ensureRegistered(timeoutMs);
            if (!registered || !isEnabled()) {
                if (!options.immediate && isEnabled() && nextAllowedAtMs > getNow()) {
                    scheduleRetry(event, nextAllowedAtMs - getNow());
                }
                return;
            }
            if (
                event === 'launch' &&
                !playingState &&
                lastSent &&
                lastSent.nickname === nickname &&
                nowMs - lastSent.sentAt < 2_000
            ) {
                return;
            }

            const installId = getStoredInstallId();
            const token = getStoredToken();
            if (!installId || !token) {
                return;
            }

            const osMeta = getOsInfo();
            const res = await postJson(
                '/v1/ping',
                {
                    appVersion: deps.appVersion,
                    event,
                    isPlaying: playingState,
                    nickname,
                    os: osMeta.os,
                    osVersion: osMeta.osVersion,
                },
                {
                    authorization: `Bearer ${token}`,
                    'x-install-id': installId,
                },
                timeoutMs,
            );

            if (!res) {
                recordFailure();
                if (!options.immediate) {
                    scheduleRetry(event, nextAllowedAtMs - getNow());
                }
                return;
            }
            if (res.status === 401 || res.status === 404) {
                // Server record deleted, expired, or token mismatched: reset for clean re-register
                logWarn('Analytics ping rejected; resetting credentials', {
                    path: '/v1/ping',
                    status: res.status,
                });
                clearLocalCredentials();
                recordFailure();
                if (!options.immediate) {
                    scheduleRetry(event, nextAllowedAtMs - getNow());
                }
                return;
            }
            if (res.status === 429 || res.status >= 500) {
                logWarn('Analytics ping failed', {
                    path: '/v1/ping',
                    status: res.status,
                });
                recordFailure();
                if (!options.immediate) {
                    scheduleRetry(event, nextAllowedAtMs - getNow());
                }
                return;
            }
            if (!res.ok) {
                logWarn('Analytics ping returned non-OK status', {
                    path: '/v1/ping',
                    status: res.status,
                });
                return;
            }
            if (res.ok) {
                const remoteHandle = res.headers.get('x-public-handle');
                if (remoteHandle) {
                    setPublicHandle(remoteHandle);
                }
                const remoteDisabled = res.headers.get('x-access-disabled');
                if (remoteDisabled === '1' || remoteDisabled === '0') {
                    setAccessDisabled(remoteDisabled === '1');
                }
                const remoteInterval = clampHeartbeatSec(res.headers.get('x-heartbeat-interval'));
                if (remoteInterval !== null && remoteInterval !== heartbeatIntervalSec) {
                    heartbeatIntervalSec = remoteInterval;
                    syncHeartbeatTimer();
                }
                lastSent = {
                    dayUtc: todayUtc,
                    isPlaying: playingState,
                    nickname,
                    sentAt: getNow(),
                };
                recordSuccess();
            }
        } finally {
            if (!options.immediate) {
                inFlight = false;
                if (pendingSync && isEnabled() && !isSuspended) {
                    const next = pendingSync;
                    pendingSync = null;
                    // Re-read current playback state so rapid pause/play never sends stale status
                    const resolvedEvent: AnalyticsPingEvent = isPlaying
                        ? next.event === 'heartbeat'
                            ? 'heartbeat'
                            : 'playback'
                        : next.event === 'launch'
                          ? 'launch'
                          : 'stop';
                    void sendPing(resolvedEvent, { force: next.force });
                }
            }
        }
    };

    const start = () => {
        if (!isEnabled()) {
            onCredentialsChange(null);
            return;
        }
        if (getStoredInstallId() && getStoredToken()) {
            syncUninstallMarker();
        }
        if (launchTimer) {
            clearTimeout(launchTimer);
        }
        launchTimer = setTimeout(() => {
            launchTimer = null;
            void sendPing('launch');
        }, LAUNCH_DELAY_MS);
        launchTimer.unref?.();
        syncHeartbeatTimer();
    };

    const setEnabled = async (nextEnabled: boolean): Promise<boolean> => {
        const normalized = Boolean(nextEnabled);
        deps.store.set(ANALYTICS_STORE_KEYS.enabled, normalized);

        if (!normalized) {
            clearTimers();
            const installId = getStoredInstallId();
            const token = getStoredToken();
            clearLocalCredentials();

            if (isConfigured() && installId && token) {
                await postJson(
                    '/v1/opt-out',
                    {},
                    {
                        authorization: `Bearer ${token}`,
                        'x-install-id': installId,
                    },
                    NORMAL_TIMEOUT_MS,
                );
            }
            return false;
        }

        if (!isConfigured()) {
            return false;
        }
        recordSuccess();
        syncHeartbeatTimer();
        if (!isSuspended) {
            await sendPing(isPlaying ? 'playback' : 'launch', { force: true });
        }
        return true;
    };

    const setPlaying = (playing: boolean) => {
        // Active playback IPC proves the machine is awake even if Linux missed powerMonitor resume
        const wokeFromSuspend = isSuspended;
        if (wokeFromSuspend) {
            isSuspended = false;
            syncHeartbeatTimer();
        }
        if (playing === isPlaying) {
            if (wokeFromSuspend && isEnabled() && isPlaying) {
                void sendPing('playback');
            }
            return;
        }
        isPlaying = playing;
        syncHeartbeatTimer();

        if (!isEnabled()) {
            return;
        }
        if (playbackDebounceTimer) {
            clearTimeout(playbackDebounceTimer);
        }
        playbackDebounceTimer = setTimeout(() => {
            playbackDebounceTimer = null;
            void sendPing(isPlaying ? 'playback' : 'stop');
        }, PLAYBACK_DEBOUNCE_MS);
        playbackDebounceTimer.unref?.();
    };

    const setNickname = (rawNickname: unknown) => {
        const sanitized = sanitizeAnalyticsNickname(rawNickname);
        const prev = getStoredNickname();
        if (sanitized === prev) {
            return;
        }
        if (sanitized) {
            deps.store.set(ANALYTICS_STORE_KEYS.nickname, sanitized);
        } else {
            deps.store.delete(ANALYTICS_STORE_KEYS.nickname);
        }
        if (isEnabled() && !isSuspended) {
            if (inFlight) {
                queuePendingSync(isPlaying ? 'playback' : 'launch', true);
                return;
            }
            void sendPing(isPlaying ? 'playback' : 'launch', { force: true });
        }
    };

    const onSuspend = () => {
        isSuspended = true;
        if (heartbeatTimer) {
            clearInterval(heartbeatTimer);
            heartbeatTimer = null;
        }
        if (retryTimer) {
            clearTimeout(retryTimer);
            retryTimer = null;
        }
    };

    const onResume = () => {
        const wasSuspended = isSuspended;
        isSuspended = false;
        syncHeartbeatTimer();
        if (wasSuspended && isEnabled() && isPlaying) {
            void sendPing('heartbeat');
        }
    };

    const stop = () => {
        clearTimers();
        if (!isEnabled() || !getStoredToken()) {
            return;
        }
        if (isPlaying) {
            isPlaying = false;
            void sendPing('stop', { force: true, immediate: true, timeoutMs: QUIT_TIMEOUT_MS });
        }
    };

    const checkAccess = async () => {
        if (!isEnabled()) {
            return getAccessState();
        }
        await sendPing(isPlaying ? 'heartbeat' : 'launch', { force: true });
        return getAccessState();
    };

    return {
        checkAccess,
        getAccessState,
        getStatus: () => ({
            configured: isConfigured(),
            enabled: isEnabled(),
        }),
        onResume,
        onSuspend,
        setAccessDisabled,
        setEnabled,
        setNickname,
        setPlaying,
        start,
        stop,
    };
}

export function resolveAnalyticsOsInfo(): { os: AnalyticsOs; osVersion: string } {
    const release = os.release();
    if (process.platform === 'win32') {
        const parts = release.split('.');
        const major = parts[0] || '';
        const build = Number.parseInt(parts[2] || '0', 10);
        const winVer =
            major === '10' && build >= 22000
                ? 'Windows 11'
                : major === '10'
                  ? 'Windows 10'
                  : `Windows ${release.split('-')[0] || ''}`.trim();
        return { os: 'Windows', osVersion: winVer.slice(0, 40) };
    }
    if (process.platform === 'linux') {
        return { os: 'Linux', osVersion: readLinuxPrettyVersion() };
    }
    if (process.platform === 'darwin') {
        const macVer = release.split('.').slice(0, 2).join('.') || release;
        return { os: 'macOS', osVersion: `macOS ${macVer}`.slice(0, 40) };
    }
    return { os: 'Other', osVersion: release.split('-')[0].slice(0, 40) };
}

export function sanitizeAnalyticsNickname(raw: unknown): null | string {
    if (typeof raw !== 'string') {
        return null;
    }
    const cleaned = raw.replace(CONTROL_CHARS_REGEX, '').trim().slice(0, 40);
    if (!cleaned || cleaned.toLowerCase() === 'music listener') {
        return null;
    }
    return cleaned;
}

function clampHeartbeatSec(raw: unknown): null | number {
    const parsed = typeof raw === 'number' ? raw : Number.parseInt(String(raw ?? ''), 10);
    if (!Number.isFinite(parsed)) {
        return null;
    }
    return Math.min(MAX_HEARTBEAT_SEC, Math.max(MIN_HEARTBEAT_SEC, Math.round(parsed)));
}

function normalizeBaseUrl(raw: string, allowInsecureHttp = false): string {
    const trimmed = raw.trim().replace(/\/+$/, '');
    if (/^https:\/\/.+/i.test(trimmed)) {
        return trimmed;
    }
    if (allowInsecureHttp && /^http:\/\/.+/i.test(trimmed)) {
        return trimmed;
    }
    return '';
}

function readLinuxPrettyVersion(): string {
    if (cachedLinuxVersion !== null) {
        return cachedLinuxVersion;
    }
    try {
        const raw = fs.readFileSync('/etc/os-release', 'utf8');
        const match = raw.match(/^PRETTY_NAME=(.+)$/m);
        if (match?.[1]) {
            const cleaned = match[1]
                .trim()
                .replace(/^["']|["']$/g, '')
                .slice(0, 40);
            if (cleaned) {
                cachedLinuxVersion = cleaned;
                return cleaned;
            }
        }
    } catch {
        // Ignore missing /etc/os-release
    }
    cachedLinuxVersion = os.release().split('-')[0].slice(0, 40) || 'Linux';
    return cachedLinuxVersion;
}
