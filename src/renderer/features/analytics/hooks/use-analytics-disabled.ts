import { ANALYTICS_CONSENT_KEY, UMAMI_DISABLED_KEY } from '../utils/analytics-consent';

export const isAnalyticsDisabled = () => {
    let hasOptedIn = false;
    try {
        hasOptedIn =
            localStorage.getItem(ANALYTICS_CONSENT_KEY) === '1' &&
            localStorage.getItem(UMAMI_DISABLED_KEY) !== '1';
    } catch {
        hasOptedIn = false;
    }

    const isDevMode = process.env.NODE_ENV === 'development';
    const isEnvOptOut =
        typeof window !== 'undefined' &&
        (window.ANALYTICS_DISABLED === true || window.ANALYTICS_DISABLED === 'true');

    return !hasOptedIn || isDevMode || isEnvOptOut;
};
