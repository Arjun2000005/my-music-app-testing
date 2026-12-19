import isElectron from 'is-electron';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Switch } from '/@/shared/components/switch/switch';

const localSettings = isElectron() ? window.api.localSettings : null;
const utilsApi = isElectron() ? window.api.utils : null;

export const DisplaySettingsCard = memo(() => {
    const { t } = useTranslation();
    const settings = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();
    const [analyticsState, setAnalyticsState] = useState<{
        configured: boolean;
        enabled: boolean;
    }>({ configured: false, enabled: false });
    const [analyticsBusy, setAnalyticsBusy] = useState(false);

    useEffect(() => {
        if (!utilsApi?.getAnalyticsStatus) {
            return undefined;
        }
        let active = true;
        void utilsApi
            .getAnalyticsStatus()
            .then((status) => {
                if (active) {
                    setAnalyticsState(status);
                }
            })
            .catch(() => {});
        return () => {
            active = false;
        };
    }, []);

    const options: SettingOption[] = [
        {
            control: (
                <NumberInput
                    max={300}
                    min={50}
                    onChange={(raw) => {
                        const parsed = Number(raw);
                        if (!Number.isFinite(parsed)) return;
                        const newVal = Math.min(Math.max(parsed, 50), 300);
                        setSettings({ general: { ...settings, zoomFactor: newVal } });
                        localSettings?.setZoomFactor(newVal);
                    }}
                    rightSection="%"
                    step={5}
                    value={settings.zoomFactor}
                    width={105}
                />
            ),
            description: t('setting.zoom', { context: 'description' }),
            isHidden: !isElectron(),
            title: t('setting.zoom'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.savePlayQueue')}
                    defaultChecked={settings.resume}
                    onChange={(e) => {
                        localSettings?.set('resume', e.currentTarget.checked);
                        setSettings({
                            general: { ...settings, resume: e.currentTarget.checked },
                        });
                    }}
                />
            ),
            description: t('setting.savePlayQueue', { context: 'description' }),
            isHidden: !isElectron(),
            title: t('setting.savePlayQueue'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.confirmQueueChanges')}
                    checked={settings.confirmQueueChanges}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                ...settings,
                                confirmQueueChanges: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.confirmQueueChanges', { context: 'description' }),
            title: t('setting.confirmQueueChanges'),
        },
        {
            control: (
                <Switch
                    aria-label="Share anonymous usage stats"
                    checked={analyticsState.enabled}
                    disabled={analyticsBusy || !analyticsState.configured}
                    onChange={(e) => {
                        const nextEnabled = e.currentTarget.checked;
                        if (!utilsApi?.setAnalyticsEnabled) {
                            return;
                        }
                        setAnalyticsBusy(true);
                        setAnalyticsState((prev) => ({ ...prev, enabled: nextEnabled }));
                        void utilsApi
                            .setAnalyticsEnabled(nextEnabled)
                            .then((status) => {
                                setAnalyticsState(status);
                            })
                            .catch(() => {
                                setAnalyticsState((prev) => ({ ...prev, enabled: !nextEnabled }));
                            })
                            .finally(() => {
                                setAnalyticsBusy(false);
                            });
                    }}
                />
            ),
            description:
                'Optional and off by default. Shares an anonymous ID, app version, OS, approximate region, optional nickname, and play state (never songs or history). Turning this off deletes your analytics record.',
            isHidden: !isElectron() || !analyticsState.configured,
            title: 'Share anonymous usage stats',
        },
    ];

    return <SettingsSection options={options} title="Display & Behavior" />;
});

DisplaySettingsCard.displayName = 'DisplaySettingsCard';
