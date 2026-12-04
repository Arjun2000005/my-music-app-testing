import isElectron from 'is-electron';
import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import {
    formatUpdateProgress,
    IS_BETA_BUILD,
    useAppUpdater,
} from '/@/renderer/hooks/use-app-updater';
import { useSettingsStoreActions, useWindowSettings } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Progress } from '/@/shared/components/progress/progress';
import { Select } from '/@/shared/components/select/select';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';

const localSettings = isElectron() ? window.api.localSettings : null;
const utils = isElectron() ? window.api.utils : null;

function disableAutoUpdates(): boolean {
    return Boolean(!isElectron() || utils?.disableAutoUpdates());
}

export const UpdateSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useWindowSettings();
    const { setSettings } = useSettingsStoreActions();
    const { checkForUpdates, downloadUpdate, installUpdate, state } = useAppUpdater();

    const isBetaElectron = IS_BETA_BUILD && isElectron();

    const renderBetaUpdateStatusDescription = () => {
        if (state.status === 'checking') {
            return t('setting.checkingForUpdates');
        }
        if (state.status === 'available' && state.availableVersion) {
            return t('setting.updateAvailable', { version: state.availableVersion });
        }
        if (state.status === 'downloading' && state.progress) {
            return (
                <Stack gap={6}>
                    <Text isMuted size="xs">
                        {formatUpdateProgress(state.progress)}
                    </Text>
                    <Progress
                        size="sm"
                        value={Math.min(100, Math.max(0, state.progress.percent))}
                        w="100%"
                    />
                </Stack>
            );
        }
        if (state.status === 'downloaded' && state.downloadedVersion) {
            return t('setting.updateDownloaded', { version: state.downloadedVersion });
        }
        if (state.status === 'installing') {
            return t('setting.installingUpdate');
        }
        if (state.status === 'error') {
            return state.error || t('setting.updateError');
        }
        if (state.status === 'not-available') {
            return t('setting.upToDate', { version: state.currentVersion });
        }
        return t('setting.updateCurrentVersion', { version: state.currentVersion });
    };

    const renderBetaUpdateAction = () => {
        if (state.status === 'checking') {
            return (
                <Button disabled loading size="xs" variant="default">
                    {t('setting.checkingForUpdates')}
                </Button>
            );
        }

        if (state.status === 'available') {
            return (
                <Group gap="xs">
                    <Button onClick={() => void checkForUpdates()} size="xs" variant="default">
                        {t('setting.checkForUpdates')}
                    </Button>
                    <Button
                        leftSection={<Icon icon="download" size="sm" />}
                        onClick={() => void downloadUpdate()}
                        size="xs"
                        variant="filled"
                    >
                        {t('setting.downloadUpdate')}
                    </Button>
                </Group>
            );
        }

        if (state.status === 'downloading') {
            return (
                <Button disabled loading size="xs" variant="filled">
                    {t('setting.downloadingUpdate')}
                </Button>
            );
        }

        if (state.status === 'downloaded' || state.status === 'installing') {
            return (
                <Button
                    disabled={state.status === 'installing'}
                    leftSection={<Icon icon="check" size="sm" />}
                    loading={state.status === 'installing'}
                    onClick={() => void installUpdate()}
                    size="xs"
                    variant="filled"
                >
                    {state.status === 'installing'
                        ? t('setting.installingUpdate')
                        : t('setting.restartAndInstall')}
                </Button>
            );
        }

        if (state.status === 'error') {
            return (
                <Group gap="xs">
                    <Button onClick={() => void checkForUpdates()} size="xs" variant="default">
                        {t('setting.checkForUpdates')}
                    </Button>
                    {state.availableVersion && (
                        <Button
                            leftSection={<Icon icon="refresh" size="sm" />}
                            onClick={() => void downloadUpdate()}
                            size="xs"
                            variant="filled"
                        >
                            {t('common.retry')}
                        </Button>
                    )}
                </Group>
            );
        }

        return (
            <Button
                leftSection={<Icon icon="refresh" size="sm" />}
                onClick={() => void checkForUpdates()}
                size="xs"
                variant="default"
            >
                {t('setting.checkForUpdates')}
            </Button>
        );
    };

    const updateOptions: SettingOption[] = [
        {
            control: (
                <Select
                    aria-label={t('setting.releaseChannel')}
                    data={[
                        {
                            label: t('setting.releaseChannel', {
                                context: 'optionLatest',
                            }),
                            value: 'latest',
                        },
                        {
                            label: t('setting.releaseChannel', {
                                context: 'optionBeta',
                            }),
                            value: 'beta',
                        },
                        {
                            label: t('setting.releaseChannel', {
                                context: 'optionAlpha',
                            }),
                            value: 'alpha',
                        },
                    ]}
                    disabled={IS_BETA_BUILD || disableAutoUpdates()}
                    onChange={(value) => {
                        if (!value || IS_BETA_BUILD) return;
                        localSettings?.set('release_channel', value);
                        setSettings({
                            window: {
                                releaseChannel: value as 'alpha' | 'beta' | 'latest',
                            },
                        });
                    }}
                    value={IS_BETA_BUILD ? 'beta' : settings.releaseChannel || 'latest'}
                />
            ),
            description: IS_BETA_BUILD
                ? t('setting.betaChannelLocked_description')
                : t('setting.releaseChannel', {
                      context: 'description',
                      defaultValue: 'Choose between stable or beta releases for automatic updates',
                  }),
            isHidden: disableAutoUpdates(),
            title: t('setting.releaseChannel'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.automaticUpdates')}
                    defaultChecked={!settings.disableAutoUpdate}
                    disabled={disableAutoUpdates()}
                    onChange={(e) => {
                        const enabled = e.currentTarget.checked;
                        localSettings?.set('disable_auto_updates', !enabled);
                        setSettings({
                            window: {
                                disableAutoUpdate: !enabled,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.automaticUpdates', {
                context: 'description',
            }),
            isHidden: disableAutoUpdates(),
            title: t('setting.automaticUpdates'),
        },
        ...(isBetaElectron
            ? [
                  {
                      control: renderBetaUpdateAction(),
                      description: renderBetaUpdateStatusDescription(),
                      isHidden: disableAutoUpdates(),
                      title: t('setting.updateStatus'),
                  },
              ]
            : []),
    ];

    return <SettingsSection options={updateOptions} title={t('page.setting.updates')} />;
});

UpdateSettings.displayName = 'UpdateSettings';
