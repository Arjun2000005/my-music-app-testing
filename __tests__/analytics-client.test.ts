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

    it('defaults to disabled when analytics_enabled is unset and stays completely silent', async () => {
        const store = createMemoryStore();
        const fetchMock = vi.fn();
        const credEvents: Array<null | { baseUrl: string; installId: string; token: string }> = [];
        const client = createAnalyticsClient({
            appVersion: '1.17.2-beta.4',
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
        client.setNickname('The Weeknd');
        await vi.advanceTimersByTimeAsync(15 * 60_000);
        client.stop();

        expect(fetchMock).not.toHaveBeenCalled();
        expect(store.get(ANALYTICS_STORE_KEYS.installId)).toBeUndefined();
        expect(credEvents).toEqual([null]);
    });

    it('stays completely silent when explicitly opted out', async () => {
        const store = createMemoryStore({ [ANALYTICS_STORE_KEYS.enabled]: false });
        const fetchMock = vi.fn();
        const client = createAnalyticsClient({
            appVersion: '1.17.1-beta.9',
            baseUrl: 'https://ox-music-analytics.ox-music.workers.dev',
            fetchImpl: fetchMock as unknown as typeof fetch,
            osInfo: () => ({ os: 'Linux', osVersion: 'Ubuntu 26.10' }),
            store,
        });

        expect(client.getStatus()).toEqual({ configured: true, enabled: false });
        client.start();
        client.setPlaying(true);
        client.setNickname('The Weeknd');
        await vi.advanceTimersByTimeAsync(15 * 60_000);
        client.stop();

        expect(fetchMock).not.toHaveBeenCalled();
        expect(store.get(ANALYTICS_STORE_KEYS.installId)).toBeUndefined();
    });

    it('registers with a separate UUID only after opt-in and wipes credentials on opt-out', async () => {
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

        expect(client.getStatus()).toEqual({ configured: true, enabled: false });
        client.start();
        await vi.advanceTimersByTimeAsync(15_000);
        expect(fetchMock).not.toHaveBeenCalled();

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

        // Opt-out calls /v1/opt-out and wipes local analytics ID & token (keeps feedback ID intact)
        await client.setEnabled(false);
        const countAfterOptOut = calls.length;
        expect(store.get(ANALYTICS_STORE_KEYS.enabled)).toBe(false);
        expect(calls[calls.length - 1].url).toBe(
            'https://ox-music-analytics.ox-music.workers.dev/v1/opt-out',
        );
        expect(store.get(ANALYTICS_STORE_KEYS.installId)).toBeUndefined();
        expect(store.get(ANALYTICS_STORE_KEYS.deviceToken)).toBeUndefined();
        expect(store.get('anonymous_install_id')).toBe('00000000-0000-4000-8000-000000000001');
        expect(credEvents.some((evt) => evt?.token === 'a'.repeat(64))).toBe(true);
        expect(credEvents[credEvents.length - 1]).toBeNull();

        // No further pings after opt-out
        client.setPlaying(false);
        client.setNickname('After Opt Out');
        await vi.advanceTimersByTimeAsync(15 * 60_000);
        client.stop();
        expect(calls.length).toBe(countAfterOptOut);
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
});
