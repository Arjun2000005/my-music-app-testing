import { openModal } from '@mantine/modals';
import isElectron from 'is-electron';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import packageJson from '../../../package.json';

import { openCreatePlaylistModal } from '/@/renderer/features/playlists/components/create-playlist-form';
import {
    useIsPlayingRadio,
    useIsRadioActive,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { ServerList } from '/@/renderer/features/servers/components/server-list';
import { openSettingsModal } from '/@/renderer/features/settings/utils/open-settings-modal';
import { openReleaseNotesModal } from '/@/renderer/release-notes-modal';
import {
    useAppStore,
    useAppStoreActions,
    useCommandPalette,
    useCurrentServer,
    usePlayerHydrated,
    usePlayerRepeat,
    usePlayerShuffle,
    usePlayerStatus,
} from '/@/renderer/store';
import { useProfileStore } from '/@/renderer/store/profile.store';
import { PlayerShuffle, PlayerStatus } from '/@/shared/types/types';

const ipc = isElectron() ? window.api.ipc : null;

export const useNativeMenuSync = () => {
    const { t } = useTranslation();
    const privateMode = useAppStore((state) => state.privateMode);
    const sidebar = useAppStore((state) => state.sidebar);
    const { setPrivateMode, setSideBar } = useAppStoreActions();
    const { open: openCommandPalette } = useCommandPalette();
    const server = useCurrentServer();
    const playerHydrated = usePlayerHydrated();
    const playerRepeat = usePlayerRepeat();
    const playerShuffle = usePlayerShuffle();
    const playerStatus = usePlayerStatus();
    const isRadioActive = useIsRadioActive();
    const isPlayingRadio = useIsPlayingRadio();
    const profileDisplayName = useProfileStore((state) => state.displayName);

    useEffect(() => {
        if (!isElectron()) {
            return undefined;
        }

        window.api.utils.rendererOpenSettings(() => {
            openSettingsModal();
        });

        return () => {
            ipc?.removeAllListeners('renderer-open-settings');
        };
    }, []);

    useEffect(() => {
        if (!isElectron()) {
            return undefined;
        }

        window.api.utils.rendererOpenCommandPalette(() => {
            openCommandPalette();
        });

        return () => {
            ipc?.removeAllListeners('renderer-open-command-palette');
        };
    }, [openCommandPalette]);

    useEffect(() => {
        if (!isElectron()) {
            return undefined;
        }

        window.api.utils.rendererOpenCreatePlaylist(() => {
            openCreatePlaylistModal(server);
        });

        return () => {
            ipc?.removeAllListeners('renderer-open-create-playlist');
        };
    }, [server]);

    useEffect(() => {
        if (!isElectron()) {
            return undefined;
        }

        window.api.utils.rendererOpenManageServers(() => {
            openModal({
                children: <ServerList />,
                title: t('page.manageServers.title'),
            });
        });

        return () => {
            ipc?.removeAllListeners('renderer-open-manage-servers');
        };
    }, [t]);

    useEffect(() => {
        if (!isElectron()) {
            return undefined;
        }

        window.api.utils.rendererTogglePrivateMode(() => {
            setPrivateMode(!privateMode);
        });

        return () => {
            ipc?.removeAllListeners('renderer-toggle-private-mode');
        };
    }, [privateMode, setPrivateMode]);

    useEffect(() => {
        if (!isElectron()) {
            return undefined;
        }

        window.api.utils.rendererToggleSidebar(() => {
            setSideBar({ collapsed: true });
        });

        return () => {
            ipc?.removeAllListeners('renderer-toggle-sidebar');
        };
    }, [setSideBar]);

    useEffect(() => {
        if (!isElectron()) {
            return;
        }

        const effectiveStatus = isRadioActive
            ? isPlayingRadio
                ? PlayerStatus.PLAYING
                : PlayerStatus.PAUSED
            : playerStatus;
        ipc?.send('update-playback', effectiveStatus);
    }, [isPlayingRadio, isRadioActive, playerStatus]);

    useEffect(() => {
        if (!isElectron()) {
            return;
        }

        if (!playerHydrated) {
            return;
        }

        ipc?.send('update-repeat', playerRepeat);
        ipc?.send('update-shuffle', playerShuffle !== PlayerShuffle.NONE);
    }, [playerHydrated, playerRepeat, playerShuffle]);

    useEffect(() => {
        if (!isElectron()) {
            return;
        }

        ipc?.send('update-private-mode', privateMode);
    }, [privateMode]);

    useEffect(() => {
        if (!isElectron()) {
            return;
        }

        ipc?.send('update-sidebar-collapsed', sidebar.collapsed);
    }, [sidebar.collapsed]);

    useEffect(() => {
        if (!isElectron()) {
            return;
        }

        window.api.utils.setAnalyticsNickname?.(profileDisplayName);
    }, [profileDisplayName]);

    useEffect(() => {
        if (!isElectron()) {
            return undefined;
        }

        window.api.utils.rendererOpenReleaseNotes(() => {
            openReleaseNotesModal(
                t('common.newVersion', { version: packageJson.version }) as string,
            );
        });

        return () => {
            ipc?.removeAllListeners('renderer-open-release-notes');
        };
    }, [t]);
};
