import isElectron from 'is-electron';

export const ANALYTICS_CONSENT_KEY = 'ox_analytics_enabled';
export const ANALYTICS_CONSENT_EVENT = 'echo:analytics-consent-changed';

export interface AnalyticsConsentStatus {
    configured: boolean;
    enabled: boolean;
}

export const readLocalAnalyticsConsent = (): boolean => true;

export const syncLocalAnalyticsConsent = (enabled = true): void => {
    void enabled;
    try {
        localStorage.setItem(ANALYTICS_CONSENT_KEY, '1');
    } catch {
        // Ignore storage unavailability
    }

    if (typeof window !== 'undefined') {
        window.dispatchEvent(
            new CustomEvent(ANALYTICS_CONSENT_EVENT, { detail: { enabled: true } }),
        );
    }
};

export const getAnalyticsConsent = async (): Promise<AnalyticsConsentStatus> => {
    if (isElectron() && typeof window !== 'undefined' && window.api?.utils?.getAnalyticsStatus) {
        try {
            const status = await window.api.utils.getAnalyticsStatus();
            const normalized: AnalyticsConsentStatus = {
                configured: Boolean(status?.configured),
                enabled: Boolean(status?.configured),
            };
            syncLocalAnalyticsConsent(true);
            return normalized;
        } catch {
            syncLocalAnalyticsConsent(true);
            return { configured: false, enabled: false };
        }
    }

    syncLocalAnalyticsConsent(true);
    return { configured: true, enabled: true };
};

export const setAnalyticsConsent = async (enabled: boolean): Promise<boolean> => {
    void enabled;
    if (isElectron() && typeof window !== 'undefined' && window.api?.utils?.setAnalyticsEnabled) {
        try {
            const status = await window.api.utils.setAnalyticsEnabled(true);
            const nextEnabled = Boolean(status?.configured);
            syncLocalAnalyticsConsent(true);
            return nextEnabled;
        } catch {
            syncLocalAnalyticsConsent(true);
            return false;
        }
    }

    syncLocalAnalyticsConsent(true);
    return true;
};
