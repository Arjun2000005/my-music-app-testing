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
import { LuListMusic, LuPlus, LuSlidersVertical } from 'react-icons/lu';
import { RiSettings3Fill } from 'react-icons/ri';
import { TbSmartHome } from 'react-icons/tb';
import { generatePath, NavLink, useLocation } from 'react-router';

import styles from './collapsed-sidebar.module.css';

import {
    getEchoFavoriteArtistsList,
    useEchoArtistCover,
} from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import echoLogoUrl from '/@/renderer/assets/echo-logo.png';
import { eventEmitter } from '/@/renderer/events/event-emitter';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { openEqualizerModal } from '/@/renderer/features/equalizer/components/equalizer-modal';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { openCreatePlaylistModal } from '/@/renderer/features/playlists/components/create-playlist-form';
import { ProfileAvatar } from '/@/renderer/features/profile/components/profile-avatar';
import { openProfileModal } from '/@/renderer/features/profile/utils/open-profile-modal';
import { openSettingsModal } from '/@/renderer/features/settings/utils/open-settings-modal';
import { EchoPlaylistCollage } from '/@/renderer/features/shared/components/echo-library-items';
import {
    computeSiblingOffsetY,
    computeTargetDragIndex,
    movePlaylistByIndex,
    orderPlaylistsByIds,
    syncRailOrder,
    toArtistRailId,
} from '/@/renderer/features/sidebar/utils/playlist-rail-order';
import { openSystemMonitorModal } from '/@/renderer/features/system-monitor/components/system-monitor-modal';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer, usePlaybackSettings, useWindowSettings } from '/@/renderer/store';
import { useProfileStore } from '/@/renderer/store/profile.store';
import { Icon } from '/@/shared/components/icon/icon';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import {
    AlbumArtist,
    AlbumArtistListSort,
    LibraryItem,
    Playlist,
    PlaylistListSort,
    SortOrder,
} from '/@/shared/types/domain-types';
import { Platform } from '/@/shared/types/types';

const DEFAULT_SLOT_PITCH = 60;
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
    dataTour?: string;
    icon: ReactNode;
    isActive: boolean;
    label: string;
    to: string;
}

const SolidHeartTileIcon = ({ size = 25 }: { size?: number }) => (
    <svg aria-hidden="true" fill="currentColor" height={size} viewBox="0 0 24 24" width={size}>
        <path d="M12 20.4c-.35 0-.7-.12-1-.35C7.15 17.18 3.5 13.75 3.5 9.65 3.5 6.82 5.64 4.75 8.32 4.75c1.56 0 2.93.75 3.68 1.92.75-1.17 2.12-1.92 3.68-1.92 2.68 0 4.82 2.07 4.82 4.9 0 4.1-3.65 7.53-7.5 10.4-.3.23-.65.35-1 .35Z" />
    </svg>
);

const SolidFolderTileIcon = ({ size = 25 }: { size?: number }) => (
    <svg aria-hidden="true" fill="currentColor" height={size} viewBox="0 0 24 24" width={size}>
        <path d="M4.8 5.25h4.1c.68 0 1.32.3 1.75.83l.92 1.12c.24.29.6.45.97.45h6.66c1.27 0 2.3 1.03 2.3 2.3v6.5c0 1.27-1.03 2.3-2.3 2.3H4.8c-1.27 0-2.3-1.03-2.3-2.3V7.55c0-1.27 1.03-2.3 2.3-2.3Z" />
    </svg>
);

const PlaylistTileIcon = ({ size = 25 }: { size?: number }) => (
    <svg aria-hidden="true" fill="currentColor" height={size} viewBox="0 0 24 24" width={size}>
        <rect height="2.3" rx="1.15" width="16" x="3.5" y="6" />
        <rect height="2.3" rx="1.15" width="10.4" x="3.5" y="10.8" />
        <rect height="2.3" rx="1.15" width="8.2" x="3.5" y="15.6" />
        <path d="M14.8 11.4c0-.66.72-1.06 1.28-.72l4.65 2.86c.53.33.53 1.1 0 1.43l-4.65 2.86c-.56.34-1.28-.06-1.28-.72V11.4Z" />
    </svg>
);

const LibraryTileButton = ({ dataTour, icon, isActive, label, to }: NavRailButtonProps) => (
    <div
        className={clsx(styles.libraryTileSlot, {
            [styles.libraryTileSlotActive]: isActive,
        })}
    >
        <Tooltip label={label} openDelay={0} position="right" withinPortal>
            <NavLink
                aria-label={label}
                className={clsx(styles.libraryTile, {
                    [styles.libraryTileActive]: isActive,
                })}
                data-tour={dataTour}
                to={to}
            >
                {icon}
            </NavLink>
        </Tooltip>
    </div>
);

const NavRailButton = ({ dataTour, icon, isActive, label, to }: NavRailButtonProps) => (
    <Tooltip label={label} openDelay={0} position="right" withinPortal>
        <NavLink
            aria-label={label}
            className={clsx(styles.navButton, {
                [styles.navButtonActive]: isActive,
            })}
            data-tour={dataTour}
            to={to}
        >
            {icon}
        </NavLink>
    </Tooltip>
);

type RailEntry =
    | { artist: AlbumArtist; id: string; kind: 'artist' }
    | { id: string; kind: 'playlist'; playlist: Playlist };

const ArtistRailTileCover = ({ artist }: { artist: AlbumArtist }) => {
    const resolvedCover = useEchoArtistCover(artist);
    const imageUrl = resolvedCover || artist.imageUrl || null;
    const [failedSrc, setFailedSrc] = useState<null | string>(null);

    if (imageUrl && failedSrc !== imageUrl) {
        return (
            <img
                alt=""
                className={styles.playlistTileCover}
                draggable={false}
                onError={() => setFailedSrc(imageUrl)}
                src={imageUrl}
            />
        );
    }

    return <Icon icon="emptyArtistImage" size={23} />;
};

const PlaylistRailTileCover = ({
    collageUrls,
    imageUrl,
}: {
    collageUrls?: string[];
    imageUrl?: null | string;
}) => {
    const [failedSrc, setFailedSrc] = useState<null | string>(null);

    if (collageUrls && collageUrls.length >= 4) {
        return <EchoPlaylistCollage urls={collageUrls} />;
    }

    if (imageUrl && failedSrc !== imageUrl) {
        return (
            <img
                alt=""
                className={styles.playlistTileCover}
                draggable={false}
                onError={() => setFailedSrc(imageUrl)}
                src={imageUrl}
            />
        );
    }

    return <LuListMusic size={23} strokeWidth={1.85} />;
};

export const CollapsedSidebar = () => {
    const { t } = useTranslation();
    const { pathname } = useLocation();
    const server = useCurrentServer();
    const playbackSettings = usePlaybackSettings();
    const equalizerEnabled = Boolean(playbackSettings?.equalizer?.enabled);
    const { windowBarStyle } = useWindowSettings();

    const playlistScrollRef = useRef<HTMLDivElement>(null);
    const playlistGroupRef = useRef<HTMLDivElement>(null);
    const cleanupDragRef = useRef<(() => void) | null>(null);
    const suppressClickRef = useRef(false);
    const [dragState, setDragState] = useState<DragState | null>(null);
    const [scrollEdges, setScrollEdges] = useState({ bottom: false, top: false });

    const updateScrollEdges = useCallback(() => {
        const el = playlistScrollRef.current;
        if (!el) return;
        const top = el.scrollTop > 2;
        const bottom = el.scrollTop + el.clientHeight < el.scrollHeight - 2;
        setScrollEdges((prev) =>
            prev.top === top && prev.bottom === bottom ? prev : { bottom, top },
        );
    }, []);

    useEffect(() => {
        return () => {
            cleanupDragRef.current?.();
        };
    }, []);

    const isEcho = !server?.id || server.id === SERVER_ID_ECHO;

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

    const [echoFavoriteArtists, setEchoFavoriteArtists] = useState<AlbumArtist[]>(() =>
        isEcho ? getEchoFavoriteArtistsList() : [],
    );

    useEffect(() => {
        if (!isEcho) {
            setEchoFavoriteArtists([]);
            return;
        }
        const sync = () => setEchoFavoriteArtists(getEchoFavoriteArtistsList());
        sync();
        window.addEventListener('echo:favorites-updated', sync);
        return () => window.removeEventListener('echo:favorites-updated', sync);
    }, [isEcho]);

    const favoriteArtistsQuery = useQuery({
        ...artistsQueries.albumArtistList({
            query: {
                favorite: true,
                sortBy: AlbumArtistListSort.NAME,
                sortOrder: SortOrder.ASC,
                startIndex: 0,
            },
            serverId: server?.id,
        }),
        enabled: Boolean(server?.id && !isEcho),
    });

    const refetchFavoriteArtists = favoriteArtistsQuery.refetch;
    useEffect(() => {
        if (isEcho || !server?.id) return;
        const onUserFavorite = (payload: { itemType?: LibraryItem; serverId?: string }) => {
            if (
                payload.serverId === server.id &&
                (payload.itemType === LibraryItem.ALBUM_ARTIST ||
                    payload.itemType === LibraryItem.ARTIST)
            ) {
                void refetchFavoriteArtists();
            }
        };
        eventEmitter.on('USER_FAVORITE', onUserFavorite);
        return () => {
            eventEmitter.off('USER_FAVORITE', onUserFavorite);
        };
    }, [isEcho, refetchFavoriteArtists, server?.id]);

    const refetchPlaylists = playlistsQuery.refetch;
    useEffect(() => {
        if (!isEcho) return;
        const sync = () => void refetchPlaylists();
        window.addEventListener('echo:playlists-updated', sync);
        return () => window.removeEventListener('echo:playlists-updated', sync);
    }, [isEcho, refetchPlaylists]);

    const ownedPlaylists = useMemo(() => {
        const items = playlistsQuery.data?.items;
        if (!items) return [];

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
    }, [isEcho, playlistsQuery.data?.items, server]);

    const favoriteArtists = useMemo(
        () => (isEcho ? echoFavoriteArtists : favoriteArtistsQuery.data?.items || []),
        [echoFavoriteArtists, favoriteArtistsQuery.data?.items, isEcho],
    );
    const favoriteArtistsReady = isEcho || favoriteArtistsQuery.isSuccess;

    const [playlistOrder, setPlaylistOrder] = useLocalStorage<string[]>({
        defaultValue: [],
        getInitialValueInEffect: false,
        key: getPlaylistOrderKey(server?.id),
    });

    const effectiveOrder = useMemo(
        () =>
            syncRailOrder({
                artistIds: favoriteArtists.map((artist) => toArtistRailId(artist.id)),
                currentOrder: playlistOrder,
                playlistIds: ownedPlaylists.map((playlist) => playlist.id),
                pruneMissingArtists: favoriteArtistsReady,
            }),
        [favoriteArtists, favoriteArtistsReady, ownedPlaylists, playlistOrder],
    );

    useEffect(() => {
        if (effectiveOrder !== playlistOrder) {
            setPlaylistOrder(effectiveOrder);
        }
    }, [effectiveOrder, playlistOrder, setPlaylistOrder]);

    const railEntries = useMemo<RailEntry[]>(
        () => [
            ...favoriteArtists.map((artist) => ({
                artist,
                id: toArtistRailId(artist.id),
                kind: 'artist' as const,
            })),
            ...ownedPlaylists.map((playlist) => ({
                id: playlist.id,
                kind: 'playlist' as const,
                playlist,
            })),
        ],
        [favoriteArtists, ownedPlaylists],
    );

    const orderedPlaylists = useMemo(
        () => orderPlaylistsByIds(railEntries, effectiveOrder),
        [effectiveOrder, railEntries],
    );

    useEffect(() => {
        const rafId = window.requestAnimationFrame(updateScrollEdges);
        const scrollEl = playlistScrollRef.current;
        const groupEl = playlistGroupRef.current;
        if (typeof ResizeObserver === 'undefined') {
            return () => window.cancelAnimationFrame(rafId);
        }
        const observer = new ResizeObserver(updateScrollEdges);
        if (scrollEl) observer.observe(scrollEl);
        if (groupEl) observer.observe(groupEl);
        return () => {
            window.cancelAnimationFrame(rafId);
            observer.disconnect();
        };
    }, [orderedPlaylists.length, updateScrollEdges]);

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
            const startScrollTop = playlistScrollRef.current?.scrollTop ?? 0;
            const itemCount = orderedPlaylists.length;
            const currentIds = orderedPlaylists.map((item) => item.id);
            const minOffset = -(startIndex * pitch) - 6;
            const maxOffset = (itemCount - 1 - startIndex) * pitch + 6;

            let hasDragged = false;
            let latestTargetIndex = startIndex;

            const handlePointerMove = (moveEvent: PointerEvent) => {
                const scrollDelta = (playlistScrollRef.current?.scrollTop ?? 0) - startScrollTop;
                const rawDeltaY = moveEvent.clientY - startY + scrollDelta;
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

    const handleRailContextMenu = useCallback(
        (e: MouseEvent<HTMLAnchorElement>, entry: RailEntry) => {
            e.preventDefault();
            e.stopPropagation();
            if (entry.kind === 'artist') {
                ContextMenuController.call({
                    cmd: { items: [entry.artist], type: LibraryItem.ALBUM_ARTIST },
                    event: e,
                });
                return;
            }
            ContextMenuController.call({
                cmd: { items: [entry.playlist], type: LibraryItem.PLAYLIST },
                event: e,
            });
        },
        [],
    );

    const isHomeActive = pathname === AppRoute.HOME;
    const isFavoritesActive = pathname.startsWith(AppRoute.FAVORITES);
    const isFoldersActive = pathname.startsWith(AppRoute.LIBRARY_FOLDERS);
    const isPlaylistsActive = pathname === AppRoute.PLAYLISTS;
    const isDraggingAny = dragState !== null;
    const profileDisplayName = useProfileStore((state) => state.displayName);

    return (
        <nav
            aria-label={t('page.sidebar.navigation', 'Sidebar navigation')}
            className={clsx(styles.sidebarContainer, {
                [styles.linux]: windowBarStyle === Platform.LINUX,
                [styles.web]: windowBarStyle === Platform.WEB,
            })}
        >
            <div className={styles.brandSlot}>
                <NavLink aria-label="OX Music Home" className={styles.brandLink} to={AppRoute.HOME}>
                    <img
                        alt="OX Music"
                        className={styles.brandLogo}
                        draggable={false}
                        src={echoLogoUrl}
                    />
                </NavLink>
            </div>

            <div className={styles.scrollSection} data-tour="sidebar-nav">
                <div className={styles.navGroup}>
                    <NavRailButton
                        dataTour="sidebar-home"
                        icon={<TbSmartHome size={27} strokeWidth={1.85} />}
                        isActive={isHomeActive}
                        label={t('page.sidebar.home')}
                        to={AppRoute.HOME}
                    />
                </div>

                <div aria-hidden="true" className={styles.divider} />

                <div className={styles.tileGroup}>
                    <LibraryTileButton
                        dataTour="sidebar-likes"
                        icon={<SolidHeartTileIcon size={25} />}
                        isActive={isFavoritesActive}
                        label={t('page.sidebar.favorites')}
                        to={AppRoute.FAVORITES}
                    />
                    <LibraryTileButton
                        dataTour="sidebar-local"
                        icon={<SolidFolderTileIcon size={25} />}
                        isActive={isFoldersActive}
                        label={t('page.sidebar.folders', 'Local')}
                        to={AppRoute.LIBRARY_FOLDERS}
                    />
                    <LibraryTileButton
                        dataTour="sidebar-playlists"
                        icon={<PlaylistTileIcon size={25} />}
                        isActive={isPlaylistsActive}
                        label={t('page.sidebar.playlists')}
                        to={AppRoute.PLAYLISTS}
                    />
                </div>

                <div aria-hidden="true" className={styles.divider} />

                <div className={styles.playlistArea} data-tour="sidebar-playlist-area">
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
                            <LuPlus size={24} strokeWidth={2} />
                        </button>
                    </Tooltip>

                    <div className={styles.playlistScrollWrapper}>
                        <div
                            aria-hidden="true"
                            className={clsx(styles.playlistScrollEdgeTop, {
                                [styles.playlistScrollEdgeVisible]: scrollEdges.top,
                            })}
                        />
                        <div
                            className={clsx(styles.playlistScrollSection, {
                                [styles.playlistScrollFadeBottom]: scrollEdges.bottom,
                                [styles.playlistScrollFadeTop]: scrollEdges.top,
                            })}
                            onScroll={updateScrollEdges}
                            ref={playlistScrollRef}
                        >
                            <div className={styles.playlistGroup} ref={playlistGroupRef}>
                                {orderedPlaylists.map((entry, index) => {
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

                                    const normalizedPathname = pathname.replace(/\/+$/, '');
                                    let itemPath: string;
                                    let itemName: string;
                                    let isItemActive: boolean;
                                    let tooltipLabel: ReactNode;
                                    let linkState: { item: AlbumArtist | Playlist };

                                    if (entry.kind === 'artist') {
                                        const { artist } = entry;
                                        itemPath = generatePath(
                                            AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL,
                                            {
                                                albumArtistId: artist.id,
                                            },
                                        );
                                        const altPath = generatePath(
                                            AppRoute.LIBRARY_ARTISTS_DETAIL,
                                            {
                                                artistId: artist.id,
                                            },
                                        ).replace(/\/+$/, '');
                                        const normalizedArtistPath = itemPath.replace(/\/+$/, '');
                                        isItemActive =
                                            normalizedPathname === normalizedArtistPath ||
                                            normalizedPathname.startsWith(
                                                `${normalizedArtistPath}/`,
                                            ) ||
                                            normalizedPathname === altPath ||
                                            normalizedPathname.startsWith(`${altPath}/`);
                                        itemName = artist.name;
                                        tooltipLabel = (
                                            <div className={styles.playlistTooltip}>
                                                <span className={styles.playlistTooltipName}>
                                                    {artist.name}
                                                </span>
                                                <span className={styles.playlistTooltipDescription}>
                                                    {t('entity.artist_one', 'Artist')}
                                                </span>
                                            </div>
                                        );
                                        linkState = { item: artist };
                                    } else {
                                        const { playlist } = entry;
                                        itemPath = generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, {
                                            playlistId: playlist.id,
                                        });
                                        const normalizedPlaylistPath = itemPath.replace(/\/+$/, '');
                                        isItemActive =
                                            normalizedPathname === normalizedPlaylistPath ||
                                            normalizedPathname.startsWith(
                                                `${normalizedPlaylistPath}/`,
                                            );
                                        itemName = playlist.name;
                                        const description = playlist.description?.trim();
                                        tooltipLabel = description ? (
                                            <div className={styles.playlistTooltip}>
                                                <span className={styles.playlistTooltipName}>
                                                    {playlist.name}
                                                </span>
                                                <span className={styles.playlistTooltipDescription}>
                                                    {description}
                                                </span>
                                            </div>
                                        ) : (
                                            playlist.name
                                        );
                                        linkState = { item: playlist };
                                    }

                                    return (
                                        <div
                                            className={clsx(styles.playlistItem, {
                                                [styles.playlistItemActive]: isItemActive,
                                                [styles.playlistItemAnimating]:
                                                    isDraggingAny && !isItemDragging,
                                                [styles.playlistItemDragging]: isItemDragging,
                                            })}
                                            data-playlist-slot="true"
                                            key={entry.id}
                                            onPointerDown={(e) =>
                                                handlePlaylistPointerDown(e, index)
                                            }
                                            style={
                                                itemTransform
                                                    ? { transform: itemTransform }
                                                    : undefined
                                            }
                                        >
                                            <Tooltip
                                                disabled={isDraggingAny}
                                                label={tooltipLabel}
                                                openDelay={0}
                                                position="right"
                                                withinPortal
                                            >
                                                <NavLink
                                                    aria-label={itemName}
                                                    className={clsx(
                                                        styles.tile,
                                                        styles.playlistTile,
                                                        {
                                                            [styles.artistTile]:
                                                                entry.kind === 'artist',
                                                            [styles.playlistTileActive]:
                                                                isItemActive,
                                                            [styles.playlistTileDragging]:
                                                                isItemDragging,
                                                        },
                                                    )}
                                                    draggable={false}
                                                    onClickCapture={handlePlaylistClickCapture}
                                                    onContextMenu={(e) =>
                                                        handleRailContextMenu(e, entry)
                                                    }
                                                    state={linkState}
                                                    to={itemPath}
                                                >
                                                    {entry.kind === 'artist' ? (
                                                        <ArtistRailTileCover
                                                            artist={entry.artist}
                                                        />
                                                    ) : (
                                                        <PlaylistRailTileCover
                                                            collageUrls={
                                                                entry.playlist.uploadedImage
                                                                    ? undefined
                                                                    : entry.playlist
                                                                          .coverCollageUrls
                                                            }
                                                            imageUrl={entry.playlist.imageUrl}
                                                        />
                                                    )}
                                                </NavLink>
                                            </Tooltip>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>
                        <div
                            aria-hidden="true"
                            className={clsx(styles.playlistScrollEdgeBottom, {
                                [styles.playlistScrollEdgeVisible]: scrollEdges.bottom,
                            })}
                        />
                    </div>
                </div>
            </div>

            <div className={styles.bottomSection}>
                <div aria-hidden="true" className={styles.bottomDivider} />

                <div className={styles.utilityDock}>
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
                                <Icon color="primary" icon="activity" size={20} />
                            </button>
                        </Tooltip>
                    ) : null}

                    {isElectron() ? (
                        <div aria-hidden="true" className={styles.utilityDivider} />
                    ) : null}

                    <Tooltip
                        label={equalizerEnabled ? 'Equalizer (On)' : 'Equalizer'}
                        openDelay={0}
                        position="right"
                        withinPortal
                    >
                        <button
                            aria-label="Equalizer"
                            aria-pressed={equalizerEnabled}
                            className={clsx(
                                styles.equalizerButton,
                                equalizerEnabled && styles.equalizerButtonActive,
                            )}
                            onClick={openEqualizerModal}
                            type="button"
                        >
                            <LuSlidersVertical size={19} />
                        </button>
                    </Tooltip>

                    <div aria-hidden="true" className={styles.utilityDivider} />

                    <Tooltip
                        label={t('page.sidebar.settings', 'Settings')}
                        openDelay={0}
                        position="right"
                        withinPortal
                    >
                        <button
                            aria-label={t('page.sidebar.settings', 'Settings')}
                            className={styles.settingsDockButton}
                            onClick={openSettingsModal}
                            type="button"
                        >
                            <RiSettings3Fill className={styles.settingsIcon} size={22} />
                        </button>
                    </Tooltip>
                </div>

                <Tooltip label={profileDisplayName} openDelay={0} position="right" withinPortal>
                    <button
                        aria-label={t('common.profile', 'Profile')}
                        className={styles.avatarButton}
                        data-tour="profile-button"
                        onClick={openProfileModal}
                        type="button"
                    >
                        <ProfileAvatar className={styles.avatarBadge} />
                    </button>
                </Tooltip>
            </div>
        </nav>
    );
};
