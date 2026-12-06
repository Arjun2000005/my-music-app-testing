import clsx from 'clsx';
import isElectron from 'is-electron';
import { motion } from 'motion/react';
import { useTranslation } from 'react-i18next';
import { NavLink } from 'react-router';

import styles from './collapsed-sidebar.module.css';

import { useScanStatus } from '/@/renderer/features/shared/hooks/use-scan-status';
import { CollapsedSidebarButton } from '/@/renderer/features/sidebar/components/collapsed-sidebar-button';
import { CollapsedSidebarItem } from '/@/renderer/features/sidebar/components/collapsed-sidebar-item';
import { SidebarIcon } from '/@/renderer/features/sidebar/components/sidebar-icon';
import { CollapsedSidebarPlaylistList } from '/@/renderer/features/sidebar/components/sidebar-playlist-list';
import { openSystemMonitorModal } from '/@/renderer/features/system-monitor/components/system-monitor-modal';
import { AppMenu } from '/@/renderer/features/titlebar/components/app-menu';
import { AppRoute } from '/@/renderer/router/routes';
import { useAppStoreActions, useSidebarPlaylistList, useWindowSettings } from '/@/renderer/store';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { Platform } from '/@/shared/types/types';

export const CollapsedSidebar = () => {
    const { t } = useTranslation();
    const { setSideBar } = useAppStoreActions();
    const { windowBarStyle } = useWindowSettings();
    const sidebarPlaylistList = useSidebarPlaylistList();
    const { isScanning } = useScanStatus();

    return (
        <motion.div
            className={clsx({
                [styles.linux]: windowBarStyle === Platform.LINUX,
                [styles.sidebarContainer]: true,
                [styles.web]: windowBarStyle === Platform.WEB,
            })}
        >
            <ScrollArea>
                {/* Open/Expand sidebar button */}
                <Group gap={0} justify="center" p="xs">
                    <CollapsedSidebarButton
                        icon="panelLeftOpen"
                        iconProps={{ size: 'xl' }}
                        onClick={() => setSideBar({ collapsed: false })}
                        size="lg"
                        tooltip={{ label: t('page.appMenu.expandSidebar', 'Expand sidebar') }}
                    />
                </Group>
                <DropdownMenu position="right-start">
                    <DropdownMenu.Target>
                        <CollapsedSidebarItem
                            activeIcon={null}
                            component={Flex}
                            icon={
                                <Icon
                                    animate={isScanning ? 'spin' : undefined}
                                    fill="muted"
                                    icon={isScanning ? 'spinner' : 'menu'}
                                    size="3xl"
                                />
                            }
                            label={t('common.menu')}
                            style={{
                                cursor: 'pointer',
                                padding: 'var(--theme-spacing-md) 0',
                            }}
                        />
                    </DropdownMenu.Target>
                    <DropdownMenu.Dropdown>
                        <AppMenu />
                    </DropdownMenu.Dropdown>
                </DropdownMenu>

                {/* Home */}
                <CollapsedSidebarItem
                    activeIcon={<SidebarIcon active route={AppRoute.HOME} size="25" />}
                    component={NavLink}
                    icon={<SidebarIcon route={AppRoute.HOME} size="25" />}
                    label={t('page.sidebar.home')}
                    route={AppRoute.HOME}
                    to={AppRoute.HOME}
                />

                {/* Favorites */}
                <CollapsedSidebarItem
                    activeIcon={<SidebarIcon active route={AppRoute.FAVORITES} size="25" />}
                    component={NavLink}
                    icon={<SidebarIcon route={AppRoute.FAVORITES} size="25" />}
                    label={t('page.sidebar.favorites')}
                    route={AppRoute.FAVORITES}
                    to={AppRoute.FAVORITES}
                />

                {/* Playlists */}
                {sidebarPlaylistList && <CollapsedSidebarPlaylistList />}
            </ScrollArea>
            {isElectron() ? (
                <Group gap={0} justify="center" p="xs">
                    <CollapsedSidebarButton
                        aria-label={t('page.sidebar.monitor', 'Monitor')}
                        icon="activity"
                        iconProps={{ size: 'xl' }}
                        onClick={openSystemMonitorModal}
                        size="lg"
                        tooltip={{ label: t('page.sidebar.monitor', 'System Monitor') }}
                    />
                </Group>
            ) : null}
        </motion.div>
    );
};
