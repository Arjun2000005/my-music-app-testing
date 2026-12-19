import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Switch } from '/@/shared/components/switch/switch';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';

export const PlayerControlsCard = memo(() => {
    const { t } = useTranslation();
    const settings = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();

    const options: SettingOption[] = [
        {
            control: (
                <Switch
                    checked={Boolean(settings.skipButtons.enabled)}
                    onChange={(e) =>
                        setSettings({
                            general: {
                                ...settings,
                                skipButtons: {
                                    ...settings.skipButtons,
                                    enabled: e.currentTarget.checked,
                                },
                            },
                        })
                    }
                />
            ),
            description: 'Show skip backward and forward buttons in the player bar.',
            title: 'Skip buttons',
        },
        {
            control: (
                <Group gap="xs" wrap="nowrap">
                    <Tooltip label={t('common.backward')}>
                        <NumberInput
                            min={0}
                            onChange={(val) => {
                                const parsed = Number(val);
                                if (!Number.isFinite(parsed)) return;
                                setSettings({
                                    general: {
                                        ...settings,
                                        skipButtons: {
                                            ...settings.skipButtons,
                                            skipBackwardSeconds: Math.max(0, parsed),
                                        },
                                    },
                                });
                            }}
                            value={settings.skipButtons.skipBackwardSeconds}
                            width={75}
                        />
                    </Tooltip>
                    <Tooltip label={t('common.forward')}>
                        <NumberInput
                            min={0}
                            onChange={(val) => {
                                const parsed = Number(val);
                                if (!Number.isFinite(parsed)) return;
                                setSettings({
                                    general: {
                                        ...settings,
                                        skipButtons: {
                                            ...settings.skipButtons,
                                            skipForwardSeconds: Math.max(0, parsed),
                                        },
                                    },
                                });
                            }}
                            value={settings.skipButtons.skipForwardSeconds}
                            width={75}
                        />
                    </Tooltip>
                </Group>
            ),
            description: t('setting.skipDuration', { context: 'description' }),
            title: t('setting.skipDuration'),
        },
        {
            control: (
                <NumberInput
                    max={25}
                    min={1}
                    onChange={(val) => {
                        const parsed = Number(val);
                        if (!Number.isFinite(parsed)) return;
                        setSettings({
                            general: {
                                ...settings,
                                volumeWheelStep: Math.min(25, Math.max(1, parsed)),
                            },
                        });
                    }}
                    value={settings.volumeWheelStep}
                    width={90}
                />
            ),
            description: t('setting.volumeWheelStep', { context: 'description' }),
            title: t('setting.volumeWheelStep'),
        },
    ];

    return <SettingsSection options={options} title="Player Controls" />;
});

PlayerControlsCard.displayName = 'PlayerControlsCard';
