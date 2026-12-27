import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
    ANALYTICS_STORE_KEYS,
    createAnalyticsClient,
    sanitizeAnalyticsNickname,
} from '../src/main/features/core/analytics';

function createMemoryStore(initial: Record<string, unknown> = {}) {
    const map = new Map<string, unknown>(Object.entries(initial));
    return {
        delete: (key: string) => {
            map.delete(key);
        },
        get: (key: string) => map.get(key),
        set: (key: string, value: unknown) => {
            map.set(key, value);
        },
        snapshot: () => Object.fromEntries(map.entries()),
    };
}

describe('OX Music Analytics desktop client', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(new Date('2026-12-20T04:00:00.000Z'));
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('sanitizes nickname and treats default Music Listener as null', () => {
        expect(sanitizeAnalyticsNickname('Music Listener')).toBeNull();
        expect(sanitizeAnalyticsNickname('   music listener  ')).toBeNull();
        expect(sanitizeAnalyticsNickname('')).toBeNull();
        expect(sanitizeAnalyticsNickname('  The Weeknd\n')).toBe('The Weeknd');
    });

    it('respects persisted opt-out on startup and sends no requests or timers', async () => {
        const store = createMemoryStore({
            [ANALYTICS_STORE_KEYS.deviceToken]: 'd'.repeat(64),
            [ANALYTICS_STORE_KEYS.enabled]: false,
            [ANALYTICS_STORE_KEYS.installId]: '00000000-0000-4000-8000-000000000010',
        });
        const fetchMock = vi.fn(async () => new Response(null, { status: 204 }));
        const credEvents: Array<null | { baseUrl: string; installId: string; token: string }> = [];
        const client = createAnalyticsClient({
            appVersion: '1.17.2-beta.8',
            baseUrl: 'https://ox-music-analytics.ox-music.workers.dev',
            fetchImpl: fetchMock as unknown as typeof fetch,
            onCredentialsChange: (creds) => {
                credEvents.push(creds);
            },
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu 26.10' }),
            store,
        });

        expect(client.getStatus()).toEqual({ configured: true, enabled: false });
        client.start();
        client.setPlaying(true);
        client.setNickname('Arjun');
        await client.checkAccess();
        await vi.advanceTimersByTimeAsync(700_000);
        client.stop();

        expect(fetchMock).not.toHaveBeenCalled();
        expect(credEvents).toEqual([null]);
    });

    it('opts out cleanly: stops timers, clears credentials, calls /v1/opt-out, preserves accessDisabled, and can re-enable', async () => {
        const installId = '00000000-0000-4000-8000-000000000020';
        const deviceToken = 'e'.repeat(64);
        const store = createMemoryStore({
            [ANALYTICS_STORE_KEYS.accessDisabled]: true,
            [ANALYTICS_STORE_KEYS.deviceToken]: deviceToken,
            [ANALYTICS_STORE_KEYS.enabled]: true,
            [ANALYTICS_STORE_KEYS.installId]: installId,
        });
        const calls: Array<{ headers: Record<string, string>; url: string }> = [];
        const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
            calls.push({
                headers: (init?.headers ?? {}) as Record<string, string>,
                url: String(url),
            });
            if (String(url).endsWith('/v1/opt-out')) {
                return new Response(JSON.stringify({ ok: true }), { status: 200 });
            }
            if (String(url).endsWith('/v1/register')) {
                return new Response(
                    JSON.stringify({
                        deviceToken: 'f'.repeat(64),
                        nextHeartbeatSec: 600,
                        ok: true,
                    }),
                    { status: 201 },
                );
            }
            return new Response(null, { status: 204 });
        });
        const credEvents: Array<null | { baseUrl: string; installId: string; token: string }> = [];
        const client = createAnalyticsClient({
            appVersion: '1.17.2-beta.8',
            baseUrl: 'https://ox-music-analytics.ox-music.workers.dev',
            fetchImpl: fetchMock as unknown as typeof fetch,
            onCredentialsChange: (creds) => {
                credEvents.push(creds);
            },
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu 26.10' }),
            store,
        });

        client.start();
        client.setPlaying(true);

        await expect(client.setEnabled(false)).resolves.toBe(false);
        expect(store.get(ANALYTICS_STORE_KEYS.enabled)).toBe(false);
        expect(store.get(ANALYTICS_STORE_KEYS.installId)).toBeUndefined();
        expect(store.get(ANALYTICS_STORE_KEYS.deviceToken)).toBeUndefined();
        expect(store.get(ANALYTICS_STORE_KEYS.accessDisabled)).toBe(true);
        expect(credEvents.at(-1)).toBeNull();
        expect(calls).toHaveLength(1);
        expect(calls[0].url).toBe('https://ox-music-analytics.ox-music.workers.dev/v1/opt-out');
        expect(calls[0].headers.authorization).toBe(`Bearer ${deviceToken}`);
        expect(calls[0].headers['x-install-id']).toBe(installId);

        // No future launch/playback/heartbeat pings fire after opt-out
        await vi.advanceTimersByTimeAsync(700_000);
        expect(calls).toHaveLength(1);

        // Re-enabling persists true and re-registers with a fresh UUID
        await expect(client.setEnabled(true)).resolves.toBe(true);
        expect(store.get(ANALYTICS_STORE_KEYS.enabled)).toBe(true);
        expect(store.get(ANALYTICS_STORE_KEYS.installId)).not.toBe(installId);
        expect(store.get(ANALYTICS_STORE_KEYS.deviceToken)).toBe('f'.repeat(64));
        expect(calls.some((c) => c.url.endsWith('/v1/register'))).toBe(true);
    });

    it('does not re-save credentials if an in-flight registration finishes after opt-out', async () => {
        const store = createMemoryStore({ [ANALYTICS_STORE_KEYS.enabled]: true });
        let releaseRegister!: () => void;
        const fetchMock = vi.fn(async (url: string | URL) => {
            if (String(url).endsWith('/v1/register')) {
                await new Promise<void>((resolve) => {
                    releaseRegister = resolve;
                });
                return new Response(
                    JSON.stringify({
                        deviceToken: 'g'.repeat(64),
                        nextHeartbeatSec: 600,
                        ok: true,
                    }),
                    { status: 201 },
                );
            }
            return new Response(null, { status: 204 });
        });
        const client = createAnalyticsClient({
            appVersion: '1.17.2-beta.8',
            baseUrl: 'https://ox-music-analytics.ox-music.workers.dev',
            fetchImpl: fetchMock as unknown as typeof fetch,
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu 26.10' }),
            store,
        });

        client.start();
        await vi.advanceTimersByTimeAsync(8_000);
        await expect(client.setEnabled(false)).resolves.toBe(false);
        releaseRegister();
        await vi.advanceTimersByTimeAsync(0);

        expect(store.get(ANALYTICS_STORE_KEYS.deviceToken)).toBeUndefined();
        expect(store.get(ANALYTICS_STORE_KEYS.installId)).toBeUndefined();
    });

    it('handles offline /v1/opt-out failure without throwing and still clears local credentials', async () => {
        const store = createMemoryStore({
            [ANALYTICS_STORE_KEYS.deviceToken]: 'h'.repeat(64),
            [ANALYTICS_STORE_KEYS.enabled]: true,
            [ANALYTICS_STORE_KEYS.installId]: '00000000-0000-4000-8000-000000000030',
        });
        const fetchMock = vi.fn(async () => {
            throw new Error('network down');
        });
        const client = createAnalyticsClient({
            appVersion: '1.17.2-beta.8',
            baseUrl: 'https://ox-music-analytics.ox-music.workers.dev',
            fetchImpl: fetchMock as unknown as typeof fetch,
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu 26.10' }),
            store,
        });

        await expect(client.setEnabled(false)).resolves.toBe(false);
        expect(store.get(ANALYTICS_STORE_KEYS.enabled)).toBe(false);
        expect(store.get(ANALYTICS_STORE_KEYS.installId)).toBeUndefined();
        expect(store.get(ANALYTICS_STORE_KEYS.deviceToken)).toBeUndefined();
    });

    it('registers with a separate UUID and sends nickname and playback pings', async () => {
        const store = createMemoryStore({
            anonymous_install_id: '00000000-0000-4000-8000-000000000001',
        });
        const calls: Array<{ body: Record<string, unknown>; url: string }> = [];
        const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
            calls.push({
                body: JSON.parse(String(init?.body || '{}')),
                url: String(url),
            });
            if (String(url).endsWith('/v1/register')) {
                return new Response(
                    JSON.stringify({
                        deviceToken: 'a'.repeat(64),
                        nextHeartbeatSec: 600,
                        ok: true,
                        publicHandle: 'ox-12345678',
                    }),
                    { status: 201 },
                );
            }
            if (String(url).endsWith('/v1/ping')) {
                return new Response(null, {
                    headers: { 'x-heartbeat-interval': '600' },
                    status: 204,
                });
            }
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
        });

        const credEvents: Array<null | { baseUrl: string; installId: string; token: string }> = [];
        const client = createAnalyticsClient({
            appVersion: '1.17.1-beta.9',
            baseUrl: 'https://ox-music-analytics.ox-music.workers.dev',
            fetchImpl: fetchMock as unknown as typeof fetch,
            onCredentialsChange: (creds) => {
                credEvents.push(creds);
            },
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu 26.10' }),
            store,
        });

        expect(client.getStatus()).toEqual({ configured: true, enabled: true });
        await expect(client.setEnabled(true)).resolves.toBe(true);
        expect(calls[0].url).toBe('https://ox-music-analytics.ox-music.workers.dev/v1/register');
        expect(calls[0].body.installId).not.toBe('00000000-0000-4000-8000-000000000001');
        expect(Object.keys(calls[0].body).sort()).toEqual([
            'appVersion',
            'installId',
            'nickname',
            'os',
            'osVersion',
        ]);

        client.setNickname('The Weeknd');
        await vi.advanceTimersByTimeAsync(0);
        const nicknamePing = calls.find(
            (c) => c.url.endsWith('/v1/ping') && c.body.nickname === 'The Weeknd',
        );
        expect(nicknamePing).toBeDefined();
        expect(Object.keys(nicknamePing!.body).sort()).toEqual([
            'appVersion',
            'event',
            'isPlaying',
            'nickname',
            'os',
            'osVersion',
        ]);

        // Start playback -> debounced 5s ping
        client.setPlaying(true);
        await vi.advanceTimersByTimeAsync(5_100);
        expect(calls.some((c) => c.url.endsWith('/v1/ping') && c.body.isPlaying === true)).toBe(
            true,
        );
        expect(credEvents.some((evt) => evt?.token === 'a'.repeat(64))).toBe(true);
    });

    it('never throws when network fails', async () => {
        const store = createMemoryStore();
        const fetchMock = vi.fn(async () => {
            throw new Error('offline');
        });
        const client = createAnalyticsClient({
            appVersion: '1.17.1-beta.9',
            baseUrl: 'https://ox-music-analytics.ox-music.workers.dev',
            fetchImpl: fetchMock as unknown as typeof fetch,
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu 26.10' }),
            store,
        });

        await expect(client.setEnabled(true)).resolves.toBe(true);
        client.setPlaying(true);
        await expect(vi.advanceTimersByTimeAsync(6_000)).resolves.toBeDefined();
        expect(() => client.stop()).not.toThrow();
    });

    it('flushes a nickname update after an in-flight ping finishes', async () => {
        const store = createMemoryStore({ [ANALYTICS_STORE_KEYS.enabled]: true });
        store.set(ANALYTICS_STORE_KEYS.installId, '00000000-0000-4000-8000-000000000002');
        store.set(ANALYTICS_STORE_KEYS.deviceToken, 'b'.repeat(64));

        const sentNicknames: Array<null | string> = [];
        let releaseFirstPing!: () => void;
        let pingCount = 0;

        const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
            pingCount += 1;
            const body = JSON.parse(String(init?.body || '{}')) as { nickname?: null | string };
            sentNicknames.push(body.nickname ?? null);
            if (pingCount === 1) {
                await new Promise<void>((resolve) => {
                    releaseFirstPing = resolve;
                });
            }
            return new Response(null, { status: 204 });
        });

        const client = createAnalyticsClient({
            appVersion: '1.17.2-beta.2',
            baseUrl: 'https://ox-music-analytics.ox-music.workers.dev',
            fetchImpl: fetchMock as unknown as typeof fetch,
            osInfo: () => ({ os: 'Windows', osVersion: 'Windows 11' }),
            store,
        });

        client.start();
        await vi.advanceTimersByTimeAsync(8_100);
        expect(pingCount).toBe(1);

        client.setNickname('Arjun Kumar');
        releaseFirstPing();
        await vi.advanceTimersByTimeAsync(0);

        expect(sentNicknames).toEqual([null, 'Arjun Kumar']);
    });

    it('queues playback start and stop pings instead of dropping or overlapping while in flight', async () => {
        const store = createMemoryStore({ [ANALYTICS_STORE_KEYS.enabled]: true });
        store.set(ANALYTICS_STORE_KEYS.installId, '00000000-0000-4000-8000-000000000003');
        store.set(ANALYTICS_STORE_KEYS.deviceToken, 'c'.repeat(64));

        const sent: Array<{ event: string; isPlaying: boolean }> = [];
        let active = 0;
        let maxActive = 0;
        let releaseFirst!: () => void;
        let count = 0;

        const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
            count += 1;
            active += 1;
            maxActive = Math.max(maxActive, active);
            const body = JSON.parse(String(init?.body || '{}')) as {
                event: string;
                isPlaying: boolean;
            };
            sent.push({ event: body.event, isPlaying: body.isPlaying });
            try {
                if (count === 1) {
                    await new Promise<void>((resolve) => {
                        releaseFirst = resolve;
                    });
                }
                return new Response(null, { status: 204 });
            } finally {
                active -= 1;
            }
        });

        const client = createAnalyticsClient({
            appVersion: '1.17.2-beta.7',
            baseUrl: 'https://ox-music-analytics.ox-music.workers.dev',
            fetchImpl: fetchMock as unknown as typeof fetch,
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu 26.10' }),
            store,
        });

        client.start();
        await vi.advanceTimersByTimeAsync(8_000);
        expect(sent).toEqual([{ event: 'launch', isPlaying: false }]);

        client.setPlaying(true);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(sent).toEqual([{ event: 'launch', isPlaying: false }]);

        releaseFirst();
        await vi.advanceTimersByTimeAsync(0);
        expect(sent).toEqual([
            { event: 'launch', isPlaying: false },
            { event: 'playback', isPlaying: true },
        ]);

        count = 0;
        client.setPlaying(false);
        await vi.advanceTimersByTimeAsync(5_000);
        client.setPlaying(true);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(maxActive).toBe(1);
        releaseFirst();
        await vi.advanceTimersByTimeAsync(0);
        expect(sent[sent.length - 1]).toEqual({ event: 'playback', isPlaying: true });
    });

    it('clears stuck suspend state when active playback IPC arrives', async () => {
        const store = createMemoryStore({
            [ANALYTICS_STORE_KEYS.deviceToken]: 'd'.repeat(64),
            [ANALYTICS_STORE_KEYS.enabled]: true,
            [ANALYTICS_STORE_KEYS.installId]: '00000000-0000-4000-8000-000000000040',
        });
        const sent: Array<{ event: string; isPlaying: boolean }> = [];
        const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
            const body = JSON.parse(String(init?.body || '{}')) as {
                event: string;
                isPlaying: boolean;
            };
            sent.push({ event: body.event, isPlaying: body.isPlaying });
            return new Response(null, { status: 204 });
        });

        const client = createAnalyticsClient({
            appVersion: '1.17.2-beta.9',
            baseUrl: 'https://ox-music-analytics.ox-music.workers.dev',
            fetchImpl: fetchMock as unknown as typeof fetch,
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu 26.10' }),
            store,
        });

        client.onSuspend();
        client.setPlaying(true);
        await vi.advanceTimersByTimeAsync(5_100);
        expect(sent).toEqual([{ event: 'playback', isPlaying: true }]);

        // Missed resume while already playing: next resume-like signal still restores heartbeat
        client.onSuspend();
        client.setPlaying(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(sent).toEqual([
            { event: 'playback', isPlaying: true },
            { event: 'playback', isPlaying: true },
        ]);

        // Unrelated unlock-screen when not suspended does not spam duplicate heartbeats
        client.onResume();
        await vi.advanceTimersByTimeAsync(0);
        expect(sent).toHaveLength(2);
    });

    it('retries playback pings after transient backoff and re-registers after 401/404', async () => {
        const store = createMemoryStore({
            [ANALYTICS_STORE_KEYS.deviceToken]: 'e'.repeat(64),
            [ANALYTICS_STORE_KEYS.enabled]: true,
            [ANALYTICS_STORE_KEYS.installId]: '00000000-0000-4000-8000-000000000050',
        });
        const calls: Array<{ body: Record<string, unknown>; url: string }> = [];
        const warnings: Array<{ message: string; meta?: Record<string, unknown> }> = [];
        let pingAttempt = 0;

        const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
            calls.push({
                body: JSON.parse(String(init?.body || '{}')) as Record<string, unknown>,
                url: String(url),
            });
            if (String(url).endsWith('/v1/register')) {
                return new Response(
                    JSON.stringify({
                        deviceToken: 'f'.repeat(64),
                        nextHeartbeatSec: 600,
                        ok: true,
                    }),
                    { status: 201 },
                );
            }
            pingAttempt += 1;
            if (pingAttempt === 1) {
                return new Response(null, { status: 503 });
            }
            if (pingAttempt === 2) {
                return new Response(null, { status: 401 });
            }
            return new Response(null, { status: 204 });
        });

        const client = createAnalyticsClient({
            appVersion: '1.17.2-beta.9',
            baseUrl: 'https://ox-music-analytics.ox-music.workers.dev',
            fetchImpl: fetchMock as unknown as typeof fetch,
            logWarn: (message, meta) => {
                warnings.push({ message, meta });
            },
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu 26.10' }),
            store,
        });

        client.setPlaying(true);
        await vi.advanceTimersByTimeAsync(5_000);
        expect(pingAttempt).toBe(1);
        expect(warnings.at(-1)?.meta).toEqual({ path: '/v1/ping', status: 503 });

        // First backoff step is 2 minutes; retries playback automatically without waiting 10m
        await vi.advanceTimersByTimeAsync(120_000);
        expect(pingAttempt).toBe(2);
        expect(store.get(ANALYTICS_STORE_KEYS.deviceToken)).toBeUndefined();
        expect(warnings.at(-1)?.meta).toEqual({ path: '/v1/ping', status: 401 });

        // Second backoff step is 5 minutes; re-registers and reports live playback
        await vi.advanceTimersByTimeAsync(300_000);
        expect(pingAttempt).toBe(3);
        expect(store.get(ANALYTICS_STORE_KEYS.deviceToken)).toBe('f'.repeat(64));
        expect(calls.some((c) => c.url.endsWith('/v1/register'))).toBe(true);
        expect(calls.at(-1)?.body.isPlaying).toBe(true);
    });
});
