import { useTranslation } from 'react-i18next';

import styles from './mobile-sidebar.module.css';

import { ActionBar } from '/@/renderer/features/sidebar/components/action-bar';
import { SidebarIcon } from '/@/renderer/features/sidebar/components/sidebar-icon';
import { SidebarItem } from '/@/renderer/features/sidebar/components/sidebar-item';
import {
    SidebarPlaylistAddDragContext,
    SidebarPlaylistList,
    SidebarSharedPlaylistList,
    useSidebarPlaylistAddDragMonitor,
} from '/@/renderer/features/sidebar/components/sidebar-playlist-list';
import { AppRoute } from '/@/renderer/router/routes';
import { useSidebarPlaylistList } from '/@/renderer/store/settings.store';
import { Accordion } from '/@/shared/components/accordion/accordion';
import { Group } from '/@/shared/components/group/group';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';

const MobileSidebarPlaylistSection = () => {
    const isAddDragActive = useSidebarPlaylistAddDragMonitor();

    return (
        <SidebarPlaylistAddDragContext.Provider value={isAddDragActive}>
            <SidebarPlaylistList />
            <SidebarSharedPlaylistList />
        </SidebarPlaylistAddDragContext.Provider>
    );
};

export const MobileSidebar = () => {
    const { t } = useTranslation();
    const sidebarPlaylistList = useSidebarPlaylistList();

    return (
        <div className={styles.container} id="mobile-sidebar">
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
                        <MobileSidebarPlaylistSection />
                    </Accordion>
                )}
            </ScrollArea>
        </div>
    );
};
