import clsx from 'clsx';
import isElectron from 'is-electron';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './update-available-dialog.module.css';

import {
    formatUpdateProgress,
    IS_BETA_BUILD,
    OPEN_UPDATE_DIALOG_EVENT,
    useAppUpdater,
} from '/@/renderer/hooks/use-app-updater';
import { Button } from '/@/shared/components/button/button';
import { Icon } from '/@/shared/components/icon/icon';
import { Modal } from '/@/shared/components/modal/modal';
import { Progress } from '/@/shared/components/progress/progress';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

const UPDATE_REMIND_INTERVAL_MS = 6 * 60 * 60 * 1000;
const UPDATE_SNOOZE_STORAGE_KEY = 'update_snooze';

interface UpdateSnoozeState {
    at: number;
    version: string;
}

function clearUpdateSnooze(): void {
    try {
        localStorage.removeItem(UPDATE_SNOOZE_STORAGE_KEY);
    } catch {
        // Ignore storage unavailability
    }
}

function getRemainingSnoozeMs(version: string, now = Date.now()): number {
    const snooze = readUpdateSnooze();
    if (!snooze || snooze.version !== version) {
        return 0;
    }
    return Math.max(0, snooze.at + UPDATE_REMIND_INTERVAL_MS - now);
}

function readUpdateSnooze(): null | UpdateSnoozeState {
    try {
        const raw = localStorage.getItem(UPDATE_SNOOZE_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<UpdateSnoozeState>;
        if (typeof parsed.version !== 'string' || typeof parsed.at !== 'number') {
            return null;
        }
        return { at: parsed.at, version: parsed.version };
    } catch {
        return null;
    }
}

function writeUpdateSnooze(version: string, at = Date.now()): void {
    try {
        const payload: UpdateSnoozeState = { at, version };
        localStorage.setItem(UPDATE_SNOOZE_STORAGE_KEY, JSON.stringify(payload));
    } catch {
        // Ignore storage unavailability
    }
}

export const UpdateAvailableDialog = () => {
    const [opened, setOpened] = useState(false);
    const [version, setVersion] = useState<string>('');
    const [snoozeTick, setSnoozeTick] = useState(0);
    const { t } = useTranslation();

    const isWindowsStoreBuild = isElectron() && Boolean(window.api.utils?.isWindowsStore?.());
    const isBetaElectron = !isWindowsStoreBuild && IS_BETA_BUILD && isElectron();
    const { checkForUpdates, downloadUpdate, installUpdate, state } = useAppUpdater();
    const remindTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);

    const targetVersion = isBetaElectron
        ? (state.downloadedVersion ?? state.availableVersion ?? state.currentVersion)
        : version;
    const hasPromptableUpdate = isBetaElectron
        ? Boolean(
              (state.status === 'available' && state.availableVersion) ||
              (state.status === 'downloaded' && state.downloadedVersion),
          )
        : Boolean(version);

    const schedulePrompt = useCallback((nextVersion: string) => {
        if (remindTimerRef.current) {
            clearTimeout(remindTimerRef.current);
            remindTimerRef.current = null;
        }

        const remainingMs = getRemainingSnoozeMs(nextVersion);
        if (remainingMs <= 0) {
            setOpened(true);
            return;
        }

        remindTimerRef.current = setTimeout(() => {
            remindTimerRef.current = null;
            setOpened(true);
        }, remainingMs);
    }, []);

    useEffect(() => {
        return () => {
            if (remindTimerRef.current) {
                clearTimeout(remindTimerRef.current);
                remindTimerRef.current = null;
            }
        };
    }, []);

    useEffect(() => {
        if (!isElectron() || isBetaElectron || isWindowsStoreBuild) return undefined;

        const handleUpdateAvailable = (newVersion: string) => {
            setVersion(newVersion);
            schedulePrompt(newVersion);
        };

        return window.api.utils.rendererUpdateAvailable(handleUpdateAvailable);
    }, [isBetaElectron, isWindowsStoreBuild, schedulePrompt]);

    useEffect(() => {
        if (!isBetaElectron) return undefined;

        const handleOpenDialog = () => {
            setOpened(true);
        };

        window.addEventListener(OPEN_UPDATE_DIALOG_EVENT, handleOpenDialog);
        return () => {
            window.removeEventListener(OPEN_UPDATE_DIALOG_EVENT, handleOpenDialog);
        };
    }, [isBetaElectron]);

    useEffect(() => {
        if (isWindowsStoreBuild || !hasPromptableUpdate || !targetVersion || opened) {
            return;
        }

        schedulePrompt(targetVersion);
    }, [
        hasPromptableUpdate,
        isWindowsStoreBuild,
        opened,
        schedulePrompt,
        snoozeTick,
        targetVersion,
    ]);

    const handleLater = () => {
        if (state.status === 'installing') {
            return;
        }

        if (targetVersion) {
            writeUpdateSnooze(targetVersion);
        }

        setOpened(false);
        setSnoozeTick((tick) => tick + 1);
    };

    const handleInstall = () => {
        clearUpdateSnooze();
        if (state.status === 'downloaded') {
            void installUpdate();
            return;
        }
        void downloadUpdate();
    };

    const handleRetry = () => {
        clearUpdateSnooze();
        if (state.availableVersion) {
            void downloadUpdate();
        } else {
            void checkForUpdates();
        }
    };

    const isInstalling = isBetaElectron && state.status === 'installing';
    const isDownloading = isBetaElectron && state.status === 'downloading';
    const isChecking = isBetaElectron && state.status === 'checking';
    const isDownloaded = isBetaElectron && state.status === 'downloaded';
    const isError = isBetaElectron && state.status === 'error';
    const progressPercent = Math.min(100, Math.max(0, state.progress?.percent ?? 0));

    let heading = 'Update available';
    let subtitle = 'A new version is ready to install.';
    let iconName: 'check' | 'download' | 'refresh' = 'download';

    if (isDownloaded) {
        heading = 'Ready to install';
        subtitle = 'Restart now to finish updating.';
        iconName = 'check';
    } else if (isDownloading) {
        heading = 'Downloading update';
        subtitle = 'Hang tight while the update downloads.';
    } else if (isInstalling) {
        heading = 'Installing update';
        subtitle = 'Restarting OX Music...';
    } else if (isError) {
        heading = 'Update failed';
        subtitle = state.error || 'Could not complete the update.';
        iconName = 'refresh';
    }

    const modalHandlers = {
        close: handleLater,
        open: () => setOpened(true),
        toggle: () => (opened ? handleLater() : setOpened(true)),
    };

    if (isWindowsStoreBuild) {
        return null;
    }

    return (
        <Modal
            classNames={{
                body: styles.body,
                content: styles.content,
            }}
            closeOnClickOutside={!isInstalling}
            closeOnEscape={!isInstalling}
            handlers={modalHandlers}
            opened={opened}
            size={380}
            withCloseButton={false}
        >
            <Stack align="center" gap="md">
                <div className={clsx(styles.iconBadge, isError && styles.iconBadgeError)}>
                    <Icon icon={iconName} size="xl" />
                </div>

                <Stack align="center" gap={6}>
                    <Text fw={700} size="lg" ta="center">
                        {heading}
                    </Text>
                    {targetVersion && (
                        <div className={styles.versionPill}>
                            {isBetaElectron && (
                                <>
                                    <span>v{state.currentVersion}</span>
                                    <span aria-hidden="true" className={styles.versionArrow}>
                                        →
                                    </span>
                                </>
                            )}
                            <span>v{targetVersion.replace(/^v/, '')}</span>
                        </div>
                    )}
                </Stack>

                <Text c={isError ? 'red' : undefined} isMuted={!isError} size="sm" ta="center">
                    {subtitle}
                </Text>

                {isDownloading && state.progress && (
                    <Stack gap={6} w="100%">
                        <Progress radius="xl" size="sm" value={progressPercent} w="100%" />
                        <Text isMuted size="xs" ta="center">
                            {formatUpdateProgress(state.progress)}
                        </Text>
                    </Stack>
                )}

                <div className={styles.actions}>
                    <Button
                        disabled={isInstalling}
                        fullWidth
                        onClick={handleLater}
                        radius="xl"
                        size="sm"
                        variant="default"
                    >
                        Later
                    </Button>

                    {!isBetaElectron && (
                        <Button
                            component="a"
                            fullWidth
                            href="https://github.com/jeffvli/feishin/releases/latest"
                            onClick={handleLater}
                            radius="xl"
                            size="sm"
                            target="_blank"
                            variant="filled"
                        >
                            Install
                        </Button>
                    )}

                    {isBetaElectron && !isError && !isDownloading && !isChecking && (
                        <Button
                            disabled={isInstalling}
                            fullWidth
                            loading={isInstalling}
                            onClick={handleInstall}
                            radius="xl"
                            size="sm"
                            variant="filled"
                        >
                            {isInstalling ? 'Installing...' : 'Install'}
                        </Button>
                    )}

                    {isBetaElectron && (isDownloading || isChecking) && (
                        <Button disabled fullWidth loading radius="xl" size="sm" variant="filled">
                            {isDownloading ? 'Downloading...' : 'Checking...'}
                        </Button>
                    )}

                    {isBetaElectron && isError && (
                        <Button
                            fullWidth
                            onClick={handleRetry}
                            radius="xl"
                            size="sm"
                            variant="filled"
                        >
                            {t('common.retry')}
                        </Button>
                    )}
                </div>
            </Stack>
        </Modal>
    );
};
