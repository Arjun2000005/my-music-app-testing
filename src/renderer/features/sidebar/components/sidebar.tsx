import clsx from 'clsx';
import isElectron from 'is-electron';
import { AnimatePresence, motion } from 'motion/react';
import { MouseEvent } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './sidebar.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { ProfileAvatar } from '/@/renderer/features/profile/components/profile-avatar';
import { openProfileModal } from '/@/renderer/features/profile/utils/open-profile-modal';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { ActionBar } from '/@/renderer/features/sidebar/components/action-bar';
import { SidebarIcon } from '/@/renderer/features/sidebar/components/sidebar-icon';
import { SidebarItem } from '/@/renderer/features/sidebar/components/sidebar-item';
import {
    SidebarPlaylistAddDragContext,
    SidebarPlaylistList,
    useSidebarPlaylistAddDragMonitor,
} from '/@/renderer/features/sidebar/components/sidebar-playlist-list';
import { openSystemMonitorModal } from '/@/renderer/features/system-monitor/components/system-monitor-modal';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useAppStore,
    useAppStoreActions,
    useFullScreenPlayerStore,
    useGeneralSettings,
    useImagePlaceholderPriority,
    usePlayerSong,
    useSetFullScreenPlayerStore,
} from '/@/renderer/store';
import { useProfileStore } from '/@/renderer/store/profile.store';
import {
    useSidebarImageEnabled,
    useSidebarPlaylistList,
    useWindowSettings,
} from '/@/renderer/store/settings.store';
import { Accordion } from '/@/shared/components/accordion/accordion';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Center } from '/@/shared/components/center/center';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { ImageUnloader } from '/@/shared/components/image/image';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { useImageHashUrl } from '/@/shared/hooks/use-image-hash-url';
import { ExplicitStatus, LibraryItem } from '/@/shared/types/domain-types';
import { Platform } from '/@/shared/types/types';

const SidebarPlaylistSection = () => {
    const isAddDragActive = useSidebarPlaylistAddDragMonitor();

    return (
        <SidebarPlaylistAddDragContext.Provider value={isAddDragActive}>
            <SidebarPlaylistList />
        </SidebarPlaylistAddDragContext.Provider>
    );
};

export const Sidebar = () => {
    const { t } = useTranslation();

    const sidebarPlaylistList = useSidebarPlaylistList();
    const { windowBarStyle } = useWindowSettings();
    const profileDisplayName = useProfileStore((state) => state.displayName);
    const sidebarImageEnabled = useSidebarImageEnabled();
    const sidebarImageShown = useAppStore((state) => state.sidebar.image);
    const showImage = sidebarImageEnabled && sidebarImageShown;

    const isCustomWindowBar =
        windowBarStyle === Platform.WINDOWS || windowBarStyle === Platform.MACOS;

    return (
        <div
            className={clsx(styles.container, {
                [styles.customBar]: isCustomWindowBar,
            })}
            id="left-sidebar"
        >
            <Group grow id="global-search-container" style={{ flexShrink: 0 }}>
                <ActionBar />
            </Group>
            <ScrollArea allowDragScroll className={styles.scrollArea}>
                <div
                    style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 2,
                        marginBottom: 'var(--mantine-spacing-xs)',
                    }}
                >
                    <SidebarItem to={AppRoute.HOME}>
                        <Group gap="md">
                            <SidebarIcon route={AppRoute.HOME} />
                            {t('page.sidebar.home', 'Home')}
                        </Group>
                    </SidebarItem>
                    <SidebarItem to={AppRoute.EXPLORE}>
                        <Group gap="md">
                            <SidebarIcon route={AppRoute.EXPLORE} />
                            {t('page.sidebar.new', 'New')}
                        </Group>
                    </SidebarItem>
                    <SidebarItem to={AppRoute.RADIO}>
                        <Group gap="md">
                            <SidebarIcon route={AppRoute.RADIO} />
                            {t('page.sidebar.radio', 'Radio')}
                        </Group>
                    </SidebarItem>

                    <div className={styles.sectionHeader}>
                        {t('page.sidebar.library', 'Library')}
                    </div>

                    <SidebarItem to={AppRoute.HOME}>
                        <Group gap="md">
                            <SidebarIcon route={AppRoute.HOME} />
                            {t('page.sidebar.recentlyAdded', 'Recently Added')}
                        </Group>
                    </SidebarItem>
                    <SidebarItem to={AppRoute.LIBRARY_ALBUM_ARTISTS}>
                        <Group gap="md">
                            <SidebarIcon route={AppRoute.LIBRARY_ALBUM_ARTISTS} />
                            {t('page.sidebar.artists', 'Artists')}
                        </Group>
                    </SidebarItem>
                    <SidebarItem to={AppRoute.LIBRARY_ALBUMS}>
                        <Group gap="md">
                            <SidebarIcon route={AppRoute.LIBRARY_ALBUMS} />
                            {t('page.sidebar.albums', 'Albums')}
                        </Group>
                    </SidebarItem>
                    <SidebarItem to={AppRoute.LIBRARY_SONGS}>
                        <Group gap="md">
                            <SidebarIcon route={AppRoute.LIBRARY_SONGS} />
                            {t('page.sidebar.songs', 'Songs')}
                        </Group>
                    </SidebarItem>

                    <div className={styles.sectionHeader}>
                        {t('page.sidebar.playlists', 'Playlists')}
                    </div>

                    <SidebarItem to={AppRoute.PLAYLISTS}>
                        <Group gap="md">
                            <SidebarIcon route={AppRoute.PLAYLISTS} />
                            {t('page.sidebar.allPlaylists', 'All Playlists')}
                        </Group>
                    </SidebarItem>
                    <SidebarItem to={AppRoute.FAVORITES}>
                        <Group gap="md">
                            <SidebarIcon route={AppRoute.FAVORITES} />
                            {t('page.sidebar.favorites', 'Favourite Songs')}
                        </Group>
                    </SidebarItem>
                </div>
                {sidebarPlaylistList && (
                    <Accordion
                        classNames={{
                            content: styles.accordionContent,
                            control: styles.accordionControl,
                            item: styles.accordionItem,
                            root: styles.accordionRoot,
                        }}
                        defaultValue={['playlists']}
                        multiple
                    >
                        <SidebarPlaylistSection />
                    </Accordion>
                )}
            </ScrollArea>

            <div className={styles.bottomActions}>
                <button
                    aria-label={t('common.profile', 'Profile')}
                    className={styles.userBadge}
                    onClick={openProfileModal}
                    style={{ width: '100%' }}
                    type="button"
                >
                    <ProfileAvatar className={styles.userAvatar} />
                    <div className={styles.userName}>{profileDisplayName}</div>
                </button>
                {isElectron() ? (
                    <button
                        aria-label={t('page.sidebar.monitor', 'Monitor')}
                        className={styles.monitorButton}
                        onClick={openSystemMonitorModal}
                        type="button"
                    >
                        <Icon color="primary" icon="activity" size="md" />
                        <span>{t('page.sidebar.monitor', 'Monitor')}</span>
                    </button>
                ) : null}
            </div>
            <AnimatePresence initial={false} mode="popLayout">
                {showImage && <SidebarImage />}
            </AnimatePresence>
        </div>
    );
};

const SidebarImage = () => {
    const { t } = useTranslation();
    const { setSideBar } = useAppStoreActions();
    const currentSong = usePlayerSong();
    const isRadioActive = useIsRadioActive();
    const { currentStationArt } = useRadioPlayer();
    const { blurExplicitImages } = useGeneralSettings();

    const imageUrl = useItemImageUrl({
        id: currentSong?.imageId || undefined,
        imageUrl: currentSong?.imageUrl,
        itemType: LibraryItem.SONG,
        serverId: currentSong?._serverId,
        type: 'sidebar',
    });
    const imagePlaceholderPriority = useImagePlaceholderPriority();
    const songHashUrl = useImageHashUrl(
        currentSong?.thumbHash,
        currentSong?.blurHash,
        imagePlaceholderPriority,
    );

    const radioImageUrl = useItemImageUrl({
        id: isRadioActive ? currentStationArt?.imageId || undefined : undefined,
        imageUrl: isRadioActive ? currentStationArt?.imageUrl || undefined : undefined,
        itemType: LibraryItem.RADIO_STATION,
        serverId: isRadioActive ? currentStationArt?.serverId : undefined,
        type: 'sidebar',
    });

    const isSongDefined = Boolean(currentSong?.id);

    const setFullScreenPlayerStore = useSetFullScreenPlayerStore();
    const isFullScreenPlayerExpanded = useFullScreenPlayerStore((state) => state.expanded);
    const expandFullScreenPlayer = () => {
        setFullScreenPlayerStore({ expanded: !isFullScreenPlayerExpanded });
    };

    const handleToggleContextMenu = (e: MouseEvent<HTMLDivElement>) => {
        e.preventDefault();
        e.stopPropagation();

        if (!currentSong || isRadioActive) {
            return;
        }

        if (isSongDefined && !isFullScreenPlayerExpanded) {
            ContextMenuController.call({
                cmd: { items: [currentSong!], type: LibraryItem.SONG },
                event: e,
            });
        }
    };

    return (
        <motion.div
            animate={{ opacity: 1, y: 0 }}
            className={styles.imageContainer}
            exit={{ opacity: 0, y: 200 }}
            initial={{ opacity: 0, y: 200 }}
            key="sidebar-image"
            onClick={expandFullScreenPlayer}
            onContextMenu={handleToggleContextMenu}
            role="button"
            style={{ aspectRatio: 1 }}
            transition={{ duration: 0.3, ease: 'easeInOut' }}
        >
            <Tooltip label={t('player.toggleFullscreenPlayer')}>
                {isRadioActive && radioImageUrl ? (
                    <img className={styles.sidebarImage} loading="eager" src={radioImageUrl} />
                ) : isRadioActive ? (
                    <Center
                        className={styles.sidebarImage}
                        style={{
                            background: 'var(--theme-colors-surface)',
                            borderRadius: 'var(--theme-card-default-radius)',
                            height: '100%',
                            width: '100%',
                        }}
                    >
                        <Icon color="muted" icon="radio" size="40%" />
                    </Center>
                ) : imageUrl ? (
                    <img
                        className={clsx(styles.sidebarImage, {
                            [styles.censored]:
                                currentSong?.explicitStatus === ExplicitStatus.EXPLICIT &&
                                blurExplicitImages,
                        })}
                        loading="eager"
                        onError={(e) => {
                            const cur = e.currentTarget.src;
                            if (currentSong?.imageUrl && cur !== currentSong.imageUrl) {
                                e.currentTarget.src = currentSong.imageUrl;
                            } else if (currentSong?.id && !cur.includes('hqdefault.jpg')) {
                                e.currentTarget.src = `https://i.ytimg.com/vi/${currentSong.id}/hqdefault.jpg`;
                            }
                        }}
                        src={imageUrl}
                        style={
                            songHashUrl
                                ? {
                                      backgroundImage: `url(${songHashUrl})`,
                                      backgroundPosition: 'center',
                                      backgroundSize: 'cover',
                                  }
                                : undefined
                        }
                    />
                ) : (
                    <ImageUnloader icon="emptySongImage" />
                )}
            </Tooltip>
            <ActionIcon
                icon="arrowDownS"
                iconProps={{
                    size: 'lg',
                }}
                onClick={(e) => {
                    e.stopPropagation();
                    setSideBar({ image: false });
                }}
                opacity={0.8}
                radius="md"
                style={{
                    cursor: 'default',
                    position: 'absolute',
                    right: '1rem',
                    top: '1rem',
                }}
                tooltip={{
                    label: t('common.collapse'),
                    openDelay: 500,
                }}
            />
        </motion.div>
    );
};
