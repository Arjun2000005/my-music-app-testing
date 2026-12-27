import isElectron from 'is-electron';

export const ANALYTICS_CONSENT_KEY = 'ox_analytics_enabled';
export const ANALYTICS_CONSENT_EVENT = 'echo:analytics-consent-changed';

export interface AnalyticsConsentStatus {
    configured: boolean;
    enabled: boolean;
}

export const readLocalAnalyticsConsent = (): boolean => {
    try {
        return localStorage.getItem(ANALYTICS_CONSENT_KEY) !== '0';
    } catch {
        return true;
    }
};

export const syncLocalAnalyticsConsent = (enabled: boolean): void => {
    try {
        localStorage.setItem(ANALYTICS_CONSENT_KEY, enabled ? '1' : '0');
    } catch {
        // Ignore storage unavailability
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
    const requested = Boolean(enabled);
    if (isElectron() && typeof window !== 'undefined' && window.api?.utils?.setAnalyticsEnabled) {
        try {
            const status = await window.api.utils.setAnalyticsEnabled(requested);
            const nextEnabled = Boolean(status?.configured && status?.enabled);
            syncLocalAnalyticsConsent(nextEnabled);
            return nextEnabled;
        } catch {
            syncLocalAnalyticsConsent(false);
            return false;
        }
    }

    syncLocalAnalyticsConsent(requested);
    return requested;
};
