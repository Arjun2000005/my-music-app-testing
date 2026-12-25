import clsx from 'clsx';
import isElectron from 'is-electron';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './about-settings-card.module.css';

import echoLogoUrl from '/@/renderer/assets/echo-logo.png';
import { openFeedbackModal } from '/@/renderer/features/feedback/utils/open-feedback-modal';
import {
    formatUpdateProgress,
    IS_BETA_BUILD,
    useAppUpdater,
} from '/@/renderer/hooks/use-app-updater';
import { openReleaseNotesModal } from '/@/renderer/release-notes-modal';
import { useLatestVersion } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';
import { Icon } from '/@/shared/components/icon/icon';
import { Progress } from '/@/shared/components/progress/progress';
import { toast } from '/@/shared/components/toast/toast';

const GITHUB_REPO_URL = 'https://github.com/Arjun2000005/my-music-app-testing';
const MICROSOFT_STORE_URL = 'ms-windows-store://pdp/?ProductId=9NBJ9DC7269L';

function getPlatformLabel(): string {
    if (isElectron()) {
        if (window.api.utils?.isWindows()) return 'Windows';
        if (window.api.utils?.isMacOS()) return 'macOS';
        if (window.api.utils?.isLinux()) return 'Linux';
    }
    return 'Browser';
}

export const AboutSettingsCard = () => {
    const { t } = useTranslation();
    const { currentVersion } = useLatestVersion();
    const { checkForUpdates, downloadUpdate, installUpdate, state } = useAppUpdater();
    const [statusNote, setStatusNote] = useState<null | string>(null);

    const isWindowsStoreBuild = isElectron() && Boolean(window.api.utils?.isWindowsStore?.());
    const platformLabel = getPlatformLabel();
    const runtimeLabel = isElectron()
        ? isWindowsStoreBuild
            ? 'Desktop (Microsoft Store)'
            : 'Desktop (Electron)'
        : 'Web Client';
    const channelLabel = isWindowsStoreBuild ? 'Store' : IS_BETA_BUILD ? 'Beta' : 'Stable';
    const isBusy =
        state.status === 'checking' ||
        state.status === 'downloading' ||
        state.status === 'installing';

    const handleUpdateAction = async () => {
        setStatusNote(null);

        if (!isElectron()) {
            const msg = 'Update checks are available in the desktop app.';
            setStatusNote(msg);
            toast.info({ message: msg });
            return;
        }

        if (state.status === 'available') {
            await downloadUpdate();
            return;
        }

        if (state.status === 'downloaded') {
            await installUpdate();
            return;
        }

        const result = await checkForUpdates();
        if (!result) {
            const msg = 'Could not check for updates right now.';
            setStatusNote(msg);
            toast.error({ message: msg });
            return;
        }

        if (result.state.status === 'not-available') {
            const msg = t('setting.upToDate', {
                defaultValue: `You're up to date (v${currentVersion}).`,
                version: currentVersion,
            }) as string;
            setStatusNote(msg);
            toast.success({ message: msg });
        } else if (result.state.status === 'error') {
            const msg = result.state.error || (t('setting.updateError') as string);
            setStatusNote(msg);
            toast.error({ message: msg });
        } else if (result.state.status === 'available' && result.state.availableVersion) {
            const msg = t('setting.updateAvailable', {
                version: result.state.availableVersion,
            }) as string;
            setStatusNote(msg);
            toast.info({ message: msg });
        }
    };

    let statusIcon: 'check' | 'download' | 'refresh' | 'spinner' | 'warn' = 'refresh';
    let statusAnimate: 'spin' | undefined;
    let statusText =
        statusNote || `Running OX Music v${currentVersion} on the ${channelLabel} channel.`;
    let buttonLabel = 'Check for updates';
    let buttonVariant: 'default' | 'filled' = 'filled';

    if (state.status === 'checking') {
        statusIcon = 'spinner';
        statusAnimate = 'spin';
        statusText = 'Checking for the latest release...';
        buttonLabel = 'Checking...';
        buttonVariant = 'default';
    } else if (state.status === 'available' && state.availableVersion) {
        statusIcon = 'download';
        statusText = `Version v${state.availableVersion} is ready to download.`;
        buttonLabel = `Download v${state.availableVersion}`;
    } else if (state.status === 'downloading') {
        statusIcon = 'spinner';
        statusAnimate = 'spin';
        statusText = state.progress
            ? formatUpdateProgress(state.progress)
            : 'Downloading update package...';
        buttonLabel = 'Downloading...';
        buttonVariant = 'default';
    } else if (state.status === 'downloaded' && state.downloadedVersion) {
        statusIcon = 'check';
        statusText = `Version v${state.downloadedVersion} is downloaded and ready to install.`;
        buttonLabel = 'Restart & install';
    } else if (state.status === 'installing') {
        statusIcon = 'spinner';
        statusAnimate = 'spin';
        statusText = 'Installing update and restarting...';
        buttonLabel = 'Installing...';
        buttonVariant = 'default';
    } else if (state.status === 'not-available') {
        statusIcon = 'check';
        statusText = statusNote || `You are running the latest version (v${currentVersion}).`;
        buttonVariant = 'default';
    } else if (state.status === 'error') {
        statusIcon = 'warn';
        statusText = state.error || statusNote || 'Unable to check for updates right now.';
        buttonLabel = 'Try again';
    }

    return (
        <div className={styles.wrapper}>
            <section aria-label="About OX Music" className={styles.identityCard}>
                <div className={styles.identityMain}>
                    <div className={styles.logoMedallion}>
                        <img
                            alt="OX Music"
                            className={styles.logoImg}
                            draggable={false}
                            src={echoLogoUrl}
                        />
                    </div>
                    <div className={styles.identityText}>
                        <div className={styles.wordmarkRow}>
                            <h4 className={styles.wordmark}>OX Music</h4>
                            <span className={styles.channelChip}>{channelLabel}</span>
                        </div>
                        <p className={styles.tagline}>
                            Clean desktop music listening with synced lyrics and instant search.
                        </p>
                    </div>
                </div>

                <span className={styles.versionPill}>
                    <span aria-hidden="true" className={styles.versionDot} />
                    <span>v{currentVersion}</span>
                </span>
            </section>

            <section aria-label="Software updates" className={styles.updateCard}>
                <div className={styles.updateLeft}>
                    <span
                        className={clsx(styles.updateIconBox, {
                            [styles.updateIconError]:
                                !isWindowsStoreBuild && state.status === 'error',
                            [styles.updateIconOk]:
                                isWindowsStoreBuild ||
                                state.status === 'downloaded' ||
                                state.status === 'not-available',
                        })}
                    >
                        <Icon
                            animate={isWindowsStoreBuild ? undefined : statusAnimate}
                            color="inherit"
                            icon={isWindowsStoreBuild ? 'check' : statusIcon}
                            size="sm"
                        />
                    </span>
                    <div className={styles.updateCopy}>
                        <p className={styles.updateTitle}>Software Updates</p>
                        <p className={styles.updateDesc}>
                            {isWindowsStoreBuild
                                ? 'Updates are managed automatically by the Microsoft Store.'
                                : statusText}
                        </p>
                        {!isWindowsStoreBuild &&
                            state.status === 'downloading' &&
                            state.progress && (
                                <div className={styles.progressWrap}>
                                    <Progress
                                        size="xs"
                                        value={Math.min(100, Math.max(0, state.progress.percent))}
                                        w="100%"
                                    />
                                </div>
                            )}
                    </div>
                </div>

                {isWindowsStoreBuild ? (
                    <Button component="a" href={MICROSOFT_STORE_URL} size="sm" variant="default">
                        Open Store
                    </Button>
                ) : (
                    <Button
                        disabled={isBusy}
                        loading={isBusy}
                        onClick={() => void handleUpdateAction()}
                        size="sm"
                        variant={buttonVariant}
                    >
                        {buttonLabel}
                    </Button>
                )}
            </section>

            <div className={styles.actionGrid}>
                <a
                    className={styles.actionTile}
                    href={GITHUB_REPO_URL}
                    rel="noreferrer"
                    target="_blank"
                >
                    <div className={styles.tileHeader}>
                        <span className={styles.tileIcon}>
                            <Icon color="inherit" icon="brandGitHub" size="sm" />
                        </span>
                        <Icon className={styles.tileArrow} icon="externalLink" size="xs" />
                    </div>
                    <div>
                        <p className={styles.tileTitle}>GitHub</p>
                        <p className={styles.tileSub}>Source, releases, and build updates</p>
                    </div>
                </a>

                <button className={styles.actionTile} onClick={openFeedbackModal} type="button">
                    <div className={styles.tileHeader}>
                        <span className={styles.tileIcon}>
                            <Icon color="inherit" icon="feedback" size="sm" />
                        </span>
                        <Icon className={styles.tileArrow} icon="arrowRightS" size="xs" />
                    </div>
                    <div>
                        <p className={styles.tileTitle}>Send Feedback</p>
                        <p className={styles.tileSub}>Suggest features or report issues</p>
                    </div>
                </button>

                <button
                    className={styles.actionTile}
                    onClick={() =>
                        openReleaseNotesModal(
                            t('common.newVersion', {
                                version: currentVersion,
                            }) as string,
                        )
                    }
                    type="button"
                >
                    <div className={styles.tileHeader}>
                        <span className={styles.tileIcon}>
                            <Icon color="inherit" icon="fileText" size="sm" />
                        </span>
                        <Icon className={styles.tileArrow} icon="arrowRightS" size="xs" />
                    </div>
                    <div>
                        <p className={styles.tileTitle}>Release Notes</p>
                        <p className={styles.tileSub}>Highlights for version v{currentVersion}</p>
                    </div>
                </button>
            </div>

            <div className={styles.specCard}>
                <div className={styles.specCell}>
                    <span className={styles.specLabel}>Version</span>
                    <span className={styles.specValue}>v{currentVersion}</span>
                </div>
                <div className={styles.specCell}>
                    <span className={styles.specLabel}>Platform</span>
                    <span className={styles.specValue}>{platformLabel}</span>
                </div>
                <div className={styles.specCell}>
                    <span className={styles.specLabel}>Runtime</span>
                    <span className={styles.specValue}>{runtimeLabel}</span>
                </div>
            </div>

            <footer className={styles.footerLine}>
                <span>Echo - built for distraction-free listening</span>
                <span>Avatar artwork by upklyak</span>
            </footer>
        </div>
    );
};
