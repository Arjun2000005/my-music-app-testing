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
    UMAMI_DISABLED_KEY,
    UMAMI_SCRIPT_SRC,
} from '../src/renderer/features/analytics/utils/analytics-consent';

interface MockScriptElement {
    attributes: Record<string, string>;
    remove: () => void;
    setAttribute: (name: string, value: string) => void;
    src: string;
}

function createFakeDom() {
    const scripts: MockScriptElement[] = [];
    const dispatchedEvents: Array<{ detail?: { enabled?: boolean }; type: string }> = [];
    const listeners = new Map<string, Array<() => void>>();

    const documentMock = {
        createElement: () => {
            const el: MockScriptElement = {
                attributes: {},
                remove: () => {
                    const idx = scripts.indexOf(el);
                    if (idx !== -1) {
                        scripts.splice(idx, 1);
                    }
                },
                setAttribute: (name: string, value: string) => {
                    el.attributes[name] = value;
                },
                src: '',
            };
            return el;
        },
        head: {
            appendChild: (el: MockScriptElement) => {
                scripts.push(el);
                return el;
            },
        },
        querySelector: () => scripts[0] ?? null,
        querySelectorAll: () => [...scripts],
    };

    const windowMock: {
        addEventListener: (type: string, cb: () => void) => void;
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
    } = {
        addEventListener: (type, cb) => {
            const list = listeners.get(type) ?? [];
            list.push(cb);
            listeners.set(type, list);
        },
        dispatchEvent: (event) => {
            dispatchedEvents.push({ detail: event.detail, type: event.type });
            return true;
        },
    };

    const fireLoad = () => {
        for (const cb of listeners.get('load') ?? []) {
            cb();
        }
    };

    return { dispatchedEvents, documentMock, fireLoad, scripts, windowMock };
}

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

describe('unified analytics consent (OX Music Analytics + Umami)', () => {
    let storage: ReturnType<typeof createMemoryStorage>;
    let dom: ReturnType<typeof createFakeDom>;
    const originalNodeEnv = process.env.NODE_ENV;

    beforeEach(() => {
        process.env.NODE_ENV = 'production';
        mockIsElectron.mockReturnValue(false);
        storage = createMemoryStorage();
        dom = createFakeDom();
        vi.stubGlobal('localStorage', storage);
        vi.stubGlobal('document', dom.documentMock);
        vi.stubGlobal('window', dom.windowMock);
        vi.stubGlobal('location', { hostname: 'app.oxmusic.local', protocol: 'https:' });
    });

    afterEach(() => {
        process.env.NODE_ENV = originalNodeEnv;
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    });

    it('defaults to disabled on fresh installs and never injects Umami', () => {
        expect(readLocalAnalyticsConsent()).toBe(false);
        expect(isAnalyticsDisabled()).toBe(true);
        expect(dom.scripts).toHaveLength(0);
    });

    it('requires explicit opt-in from ox_analytics_enabled and respects umami.disabled', () => {
        storage.setItem(UMAMI_DISABLED_KEY, '0');
        expect(readLocalAnalyticsConsent()).toBe(false);
        expect(isAnalyticsDisabled()).toBe(true);

        storage.setItem(ANALYTICS_CONSENT_KEY, '1');
        storage.setItem(UMAMI_DISABLED_KEY, '1');
        expect(readLocalAnalyticsConsent()).toBe(false);
        expect(isAnalyticsDisabled()).toBe(true);

        storage.setItem(UMAMI_DISABLED_KEY, '0');
        expect(readLocalAnalyticsConsent()).toBe(true);
        expect(isAnalyticsDisabled()).toBe(false);
    });

    it('respects window.ANALYTICS_DISABLED even when user opted in', async () => {
        dom.windowMock.ANALYTICS_DISABLED = true;

        await setAnalyticsConsent(true);

        expect(isAnalyticsDisabled()).toBe(true);
        expect(dom.scripts).toHaveLength(0);
    });

    it('syncs opt-in and opt-out with Electron IPC and injects/removes Umami script', async () => {
        mockIsElectron.mockReturnValue(true);
        const setAnalyticsEnabled = vi.fn(async (enabled: boolean) => ({
            configured: true,
            enabled,
        }));
        const getAnalyticsStatus = vi.fn(async () => ({
            configured: true,
            enabled: false,
        }));
        dom.windowMock.api = {
            utils: {
                getAnalyticsStatus,
                setAnalyticsEnabled,
            },
        };

        // Startup reconciliation clears stale local consent when main reports disabled
        storage.setItem(ANALYTICS_CONSENT_KEY, '1');
        storage.setItem(UMAMI_DISABLED_KEY, '0');
        await expect(getAnalyticsConsent()).resolves.toEqual({ configured: true, enabled: false });
        expect(storage.getItem(ANALYTICS_CONSENT_KEY)).toBe('0');
        expect(storage.getItem(UMAMI_DISABLED_KEY)).toBe('1');
        expect(isAnalyticsDisabled()).toBe(true);
        expect(dom.scripts).toHaveLength(0);

        // Opt-in updates main IPC, localStorage, injects Umami once, and emits event
        await expect(setAnalyticsConsent(true)).resolves.toBe(true);
        expect(setAnalyticsEnabled).toHaveBeenCalledWith(true);
        expect(storage.getItem(ANALYTICS_CONSENT_KEY)).toBe('1');
        expect(storage.getItem(UMAMI_DISABLED_KEY)).toBe('0');
        expect(isAnalyticsDisabled()).toBe(false);
        expect(dom.scripts).toHaveLength(1);
        expect(dom.scripts[0].src).toBe(UMAMI_SCRIPT_SRC);
        expect(dom.dispatchedEvents.at(-1)).toEqual({
            detail: { enabled: true },
            type: ANALYTICS_CONSENT_EVENT,
        });

        // Opt-out updates main IPC, disables local flags, removes Umami script, and emits event
        await expect(setAnalyticsConsent(false)).resolves.toBe(false);
        expect(setAnalyticsEnabled).toHaveBeenCalledWith(false);
        expect(storage.getItem(ANALYTICS_CONSENT_KEY)).toBe('0');
        expect(storage.getItem(UMAMI_DISABLED_KEY)).toBe('1');
        expect(isAnalyticsDisabled()).toBe(true);
        expect(dom.scripts).toHaveLength(0);
        expect(dom.dispatchedEvents.at(-1)).toEqual({
            detail: { enabled: false },
            type: ANALYTICS_CONSENT_EVENT,
        });
    });

    it('keeps analytics disabled when Electron endpoint is unconfigured or IPC fails', async () => {
        mockIsElectron.mockReturnValue(true);
        dom.windowMock.api = {
            utils: {
                getAnalyticsStatus: vi.fn(async () => ({ configured: false, enabled: true })),
                setAnalyticsEnabled: vi.fn(async () => {
                    throw new Error('ipc error');
                }),
            },
        };

        await expect(getAnalyticsConsent()).resolves.toEqual({ configured: false, enabled: false });
        expect(dom.scripts).toHaveLength(0);

        await expect(setAnalyticsConsent(true)).resolves.toBe(false);
        expect(storage.getItem(ANALYTICS_CONSENT_KEY)).toBe('0');
        expect(storage.getItem(UMAMI_DISABLED_KEY)).toBe('1');
        expect(dom.scripts).toHaveLength(0);
    });

    it('supports opt-in and opt-out consistently in web builds without window.api', async () => {
        await expect(getAnalyticsConsent()).resolves.toEqual({ configured: true, enabled: false });

        await expect(setAnalyticsConsent(true)).resolves.toBe(true);
        expect(isAnalyticsDisabled()).toBe(false);
        expect(dom.scripts).toHaveLength(1);

        await expect(setAnalyticsConsent(false)).resolves.toBe(false);
        expect(isAnalyticsDisabled()).toBe(true);
        expect(dom.scripts).toHaveLength(0);
    });

    it('blocks Umami auto-load in index.html until explicitly opted in', () => {
        const htmlPath = path.resolve(__dirname, '../src/renderer/index.html');
        const html = fs.readFileSync(htmlPath, 'utf8');
        const scriptMatch = html.match(
            /<script>((?:(?!<\/script>)[\s\S])*umami\.jeffvli\.org(?:(?!<\/script>)[\s\S])*)<\/script>/,
        );
        expect(scriptMatch).not.toBeNull();
        const runStartupScript = new Function(
            'location',
            'localStorage',
            'window',
            'document',
            scriptMatch![1],
        );

        // Fresh install: zero Umami script injected
        runStartupScript(
            { hostname: 'oxmusic.app', protocol: 'https:' },
            storage,
            dom.windowMock,
            dom.documentMock,
        );
        dom.fireLoad();
        expect(dom.scripts).toHaveLength(0);

        // Opted in: Umami script injected on window.load
        storage.setItem(ANALYTICS_CONSENT_KEY, '1');
        storage.setItem(UMAMI_DISABLED_KEY, '0');
        runStartupScript(
            { hostname: 'oxmusic.app', protocol: 'https:' },
            storage,
            dom.windowMock,
            dom.documentMock,
        );
        dom.fireLoad();
        expect(dom.scripts).toHaveLength(1);
        expect(dom.scripts[0].src).toBe(UMAMI_SCRIPT_SRC);
    });
});
