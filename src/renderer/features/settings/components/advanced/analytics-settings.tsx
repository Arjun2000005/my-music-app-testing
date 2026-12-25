import isElectron from 'is-electron';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    ANALYTICS_CONSENT_EVENT,
    getAnalyticsConsent,
    readLocalAnalyticsConsent,
    setAnalyticsConsent,
} from '/@/renderer/features/analytics/utils/analytics-consent';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { Switch } from '/@/shared/components/switch/switch';

export const AnalyticsSettings = memo(() => {
    const { t } = useTranslation();
    const [status, setStatus] = useState<{ configured: boolean; enabled: boolean }>(() => ({
        configured: true,
        enabled: isElectron() ? false : readLocalAnalyticsConsent(),
    }));
    const [isUpdating, setIsUpdating] = useState(false);

    useEffect(() => {
        let active = true;
        void getAnalyticsConsent().then((next) => {
            if (active) {
                setStatus(next);
            }
        });

        const handleConsentChange = (event: Event) => {
            const enabled = (event as CustomEvent<{ enabled?: boolean }>).detail?.enabled;
            if (typeof enabled === 'boolean') {
                setStatus((prev) => ({ ...prev, enabled }));
            }
        };

        window.addEventListener(ANALYTICS_CONSENT_EVENT, handleConsentChange);
        return () => {
            active = false;
            window.removeEventListener(ANALYTICS_CONSENT_EVENT, handleConsentChange);
        };
    }, []);

    const handleSetSendAnalytics = async (send: boolean) => {
        setIsUpdating(true);
        try {
            const nextEnabled = await setAnalyticsConsent(send);
            setStatus((prev) => ({ ...prev, enabled: nextEnabled }));
        } finally {
            setIsUpdating(false);
        }
    };

    const analyticsOptions: SettingOption[] = [
        {
            control: (
                <Switch
                    aria-label={t('setting.analyticsEnable')}
                    checked={status.enabled}
                    disabled={isUpdating || !status.configured}
                    onChange={(e) => {
                        void handleSetSendAnalytics(e.currentTarget.checked);
                    }}
                />
            ),
            description: status.configured
                ? t('setting.analyticsEnable_description')
                : 'Analytics endpoint is not configured in this build.',
            title: t('setting.analyticsEnable'),
        },
    ];

    return <SettingsSection options={analyticsOptions} title={t('page.setting.analytics')} />;
});

AnalyticsSettings.displayName = 'AnalyticsSettings';
