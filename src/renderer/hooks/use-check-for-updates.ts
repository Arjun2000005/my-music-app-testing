import isElectron from 'is-electron';
import { useEffect } from 'react';

import { IS_BETA_BUILD, useAppUpdater } from '/@/renderer/hooks/use-app-updater';
import { parseVersionFromTag, useGithubLatestRelease } from '/@/renderer/hooks/use-github-releases';
import { useAppStore, useWindowSettings } from '/@/renderer/store';

// 6 hours
const CHECK_FOR_UPDATES_INTERVAL_MS = 6 * 60 * 60 * 1000;

export const useCheckForUpdates = () => {
    const setLatestVersion = useAppStore((state) => state.actions.setLatestVersion);
    const { disableAutoUpdate } = useWindowSettings();
    const { checkForUpdates } = useAppUpdater();

    const query = useGithubLatestRelease({
        enabled: !IS_BETA_BUILD,
        refetchInterval: CHECK_FOR_UPDATES_INTERVAL_MS,
        refetchIntervalInBackground: true,
    });

    useEffect(() => {
        if (!IS_BETA_BUILD && query.data) {
            setLatestVersion(parseVersionFromTag(query.data.tag_name));
        }
    }, [query.data, setLatestVersion]);

    useEffect(() => {
        if (!IS_BETA_BUILD || !isElectron() || disableAutoUpdate) {
            return;
        }

        const interval = setInterval(() => {
            void checkForUpdates();
        }, CHECK_FOR_UPDATES_INTERVAL_MS);

        return () => clearInterval(interval);
    }, [checkForUpdates, disableAutoUpdate]);

    return query;
};
