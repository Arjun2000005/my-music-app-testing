import { AnimatePresence, motion } from 'motion/react';
import React, { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate } from 'react-router';

import styles from './echo-playlist-page-view.module.css';

import {
    prefetchEchoAlbumPage,
    prefetchEchoArtistPage,
    resolveAutoPlaylistCovers,
} from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO, upgradeThumbnailUrl } from '/@/renderer/api/echo/echo-data-adapter';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { openUpdatePlaylistModal } from '/@/renderer/features/playlists/components/update-playlist-modal';
import { useDeletePlaylistImage } from '/@/renderer/features/playlists/mutations/delete-playlist-image-mutation';
import { useRemoveFromPlaylist } from '/@/renderer/features/playlists/mutations/remove-from-playlist-mutation';
import { useUpdatePlaylistTracks } from '/@/renderer/features/playlists/mutations/update-playlist-tracks-mutation';
import { useUploadPlaylistImage } from '/@/renderer/features/playlists/mutations/upload-playlist-image-mutation';
import {
    EchoPlaylistCollage,
    useEchoFavoriteSongIds,
} from '/@/renderer/features/shared/components/echo-library-items';
import { OfflineState } from '/@/renderer/features/shared/components/offline-state';
import {
    DetailLoadFallback,
    PageLoadTransition,
} from '/@/renderer/features/shared/components/page-skeletons';
import { StaticHeroBackdrop } from '/@/renderer/features/shared/components/static-hero-backdrop';
import { useCreateFavorite } from '/@/renderer/features/shared/mutations/create-favorite-mutation';
import { useDeleteFavorite } from '/@/renderer/features/shared/mutations/delete-favorite-mutation';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServerId, useIsOnline, usePlayerSong, usePlayerStatus } from '/@/renderer/store';
import { ExplicitIndicator } from '/@/shared/components/explicit-indicator/explicit-indicator';
import { FileButton } from '/@/shared/components/file-button/file-button';
import { Icon } from '/@/shared/components/icon/icon';
import { Image } from '/@/shared/components/image/image';
import { Modal } from '/@/shared/components/modal/modal';
import { TiltedCard } from '/@/shared/components/tilted-card/tilted-card';
import { toast } from '/@/shared/components/toast/toast';
import { useDisclosure } from '/@/shared/hooks/use-disclosure';
import { ExplicitStatus, LibraryItem, Playlist, Song } from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';

interface EchoPlaylistPageViewProps {
    headerRef?: React.Ref<HTMLDivElement>;
    isLoading?: boolean;
    isLoadingTracks?: boolean;
    onRetry?: () => void;
    playlist?: Playlist;
    playlistId: string;
    songs: Song[];
}

export const EchoPlaylistPageView = ({
    headerRef,
    isLoading,
    isLoadingTracks,
    onRetry,
    playlist,
    playlistId,
    songs,
}: EchoPlaylistPageViewProps) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const player = usePlayer();
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const isOnline = useIsOnline();
    const isPlaybackPaused = playerStatus !== PlayerStatus.PLAYING;
    const serverId = useCurrentServerId() || SERVER_ID_ECHO;

    const isOwnedPlaylist = playlistId.startsWith('pl_');
    const descriptionRef = useRef<HTMLParagraphElement>(null);
    const [isDescriptionOverflowing, setIsDescriptionOverflowing] = useState(false);
    const [descriptionModalOpen, descriptionModalHandlers] = useDisclosure(false);
    const [coverModalOpen, coverModalHandlers] = useDisclosure(false);
    const [coverDragOver, setCoverDragOver] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [dragSourceIdx, setDragSourceIdx] = useState<null | number>(null);
    const [dragTarget, setDragTarget] = useState<null | { index: number; pos: 'above' | 'below' }>(
        null,
    );

    const uploadImageMutation = useUploadPlaylistImage({});
    const deleteImageMutation = useDeletePlaylistImage({});
    const removeFromPlaylistMutation = useRemoveFromPlaylist();
    const updatePlaylistTracksMutation = useUpdatePlaylistTracks({});
    const createFavoriteMutation = useCreateFavorite({});
    const deleteFavoriteMutation = useDeleteFavorite({});
    const favSongIds = useEchoFavoriteSongIds();

    const descriptionText = playlist?.description?.trim() || '';

    useEffect(() => {
        const el = descriptionRef.current;
        if (!el) {
            setIsDescriptionOverflowing(false);
            return;
        }
        const checkOverflow = () => {
            setIsDescriptionOverflowing(el.scrollHeight > el.clientHeight + 2);
        };
        checkOverflow();
        const observer = new ResizeObserver(checkOverflow);
        observer.observe(el);
        return () => observer.disconnect();
    }, [descriptionText]);

    const closeCoverModal = coverModalHandlers.close;

    useEffect(() => {
        if (!coverModalOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                closeCoverModal();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [closeCoverModal, coverModalOpen]);

    const normalizedSearch = searchQuery.trim().toLowerCase();
    const filteredSongs = useMemo(() => {
        if (!normalizedSearch) return songs;
        return songs.filter((song) => {
            const nameMatch = song.name?.toLowerCase().includes(normalizedSearch);
            const artistMatch =
                song.artistName?.toLowerCase().includes(normalizedSearch) ||
                song.artists?.some((a) => a.name?.toLowerCase().includes(normalizedSearch));
            const albumMatch = song.album?.toLowerCase().includes(normalizedSearch);
            return Boolean(nameMatch || artistMatch || albumMatch);
        });
    }, [normalizedSearch, songs]);

    const canReorder = isOwnedPlaylist && !normalizedSearch && songs.length > 1;
    const title = playlist?.name || 'Playlist';
    const autoHeroCovers = useMemo(() => {
        if (playlist?.uploadedImage) return [];
        const fromSongs = resolveAutoPlaylistCovers(songs);
        if (fromSongs.length > 0) return fromSongs;
        return playlist?.coverCollageUrls || [];
    }, [playlist?.coverCollageUrls, playlist?.uploadedImage, songs]);
    const heroCollageUrls = useMemo(
        () =>
            autoHeroCovers.length >= 4
                ? autoHeroCovers.slice(0, 4).map((url) => upgradeThumbnailUrl(url, 'artist') || url)
                : [],
        [autoHeroCovers],
    );
    const coverUrl = playlist?.uploadedImage || autoHeroCovers[0] || playlist?.imageUrl || '';
    const coverHdUrl = (coverUrl && upgradeThumbnailUrl(coverUrl, 'artist')) || coverUrl;

    const handleDirectCoverUpload = useCallback(
        async (file: File | null) => {
            if (!file || !isOwnedPlaylist) return;
            try {
                const buffer = await file.arrayBuffer();
                await uploadImageMutation.mutateAsync({
                    apiClientProps: { serverId },
                    body: { image: new Uint8Array(buffer) },
                    query: { id: playlistId },
                });
                toast.success({
                    message: t('form.editPlaylist.success'),
                });
            } catch (err: any) {
                toast.error({
                    message: err?.message,
                    title: t('error.genericError'),
                });
            }
        },
        [isOwnedPlaylist, playlistId, serverId, t, uploadImageMutation],
    );

    const handleDirectCoverDelete = useCallback(
        async (e: React.MouseEvent<HTMLButtonElement>) => {
            e.stopPropagation();
            if (!isOwnedPlaylist || !playlist?.uploadedImage) return;
            try {
                await deleteImageMutation.mutateAsync({
                    apiClientProps: { serverId },
                    query: { id: playlistId },
                });
                toast.success({
                    message: t('form.editPlaylist.success'),
                });
            } catch (err: any) {
                toast.error({
                    message: err?.message,
                    title: t('error.genericError'),
                });
            }
        },
        [deleteImageMutation, isOwnedPlaylist, playlist?.uploadedImage, playlistId, serverId, t],
    );

    const handlePlayPlaylist = useCallback(
        (mode: Play) => {
            if (!songs.length) return;
            player.addToQueueByData(
                songs,
                mode,
                mode === Play.SHUFFLE ? undefined : songs[0].id,
                playlistId,
                undefined,
                {
                    contextId: playlistId,
                    contextName: title,
                    type: 'playlist',
                },
            );
        },
        [player, playlistId, songs, title],
    );

    const handlePlayTrack = useCallback(
        (song: Song, isRowActive: boolean) => {
            if (isRowActive) {
                player.mediaSeekToTimestamp(0);
                player.mediaPlay();
                return;
            }
            if (!songs.length) return;
            player.addToQueueByData(
                songs,
                Play.NOW,
                song.playlistItemId || song.id,
                playlistId,
                undefined,
                {
                    contextId: playlistId,
                    contextName: title,
                    type: 'playlist',
                },
            );
        },
        [player, playlistId, songs, title],
    );

    const handleToggleFavorite = useCallback(
        (song: Song) => {
            const payload = {
                apiClientProps: { serverId },
                query: {
                    id: [song.id],
                    type: LibraryItem.PLAYLIST_SONG,
                },
            };
            if (favSongIds.has(song.id)) {
                deleteFavoriteMutation.mutate(payload);
            } else {
                createFavoriteMutation.mutate(payload);
            }
        },
        [createFavoriteMutation, deleteFavoriteMutation, favSongIds, serverId],
    );

    const handleRemoveTrack = useCallback(
        async (song: Song) => {
            if (!isOwnedPlaylist) return;
            try {
                await removeFromPlaylistMutation.mutateAsync({
                    apiClientProps: { serverId },
                    query: {
                        id: playlistId,
                        songId: [song.playlistItemId || song.id],
                    },
                });
                toast.success({
                    message: t('action.removeFromPlaylist'),
                });
            } catch (err: any) {
                toast.error({
                    message: err?.message,
                    title: t('error.genericError'),
                });
            }
        },
        [isOwnedPlaylist, playlistId, removeFromPlaylistMutation, serverId, t],
    );

    const handleReorderDrop = useCallback(
        (targetIndex: number, pos: 'above' | 'below') => {
            if (dragSourceIdx === null || !canReorder) {
                setDragSourceIdx(null);
                setDragTarget(null);
                return;
            }

            let destinationIndex = pos === 'above' ? targetIndex : targetIndex + 1;
            if (dragSourceIdx < destinationIndex) {
                destinationIndex -= 1;
            }
            destinationIndex = Math.max(0, Math.min(songs.length - 1, destinationIndex));

            setDragSourceIdx(null);
            setDragTarget(null);

            if (destinationIndex === dragSourceIdx) {
                return;
            }

            const reordered = [...songs];
            const [moved] = reordered.splice(dragSourceIdx, 1);
            reordered.splice(destinationIndex, 0, moved);

            updatePlaylistTracksMutation.mutate({
                apiClientProps: { serverId },
                body: {
                    id: playlistId,
                    songIds: reordered.map((item) => item.playlistItemId || item.id),
                },
            });
        },
        [canReorder, dragSourceIdx, playlistId, serverId, songs, updatePlaylistTracksMutation],
    );

    const handleOpenArtist = useCallback(
        (artistId?: null | string, artistName?: string) => {
            if (!artistId && !artistName) return;
            const targetId = artistId || `artist_${artistName}`;
            navigate(
                generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                    albumArtistId: targetId,
                }),
                artistName
                    ? {
                          state: {
                              item: {
                                  id: targetId,
                                  name: artistName,
                              },
                          },
                      }
                    : undefined,
            );
        },
        [navigate],
    );

    const handleOpenAlbum = useCallback(
        (albumId?: null | string, albumName?: null | string, thumbUrl?: null | string) => {
            if (!albumId) return;
            prefetchEchoAlbumPage(albumId, thumbUrl);
            navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId }), {
                state: albumName
                    ? {
                          item: {
                              id: albumId,
                              imageUrl: thumbUrl || null,
                              name: albumName,
                          },
                      }
                    : undefined,
            });
        },
        [navigate],
    );

    const handleSongContextMenu = useCallback(
        (event: React.MouseEvent<HTMLElement>, song: Song) => {
            event.preventDefault();
            ContextMenuController.call({
                cmd: {
                    hideAddToPlaylist: isOwnedPlaylist,
                    items: [song],
                    type: LibraryItem.PLAYLIST_SONG,
                },
                event,
            });
        },
        [isOwnedPlaylist],
    );

    const isPageLoading =
        (!playlist && Boolean(isLoading)) || (Boolean(isLoadingTracks) && songs.length === 0);

    if (!isPageLoading && !playlist) {
        if (!isOnline) {
            return <OfflineState onBack={() => navigate(-1)} onRetry={onRetry} />;
        }
        return (
            <DetailLoadFallback
                backLabel={t('common.back', { defaultValue: 'Back' })}
                message={t('common.error', { defaultValue: 'Unable to load playlist details.' })}
                onBack={() => navigate(-1)}
                onRetry={onRetry}
                retryLabel={t('common.retry', { defaultValue: 'Retry' })}
            />
        );
    }

    const totalDurationMs =
        playlist?.duration && playlist.duration > 0
            ? playlist.duration
            : songs.reduce((sum, s) => sum + (s.duration || 0), 0);
    const totalDurationText = formatPlaylistTotalDuration(totalDurationMs);
    const trackCount = songs.length > 0 ? songs.length : (playlist?.songCount ?? 0);
    const trackCountText =
        trackCount > 0 ? t('entity.trackWithCount', { count: trackCount }) : null;
    const ownerLabel =
        !isOwnedPlaylist && playlist?.owner && playlist.owner !== 'echo'
            ? playlist.owner
            : t('entity.playlist', { count: 1 });
    const submetaParts = [
        ownerLabel,
        trackCountText && totalDurationText
            ? `${trackCountText} · ${totalDurationText}`
            : trackCountText || totalDurationText || null,
    ]
        .filter(Boolean)
        .join(' · ');

    return (
        <PageLoadTransition isLoading={isPageLoading} variant="page">
            {isPageLoading ? null : (
                <div className={styles.container}>
                    {coverUrl && <StaticHeroBackdrop imageUrl={coverUrl} />}

                    <section className={styles.hero} ref={headerRef}>
                        <div className={styles.heroForeground}>
                            <div
                                className={`${styles.heroCoverWrap} ${
                                    coverDragOver ? styles.heroCoverDragOver : ''
                                }`}
                                onDragLeave={() => {
                                    if (coverDragOver) setCoverDragOver(false);
                                }}
                                onDragOver={(e) => {
                                    if (!isOwnedPlaylist) return;
                                    if (e.dataTransfer?.types?.includes('Files')) {
                                        e.preventDefault();
                                        setCoverDragOver(true);
                                    }
                                }}
                                onDrop={(e) => {
                                    if (!isOwnedPlaylist) return;
                                    e.preventDefault();
                                    setCoverDragOver(false);
                                    const file = e.dataTransfer?.files?.[0] || null;
                                    if (file?.type.startsWith('image/')) {
                                        void handleDirectCoverUpload(file);
                                    }
                                }}
                            >
                                <button
                                    aria-label={title}
                                    className={styles.heroCoverTrigger}
                                    onClick={() => {
                                        if (heroCollageUrls.length === 4 || coverUrl) {
                                            coverModalHandlers.open();
                                        } else if (isOwnedPlaylist && playlist) {
                                            void openUpdatePlaylistModal({ playlist });
                                        }
                                    }}
                                    type="button"
                                >
                                    {heroCollageUrls.length === 4 ? (
                                        <EchoPlaylistCollage alt={title} urls={heroCollageUrls} />
                                    ) : (
                                        <Image
                                            alt={title}
                                            className={styles.heroCoverImg}
                                            containerClassName={styles.heroCoverImg}
                                            src={coverUrl}
                                            unloaderIcon="emptyPlaylistImage"
                                        />
                                    )}
                                </button>

                                {isOwnedPlaylist && (
                                    <div
                                        className={`${styles.heroCoverActionGroup} ${
                                            !coverUrl ? styles.heroCoverActionGroupVisible : ''
                                        }`}
                                    >
                                        <FileButton
                                            accept="image/*"
                                            onChange={(file) => void handleDirectCoverUpload(file)}
                                        >
                                            {({ onClick }: { onClick: () => void }) => (
                                                <button
                                                    aria-label={t(
                                                        'form.createPlaylist.chooseImage',
                                                        'Choose local image',
                                                    )}
                                                    className={styles.heroCoverUploadBtn}
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        onClick();
                                                    }}
                                                    title={t(
                                                        'form.createPlaylist.chooseImage',
                                                        'Choose local image',
                                                    )}
                                                    type="button"
                                                >
                                                    <Icon icon="edit" size={16} />
                                                </button>
                                            )}
                                        </FileButton>
                                        {playlist?.uploadedImage && (
                                            <button
                                                aria-label={t('common.delete', 'Delete')}
                                                className={styles.heroCoverUploadBtn}
                                                onClick={(e) => void handleDirectCoverDelete(e)}
                                                title={t('common.delete', 'Delete')}
                                                type="button"
                                            >
                                                <Icon icon="delete" size={16} />
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>

                            <div className={styles.heroInfo}>
                                <span className={styles.heroKicker}>
                                    {t('entity.playlist', { count: 1 })}
                                </span>
                                <h1 className={styles.heroTitle}>{title}</h1>

                                {submetaParts && (
                                    <div className={styles.heroSubmeta}>{submetaParts}</div>
                                )}

                                {descriptionText && (
                                    <div className={styles.heroDescriptionWrap}>
                                        <p
                                            className={`${styles.heroDescription} ${
                                                isDescriptionOverflowing
                                                    ? styles.heroDescriptionClickable
                                                    : ''
                                            }`}
                                            onClick={() => {
                                                if (isDescriptionOverflowing) {
                                                    descriptionModalHandlers.open();
                                                }
                                            }}
                                            ref={descriptionRef}
                                        >
                                            {descriptionText}
                                        </p>
                                        {isDescriptionOverflowing && (
                                            <div className={styles.heroDescriptionMoreRow}>
                                                <button
                                                    className={styles.heroDescriptionMore}
                                                    onClick={descriptionModalHandlers.open}
                                                    type="button"
                                                >
                                                    MORE
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )}

                                <div className={styles.heroActions}>
                                    <button
                                        className={styles.playPillBtn}
                                        disabled={songs.length === 0}
                                        onClick={() => handlePlayPlaylist(Play.NOW)}
                                        type="button"
                                    >
                                        <Icon icon="mediaPlay" size={14} />
                                        <span>{t('player.play', 'Play')}</span>
                                    </button>

                                    <button
                                        className={styles.secondaryPillBtn}
                                        disabled={songs.length === 0}
                                        onClick={() => handlePlayPlaylist(Play.SHUFFLE)}
                                        type="button"
                                    >
                                        <Icon icon="mediaShuffle" size={14} />
                                        <span>{t('player.shuffle', 'Shuffle')}</span>
                                    </button>

                                    {isOwnedPlaylist && playlist && (
                                        <button
                                            className={styles.secondaryPillBtn}
                                            onClick={() =>
                                                void openUpdatePlaylistModal({ playlist })
                                            }
                                            type="button"
                                        >
                                            <Icon icon="edit" size={14} />
                                            <span>{t('common.edit', 'Edit')}</span>
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>
                    </section>

                    <section className={styles.tracksSection}>
                        {songs.length > 0 && (
                            <div className={styles.tracksToolbar}>
                                <span className={styles.tracksToolbarMeta}>
                                    {normalizedSearch
                                        ? `${filteredSongs.length} / ${songs.length}`
                                        : trackCountText || ''}
                                </span>
                                <div className={styles.searchBox}>
                                    <Icon icon="search" size={14} />
                                    <input
                                        aria-label={t('common.search', 'Search')}
                                        className={styles.searchInput}
                                        onChange={(e) => setSearchQuery(e.target.value)}
                                        placeholder={t(
                                            'common.search',
                                            'Search tracks, artists, albums',
                                        )}
                                        type="text"
                                        value={searchQuery}
                                    />
                                    {searchQuery && (
                                        <button
                                            aria-label={t('common.clear', 'Clear')}
                                            className={styles.searchClearBtn}
                                            onClick={() => setSearchQuery('')}
                                            type="button"
                                        >
                                            <Icon icon="x" size={13} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}

                        {filteredSongs.length > 0 ? (
                            <div className={styles.trackList}>
                                {filteredSongs.map((song, idx) => {
                                    const hasExactMatch = Boolean(
                                        currentSong?.playlistItemId &&
                                        songs.some(
                                            (entry) =>
                                                entry.playlistItemId === currentSong.playlistItemId,
                                        ),
                                    );
                                    const firstMatchingIdx = currentSong?.id
                                        ? songs.findIndex((entry) => entry.id === currentSong.id)
                                        : -1;
                                    const isRowPlaying = hasExactMatch
                                        ? song.playlistItemId === currentSong?.playlistItemId
                                        : Boolean(
                                              currentSong?.id === song.id &&
                                              songs.indexOf(song) === firstMatchingIdx,
                                          );
                                    return (
                                        <PlaylistTrackRow
                                            canReorder={canReorder}
                                            displayNumber={idx + 1}
                                            dragOverPos={
                                                dragTarget?.index === idx
                                                    ? dragTarget.pos
                                                    : undefined
                                            }
                                            isFavorite={favSongIds.has(song.id)}
                                            isOwnedPlaylist={isOwnedPlaylist}
                                            isPlaybackPaused={isPlaybackPaused}
                                            isPlaying={isRowPlaying}
                                            key={song.playlistItemId || `${song.id}_${idx}`}
                                            onContextMenu={(e) => handleSongContextMenu(e, song)}
                                            onDragEnd={() => {
                                                setDragSourceIdx(null);
                                                setDragTarget(null);
                                            }}
                                            onDragOver={(e) => {
                                                if (!canReorder || dragSourceIdx === null) return;
                                                e.preventDefault();
                                                const rect =
                                                    e.currentTarget.getBoundingClientRect();
                                                const pos =
                                                    e.clientY - rect.top < rect.height / 2
                                                        ? 'above'
                                                        : 'below';
                                                if (
                                                    dragTarget?.index !== idx ||
                                                    dragTarget?.pos !== pos
                                                ) {
                                                    setDragTarget({ index: idx, pos });
                                                }
                                            }}
                                            onDragStart={(e) => {
                                                if (!canReorder) return;
                                                setDragSourceIdx(idx);
                                                e.dataTransfer.effectAllowed = 'move';
                                                e.dataTransfer.setData('text/plain', String(idx));
                                            }}
                                            onDrop={(e) => {
                                                e.preventDefault();
                                                const rect =
                                                    e.currentTarget.getBoundingClientRect();
                                                const pos =
                                                    e.clientY - rect.top < rect.height / 2
                                                        ? 'above'
                                                        : 'below';
                                                handleReorderDrop(idx, pos);
                                            }}
                                            onOpenAlbum={handleOpenAlbum}
                                            onOpenArtist={handleOpenArtist}
                                            onPlay={() => handlePlayTrack(song, isRowPlaying)}
                                            onRemove={() => void handleRemoveTrack(song)}
                                            onToggleFavorite={() => handleToggleFavorite(song)}
                                            song={song}
                                        />
                                    );
                                })}
                            </div>
                        ) : normalizedSearch ? (
                            <div className={styles.emptyState}>
                                <div className={styles.emptyStateIcon}>
                                    <Icon icon="search" size={24} />
                                </div>
                                <h3 className={styles.emptyStateTitle}>
                                    {t('common.noResultsFromQuery', { query: searchQuery })}
                                </h3>
                                <div className={styles.emptyStateActions}>
                                    <button
                                        className={styles.secondaryPillBtn}
                                        onClick={() => setSearchQuery('')}
                                        type="button"
                                    >
                                        {t('common.clear', 'Clear')}
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div className={styles.emptyState}>
                                <div className={styles.emptyStateIcon}>
                                    <Icon icon="emptyPlaylistImage" size={26} />
                                </div>
                                <h3 className={styles.emptyStateTitle}>
                                    {t('page.playlistDetail.empty', 'This playlist is empty')}
                                </h3>
                                <p className={styles.emptyStateSubtitle}>
                                    {t(
                                        'page.playlistDetail.emptyDescription',
                                        'Add tracks from any album, artist, or search result to start listening.',
                                    )}
                                </p>
                                <div className={styles.emptyStateActions}>
                                    <button
                                        className={styles.playPillBtn}
                                        onClick={() => navigate(AppRoute.HOME)}
                                        type="button"
                                    >
                                        <Icon icon="home" size={14} />
                                        <span>{t('page.sidebar.home', 'Home')}</span>
                                    </button>
                                    {isOwnedPlaylist && !coverUrl && playlist && (
                                        <button
                                            className={styles.secondaryPillBtn}
                                            onClick={() =>
                                                void openUpdatePlaylistModal({ playlist })
                                            }
                                            type="button"
                                        >
                                            <Icon icon="uploadImage" size={14} />
                                            <span>
                                                {t(
                                                    'form.createPlaylist.chooseImage',
                                                    'Choose local image',
                                                )}
                                            </span>
                                        </button>
                                    )}
                                </div>
                            </div>
                        )}
                    </section>

                    <Modal
                        classNames={{
                            body: styles.descriptionModalBodyWrap,
                            content: styles.descriptionModalContent,
                            overlay: styles.descriptionModalOverlay,
                        }}
                        handlers={descriptionModalHandlers}
                        opened={descriptionModalOpen}
                        overlayProps={{ backgroundOpacity: 0.72, blur: 14 }}
                        padding={0}
                        size="min(90vw, 620px)"
                        withCloseButton={false}
                    >
                        <div className={styles.descriptionModalHeader}>
                            <div className={styles.descriptionModalIdentity}>
                                {coverUrl && (
                                    <img
                                        alt={title}
                                        className={styles.descriptionModalCover}
                                        src={coverUrl}
                                    />
                                )}
                                <div className={styles.descriptionModalMeta}>
                                    <h2 className={styles.descriptionModalTitle}>{title}</h2>
                                    {submetaParts && (
                                        <div className={styles.descriptionModalSubmeta}>
                                            {submetaParts}
                                        </div>
                                    )}
                                </div>
                            </div>
                            <button
                                aria-label={t('common.close', 'Close')}
                                className={styles.descriptionModalClose}
                                onClick={descriptionModalHandlers.close}
                                type="button"
                            >
                                <Icon icon="x" size={16} />
                            </button>
                        </div>
                        <div className={styles.descriptionModalScroll}>
                            <p className={styles.descriptionModalText}>{descriptionText}</p>
                        </div>
                    </Modal>

                    {typeof document !== 'undefined' &&
                        createPortal(
                            <AnimatePresence>
                                {coverModalOpen && (heroCollageUrls.length === 4 || coverHdUrl) && (
                                    <motion.div
                                        animate={{ opacity: 1 }}
                                        className={styles.coverLightboxBackdrop}
                                        exit={{ opacity: 0 }}
                                        initial={{ opacity: 0 }}
                                        onClick={coverModalHandlers.close}
                                        transition={{ duration: 0.2 }}
                                    >
                                        <motion.div
                                            animate={{ opacity: 1, scale: 1 }}
                                            exit={{ opacity: 0, scale: 0.94 }}
                                            initial={{ opacity: 0, scale: 0.92 }}
                                            transition={{
                                                damping: 26,
                                                stiffness: 260,
                                                type: 'spring',
                                            }}
                                        >
                                            {heroCollageUrls.length === 4 ? (
                                                <div
                                                    className={styles.coverLightboxCollage}
                                                    onClick={(e) => e.stopPropagation()}
                                                >
                                                    <EchoPlaylistCollage
                                                        alt={title}
                                                        urls={heroCollageUrls}
                                                    />
                                                </div>
                                            ) : (
                                                <TiltedCard
                                                    altText={title}
                                                    imageSrc={coverHdUrl}
                                                    onClick={(e) => e.stopPropagation()}
                                                />
                                            )}
                                        </motion.div>
                                    </motion.div>
                                )}
                            </AnimatePresence>,
                            document.body,
                        )}
                </div>
            )}
        </PageLoadTransition>
    );
};

interface PlaylistTrackRowProps {
    canReorder: boolean;
    displayNumber: number;
    dragOverPos?: 'above' | 'below';
    isFavorite: boolean;
    isOwnedPlaylist: boolean;
    isPlaybackPaused: boolean;
    isPlaying: boolean;
    onContextMenu: (event: React.MouseEvent<HTMLElement>) => void;
    onDragEnd: () => void;
    onDragOver: (event: React.DragEvent<HTMLDivElement>) => void;
    onDragStart: (event: React.DragEvent<HTMLDivElement>) => void;
    onDrop: (event: React.DragEvent<HTMLDivElement>) => void;
    onOpenAlbum: (
        albumId?: null | string,
        albumName?: null | string,
        thumbUrl?: null | string,
    ) => void;
    onOpenArtist: (artistId?: null | string, artistName?: string) => void;
    onPlay: () => void;
    onRemove: () => void;
    onToggleFavorite: () => void;
    song: Song;
}

const PlaylistTrackRow = memo(
    ({
        canReorder,
        displayNumber,
        dragOverPos,
        isFavorite,
        isOwnedPlaylist,
        isPlaybackPaused,
        isPlaying,
        onContextMenu,
        onDragEnd,
        onDragOver,
        onDragStart,
        onDrop,
        onOpenAlbum,
        onOpenArtist,
        onPlay,
        onRemove,
        onToggleFavorite,
        song,
    }: PlaylistTrackRowProps) => {
        const { t } = useTranslation();
        const durationText = formatSongDuration(song.duration);
        const explicitStatus =
            song.explicitStatus === ExplicitStatus.EXPLICIT ? ExplicitStatus.EXPLICIT : null;
        const artists =
            song.artists && song.artists.length > 0
                ? song.artists
                : song.artistName
                  ? [{ id: null, imageId: null, imageUrl: null, name: song.artistName }]
                  : [];

        return (
            <div
                className={`${styles.trackRow} ${
                    canReorder ? styles.trackRowDraggable : ''
                } ${isPlaying ? styles.trackRowActive : ''} ${
                    dragOverPos === 'above'
                        ? styles.trackRowDragOverAbove
                        : dragOverPos === 'below'
                          ? styles.trackRowDragOverBelow
                          : ''
                }`}
                draggable={canReorder}
                onClick={onPlay}
                onContextMenu={onContextMenu}
                onDragEnd={onDragEnd}
                onDragOver={onDragOver}
                onDragStart={onDragStart}
                onDrop={onDrop}
            >
                {canReorder && (
                    <span
                        aria-hidden="true"
                        className={styles.trackDragHandle}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <Icon icon="dragVertical" size={14} />
                    </span>
                )}

                <div className={styles.trackIndex}>
                    <span className={styles.trackIndexNumber}>
                        {isPlaying ? (
                            <span
                                aria-hidden="true"
                                className={`${styles.playingEq} ${
                                    isPlaybackPaused ? styles.playingEqPaused : ''
                                }`}
                            >
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                            </span>
                        ) : (
                            displayNumber
                        )}
                    </span>
                    <span className={styles.trackIndexPlay}>
                        <Icon
                            icon={isPlaying && !isPlaybackPaused ? 'mediaPause' : 'mediaPlay'}
                            size={13}
                        />
                    </span>
                </div>

                <div className={styles.trackThumbWrap}>
                    <Image
                        alt={song.name}
                        className={styles.trackThumbImg}
                        containerClassName={styles.trackThumbImg}
                        src={song.imageUrl || ''}
                        unloaderIcon="emptySongImage"
                    />
                </div>

                <div className={styles.trackInfo}>
                    <div className={styles.trackTitleRow}>
                        <span className={styles.trackTitleText} title={song.name}>
                            {song.name}
                        </span>
                        {explicitStatus && (
                            <ExplicitIndicator
                                className={styles.trackExplicit}
                                explicitStatus={explicitStatus}
                                size="sm"
                                withSpace={false}
                            />
                        )}
                    </div>
                    {artists.length > 0 && (
                        <div className={styles.trackArtists}>
                            {artists.map((artist, idx) => (
                                <Fragment key={`${artist.id || artist.name}_${idx}`}>
                                    {idx > 0 && <span>,&nbsp;</span>}
                                    <button
                                        className={styles.trackArtistLink}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onOpenArtist(artist.id, artist.name);
                                        }}
                                        onMouseEnter={() =>
                                            prefetchEchoArtistPage(artist.id, artist.name)
                                        }
                                        type="button"
                                    >
                                        {artist.name}
                                    </button>
                                </Fragment>
                            ))}
                        </div>
                    )}
                </div>

                <div className={styles.trackAlbumCell}>
                    {song.album &&
                        (song.albumId ? (
                            <button
                                className={styles.trackAlbumLink}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenAlbum(song.albumId, song.album, song.imageUrl);
                                }}
                                onMouseEnter={() =>
                                    prefetchEchoAlbumPage(song.albumId || undefined, song.imageUrl)
                                }
                                title={song.album}
                                type="button"
                            >
                                {song.album}
                            </button>
                        ) : (
                            <span title={song.album}>{song.album}</span>
                        ))}
                </div>

                <div className={styles.trackMetaControls}>
                    <button
                        aria-label={
                            isFavorite
                                ? t('action.removeFromFavorites', 'Remove from favorites')
                                : t('action.addToFavorites', 'Add to favorites')
                        }
                        className={`${styles.trackActionBtn} ${
                            isFavorite ? styles.trackActionBtnActive : ''
                        }`}
                        onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavorite();
                        }}
                        type="button"
                    >
                        <Icon fill={isFavorite ? 'primary' : undefined} icon="favorite" size={15} />
                    </button>

                    {durationText && <span className={styles.trackDuration}>{durationText}</span>}

                    {isOwnedPlaylist && (
                        <button
                            aria-label={t('action.removeFromPlaylist')}
                            className={`${styles.trackActionBtn} ${styles.trackActionBtnDanger}`}
                            onClick={(e) => {
                                e.stopPropagation();
                                onRemove();
                            }}
                            title={t('action.removeFromPlaylist')}
                            type="button"
                        >
                            <Icon icon="delete" size={15} />
                        </button>
                    )}

                    <button
                        aria-label={t('page.contextMenu.more', 'More options')}
                        className={styles.trackActionBtn}
                        onClick={(e) => {
                            e.stopPropagation();
                            onContextMenu(e);
                        }}
                        type="button"
                    >
                        <Icon icon="ellipsisHorizontal" size={18} />
                    </button>
                </div>
            </div>
        );
    },
);

PlaylistTrackRow.displayName = 'PlaylistTrackRow';

function formatPlaylistTotalDuration(durationMs: number): string {
    if (!durationMs || durationMs <= 0) return '';
    const totalMinutes = Math.max(1, Math.round(durationMs / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours > 0) {
        const hourLabel = `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
        return minutes > 0
            ? `${hourLabel}, ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
            : hourLabel;
    }
    return `${totalMinutes} ${totalMinutes === 1 ? 'minute' : 'minutes'}`;
}

function formatSongDuration(durationMs?: null | number): string {
    if (!durationMs || durationMs <= 0) return '';
    const totalSec = Math.floor(durationMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec < 10 ? '0' : ''}${sec}`;
}
