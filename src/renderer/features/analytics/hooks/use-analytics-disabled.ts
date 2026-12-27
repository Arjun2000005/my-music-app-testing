import { readLocalAnalyticsConsent } from '../utils/analytics-consent';

export const isAnalyticsDisabled = () => {
    const isDevMode = process.env.NODE_ENV === 'development';
    const isEnvOptOut =
        typeof window !== 'undefined' &&
        (window.ANALYTICS_DISABLED === true || window.ANALYTICS_DISABLED === 'true');

    return isDevMode || isEnvOptOut || !readLocalAnalyticsConsent();
};
