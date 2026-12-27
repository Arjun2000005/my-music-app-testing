import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockIsElectron = vi.hoisted(() => vi.fn(() => false));

vi.mock('is-electron', () => ({
    default: mockIsElectron,
}));

import { isAnalyticsDisabled } from '../src/renderer/features/analytics/hooks/use-analytics-disabled';
import {
    ANALYTICS_CONSENT_EVENT,
    ANALYTICS_CONSENT_KEY,
    getAnalyticsConsent,
    readLocalAnalyticsConsent,
    setAnalyticsConsent,
} from '../src/renderer/features/analytics/utils/analytics-consent';

function createMemoryStorage() {
    const map = new Map<string, string>();
    return {
        clear: () => map.clear(),
        getItem: (key: string) => map.get(key) ?? null,
        removeItem: (key: string) => {
            map.delete(key);
        },
        setItem: (key: string, value: string) => {
            map.set(key, String(value));
        },
    };
}

describe('analytics opt-out consent (OX Music Analytics)', () => {
    let storage: ReturnType<typeof createMemoryStorage>;
    let dispatchedEvents: Array<{ detail?: { enabled?: boolean }; type: string }>;
    let windowMock: {
        ANALYTICS_DISABLED?: boolean | string;
        api?: {
            utils?: {
                getAnalyticsStatus?: () => Promise<{ configured: boolean; enabled: boolean }>;
                setAnalyticsEnabled?: (
                    enabled: boolean,
                ) => Promise<{ configured: boolean; enabled: boolean }>;
            };
        };
        dispatchEvent: (event: CustomEvent<{ enabled?: boolean }>) => boolean;
    };
    const originalNodeEnv = process.env.NODE_ENV;

    beforeEach(() => {
        process.env.NODE_ENV = 'production';
        mockIsElectron.mockReturnValue(false);
        storage = createMemoryStorage();
        dispatchedEvents = [];
        windowMock = {
            dispatchEvent: (event) => {
                dispatchedEvents.push({ detail: event.detail, type: event.type });
                return true;
            },
        };
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('window', windowMock);
    });

    afterEach(() => {
        process.env.NODE_ENV = originalNodeEnv;
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('defaults to enabled and honors persisted opt-out in localStorage', () => {
        expect(readLocalAnalyticsConsent()).toBe(true);
        expect(isAnalyticsDisabled()).toBe(false);

        storage.setItem(ANALYTICS_CONSENT_KEY, '0');
        expect(readLocalAnalyticsConsent()).toBe(false);
        expect(isAnalyticsDisabled()).toBe(true);

        storage.setItem(ANALYTICS_CONSENT_KEY, '1');
        expect(readLocalAnalyticsConsent()).toBe(true);
        expect(isAnalyticsDisabled()).toBe(false);
    });

    it('respects window.ANALYTICS_DISABLED and development mode', () => {
        windowMock.ANALYTICS_DISABLED = true;
        expect(isAnalyticsDisabled()).toBe(true);

        windowMock.ANALYTICS_DISABLED = false;
        process.env.NODE_ENV = 'development';
        expect(isAnalyticsDisabled()).toBe(true);
    });

    it('forwards enabled/disabled state accurately through Electron IPC and syncs localStorage', async () => {
        mockIsElectron.mockReturnValue(true);
        const setAnalyticsEnabled = vi.fn(async (enabled: boolean) => ({
            configured: true,
            enabled,
        }));
        const getAnalyticsStatus = vi.fn(async () => ({
            configured: true,
            enabled: false,
        }));
        windowMock.api = {
            utils: {
                getAnalyticsStatus,
                setAnalyticsEnabled,
            },
        };

        await expect(getAnalyticsConsent()).resolves.toEqual({ configured: true, enabled: false });
        expect(storage.getItem(ANALYTICS_CONSENT_KEY)).toBe('0');
        expect(dispatchedEvents.at(-1)).toEqual({
            detail: { enabled: false },
            type: ANALYTICS_CONSENT_EVENT,
        });

        await expect(setAnalyticsConsent(false)).resolves.toBe(false);
        expect(setAnalyticsEnabled).toHaveBeenCalledWith(false);
        expect(storage.getItem(ANALYTICS_CONSENT_KEY)).toBe('0');

        await expect(setAnalyticsConsent(true)).resolves.toBe(true);
        expect(setAnalyticsEnabled).toHaveBeenCalledWith(true);
        expect(storage.getItem(ANALYTICS_CONSENT_KEY)).toBe('1');
        expect(dispatchedEvents.at(-1)).toEqual({
            detail: { enabled: true },
            type: ANALYTICS_CONSENT_EVENT,
        });
    });

    it('disables analytics when Electron endpoint is unconfigured or IPC fails', async () => {
        mockIsElectron.mockReturnValue(true);
        windowMock.api = {
            utils: {
                getAnalyticsStatus: vi.fn(async () => ({ configured: false, enabled: true })),
                setAnalyticsEnabled: vi.fn(async () => {
                    throw new Error('ipc error');
                }),
            },
        };

        await expect(getAnalyticsConsent()).resolves.toEqual({ configured: false, enabled: false });
        expect(storage.getItem(ANALYTICS_CONSENT_KEY)).toBe('0');

        await expect(setAnalyticsConsent(true)).resolves.toBe(false);
        expect(storage.getItem(ANALYTICS_CONSENT_KEY)).toBe('0');
    });

    it('persists opt-out in web mode outside Electron', async () => {
        await expect(setAnalyticsConsent(false)).resolves.toBe(false);
        await expect(getAnalyticsConsent()).resolves.toEqual({ configured: true, enabled: false });
        expect(storage.getItem(ANALYTICS_CONSENT_KEY)).toBe('0');

        await expect(setAnalyticsConsent(true)).resolves.toBe(true);
        await expect(getAnalyticsConsent()).resolves.toEqual({ configured: true, enabled: true });
        expect(storage.getItem(ANALYTICS_CONSENT_KEY)).toBe('1');
    });

    it('keeps Umami removed from index.html and analytics consent module', () => {
        const html = fs.readFileSync(path.resolve(__dirname, '../src/renderer/index.html'), 'utf8');
        const consentSrc = fs.readFileSync(
            path.resolve(
                __dirname,
                '../src/renderer/features/analytics/utils/analytics-consent.ts',
            ),
            'utf8',
        );
        expect(html).not.toContain('umami');
        expect(consentSrc).not.toContain('umami');
    });
});
