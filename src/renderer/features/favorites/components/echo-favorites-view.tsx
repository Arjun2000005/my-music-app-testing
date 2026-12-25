import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate } from 'react-router';

import {
    getEchoFavoriteSongsList,
    toggleEchoFavoriteSong,
} from '/@/renderer/api/echo/echo-controller';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    EchoCollectionHero,
    EchoEmptyState,
    EchoSongRow,
    formatEchoTotalDuration,
} from '/@/renderer/features/shared/components/echo-library-items';
import styles from '/@/renderer/features/shared/components/echo-library-items.module.css';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerSong, usePlayerStatus } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';

export const EchoFavoritesView = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const player = usePlayer();
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const isPlaybackPaused = playerStatus !== PlayerStatus.PLAYING;

    const [songs, setSongs] = useState<Song[]>(() => getEchoFavoriteSongsList());

    const reloadFavorites = useCallback(() => {
        setSongs(getEchoFavoriteSongsList());
    }, []);

    useEffect(() => {
        window.addEventListener('echo:favorites-updated', reloadFavorites);
        return () => window.removeEventListener('echo:favorites-updated', reloadFavorites);
    }, [reloadFavorites]);

    const handlePlaySongs = useCallback(
        (playMode: Play, startSong?: Song) => {
            if (!songs.length) return;
            const targetSong = startSong || songs[0];
            if (startSong && currentSong?.id === startSong.id) {
                player.mediaSeekToTimestamp(0);
                player.mediaPlay();
                return;
            }
            player.addToQueueByData(songs, playMode, targetSong.id, undefined, undefined, {
                contextId: 'favorites',
                contextName: t('page.favorites.title', 'Favorites'),
                type: 'collection',
            });
        },
        [currentSong?.id, player, songs, t],
    );

    const handleOpenArtist = useCallback(
        (artistId?: null | string, artistName?: string) => {
            if (artistId?.startsWith('local_')) {
                navigate(
                    `${AppRoute.LIBRARY_FOLDERS}?artist=${encodeURIComponent(artistName || '')}`,
                );
                return;
            }
            if (!artistId && !artistName) return;
            const targetId = artistId || `artist_${artistName}`;
            navigate(
                generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                    albumArtistId: targetId,
                }),
                artistName ? { state: { item: { id: targetId, name: artistName } } } : undefined,
            );
        },
        [navigate],
    );

    const handleOpenAlbum = useCallback(
        (albumId: string, albumName?: string, imageUrl?: null | string) => {
            if (albumId.startsWith('local_')) {
                navigate(
                    `${AppRoute.LIBRARY_FOLDERS}?album=${encodeURIComponent(albumName || albumId)}`,
                );
                return;
            }
            navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId }), {
                state: albumName
                    ? { item: { id: albumId, imageUrl: imageUrl || null, name: albumName } }
                    : undefined,
            });
        },
        [navigate],
    );

    const totalSongDurationMs = useMemo(
        () => songs.reduce((sum, s) => sum + (s.duration || 0), 0),
        [songs],
    );

    const subtitleText = useMemo(() => {
        const countText = `${songs.length} ${songs.length === 1 ? 'song' : 'songs'}`;
        const durText = formatEchoTotalDuration(totalSongDurationMs);
        return durText ? `${countText} · ${durText}` : countText;
    }, [songs.length, totalSongDurationMs]);

    return (
        <EchoCollectionHero
            actions={
                <>
                    <button
                        className={styles.heroPlayPillBtn}
                        disabled={songs.length === 0}
                        onClick={() => handlePlaySongs(Play.NOW)}
                        type="button"
                    >
                        <Icon icon="mediaPlay" size={14} />
                        <span>{t('player.play', 'Play')}</span>
                    </button>
                    <button
                        className={styles.heroSecondaryPillBtn}
                        disabled={songs.length === 0}
                        onClick={() => handlePlaySongs(Play.SHUFFLE)}
                        type="button"
                    >
                        <Icon icon="mediaShuffle" size={14} />
                        <span>{t('player.shuffle', 'Shuffle')}</span>
                    </button>
                </>
            }
            coverColor="#ff003d"
            coverIcon="favoriteFilled"
            kicker={t('entity.playlist', { count: 1 })}
            subtitle={subtitleText}
            title={t('page.favorites.title', 'Favorites')}
        >
            {songs.length > 0 ? (
                <div className={styles.songList}>
                    {songs.map((song, idx) => (
                        <EchoSongRow
                            isFavorite
                            isPaused={isPlaybackPaused}
                            isPlaying={currentSong?.id === song.id}
                            key={`${song.id}_${idx}`}
                            onContextMenu={(e) => {
                                e.preventDefault();
                                ContextMenuController.call({
                                    cmd: { items: [song], type: LibraryItem.SONG },
                                    event: e,
                                });
                            }}
                            onOpenAlbum={handleOpenAlbum}
                            onOpenArtist={handleOpenArtist}
                            onPlay={() => handlePlaySongs(Play.NOW, song)}
                            onToggleFavorite={() => toggleEchoFavoriteSong(song)}
                            song={song}
                        />
                    ))}
                </div>
            ) : (
                <EchoEmptyState
                    description="Tap the heart button on any song while listening or browsing to build your liked collection."
                    icon="favorite"
                    title="No liked songs yet"
                />
            )}
        </EchoCollectionHero>
    );
};
