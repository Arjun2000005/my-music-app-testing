import isElectron from 'is-electron';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    formatUpdateProgress,
    IS_BETA_BUILD,
    OPEN_UPDATE_DIALOG_EVENT,
    useAppUpdater,
} from '/@/renderer/hooks/use-app-updater';
import { Button } from '/@/shared/components/button/button';
import { Dialog } from '/@/shared/components/dialog/dialog';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Progress } from '/@/shared/components/progress/progress';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';

export const UpdateAvailableDialog = () => {
    const [opened, setOpened] = useState(false);
    const [version, setVersion] = useState<string>('');
    const { t } = useTranslation();
    const [versionDismissed, setVersionDismissed] = useLocalStorage<string>({
        key: 'version_dismissed',
    });

    const isBetaElectron = IS_BETA_BUILD && isElectron();
    const { checkForUpdates, downloadUpdate, installUpdate, state } = useAppUpdater();
    const lastAvailableRef = useRef<null | string>(null);
    const lastDownloadedRef = useRef<null | string>(null);

    useEffect(() => {
        if (!isElectron() || isBetaElectron) return;

        const handleUpdateAvailable = (newVersion: string) => {
            if (versionDismissed !== newVersion) {
                setVersion(newVersion);
                setOpened(true);
            }
        };

        return window.api.utils.rendererUpdateAvailable(handleUpdateAvailable);
    }, [isBetaElectron, versionDismissed]);

    useEffect(() => {
        if (!isBetaElectron) return;

        const handleOpenDialog = () => {
            setOpened(true);
        };

        window.addEventListener(OPEN_UPDATE_DIALOG_EVENT, handleOpenDialog);
        return () => {
            window.removeEventListener(OPEN_UPDATE_DIALOG_EVENT, handleOpenDialog);
        };
    }, [isBetaElectron]);

    useEffect(() => {
        if (!isBetaElectron) return;

        if (
            state.status === 'available' &&
            state.availableVersion &&
            state.availableVersion !== lastAvailableRef.current
        ) {
            lastAvailableRef.current = state.availableVersion;
            if (versionDismissed !== state.availableVersion) {
                setOpened(true);
            }
        }

        if (
            state.status === 'downloaded' &&
            state.downloadedVersion &&
            state.downloadedVersion !== lastDownloadedRef.current
        ) {
            lastDownloadedRef.current = state.downloadedVersion;
            setOpened(true);
        }
    }, [
        isBetaElectron,
        state.availableVersion,
        state.downloadedVersion,
        state.status,
        versionDismissed,
    ]);

    const handleDismiss = () => {
        if (state.status === 'installing') {
            return;
        }

        if (isBetaElectron) {
            if (state.status === 'available' && state.availableVersion) {
                setVersionDismissed(state.availableVersion);
            }
        } else if (version) {
            setVersionDismissed(version);
        }

        setOpened(false);
    };

    if (!isBetaElectron) {
        return (
            <Dialog
                onClose={handleDismiss}
                opened={opened}
                position={{ bottom: 100, right: 12 }}
                radius="md"
                size="lg"
                withCloseButton
            >
                <Stack gap="md">
                    <Text fw={700} size="md">
                        {t('common.newVersionAvailable')} - {version}
                    </Text>
                    <Group justify="flex-end">
                        <Button onClick={handleDismiss} size="xs" variant="default">
                            {t('common.dismiss')}
                        </Button>
                        <Button
                            component="a"
                            href="https://github.com/jeffvli/feishin/releases/latest"
                            onClick={handleDismiss}
                            rightSection={<Icon icon="externalLink" size="sm" />}
                            size="xs"
                            target="_blank"
                            variant="filled"
                        >
                            {t('action.viewMore')}
                        </Button>
                    </Group>
                </Stack>
            </Dialog>
        );
    }

    const targetVersion = state.downloadedVersion ?? state.availableVersion ?? state.currentVersion;
    const progressPercent = Math.min(100, Math.max(0, state.progress?.percent ?? 0));

    let heading = `${t('common.newVersionAvailable')} - v${targetVersion}`;
    if (state.status === 'downloaded') {
        heading = t('setting.updateDownloaded', { version: targetVersion });
    } else if (state.status === 'downloading') {
        heading = `${t('setting.downloadingUpdate')} (v${targetVersion})`;
    } else if (state.status === 'error') {
        heading = t('setting.updateError');
    } else if (state.status === 'installing') {
        heading = t('setting.installingUpdate');
    }

    const handleRetry = () => {
        if (state.availableVersion) {
            void downloadUpdate();
        } else {
            void checkForUpdates();
        }
    };

    return (
        <Dialog
            onClose={handleDismiss}
            opened={opened}
            position={{ bottom: 100, right: 12 }}
            radius="md"
            size="lg"
            withCloseButton={state.status !== 'installing'}
        >
            <Stack gap="sm">
                <Text fw={700} size="md">
                    {heading}
                </Text>
                <Text isMuted size="xs">
                    {state.status === 'downloaded'
                        ? t('setting.updateDownloaded_description')
                        : t('setting.updateCurrentVersion', { version: state.currentVersion })}
                </Text>

                {state.status === 'downloading' && state.progress && (
                    <Stack gap={4}>
                        <Progress size="sm" value={progressPercent} w="100%" />
                        <Text isMuted size="xs">
                            {formatUpdateProgress(state.progress)}
                        </Text>
                    </Stack>
                )}

                {state.status === 'error' && state.error && (
                    <Text c="red" size="xs">
                        {state.error}
                    </Text>
                )}

                <Group justify="flex-end" mt="xs">
                    <Button
                        disabled={state.status === 'installing'}
                        onClick={handleDismiss}
                        size="xs"
                        variant="default"
                    >
                        {t('common.dismiss')}
                    </Button>

                    {state.status === 'available' && (
                        <Button
                            leftSection={<Icon icon="download" size="sm" />}
                            onClick={() => void downloadUpdate()}
                            size="xs"
                            variant="filled"
                        >
                            {t('setting.downloadUpdate')}
                        </Button>
                    )}

                    {(state.status === 'downloading' || state.status === 'checking') && (
                        <Button disabled loading size="xs" variant="filled">
                            {state.status === 'downloading'
                                ? t('setting.downloadingUpdate')
                                : t('setting.checkingForUpdates')}
                        </Button>
                    )}

                    {(state.status === 'downloaded' || state.status === 'installing') && (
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
                    )}

                    {state.status === 'error' && (
                        <Button
                            leftSection={<Icon icon="refresh" size="sm" />}
                            onClick={handleRetry}
                            size="xs"
                            variant="filled"
                        >
                            {t('common.retry')}
                        </Button>
                    )}
                </Group>
            </Stack>
        </Dialog>
    );
};
