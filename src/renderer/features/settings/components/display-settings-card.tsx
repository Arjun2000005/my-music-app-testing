import isElectron from 'is-electron';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Switch } from '/@/shared/components/switch/switch';

const localSettings = isElectron() ? window.api.localSettings : null;

export const DisplaySettingsCard = memo(() => {
    const { t } = useTranslation();
    const settings = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();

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
    ];

    return <SettingsSection options={options} title="Display & Behavior" />;
});

DisplaySettingsCard.displayName = 'DisplaySettingsCard';
