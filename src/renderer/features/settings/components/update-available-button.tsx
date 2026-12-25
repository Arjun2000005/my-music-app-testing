import isElectron from 'is-electron';
import { useTranslation } from 'react-i18next';

import { IS_BETA_BUILD, toTag, useAppUpdater } from '/@/renderer/hooks';
import { useLatestVersion } from '/@/renderer/store';
import { Button } from '/@/shared/components/button/button';

export const UpdateAvailableButton = () => {
    const { t } = useTranslation();
    const { currentVersion, isUpdateAvailable, latestVersion } = useLatestVersion();
    const { openUpdateDialog, state } = useAppUpdater();

    const isWindowsStoreBuild = isElectron() && Boolean(window.api.utils?.isWindowsStore?.());

    if (isWindowsStoreBuild) {
        return null;
    }

    if (IS_BETA_BUILD && isElectron()) {
        const version = state.downloadedVersion ?? state.availableVersion;
        const hasVisibleBetaUpdate =
            Boolean(version) &&
            (state.status === 'available' ||
                state.status === 'downloading' ||
                state.status === 'downloaded' ||
                state.status === 'installing' ||
                state.status === 'error');

        if (!hasVisibleBetaUpdate || !version) {
            return null;
        }

        let label = `${t('common.newVersionAvailable')}: v${version}`;
        if (state.status === 'downloaded') {
            label = `${t('setting.restartAndInstall')} (v${version})`;
        } else if (state.status === 'downloading') {
            const percent = Math.round(state.progress?.percent ?? 0);
            label = `${t('setting.downloadingUpdate')} ${percent}%`;
        } else if (state.status === 'installing') {
            label = t('setting.installingUpdate');
        }

        return (
            <Button onClick={openUpdateDialog} size="compact-sm" variant="filled">
                {label}
            </Button>
        );
    }

    if (!isUpdateAvailable || !latestVersion) {
        return null;
    }

    return (
        <Button
            component="a"
            href={`https://github.com/jeffvli/feishin/releases/tag/${toTag(latestVersion || currentVersion)}`}
            size="compact-sm"
            target="_blank"
            variant="filled"
        >
            {t('common.newVersionAvailable')}: v{latestVersion}
        </Button>
    );
};
