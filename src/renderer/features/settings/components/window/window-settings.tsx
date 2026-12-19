import isElectron from 'is-electron';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { openRestartRequiredToast } from '/@/renderer/features/settings/restart-toast';
import { useSettingsStoreActions, useWindowSettings } from '/@/renderer/store';
import { Switch } from '/@/shared/components/switch/switch';

const localSettings = isElectron() ? window.api.localSettings : null;

export const WindowSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useWindowSettings();
    const { setSettings } = useSettingsStoreActions();

    const windowOptions: SettingOption[] = [
        {
            control: (
                <Switch
                    aria-label="Enable system tray"
                    checked={settings.tray}
                    disabled={!isElectron()}
                    onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        localSettings?.set('window_enable_tray', checked);
                        if (checked) {
                            setSettings({
                                window: {
                                    tray: true,
                                },
                            });
                        } else {
                            localSettings?.set('window_start_minimized', false);
                            localSettings?.set('window_exit_to_tray', false);
                            localSettings?.set('window_minimize_to_tray', false);

                            setSettings({
                                window: {
                                    exitToTray: false,
                                    minimizeToTray: false,
                                    startMinimized: false,
                                    tray: false,
                                },
                            });
                        }
                        openRestartRequiredToast();
                    }}
                />
            ),
            description: t('setting.trayEnabled', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            note: t('common.restartRequired'),
            title: t('setting.trayEnabled'),
        },
        {
            control: (
                <Switch
                    aria-label="Toggle minimize to tray"
                    checked={settings.minimizeToTray}
                    disabled={!isElectron()}
                    onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        localSettings?.set('window_minimize_to_tray', checked);
                        setSettings({
                            window: {
                                minimizeToTray: checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.minimizeToTray', {
                context: 'description',
            }),
            isHidden: !isElectron() || !settings.tray,
            title: t('setting.minimizeToTray'),
        },
        {
            control: (
                <Switch
                    aria-label="Toggle exit to tray"
                    checked={settings.exitToTray}
                    disabled={!isElectron()}
                    onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        localSettings?.set('window_exit_to_tray', checked);
                        setSettings({
                            window: {
                                exitToTray: checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.exitToTray', {
                context: 'description',
            }),
            isHidden: !isElectron() || !settings.tray,
            title: t('setting.exitToTray'),
        },
        {
            control: (
                <Switch
                    aria-label="Toggle start in tray"
                    checked={settings.startMinimized}
                    disabled={!isElectron()}
                    onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        localSettings?.set('window_start_minimized', checked);
                        setSettings({
                            window: {
                                startMinimized: checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.startMinimized', {
                context: 'description',
            }),
            isHidden: !isElectron() || !settings.tray,
            title: t('setting.startMinimized'),
        },
        {
            control: (
                <Switch
                    aria-label="Toggle prevent sleep on playback"
                    checked={settings.preventSleepOnPlayback}
                    disabled={!isElectron() || settings.preventSuspendOnPlayback}
                    onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        localSettings?.set('window_prevent_sleep_on_playback', checked);
                        setSettings({
                            window: {
                                preventSleepOnPlayback: checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.preventSleepOnPlayback', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.preventSleepOnPlayback'),
        },
        {
            control: (
                <Switch
                    aria-label="Toggle prevent suspend on playback"
                    checked={settings.preventSuspendOnPlayback}
                    disabled={!isElectron() || settings.preventSleepOnPlayback}
                    onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        localSettings?.set('window_prevent_suspend_on_playback', checked);
                        setSettings({
                            window: {
                                preventSuspendOnPlayback: checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.preventSuspendOnPlayback', {
                context: 'description',
                postProcess: 'sentenceCase',
            }),
            isHidden: !isElectron(),
            title: t('setting.preventSuspendOnPlayback', { postProcess: 'sentenceCase' }),
        },
    ];

    return <SettingsSection options={windowOptions} title={t('page.setting.application')} />;
});

WindowSettings.displayName = 'WindowSettings';
