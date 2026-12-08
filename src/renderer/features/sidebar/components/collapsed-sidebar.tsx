import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import isElectron from 'is-electron';
import {
    MouseEvent,
    ReactNode,
    PointerEvent as ReactPointerEvent,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { LuFolder, LuHeart, LuListMusic, LuPlus } from 'react-icons/lu';
import { RiSettings3Fill } from 'react-icons/ri';
import { TbSmartHome } from 'react-icons/tb';
import { generatePath, NavLink, useLocation } from 'react-router';

import styles from './collapsed-sidebar.module.css';

import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { openCreatePlaylistModal } from '/@/renderer/features/playlists/components/create-playlist-form';
import {
    appendMissingPlaylistIds,
    computeSiblingOffsetY,
    computeTargetDragIndex,
    movePlaylistByIndex,
    orderPlaylistsByIds,
} from '/@/renderer/features/sidebar/utils/playlist-rail-order';
import { openSystemMonitorModal } from '/@/renderer/features/system-monitor/components/system-monitor-modal';
import { AppMenu } from '/@/renderer/features/titlebar/components/app-menu';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer, useWindowSettings } from '/@/renderer/store';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Icon } from '/@/shared/components/icon/icon';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import { LibraryItem, Playlist, PlaylistListSort, SortOrder } from '/@/shared/types/domain-types';
import { Platform } from '/@/shared/types/types';

const DEFAULT_SLOT_PITCH = 48;
const DRAG_THRESHOLD_PX = 5;

const getPlaylistOrderKey = (serverId: string | undefined) =>
    `playlist_order:${serverId || 'local'}:owned`;

interface DragState {
    offsetY: number;
    pitch: number;
    startIndex: number;
    targetIndex: number;
}

interface NavRailButtonProps {
    icon: ReactNode;
    isActive: boolean;
    label: string;
    to: string;
}

const PlaylistFolderIcon = ({ size = 20 }: { size?: number }) => (
    <svg
        aria-hidden="true"
        fill="none"
        height={size}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.85}
        viewBox="0 0 24 24"
        width={size}
    >
        <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
        <path d="M7.5 12h4.5" />
        <path d="M7.5 15.5H11" />
        <path d="M16.5 15.5V11l1.7.55" />
        <circle cx="15" cy="15.8" r="1.4" />
    </svg>
);

const NavRailButton = ({ icon, isActive, label, to }: NavRailButtonProps) => (
    <Tooltip label={label} openDelay={0} position="right" withinPortal>
        <NavLink
            aria-label={label}
            className={clsx(styles.navButton, {
                [styles.navButtonActive]: isActive,
            })}
            to={to}
        >
            {icon}
        </NavLink>
    </Tooltip>
);

export const CollapsedSidebar = () => {
    const { t } = useTranslation();
    const { pathname } = useLocation();
    const server = useCurrentServer();
    const { windowBarStyle } = useWindowSettings();

    const playlistGroupRef = useRef<HTMLDivElement>(null);
    const cleanupDragRef = useRef<(() => void) | null>(null);
    const suppressClickRef = useRef(false);
    const [dragState, setDragState] = useState<DragState | null>(null);

    useEffect(() => {
        return () => {
            cleanupDragRef.current?.();
        };
    }, []);

    const playlistsQuery = useQuery({
        ...playlistsQueries.list({
            query: {
                sortBy: PlaylistListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId: server?.id,
        }),
        enabled: Boolean(server?.id),
    });

    const ownedPlaylists = useMemo(() => {
        const items = playlistsQuery.data?.items;
        if (!items) return [];

        const isEcho = !server?.id || server.id === SERVER_ID_ECHO;
        return items.filter(
            (playlist) =>
                isEcho ||
                !server?.username ||
                !playlist.owner ||
                playlist.owner === server.username ||
                playlist.ownerId === server.userId ||
                playlist.owner === 'echo' ||
                playlist.owner === 'Echo Music',
        );
    }, [playlistsQuery.data?.items, server]);

    const [playlistOrder, setPlaylistOrder] = useLocalStorage<string[]>({
        defaultValue: [],
        getInitialValueInEffect: false,
        key: getPlaylistOrderKey(server?.id),
    });

    useEffect(() => {
        if (!ownedPlaylists.length) return;

        const nextOrder = appendMissingPlaylistIds(
            playlistOrder,
            ownedPlaylists.map((playlist) => playlist.id),
        );

        if (nextOrder !== playlistOrder) {
            setPlaylistOrder(nextOrder);
        }
    }, [ownedPlaylists, playlistOrder, setPlaylistOrder]);

    const orderedPlaylists = useMemo(
        () => orderPlaylistsByIds(ownedPlaylists, playlistOrder),
        [ownedPlaylists, playlistOrder],
    );

    const handlePlaylistPointerDown = useCallback(
        (e: ReactPointerEvent<HTMLDivElement>, startIndex: number) => {
            if (e.button !== 0 || orderedPlaylists.length < 2) return;

            cleanupDragRef.current?.();

            const slots = playlistGroupRef.current?.querySelectorAll('[data-playlist-slot="true"]');
            const pitch =
                slots && slots.length >= 2
                    ? Math.max(
                          1,
                          Math.round(
                              slots[1].getBoundingClientRect().top -
                                  slots[0].getBoundingClientRect().top,
                          ),
                      )
                    : DEFAULT_SLOT_PITCH;

            const startY = e.clientY;
            const itemCount = orderedPlaylists.length;
            const currentIds = orderedPlaylists.map((item) => item.id);
            const minOffset = -(startIndex * pitch) - 6;
            const maxOffset = (itemCount - 1 - startIndex) * pitch + 6;

            let hasDragged = false;
            let latestTargetIndex = startIndex;

            const handlePointerMove = (moveEvent: PointerEvent) => {
                const rawDeltaY = moveEvent.clientY - startY;
                if (!hasDragged && Math.abs(rawDeltaY) < DRAG_THRESHOLD_PX) {
                    return;
                }

                if (!hasDragged) {
                    hasDragged = true;
                    document.body.style.cursor = 'grabbing';
                }

                const clampedOffset = Math.max(minOffset, Math.min(maxOffset, rawDeltaY));
                latestTargetIndex = computeTargetDragIndex(
                    startIndex,
                    clampedOffset,
                    pitch,
                    itemCount,
                );

                setDragState({
                    offsetY: clampedOffset,
                    pitch,
                    startIndex,
                    targetIndex: latestTargetIndex,
                });
            };

            const teardown = (shouldCommit: boolean) => {
                window.removeEventListener('pointermove', handlePointerMove);
                window.removeEventListener('pointerup', handlePointerUp);
                window.removeEventListener('pointercancel', handlePointerCancel);
                cleanupDragRef.current = null;
                document.body.style.cursor = '';

                if (hasDragged) {
                    suppressClickRef.current = true;
                    window.setTimeout(() => {
                        suppressClickRef.current = false;
                    }, 0);
                    setDragState(null);

                    if (shouldCommit && latestTargetIndex !== startIndex) {
                        setPlaylistOrder(
                            movePlaylistByIndex(currentIds, startIndex, latestTargetIndex),
                        );
                    }
                }
            };

            const handlePointerUp = () => teardown(true);
            const handlePointerCancel = () => teardown(false);

            cleanupDragRef.current = () => teardown(false);
            window.addEventListener('pointermove', handlePointerMove);
            window.addEventListener('pointerup', handlePointerUp);
            window.addEventListener('pointercancel', handlePointerCancel);
        },
        [orderedPlaylists, setPlaylistOrder],
    );

    const handlePlaylistClickCapture = useCallback((e: MouseEvent<HTMLAnchorElement>) => {
        if (!suppressClickRef.current) return;
        suppressClickRef.current = false;
        e.preventDefault();
        e.stopPropagation();
    }, []);

    const handlePlaylistContextMenu = useCallback(
        (e: MouseEvent<HTMLAnchorElement>, playlist: Playlist) => {
            e.preventDefault();
            e.stopPropagation();
            ContextMenuController.call({
                cmd: { items: [playlist], type: LibraryItem.PLAYLIST },
                event: e,
            });
        },
        [],
    );

    const isHomeActive = pathname === AppRoute.HOME;
    const isSettingsActive = pathname.startsWith(AppRoute.SETTINGS);
    const isFavoritesActive = pathname.startsWith(AppRoute.FAVORITES);
    const isFoldersActive = pathname.startsWith(AppRoute.LIBRARY_FOLDERS);
    const isPlaylistsActive = pathname === AppRoute.PLAYLISTS;
    const isDraggingAny = dragState !== null;

    return (
        <nav
            aria-label={t('page.sidebar.navigation', 'Sidebar navigation')}
            className={clsx(styles.sidebarContainer, {
                [styles.linux]: windowBarStyle === Platform.LINUX,
                [styles.web]: windowBarStyle === Platform.WEB,
            })}
        >
            <div className={styles.scrollSection}>
                <div className={styles.navGroup}>
                    <NavRailButton
                        icon={<TbSmartHome size={22} strokeWidth={1.85} />}
                        isActive={isHomeActive}
                        label={t('page.sidebar.home')}
                        to={AppRoute.HOME}
                    />
                </div>

                <div aria-hidden="true" className={styles.divider} />

                <div className={styles.tileGroup}>
                    <NavRailButton
                        icon={<LuHeart size={20} strokeWidth={1.85} />}
                        isActive={isFavoritesActive}
                        label={t('page.sidebar.favorites')}
                        to={AppRoute.FAVORITES}
                    />
                    <NavRailButton
                        icon={<LuFolder size={20} strokeWidth={1.85} />}
                        isActive={isFoldersActive}
                        label={t('page.sidebar.folders', 'Folders')}
                        to={AppRoute.LIBRARY_FOLDERS}
                    />
                    <NavRailButton
                        icon={<PlaylistFolderIcon size={20} />}
                        isActive={isPlaylistsActive}
                        label={t('page.sidebar.playlists')}
                        to={AppRoute.PLAYLISTS}
                    />
                </div>

                <div aria-hidden="true" className={styles.divider} />

                <div className={styles.playlistGroup} ref={playlistGroupRef}>
                    <Tooltip
                        label={t('action.createPlaylist')}
                        openDelay={0}
                        position="right"
                        withinPortal
                    >
                        <button
                            aria-label={t('action.createPlaylist')}
                            className={styles.addPlaylistButton}
                            onClick={(e) => openCreatePlaylistModal(server ?? undefined, e)}
                            type="button"
                        >
                            <LuPlus size={19} strokeWidth={2} />
                        </button>
                    </Tooltip>

                    {orderedPlaylists.map((playlist, index) => {
                        const playlistPath = generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, {
                            playlistId: playlist.id,
                        });
                        const isItemDragging = dragState?.startIndex === index;
                        const siblingOffsetY =
                            dragState && !isItemDragging
                                ? computeSiblingOffsetY(
                                      index,
                                      dragState.startIndex,
                                      dragState.targetIndex,
                                      dragState.pitch,
                                  )
                                : 0;

                        const itemTransform = isItemDragging
                            ? `translateY(${dragState.offsetY}px) scale(1.06)`
                            : siblingOffsetY !== 0
                              ? `translateY(${siblingOffsetY}px)`
                              : undefined;

                        const description = playlist.description?.trim();
                        const tooltipLabel = description ? (
                            <div className={styles.playlistTooltip}>
                                <span className={styles.playlistTooltipName}>{playlist.name}</span>
                                <span className={styles.playlistTooltipDescription}>
                                    {description}
                                </span>
                            </div>
                        ) : (
                            playlist.name
                        );

                        return (
                            <div
                                className={clsx(styles.playlistItem, {
                                    [styles.playlistItemAnimating]:
                                        isDraggingAny && !isItemDragging,
                                    [styles.playlistItemDragging]: isItemDragging,
                                })}
                                data-playlist-slot="true"
                                key={playlist.id}
                                onPointerDown={(e) => handlePlaylistPointerDown(e, index)}
                                style={itemTransform ? { transform: itemTransform } : undefined}
                            >
                                <Tooltip
                                    disabled={isDraggingAny}
                                    label={tooltipLabel}
                                    openDelay={0}
                                    position="right"
                                    withinPortal
                                >
                                    <NavLink
                                        aria-label={playlist.name}
                                        className={clsx(styles.tile, styles.playlistTile, {
                                            [styles.playlistTileActive]: pathname === playlistPath,
                                            [styles.playlistTileDragging]: isItemDragging,
                                        })}
                                        draggable={false}
                                        onClickCapture={handlePlaylistClickCapture}
                                        onContextMenu={(e) =>
                                            handlePlaylistContextMenu(e, playlist)
                                        }
                                        state={{ item: playlist }}
                                        to={playlistPath}
                                    >
                                        <LuListMusic size={18} strokeWidth={1.85} />
                                    </NavLink>
                                </Tooltip>
                            </div>
                        );
                    })}
                </div>
            </div>

            <div className={styles.bottomSection}>
                {isElectron() ? (
                    <Tooltip
                        label={t('page.sidebar.monitor', 'Monitor')}
                        openDelay={0}
                        position="right"
                        withinPortal
                    >
                        <button
                            aria-label={t('page.sidebar.monitor', 'Monitor')}
                            className={styles.monitorButton}
                            onClick={openSystemMonitorModal}
                            type="button"
                        >
                            <Icon color="primary" icon="activity" size="lg" />
                        </button>
                    </Tooltip>
                ) : null}

                <NavRailButton
                    icon={<RiSettings3Fill size={22} />}
                    isActive={isSettingsActive}
                    label={t('page.sidebar.settings', 'Settings')}
                    to={AppRoute.SETTINGS}
                />

                <DropdownMenu position="right-end">
                    <DropdownMenu.Target>
                        <button
                            aria-label={t('common.menu')}
                            className={styles.avatarButton}
                            title="Vishnu Karthick"
                            type="button"
                        >
                            <span className={styles.avatarBadge}>VK</span>
                        </button>
                    </DropdownMenu.Target>
                    <DropdownMenu.Dropdown>
                        <AppMenu />
                    </DropdownMenu.Dropdown>
                </DropdownMenu>
            </div>
        </nav>
    );
};
