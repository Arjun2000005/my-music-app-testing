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
    EchoCollectionHero,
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

export const EchoPlaylistsView = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const currentServer = useCurrentServer();
    const player = usePlayer();
    const deletePlaylistMutation = useDeletePlaylist({});

    const [playlists, setPlaylists] = useState<Playlist[]>(() => getEchoUserPlaylistsList());

    const reloadPlaylists = useCallback(() => {
        setPlaylists(getEchoUserPlaylistsList());
    }, []);

    useEffect(() => {
        reloadPlaylists();
        window.addEventListener('echo:playlists-updated', reloadPlaylists);
        return () => window.removeEventListener('echo:playlists-updated', reloadPlaylists);
    }, [reloadPlaylists]);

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
        () => playlists.reduce((sum, p) => sum + (p.songCount || 0), 0),
        [playlists],
    );

    const totalDurationMs = useMemo(
        () => playlists.reduce((sum, p) => sum + (p.duration || 0), 0),
        [playlists],
    );

    const subtitleText = useMemo(() => {
        const plLabel = `${playlists.length} ${playlists.length === 1 ? 'playlist' : 'playlists'}`;
        if (playlists.length === 0) return 'Create and organize your own collections';
        const tracksLabel = `${totalSongs} ${totalSongs === 1 ? 'track' : 'tracks'}`;
        const durLabel = formatEchoTotalDuration(totalDurationMs);
        return durLabel
            ? `${plLabel} · ${tracksLabel} · ${durLabel}`
            : `${plLabel} · ${tracksLabel}`;
    }, [playlists.length, totalDurationMs, totalSongs]);

    return (
        <EchoCollectionHero
            actions={
                <button
                    className={styles.heroPlayPillBtn}
                    onClick={handleCreatePlaylist}
                    type="button"
                >
                    <Icon icon="add" size={15} />
                    <span>{t('action.createPlaylist', 'New playlist')}</span>
                </button>
            }
            coverColor="#6407cd"
            coverIcon="playlistFilled"
            kicker={t('page.sidebar.collections', 'Collections')}
            subtitle={subtitleText}
            title={t('page.playlistList.title', 'Playlists')}
        >
            {playlists.length > 0 ? (
                <div className={styles.mediaGrid}>
                    {playlists.map((playlist) => {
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
                                collageUrls={
                                    playlist.uploadedImage ? undefined : playlist.coverCollageUrls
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
                        <button
                            className={styles.primaryPillBtn}
                            onClick={handleCreatePlaylist}
                            type="button"
                        >
                            <Icon icon="add" size={15} />
                            <span>{t('action.createPlaylist', 'Create playlist')}</span>
                        </button>
                    }
                    description="Build custom playlists with local cover art and mix songs from streaming and your local folders."
                    icon="emptyPlaylistImage"
                    title="No playlists yet"
                />
            )}
        </EchoCollectionHero>
    );
};
