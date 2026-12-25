import { openContextModal } from '@mantine/modals';
import { t } from 'i18next';
import isElectron from 'is-electron';
import { type MouseEvent, useCallback } from 'react';

import { cacheEchoSongs } from '/@/renderer/api/echo/echo-controller';
import { startItemDownloads } from '/@/renderer/features/context-menu/actions/download-action';
import { DlnaVolumeButton } from '/@/renderer/features/player/components/dlna/volume-button';
import { FullscreenVolumeControl } from '/@/renderer/features/player/components/fullscreen-volume-control';
import { SleepTimerButton } from '/@/renderer/features/player/components/sleep-timer-button';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useIsRadioActive } from '/@/renderer/features/radio/hooks/use-radio-player';
import { useAudioDevices } from '/@/renderer/features/settings/components/playback/audio-settings';
import { useCreateFavorite } from '/@/renderer/features/shared/mutations/create-favorite-mutation';
import { useDeleteFavorite } from '/@/renderer/features/shared/mutations/delete-favorite-mutation';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import {
    useAppStoreActions,
    useCurrentServerId,
    useFullScreenPlayerStore,
    useHotkeySettings,
    usePlaybackSettings,
    usePlaybackType,
    usePlayerData,
    usePlayerSong,
    useSettingsStoreActions,
    useShowFavorites,
    useSidebarRightExpanded,
    useVolumeWheelStep,
    useVolumeWidth,
} from '/@/renderer/store';
import { useFullScreenPlayerStoreActions } from '/@/renderer/store/full-screen-player.store';
import { isLocalSongId, useNetworkStore } from '/@/renderer/store/network.store';
import { logger } from '/@/renderer/utils/logger';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { toast } from '/@/shared/components/toast/toast';
import { useMediaQuery } from '/@/shared/hooks/use-media-query';
import { useThrottledCallback } from '/@/shared/hooks/use-throttled-callback';
import { LibraryItem, QueueSong } from '/@/shared/types/domain-types';
import { PlayerType } from '/@/shared/types/types';

export const RightControls = () => {
    const showFavorites = useShowFavorites();
    const playbackType = usePlaybackType();
    return (
        <Flex align="center" h="100%" justify="flex-end" px="1rem" py="0.5rem">
            <Group align="center" gap="xs" wrap="nowrap">
                <DownloadButton />
                <SleepTimerButton />
                <VideoButton />
                <LyricsButton />
                {showFavorites && <FavoriteButton />}
                <AddToPlaylistButton />
                <RightSidebarButton />
                {playbackType === PlayerType.DLNA ? <DlnaVolumeButton /> : <VolumeButton />}
            </Group>
        </Flex>
    );
};

const DownloadButton = () => {
    const currentSong = usePlayerSong();
    const currentServerId = useCurrentServerId();
    const isRadioActive = useIsRadioActive();
    const isOnline = useNetworkStore((state) => state.isOnline);

    if (isRadioActive) {
        return null;
    }

    const canDownload = Boolean(currentSong?.id) && isOnline && !isLocalSongId(currentSong?.id);

    const handleDownload = (e: MouseEvent<HTMLButtonElement>) => {
        e.stopPropagation();
        if (!currentSong?.id || !canDownload) return;
        try {
            startItemDownloads([currentSong.id], currentSong._serverId || currentServerId);
            toast[isElectron() ? 'info' : 'success']({
                message: t('action.downloadStarted', {
                    count: 1,
                    postProcess: 'sentenceCase',
                }),
            });
        } catch (error) {
            logger.error('Failed to download track', { error, id: currentSong.id });
            toast.error({
                message: t('error.genericError', { postProcess: 'sentenceCase' }),
            });
        }
    };

    return (
        <ActionIcon
            aria-label={t('page.contextMenu.download')}
            disabled={!canDownload}
            icon="download"
            iconProps={{ size: 'xl' }}
            onClick={handleDownload}
            role="button"
            size="sm"
            tooltip={{
                disabled: !canDownload,
                label: t('page.contextMenu.download'),
                openDelay: 0,
            }}
            variant="subtle"
        />
    );
};

const AddToPlaylistButton = () => {
    const currentSong = usePlayerSong();
    const isRadioActive = useIsRadioActive();

    if (isRadioActive) {
        return null;
    }

    const handleAddToPlaylist = (e: MouseEvent<HTMLButtonElement>) => {
        e.stopPropagation();
        if (!currentSong?.id) return;
        cacheEchoSongs(currentSong);
        openContextModal({
            innerProps: {
                songId: [currentSong.id],
            },
            modal: 'addToPlaylist',
            size: 'lg',
            title: t('page.contextMenu.addToPlaylist'),
        });
    };

    return (
        <ActionIcon
            disabled={!currentSong?.id}
            icon="playlistAdd"
            iconProps={{ size: 'xl' }}
            onClick={handleAddToPlaylist}
            role="button"
            size="sm"
            tooltip={{
                disabled: !currentSong?.id,
                label: t('action.addToPlaylist'),
                openDelay: 0,
            }}
            variant="subtle"
        />
    );
};

const VideoButton = () => {
    const currentSong = usePlayerSong();
    const videoExpanded = useFullScreenPlayerStore((state) => state.videoExpanded);
    const { setStore } = useFullScreenPlayerStoreActions();

    if (!currentSong?._isVideo) {
        return null;
    }

    return (
        <ActionIcon
            icon="video"
            iconProps={{
                color: videoExpanded ? 'primary' : undefined,
                size: 'xl',
            }}
            onClick={(e) => {
                e.stopPropagation();
                setStore({
                    expanded: false,
                    videoExpanded: !videoExpanded,
                    visualizerExpanded: false,
                });
            }}
            role="button"
            size="sm"
            tooltip={{
                label: t('player.watchVideo', 'Video'),
                openDelay: 0,
            }}
            variant="subtle"
        />
    );
};

const LyricsButton = () => {
    const activeTab = useFullScreenPlayerStore((state) => state.activeTab);
    const { setStore } = useFullScreenPlayerStoreActions();
    const isFullScreenPlayerExpanded = useFullScreenPlayerStore((state) => state.expanded);

    return (
        <ActionIcon
            icon="microphone"
            iconProps={{
                color: activeTab === 'lyrics' && isFullScreenPlayerExpanded ? 'primary' : undefined,
                size: 'xl',
            }}
            onClick={(e) => {
                e.stopPropagation();
                if (isFullScreenPlayerExpanded && activeTab === 'lyrics') {
                    setStore({ expanded: false });
                } else {
                    setStore({ activeTab: 'lyrics', expanded: true });
                }
            }}
            role="button"
            size="sm"
            tooltip={{
                label: t('player.lyrics'),
                openDelay: 0,
            }}
            variant="subtle"
        />
    );
};

const FavoriteButton = () => {
    const currentSong = usePlayerSong();
    const currentServerId = useCurrentServerId();
    const { bindings } = useHotkeySettings();
    const addToFavoritesMutation = useCreateFavorite({});
    const removeFromFavoritesMutation = useDeleteFavorite({});
    const handleAddToFavorites = (song: QueueSong | undefined) => {
        if (!song?.id) return;
        addToFavoritesMutation.mutate({
            apiClientProps: { serverId: song._serverId || currentServerId || '' },
            query: { id: [song.id], type: LibraryItem.SONG },
        });
    };
    const handleRemoveFromFavorites = (song: QueueSong | undefined) => {
        if (!song?.id) return;
        removeFromFavoritesMutation.mutate({
            apiClientProps: { serverId: song._serverId || currentServerId || '' },
            query: { id: [song.id], type: LibraryItem.SONG },
        });
    };
    const handleToggleFavorite = (song: QueueSong | undefined) => {
        if (!song?.id) return;
        song.userFavorite ? handleRemoveFromFavorites(song) : handleAddToFavorites(song);
    };
    useFavoritePreviousSongHotkeys({
        handleAddToFavorites,
        handleRemoveFromFavorites,
        handleToggleFavorite,
    });
    useHotkeys([
        [
            bindings.favoriteCurrentAdd.isGlobal ? '' : bindings.favoriteCurrentAdd.hotkey,
            () => handleAddToFavorites(currentSong),
        ],
        [
            bindings.favoriteCurrentRemove.isGlobal ? '' : bindings.favoriteCurrentRemove.hotkey,
            () => handleRemoveFromFavorites(currentSong),
        ],
        [
            bindings.favoriteCurrentToggle.isGlobal ? '' : bindings.favoriteCurrentToggle.hotkey,
            () => handleToggleFavorite(currentSong),
        ],
    ]);
    return (
        <ActionIcon
            icon="favorite"
            iconProps={{ fill: currentSong?.userFavorite ? 'primary' : undefined, size: 'xl' }}
            onClick={(e) => {
                e.stopPropagation();
                handleToggleFavorite(currentSong);
            }}
            size="sm"
            tooltip={{
                label: currentSong?.userFavorite ? t('player.unfavorite') : t('player.favorite'),
                openDelay: 0,
            }}
            variant="subtle"
        />
    );
};

const RightSidebarButton = () => {
    const isSidebarRightExpanded = useSidebarRightExpanded();
    const { setSideBar } = useAppStoreActions();

    return (
        <ActionIcon
            icon={isSidebarRightExpanded ? 'panelRightClose' : 'panelRightOpen'}
            iconProps={{
                color: isSidebarRightExpanded ? 'primary' : undefined,
                size: 'xl',
            }}
            onClick={(e) => {
                e.stopPropagation();
                setSideBar({ rightExpanded: !isSidebarRightExpanded });
            }}
            size="sm"
            tooltip={{
                label: t('player.rightSidebar', { defaultValue: 'Right sidebar' }),
                openDelay: 0,
            }}
            variant="subtle"
        />
    );
};

const useFavoritePreviousSongHotkeys = ({
    handleAddToFavorites,
    handleRemoveFromFavorites,
    handleToggleFavorite,
}: {
    handleAddToFavorites: (song: QueueSong | undefined) => void;
    handleRemoveFromFavorites: (song: QueueSong | undefined) => void;
    handleToggleFavorite: (song: QueueSong | undefined) => void;
}) => {
    const { bindings } = useHotkeySettings();
    const { previousSong } = usePlayerData();
    useHotkeys([
        [
            bindings.favoritePreviousAdd.isGlobal ? '' : bindings.favoritePreviousAdd.hotkey,
            () => handleAddToFavorites(previousSong),
        ],
        [
            bindings.favoritePreviousRemove.isGlobal ? '' : bindings.favoritePreviousRemove.hotkey,
            () => handleRemoveFromFavorites(previousSong),
        ],
        [
            bindings.favoritePreviousToggle.isGlobal ? '' : bindings.favoritePreviousToggle.hotkey,
            () => handleToggleFavorite(previousSong),
        ],
    ]);
    return null;
};

const VolumeButton = () => {
    const { bindings } = useHotkeySettings();
    const volumeWheelStep = useVolumeWheelStep();
    const volumeWidth = useVolumeWidth();
    const { decreaseVolume, increaseVolume, mediaToggleMute } = usePlayer();
    const isMinWidth = useMediaQuery('(max-width: 480px)');

    const playbackType = usePlaybackType();
    const playbackSettings = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();
    const audioDevices = useAudioDevices(playbackType);

    const currentAudioDeviceId =
        playbackType === PlayerType.LOCAL
            ? playbackSettings.mpvAudioDeviceId
            : playbackSettings.audioDeviceId;

    const handleSelectAudioDevice = useCallback(
        (deviceId: null | string) => {
            setSettings({
                playback:
                    playbackType === PlayerType.LOCAL
                        ? { mpvAudioDeviceId: deviceId }
                        : { audioDeviceId: deviceId },
            });
        },
        [playbackType, setSettings],
    );

    const handleVolumeDown = useCallback(() => {
        decreaseVolume(volumeWheelStep);
    }, [decreaseVolume, volumeWheelStep]);

    const handleVolumeUp = useCallback(() => {
        increaseVolume(volumeWheelStep);
    }, [increaseVolume, volumeWheelStep]);

    const handleMute = useCallback(() => {
        mediaToggleMute();
    }, [mediaToggleMute]);

    const handleVolumeDownThrottled = useThrottledCallback(handleVolumeDown, 100);
    const handleVolumeUpThrottled = useThrottledCallback(handleVolumeUp, 100);

    useHotkeys([
        [bindings.volumeDown.isGlobal ? '' : bindings.volumeDown.hotkey, handleVolumeDownThrottled],
        [bindings.volumeUp.isGlobal ? '' : bindings.volumeUp.hotkey, handleVolumeUpThrottled],
        [bindings.volumeMute.isGlobal ? '' : bindings.volumeMute.hotkey, handleMute],
    ]);

    return (
        <ContextMenu>
            <FullscreenVolumeControl
                appearance="theme"
                compact
                hideSlider={isMinWidth}
                renderMuteButton={(button) => (
                    <ContextMenu.Target>
                        {/*
                         * Tooltip does not forward the onContextMenu/ref that Radix
                         * injects via asChild to the underlying button. Wrap in a
                         * real DOM node so right-click reliably opens the menu.
                         */}
                        <div style={{ alignItems: 'center', display: 'flex' }}>{button}</div>
                    </ContextMenu.Target>
                )}
                showTooltip
                sliderWidth={volumeWidth}
            />
            <ContextMenu.Content>
                <ContextMenu.Item
                    isSelected={!currentAudioDeviceId}
                    onSelect={() => handleSelectAudioDevice(null)}
                >
                    {t('setting.audioDeviceDefault', { defaultValue: 'System default' })}
                </ContextMenu.Item>
                {audioDevices.length > 0 && <ContextMenu.Divider />}
                {audioDevices.map((device) => (
                    <ContextMenu.Item
                        isSelected={device.value === currentAudioDeviceId}
                        key={device.value}
                        onSelect={() => handleSelectAudioDevice(device.value)}
                    >
                        {device.label || device.value}
                    </ContextMenu.Item>
                ))}
            </ContextMenu.Content>
        </ContextMenu>
    );
};
