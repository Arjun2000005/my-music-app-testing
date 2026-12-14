import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate, useSearchParams } from 'react-router';

import {
    getEchoFavoriteAlbumsList,
    getEchoFavoriteArtistsList,
    getEchoFavoriteSongsList,
    prefetchEchoAlbumPage,
    prefetchEchoArtistPage,
    toggleEchoFavoriteAlbum,
    toggleEchoFavoriteArtist,
    toggleEchoFavoriteSong,
} from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    EchoArtistCard,
    EchoEmptyState,
    EchoMediaCard,
    EchoSongRow,
    formatEchoTotalDuration,
} from '/@/renderer/features/shared/components/echo-library-items';
import styles from '/@/renderer/features/shared/components/echo-library-items.module.css';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerSong, usePlayerStatus } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import {
    Album,
    AlbumArtist,
    ExplicitStatus,
    LibraryItem,
    Song,
} from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';

type FavoriteTab = 'album' | 'albumArtist' | 'song';
type SortMode = 'artist' | 'duration' | 'name' | 'recent' | 'year';

function normalizeFavoriteTab(raw: null | string): FavoriteTab {
    if (raw === LibraryItem.ALBUM || raw === 'album') return 'album';
    if (raw === LibraryItem.ALBUM_ARTIST || raw === 'albumArtist' || raw === 'artist') {
        return 'albumArtist';
    }
    return 'song';
}

export const EchoFavoritesView = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const player = usePlayer();
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const isPlaybackPaused = playerStatus !== PlayerStatus.PLAYING;

    const activeTab = normalizeFavoriteTab(searchParams.get('type'));
    const [searchQuery, setSearchQuery] = useState('');
    const [sortMode, setSortMode] = useState<SortMode>('recent');
    const [sortDesc, setSortDesc] = useState(false);

    const [songs, setSongs] = useState<Song[]>(() => getEchoFavoriteSongsList());
    const [albums, setAlbums] = useState<Album[]>(() => getEchoFavoriteAlbumsList());
    const [artists, setArtists] = useState<AlbumArtist[]>(() => getEchoFavoriteArtistsList());

    const reloadFavorites = useCallback(() => {
        setSongs(getEchoFavoriteSongsList());
        setAlbums(getEchoFavoriteAlbumsList());
        setArtists(getEchoFavoriteArtistsList());
    }, []);

    useEffect(() => {
        window.addEventListener('echo:favorites-updated', reloadFavorites);
        return () => window.removeEventListener('echo:favorites-updated', reloadFavorites);
    }, [reloadFavorites]);

    const handleTabChange = useCallback(
        (tab: FavoriteTab) => {
            const next = new URLSearchParams(searchParams);
            if (tab === 'song') {
                next.delete('type');
            } else {
                next.set('type', tab);
            }
            setSearchParams(next, { replace: true });
            setSortMode('recent');
            setSortDesc(false);
        },
        [searchParams, setSearchParams],
    );

    const normalizedQuery = searchQuery.trim().toLowerCase();

    const filteredSongs = useMemo(() => {
        const list = normalizedQuery
            ? songs.filter((s) => {
                  const nameMatch = s.name?.toLowerCase().includes(normalizedQuery);
                  const artistMatch = s.artistName?.toLowerCase().includes(normalizedQuery);
                  const albumMatch = s.album?.toLowerCase().includes(normalizedQuery);
                  return Boolean(nameMatch || artistMatch || albumMatch);
              })
            : [...songs];

        if (sortMode === 'recent') {
            return sortDesc ? list.reverse() : list;
        }

        const dir = sortDesc ? -1 : 1;
        return list.sort((a, b) => {
            switch (sortMode) {
                case 'artist':
                    return (a.artistName || '').localeCompare(b.artistName || '') * dir;
                case 'duration':
                    return ((a.duration || 0) - (b.duration || 0)) * dir;
                case 'name':
                default:
                    return (a.name || '').localeCompare(b.name || '') * dir;
            }
        });
    }, [normalizedQuery, songs, sortDesc, sortMode]);

    const filteredAlbums = useMemo(() => {
        const list = normalizedQuery
            ? albums.filter(
                  (a) =>
                      a.name?.toLowerCase().includes(normalizedQuery) ||
                      a.albumArtistName?.toLowerCase().includes(normalizedQuery),
              )
            : [...albums];

        if (sortMode === 'recent') {
            return sortDesc ? list.reverse() : list;
        }

        const dir = sortDesc ? -1 : 1;
        return list.sort((a, b) => {
            switch (sortMode) {
                case 'artist':
                    return (a.albumArtistName || '').localeCompare(b.albumArtistName || '') * dir;
                case 'name':
                    return (a.name || '').localeCompare(b.name || '') * dir;
                case 'year':
                    return ((a.releaseYear || 0) - (b.releaseYear || 0)) * dir;
                default:
                    return (a.name || '').localeCompare(b.name || '') * dir;
            }
        });
    }, [albums, normalizedQuery, sortDesc, sortMode]);

    const filteredArtists = useMemo(() => {
        const list = normalizedQuery
            ? artists.filter((a) => a.name?.toLowerCase().includes(normalizedQuery))
            : [...artists];

        if (sortMode === 'recent') {
            return sortDesc ? list.reverse() : list;
        }

        const dir = sortDesc ? -1 : 1;
        return list.sort((a, b) => (a.name || '').localeCompare(b.name || '') * dir);
    }, [artists, normalizedQuery, sortDesc, sortMode]);

    const handlePlaySongs = useCallback(
        (playMode: Play, startSong?: Song) => {
            if (!filteredSongs.length) return;
            const targetSong = startSong || filteredSongs[0];
            if (startSong && currentSong?.id === startSong.id) {
                player.mediaTogglePlayPause();
                return;
            }
            player.addToQueueByData(filteredSongs, playMode, targetSong.id, undefined, undefined, {
                contextId: 'favorites',
                contextName: t('page.favorites.title', 'Liked Music'),
                type: 'collection',
            });
        },
        [currentSong?.id, filteredSongs, player, t],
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
        () => filteredSongs.reduce((sum, s) => sum + (s.duration || 0), 0),
        [filteredSongs],
    );

    const subtitleText = useMemo(() => {
        if (activeTab === 'song') {
            const countText = `${filteredSongs.length} ${
                filteredSongs.length === 1 ? 'song' : 'songs'
            }`;
            const durText = formatEchoTotalDuration(totalSongDurationMs);
            return durText ? `${countText} · ${durText}` : countText;
        }
        if (activeTab === 'album') {
            return `${filteredAlbums.length} ${filteredAlbums.length === 1 ? 'album' : 'albums'}`;
        }
        return `${filteredArtists.length} ${filteredArtists.length === 1 ? 'artist' : 'artists'}`;
    }, [
        activeTab,
        filteredAlbums.length,
        filteredArtists.length,
        filteredSongs.length,
        totalSongDurationMs,
    ]);

    return (
        <div className={styles.pageContainer}>
            <header className={styles.pageHeader}>
                <div className={styles.pageHeading}>
                    <h1 className={styles.pageTitle}>{t('page.favorites.title', 'Favorites')}</h1>
                    <div className={styles.pageSubtitle}>{subtitleText}</div>
                </div>

                {activeTab === 'song' && (
                    <div className={styles.headerActions}>
                        <button
                            className={styles.primaryPillBtn}
                            disabled={filteredSongs.length === 0}
                            onClick={() => handlePlaySongs(Play.NOW)}
                            type="button"
                        >
                            <Icon icon="mediaPlay" size={14} />
                            <span>{t('player.play', 'Play')}</span>
                        </button>
                        <button
                            className={styles.secondaryPillBtn}
                            disabled={filteredSongs.length === 0}
                            onClick={() => handlePlaySongs(Play.SHUFFLE)}
                            type="button"
                        >
                            <Icon icon="mediaShuffle" size={14} />
                            <span>{t('player.shuffle', 'Shuffle')}</span>
                        </button>
                    </div>
                )}
            </header>

            <div className={styles.controlsRow}>
                <div aria-label="Favorite categories" className={styles.filterBar} role="tablist">
                    <button
                        aria-selected={activeTab === 'song'}
                        className={`${styles.filterTab} ${
                            activeTab === 'song' ? styles.filterTabActive : ''
                        }`}
                        onClick={() => handleTabChange('song')}
                        role="tab"
                        type="button"
                    >
                        <span>{t('entity.trackWithCount_other', 'Songs')}</span>
                        <span className={styles.filterCount}>{songs.length}</span>
                    </button>
                    <button
                        aria-selected={activeTab === 'album'}
                        className={`${styles.filterTab} ${
                            activeTab === 'album' ? styles.filterTabActive : ''
                        }`}
                        onClick={() => handleTabChange('album')}
                        role="tab"
                        type="button"
                    >
                        <span>{t('entity.albumWithCount_other', 'Albums')}</span>
                        <span className={styles.filterCount}>{albums.length}</span>
                    </button>
                    <button
                        aria-selected={activeTab === 'albumArtist'}
                        className={`${styles.filterTab} ${
                            activeTab === 'albumArtist' ? styles.filterTabActive : ''
                        }`}
                        onClick={() => handleTabChange('albumArtist')}
                        role="tab"
                        type="button"
                    >
                        <span>{t('entity.artistWithCount_other', 'Artists')}</span>
                        <span className={styles.filterCount}>{artists.length}</span>
                    </button>
                </div>

                <div className={styles.toolbarTools}>
                    <div className={styles.searchBox}>
                        <Icon icon="search" size={14} />
                        <input
                            aria-label={t('common.search', 'Search')}
                            className={styles.searchInput}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder={t('common.search', 'Filter favorites')}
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
                        aria-label="Sort order"
                        className={styles.sortSelect}
                        onChange={(e) => setSortMode(e.target.value as SortMode)}
                        value={sortMode}
                    >
                        <option value="recent">Recently liked</option>
                        <option value="name">Title</option>
                        {activeTab !== 'albumArtist' && <option value="artist">Artist</option>}
                        {activeTab === 'song' && <option value="duration">Duration</option>}
                        {activeTab === 'album' && <option value="year">Release year</option>}
                    </select>

                    <button
                        aria-label={sortDesc ? 'Sort ascending' : 'Sort descending'}
                        className={styles.secondaryPillBtn}
                        onClick={() => setSortDesc((prev) => !prev)}
                        title={sortDesc ? 'Reverse order' : 'Default order'}
                        type="button"
                    >
                        <Icon icon={sortDesc ? 'sortDesc' : 'sortAsc'} size={14} />
                    </button>
                </div>
            </div>

            {activeTab === 'song' && (
                <>
                    {filteredSongs.length > 0 ? (
                        <div className={styles.songList}>
                            {filteredSongs.map((song, idx) => (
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
                            description={
                                normalizedQuery
                                    ? 'No liked songs match your current filter.'
                                    : 'Tap the heart button on any song while listening or browsing to build your liked collection.'
                            }
                            icon="favorite"
                            title={normalizedQuery ? 'No matching songs' : 'No liked songs yet'}
                        />
                    )}
                </>
            )}

            {activeTab === 'album' && (
                <>
                    {filteredAlbums.length > 0 ? (
                        <div className={styles.mediaGrid}>
                            {filteredAlbums.map((album) => {
                                const artistLabel =
                                    album.albumArtistName ||
                                    album.albumArtists?.map((a) => a.name).join(', ') ||
                                    'Album';
                                const subtitle = album.releaseYear
                                    ? `${artistLabel} · ${album.releaseYear}`
                                    : artistLabel;
                                return (
                                    <EchoMediaCard
                                        actionsOverlay={
                                            <button
                                                aria-label={`Unlike ${album.name}`}
                                                className={styles.cardChipBtn}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    toggleEchoFavoriteAlbum(album);
                                                }}
                                                title="Remove from favorites"
                                                type="button"
                                            >
                                                <Icon fill="primary" icon="favorite" size={14} />
                                            </button>
                                        }
                                        fallbackIcon="emptyAlbumImage"
                                        imageUrl={album.imageUrl}
                                        isExplicit={
                                            album.explicitStatus === ExplicitStatus.EXPLICIT
                                        }
                                        key={album.id}
                                        onClick={() =>
                                            handleOpenAlbum(album.id, album.name, album.imageUrl)
                                        }
                                        onContextMenu={(e) => {
                                            e.preventDefault();
                                            ContextMenuController.call({
                                                cmd: { items: [album], type: LibraryItem.ALBUM },
                                                event: e,
                                            });
                                        }}
                                        onHover={() => {
                                            if (!album.id.startsWith('local_')) {
                                                prefetchEchoAlbumPage(album.id, album.imageUrl);
                                            }
                                        }}
                                        onPlay={() =>
                                            album.id.startsWith('local_')
                                                ? handleOpenAlbum(
                                                      album.id,
                                                      album.name,
                                                      album.imageUrl,
                                                  )
                                                : player.addToQueueByFetch(
                                                      SERVER_ID_ECHO,
                                                      [album.id],
                                                      LibraryItem.ALBUM,
                                                      Play.NOW,
                                                  )
                                        }
                                        subtitle={subtitle}
                                        title={album.name}
                                    />
                                );
                            })}
                        </div>
                    ) : (
                        <EchoEmptyState
                            description={
                                normalizedQuery
                                    ? 'No liked albums match your current filter.'
                                    : 'Open any album and tap Like to keep your favorite releases right here.'
                            }
                            icon="emptyAlbumImage"
                            title={normalizedQuery ? 'No matching albums' : 'No liked albums yet'}
                        />
                    )}
                </>
            )}

            {activeTab === 'albumArtist' && (
                <>
                    {filteredArtists.length > 0 ? (
                        <div className={styles.mediaGrid}>
                            {filteredArtists.map((artist) => (
                                <EchoArtistCard
                                    actionsOverlay={
                                        <button
                                            aria-label={`Unlike ${artist.name}`}
                                            className={styles.cardChipBtn}
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                toggleEchoFavoriteArtist(artist);
                                            }}
                                            title="Remove from favorites"
                                            type="button"
                                        >
                                            <Icon fill="primary" icon="favorite" size={14} />
                                        </button>
                                    }
                                    artist={artist}
                                    key={artist.id}
                                    onClick={() => handleOpenArtist(artist.id, artist.name)}
                                    onContextMenu={(e) => {
                                        e.preventDefault();
                                        ContextMenuController.call({
                                            cmd: {
                                                items: [artist],
                                                type: LibraryItem.ALBUM_ARTIST,
                                            },
                                            event: e,
                                        });
                                    }}
                                    onHover={() => {
                                        if (!artist.id.startsWith('local_')) {
                                            prefetchEchoArtistPage(artist.id, artist.name);
                                        }
                                    }}
                                    subtitle={t('entity.artist_one', 'Artist')}
                                />
                            ))}
                        </div>
                    ) : (
                        <EchoEmptyState
                            description={
                                normalizedQuery
                                    ? 'No liked artists match your current filter.'
                                    : 'Visit an artist page and tap Like to follow them in your favorites.'
                            }
                            icon="emptyArtistImage"
                            title={normalizedQuery ? 'No matching artists' : 'No liked artists yet'}
                        />
                    )}
                </>
            )}
        </div>
    );
};
