import type { MouseEvent as ReactMouseEvent } from 'react';

import { closeAllModals, openModal } from '@mantine/modals';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate } from 'react-router';

import {
    getEchoUserPlaylistsList,
    prefetchEchoPlaylistPage,
} from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { openCreatePlaylistModal } from '/@/renderer/features/playlists/components/create-playlist-form';
import { openUpdatePlaylistModal } from '/@/renderer/features/playlists/components/update-playlist-modal';
import { useDeletePlaylist } from '/@/renderer/features/playlists/mutations/delete-playlist-mutation';
import {
    EchoEmptyState,
    EchoMediaCard,
    formatEchoTotalDuration,
} from '/@/renderer/features/shared/components/echo-library-items';
import styles from '/@/renderer/features/shared/components/echo-library-items.module.css';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { ConfirmModal } from '/@/shared/components/modal/modal';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { LibraryItem, Playlist } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

type PlaylistSort = 'duration' | 'name' | 'recent' | 'songCount';

export const EchoPlaylistsView = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const currentServer = useCurrentServer();
    const player = usePlayer();
    const deletePlaylistMutation = useDeletePlaylist({});

    const [playlists, setPlaylists] = useState<Playlist[]>(() => getEchoUserPlaylistsList());
    const [searchQuery, setSearchQuery] = useState('');
    const [sortMode, setSortMode] = useState<PlaylistSort>('recent');
    const [sortDesc, setSortDesc] = useState(false);

    const reloadPlaylists = useCallback(() => {
        setPlaylists(getEchoUserPlaylistsList());
    }, []);

    useEffect(() => {
        reloadPlaylists();
        window.addEventListener('echo:playlists-updated', reloadPlaylists);
        return () => window.removeEventListener('echo:playlists-updated', reloadPlaylists);
    }, [reloadPlaylists]);

    const normalizedQuery = searchQuery.trim().toLowerCase();

    const filteredPlaylists = useMemo(() => {
        const list = normalizedQuery
            ? playlists.filter(
                  (pl) =>
                      pl.name?.toLowerCase().includes(normalizedQuery) ||
                      pl.description?.toLowerCase().includes(normalizedQuery),
              )
            : [...playlists];

        if (sortMode === 'recent') {
            return sortDesc ? list.reverse() : list;
        }

        const dir = sortDesc ? -1 : 1;
        return list.sort((a, b) => {
            switch (sortMode) {
                case 'duration':
                    return ((a.duration || 0) - (b.duration || 0)) * dir;
                case 'songCount':
                    return ((a.songCount || 0) - (b.songCount || 0)) * dir;
                case 'name':
                default:
                    return (a.name || '').localeCompare(b.name || '') * dir;
            }
        });
    }, [normalizedQuery, playlists, sortDesc, sortMode]);

    const handleOpenPlaylist = useCallback(
        (playlist: Playlist) => {
            navigate(
                generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, {
                    playlistId: playlist.id,
                }),
                { state: { item: playlist } },
            );
        },
        [navigate],
    );

    const handlePlayPlaylist = useCallback(
        (playlist: Playlist) => {
            if (!playlist.songCount) {
                toast.info({ message: 'Add some songs to play this playlist.' });
                handleOpenPlaylist(playlist);
                return;
            }
            player.addToQueueByFetch(SERVER_ID_ECHO, [playlist.id], LibraryItem.PLAYLIST, Play.NOW);
        },
        [handleOpenPlaylist, player],
    );

    const handleConfirmDelete = useCallback(
        (playlist: Playlist) => {
            openModal({
                children: (
                    <ConfirmModal
                        onConfirm={async () => {
                            try {
                                await deletePlaylistMutation.mutateAsync({
                                    apiClientProps: { serverId: SERVER_ID_ECHO },
                                    query: { id: playlist.id },
                                });
                                reloadPlaylists();
                                toast.success({
                                    message: t('action.deletePlaylist', 'Playlist deleted'),
                                });
                            } catch (err: any) {
                                toast.error({
                                    message: err?.message,
                                    title: t('error.genericError'),
                                });
                            }
                            closeAllModals();
                        }}
                    >
                        <Text>
                            {t('common.areYouSure', 'Are you sure?')} ({playlist.name})
                        </Text>
                    </ConfirmModal>
                ),
                title: t('form.deletePlaylist.title', 'Delete playlist'),
            });
        },
        [deletePlaylistMutation, reloadPlaylists, t],
    );

    const handleCreatePlaylist = useCallback(
        (e: ReactMouseEvent<HTMLButtonElement>) => {
            openCreatePlaylistModal(currentServer ?? undefined, e);
        },
        [currentServer],
    );

    const totalSongs = useMemo(
        () => filteredPlaylists.reduce((sum, p) => sum + (p.songCount || 0), 0),
        [filteredPlaylists],
    );

    const totalDurationMs = useMemo(
        () => filteredPlaylists.reduce((sum, p) => sum + (p.duration || 0), 0),
        [filteredPlaylists],
    );

    const subtitleText = useMemo(() => {
        const plLabel = `${filteredPlaylists.length} ${
            filteredPlaylists.length === 1 ? 'playlist' : 'playlists'
        }`;
        if (filteredPlaylists.length === 0) return 'Create and organize your own collections';
        const tracksLabel = `${totalSongs} ${totalSongs === 1 ? 'track' : 'tracks'}`;
        const durLabel = formatEchoTotalDuration(totalDurationMs);
        return durLabel
            ? `${plLabel} · ${tracksLabel} · ${durLabel}`
            : `${plLabel} · ${tracksLabel}`;
    }, [filteredPlaylists.length, totalDurationMs, totalSongs]);

    return (
        <div className={styles.pageContainer}>
            <header className={styles.pageHeader}>
                <div className={styles.pageHeading}>
                    <h1 className={styles.pageTitle}>
                        {t('page.playlistList.title', 'Playlists')}
                    </h1>
                    <div className={styles.pageSubtitle}>{subtitleText}</div>
                </div>

                <div className={styles.headerActions}>
                    <button
                        className={styles.primaryPillBtn}
                        onClick={handleCreatePlaylist}
                        type="button"
                    >
                        <Icon icon="add" size={15} />
                        <span>{t('action.createPlaylist', 'New playlist')}</span>
                    </button>
                </div>
            </header>

            {playlists.length > 0 && (
                <div className={styles.controlsRow}>
                    <div />
                    <div className={styles.toolbarTools}>
                        <div className={styles.searchBox}>
                            <Icon icon="search" size={14} />
                            <input
                                aria-label={t('common.search', 'Search')}
                                className={styles.searchInput}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder={t('common.search', 'Filter playlists')}
                                type="text"
                                value={searchQuery}
                            />
                            {searchQuery && (
                                <button
                                    aria-label="Clear search"
                                    className={styles.searchClearBtn}
                                    onClick={() => setSearchQuery('')}
                                    type="button"
                                >
                                    <Icon icon="x" size={12} />
                                </button>
                            )}
                        </div>

                        <select
                            aria-label="Sort playlists"
                            className={styles.sortSelect}
                            onChange={(e) => setSortMode(e.target.value as PlaylistSort)}
                            value={sortMode}
                        >
                            <option value="recent">Recently added</option>
                            <option value="name">Name</option>
                            <option value="songCount">Track count</option>
                            <option value="duration">Duration</option>
                        </select>

                        <button
                            aria-label={sortDesc ? 'Sort ascending' : 'Sort descending'}
                            className={styles.secondaryPillBtn}
                            onClick={() => setSortDesc((prev) => !prev)}
                            type="button"
                        >
                            <Icon icon={sortDesc ? 'sortDesc' : 'sortAsc'} size={14} />
                        </button>
                    </div>
                </div>
            )}

            {filteredPlaylists.length > 0 ? (
                <div className={styles.mediaGrid}>
                    {filteredPlaylists.map((playlist) => {
                        const count = playlist.songCount || 0;
                        const dur = formatEchoTotalDuration(playlist.duration);
                        const trackSummary = `${count} ${count === 1 ? 'track' : 'tracks'}`;
                        const subtitle =
                            count === 0
                                ? 'Empty playlist'
                                : dur
                                  ? `${trackSummary} · ${dur}`
                                  : trackSummary;

                        return (
                            <EchoMediaCard
                                actionsOverlay={
                                    <>
                                        <button
                                            aria-label={`Edit ${playlist.name}`}
                                            className={styles.cardChipBtn}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                void openUpdatePlaylistModal({ playlist });
                                            }}
                                            title={t('common.edit', 'Edit')}
                                            type="button"
                                        >
                                            <Icon icon="edit" size={13} />
                                        </button>
                                        <button
                                            aria-label={`Delete ${playlist.name}`}
                                            className={styles.cardChipBtn}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleConfirmDelete(playlist);
                                            }}
                                            title={t('common.delete', 'Delete')}
                                            type="button"
                                        >
                                            <Icon icon="delete" size={13} />
                                        </button>
                                    </>
                                }
                                fallbackIcon="emptyPlaylistImage"
                                imageUrl={playlist.imageUrl}
                                key={playlist.id}
                                onClick={() => handleOpenPlaylist(playlist)}
                                onContextMenu={(e) => {
                                    e.preventDefault();
                                    ContextMenuController.call({
                                        cmd: { items: [playlist], type: LibraryItem.PLAYLIST },
                                        event: e,
                                    });
                                }}
                                onHover={() =>
                                    prefetchEchoPlaylistPage(playlist.id, playlist.imageUrl)
                                }
                                onPlay={() => handlePlayPlaylist(playlist)}
                                subtitle={subtitle}
                                title={playlist.name}
                            />
                        );
                    })}
                </div>
            ) : (
                <EchoEmptyState
                    actions={
                        !normalizedQuery ? (
                            <button
                                className={styles.primaryPillBtn}
                                onClick={handleCreatePlaylist}
                                type="button"
                            >
                                <Icon icon="add" size={15} />
                                <span>{t('action.createPlaylist', 'Create playlist')}</span>
                            </button>
                        ) : undefined
                    }
                    description={
                        normalizedQuery
                            ? 'No playlists match your current filter.'
                            : 'Build custom playlists with local cover art and mix songs from streaming and your local folders.'
                    }
                    icon="emptyPlaylistImage"
                    title={normalizedQuery ? 'No matching playlists' : 'No playlists yet'}
                />
            )}
        </div>
    );
};
