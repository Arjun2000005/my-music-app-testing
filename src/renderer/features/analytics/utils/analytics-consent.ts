import isElectron from 'is-electron';

export const ANALYTICS_CONSENT_KEY = 'ox_analytics_enabled';
export const UMAMI_DISABLED_KEY = 'umami.disabled';
export const ANALYTICS_CONSENT_EVENT = 'echo:analytics-consent-changed';

export const UMAMI_SCRIPT_SRC = 'https://umami.jeffvli.org/script.js';
export const UMAMI_WEBSITE_ID = '5120fc56-cffa-4d42-8b6c-9afb6f459251';

const UMAMI_SCRIPT_SELECTOR =
    'script[data-ox-umami="true"], script[src^="https://umami.jeffvli.org/"]';

export interface AnalyticsConsentStatus {
    configured: boolean;
    enabled: boolean;
}

const isLocalDevHost = (): boolean =>
    typeof location !== 'undefined' &&
    location.protocol === 'http:' &&
    (location.hostname === 'localhost' || location.hostname === '127.0.0.1');

const isEnvDisabled = (): boolean =>
    typeof window !== 'undefined' &&
    (window.ANALYTICS_DISABLED === true || window.ANALYTICS_DISABLED === 'true');

export const readLocalAnalyticsConsent = (): boolean => {
    try {
        return (
            localStorage.getItem(ANALYTICS_CONSENT_KEY) === '1' &&
            localStorage.getItem(UMAMI_DISABLED_KEY) !== '1'
        );
    } catch {
        return false;
    }
};

export const ensureUmamiScript = (): void => {
    if (
        typeof document === 'undefined' ||
        isLocalDevHost() ||
        isEnvDisabled() ||
        process.env.NODE_ENV === 'development'
    ) {
        return;
    }

    if (document.querySelector(UMAMI_SCRIPT_SELECTOR)) {
        return;
    }

    const script = document.createElement('script');
    script.async = true;
    script.src = UMAMI_SCRIPT_SRC;
    script.setAttribute('data-ox-umami', 'true');
    script.setAttribute('data-website-id', UMAMI_WEBSITE_ID);
    script.setAttribute('data-exclude-search', 'true');
    script.setAttribute('data-exclude-hash', 'true');
    script.setAttribute('data-auto-track', 'false');
    document.head.appendChild(script);
};

export const removeUmamiScript = (): void => {
    if (typeof document === 'undefined') {
        return;
    }

    document.querySelectorAll(UMAMI_SCRIPT_SELECTOR).forEach((el) => el.remove());
};

export const syncLocalAnalyticsConsent = (enabled: boolean): void => {
    try {
        localStorage.setItem(ANALYTICS_CONSENT_KEY, enabled ? '1' : '0');
        localStorage.setItem(UMAMI_DISABLED_KEY, enabled ? '0' : '1');
    } catch {
        // Ignore storage unavailability
    }

    if (enabled) {
        ensureUmamiScript();
    } else {
        removeUmamiScript();
    }

    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(ANALYTICS_CONSENT_EVENT, { detail: { enabled } }));
    }
};

export const getAnalyticsConsent = async (): Promise<AnalyticsConsentStatus> => {
    if (isElectron() && typeof window !== 'undefined' && window.api?.utils?.getAnalyticsStatus) {
        try {
            const status = await window.api.utils.getAnalyticsStatus();
            const normalized: AnalyticsConsentStatus = {
                configured: Boolean(status?.configured),
                enabled: Boolean(status?.configured && status?.enabled),
            };
            syncLocalAnalyticsConsent(normalized.enabled);
            return normalized;
        } catch {
            syncLocalAnalyticsConsent(false);
            return { configured: false, enabled: false };
        }
    }

    const enabled = readLocalAnalyticsConsent();
    return { configured: true, enabled };
};

export const setAnalyticsConsent = async (enabled: boolean): Promise<boolean> => {
    if (isElectron() && typeof window !== 'undefined' && window.api?.utils?.setAnalyticsEnabled) {
        try {
            const status = await window.api.utils.setAnalyticsEnabled(Boolean(enabled));
            const nextEnabled = Boolean(status?.configured && status?.enabled);
            syncLocalAnalyticsConsent(nextEnabled);
            return nextEnabled;
        } catch {
            syncLocalAnalyticsConsent(false);
            return false;
        }
    }

    const nextEnabled = Boolean(enabled);
    syncLocalAnalyticsConsent(nextEnabled);
    return nextEnabled;
};
