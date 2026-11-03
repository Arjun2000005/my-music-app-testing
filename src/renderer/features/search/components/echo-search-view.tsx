import axios from 'axios';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';

import styles from './echo-search-view.module.css';

import {
    EchoAlbumItem,
    EchoArtistItem,
    EchoPlaylistItem,
    EchoSongItem,
    isSongFavorite,
    mapEchoSongToFeishinSong,
    upgradeThumbnailUrl,
} from '/@/renderer/api/echo/echo-data-adapter';
import { usePlayerActions, usePlayerData } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Play } from '/@/shared/types/types';

const ECHO_API_BASE =
    typeof window !== 'undefined' && window.location?.hostname
        ? `http://${window.location.hostname}:5000/api`
        : 'http://127.0.0.1:5000/api';

export type FilterKey =
    | 'all'
    | 'songs'
    | 'videos'
    | 'albums'
    | 'artists'
    | 'community_playlists'
    | 'featured_playlists';

interface SearchFilterOption {
    id: FilterKey;
    label: string;
}

const FILTER_OPTIONS: SearchFilterOption[] = [
    { id: 'all', label: 'All' },
    { id: 'songs', label: 'Songs' },
    { id: 'videos', label: 'Videos' },
    { id: 'albums', label: 'Albums' },
    { id: 'artists', label: 'Artist' },
    { id: 'community_playlists', label: 'Community Playlist' },
    { id: 'featured_playlists', label: 'Featured Playlist' },
];

interface SearchSummaryResponse {
    summaries: {
        items: any[];
        title: string;
    }[];
    topResult: any | null;
}

export const EchoSearchView = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    const { addToQueueByType } = usePlayerActions();
    const { currentSong } = usePlayerData();

    const query = searchParams.get('query') || '';
    const activeFilter = (searchParams.get('filter') as FilterKey) || 'all';

    const [loading, setLoading] = useState(false);
    const [summaryData, setSummaryData] = useState<SearchSummaryResponse | null>(null);
    const [filteredItems, setFilteredItems] = useState<any[]>([]);
    const [favoritesState, setFavoritesState] = useState<Record<string, boolean>>({});

    const handleSelectFilter = (filterKey: FilterKey) => {
        const newParams = new URLSearchParams(searchParams);
        if (filterKey === 'all') {
            newParams.delete('filter');
        } else {
            newParams.set('filter', filterKey);
        }
        setSearchParams(newParams);
    };

    const toggleFavorite = (e: React.MouseEvent, song: EchoSongItem) => {
        e.stopPropagation();
        try {
            const raw = localStorage.getItem('echo_user_favorites');
            let favs: any[] = raw ? JSON.parse(raw) : [];
            const isFav = favs.some((f) => f.id === song.id);
            if (isFav) {
                favs = favs.filter((f) => f.id !== song.id);
            } else {
                favs.push({
                    album: song.album?.name || null,
                    artists: song.artists?.map((a) => a.name).join(', ') || 'Unknown Artist',
                    duration: song.duration || null,
                    id: song.id,
                    thumbnail: song.thumbnail,
                    title: song.title,
                });
            }
            localStorage.setItem('echo_user_favorites', JSON.stringify(favs));
            setFavoritesState((prev) => ({ ...prev, [song.id]: !isFav }));
        } catch (err) {
            console.error('Failed to toggle favorite', err);
        }
    };

    const playSongItem = useCallback(
        (song: EchoSongItem, allSongs?: EchoSongItem[]) => {
            const songList = allSongs && allSongs.length > 0 ? allSongs : [song];
            const feishinSongs = songList.map((s, idx) => mapEchoSongToFeishinSong(s, idx));
            addToQueueByType(feishinSongs, Play.NOW, song.id);
        },
        [addToQueueByType],
    );

    // Fetch search results when query or activeFilter changes
    useEffect(() => {
        if (!query.trim()) {
            setSummaryData(null);
            setFilteredItems([]);
            setLoading(false);
            return;
        }

        let isCancelled = false;
        setLoading(true);

        const fetchData = async () => {
            try {
                if (activeFilter === 'all') {
                    const res = await axios.get(`${ECHO_API_BASE}/search/summary`, {
                        params: { q: query.trim() },
                    });
                    if (!isCancelled) {
                        setSummaryData(res.data);
                        setFilteredItems([]);
                    }
                } else {
                    const res = await axios.get(`${ECHO_API_BASE}/search`, {
                        params: {
                            filter: activeFilter,
                            q: query.trim(),
                        },
                    });
                    if (!isCancelled) {
                        setFilteredItems(res.data?.items || []);
                        setSummaryData(null);
                    }
                }
            } catch (err) {
                console.error('Search request failed', err);
                if (!isCancelled) {
                    setSummaryData(null);
                    setFilteredItems([]);
                }
            } finally {
                if (!isCancelled) {
                    setLoading(false);
                }
            }
        };

        fetchData();

        return () => {
            isCancelled = true;
        };
    }, [query, activeFilter]);

    if (!query.trim()) {
        return (
            <div className={styles.container}>
                <div className={styles.emptyState}>
                    <Icon color="muted" icon="search" size="4xl" />
                    <span className={styles.emptyStateTitle}>
                        {t('page.search.startSearching', 'Search YouTube Music')}
                    </span>
                    <span>
                        {t(
                            'page.search.prompt',
                            'Type in the top search bar to find songs, videos, albums, artists, and playlists.',
                        )}
                    </span>
                </div>
            </div>
        );
    }

    return (
        <div className={styles.container}>
            {/* Filter Chips Bar */}
            <div
                className={styles.chipsContainer}
                onWheel={(e) => {
                    if (e.deltaY !== 0) {
                        e.currentTarget.scrollLeft += e.deltaY;
                    }
                }}
            >
                {FILTER_OPTIONS.map((opt) => {
                    const isActive = activeFilter === opt.id;
                    return (
                        <div
                            className={`${styles.chip} ${isActive ? styles.chipActive : ''}`}
                            key={opt.id}
                            onClick={() => handleSelectFilter(opt.id)}
                            role="button"
                            tabIndex={0}
                        >
                            {opt.label}
                        </div>
                    );
                })}
            </div>

            {loading && (
                <div className={styles.emptyState}>
                    <Spinner container />
                </div>
            )}

            {!loading && activeFilter === 'all' && summaryData && (
                <AllResultsView
                    currentSongId={currentSong?.id}
                    favoritesState={favoritesState}
                    navigate={navigate}
                    onPlaySong={playSongItem}
                    onToggleFavorite={toggleFavorite}
                    summaryData={summaryData}
                />
            )}

            {!loading && activeFilter !== 'all' && (
                <FilteredResultsView
                    activeFilter={activeFilter}
                    currentSongId={currentSong?.id}
                    favoritesState={favoritesState}
                    items={filteredItems}
                    navigate={navigate}
                    onPlaySong={playSongItem}
                    onToggleFavorite={toggleFavorite}
                />
            )}

            {!loading &&
                activeFilter === 'all' &&
                (!summaryData || (!summaryData.topResult && !summaryData.summaries?.length)) && (
                    <div className={styles.emptyState}>
                        <Icon color="muted" icon="search" size="3xl" />
                        <span className={styles.emptyStateTitle}>
                            {t('page.search.noResults', 'No results found')}
                        </span>
                        <span>{t('page.search.tryDifferent', 'Try searching for something else')}</span>
                    </div>
                )}

            {!loading && activeFilter !== 'all' && filteredItems.length === 0 && (
                <div className={styles.emptyState}>
                    <Icon color="muted" icon="search" size="3xl" />
                    <span className={styles.emptyStateTitle}>
                        {t('page.search.noResults', 'No results found')}
                    </span>
                    <span>{t('page.search.tryDifferent', 'Try searching for something else')}</span>
                </div>
            )}
        </div>
    );
};

interface AllResultsViewProps {
    currentSongId?: string;
    favoritesState: Record<string, boolean>;
    navigate: (path: string) => void;
    onPlaySong: (song: EchoSongItem, allSongs?: EchoSongItem[]) => void;
    onToggleFavorite: (e: React.MouseEvent, song: EchoSongItem) => void;
    summaryData: SearchSummaryResponse;
}

const AllResultsView = ({
    currentSongId,
    favoritesState,
    navigate,
    onPlaySong,
    onToggleFavorite,
    summaryData,
}: AllResultsViewProps) => {
    const { summaries, topResult } = summaryData;

    // Ordered strictly as requested:
    // 1. Top result
    // 2. Songs
    // 3. Videos
    // 4. Artists
    // 5. Playlists
    // (and Albums)
    const topShelf = summaries.find((s) => s.title.toLowerCase().includes('top'));
    const songsShelf = summaries.find((s) => s.title.toLowerCase() === 'songs');
    const videosShelf = summaries.find((s) => s.title.toLowerCase() === 'videos');
    const artistsShelf = summaries.find((s) => s.title.toLowerCase() === 'artists');
    const playlistsShelf = summaries.find((s) => s.title.toLowerCase() === 'playlists');
    const albumsShelf = summaries.find((s) => s.title.toLowerCase() === 'albums');

    const companionSongs = (topShelf?.items || []).filter(
        (item) => item.id !== topResult?.id && item.type === 'song',
    );

    const handleItemClick = (item: any) => {
        if (item.type === 'song') {
            onPlaySong(item);
        } else if (item.type === 'artist') {
            navigate(`/library/artists/${item.id}`);
        } else if (item.type === 'album') {
            navigate(`/library/albums/${item.id || item.browseId}`);
        } else if (item.type === 'playlist') {
            navigate(`/playlists/${item.id}/songs`);
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 32, width: '100%' }}>
            {/* 1. TOP RESULT */}
            {topResult && (
                <div className={styles.section}>
                    <div className={styles.sectionHeader}>
                        <h2 className={styles.sectionTitle}>Top result</h2>
                    </div>
                    <div className={styles.topResultLayout}>
                        <div
                            className={styles.topResultCard}
                            onClick={() => handleItemClick(topResult)}
                            role="button"
                        >
                            <img
                                alt={topResult.title}
                                className={`${styles.topResultArtwork} ${
                                    topResult.type === 'artist' ? styles.topResultArtworkRound : ''
                                }`}
                                src={
                                    upgradeThumbnailUrl(topResult.thumbnail) ||
                                    (topResult.id ? `https://i.ytimg.com/vi/${topResult.id}/hqdefault.jpg` : '')
                                }
                            />
                            <div className={styles.topResultInfo}>
                                <h3 className={styles.topResultTitle}>{topResult.title}</h3>
                                <div className={styles.topResultMeta}>
                                    <span className={styles.badge}>{topResult.type || 'Song'}</span>
                                    {topResult.artists?.length > 0 && (
                                        <span>
                                            {topResult.artists.map((a: any) => a.name).join(', ')}
                                        </span>
                                    )}
                                </div>
                            </div>
                            {topResult.type === 'song' && (
                                <button
                                    className={styles.playFloatingButton}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onPlaySong(topResult);
                                    }}
                                    title="Play"
                                    type="button"
                                >
                                    <Icon icon="mediaPlay" size="lg" />
                                </button>
                            )}
                        </div>

                        {companionSongs.length > 0 && (
                            <div className={styles.companionList}>
                                {companionSongs.slice(0, 4).map((s) => (
                                    <SongRow
                                        isCurrent={currentSongId === s.id}
                                        isFav={favoritesState[s.id] ?? isSongFavorite(s.id)}
                                        key={s.id}
                                        onPlay={() => onPlaySong(s, companionSongs)}
                                        onToggleFav={(e) => onToggleFavorite(e, s)}
                                        song={s}
                                    />
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* 2. SONGS */}
            {songsShelf && songsShelf.items.length > 0 && (
                <div className={styles.section}>
                    <div className={styles.sectionHeader}>
                        <h2 className={styles.sectionTitle}>Songs</h2>
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {songsShelf.items.slice(0, 6).map((song) => (
                            <SongRow
                                isCurrent={currentSongId === song.id}
                                isFav={favoritesState[song.id] ?? isSongFavorite(song.id)}
                                key={song.id}
                                onPlay={() => onPlaySong(song, songsShelf.items)}
                                onToggleFav={(e) => onToggleFavorite(e, song)}
                                song={song}
                            />
                        ))}
                    </div>
                </div>
            )}

            {/* 3. VIDEOS */}
            {videosShelf && videosShelf.items.length > 0 && (
                <div className={styles.section}>
                    <div className={styles.sectionHeader}>
                        <h2 className={styles.sectionTitle}>Videos</h2>
                    </div>
                    <div className={styles.videoGrid}>
                        {videosShelf.items.slice(0, 4).map((video) => (
                            <div
                                className={styles.videoCard}
                                key={video.id}
                                onClick={() => onPlaySong(video)}
                                role="button"
                            >
                                <div className={styles.videoThumbnailWrapper}>
                                    <img
                                        alt={video.title}
                                        className={styles.videoThumbnail}
                                        src={
                                            upgradeThumbnailUrl(video.thumbnail) ||
                                            `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`
                                        }
                                    />
                                    {video.durationText && (
                                        <span className={styles.videoDurationBadge}>
                                            {video.durationText}
                                        </span>
                                    )}
                                    <div className={styles.videoPlayOverlay}>
                                        <Icon icon="mediaPlay" size="xl" />
                                    </div>
                                </div>
                                <h4 className={styles.itemCardTitle}>{video.title}</h4>
                                <span className={styles.itemCardSubtitle}>
                                    {video.artists?.map((a: any) => a.name).join(', ') || 'Video'}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* 4. ARTISTS */}
            {artistsShelf && artistsShelf.items.length > 0 && (
                <div className={styles.section}>
                    <div className={styles.sectionHeader}>
                        <h2 className={styles.sectionTitle}>Artists</h2>
                    </div>
                    <div className={styles.cardGrid}>
                        {artistsShelf.items.slice(0, 6).map((artist: EchoArtistItem) => (
                            <div
                                className={styles.itemCard}
                                key={artist.id}
                                onClick={() => navigate(`/library/artists/${artist.id}`)}
                                role="button"
                            >
                                <div
                                    className={`${styles.itemCardArtworkWrapper} ${styles.itemCardArtworkRound}`}
                                >
                                    <img
                                        alt={artist.title}
                                        className={styles.itemCardArtwork}
                                        src={
                                            upgradeThumbnailUrl(artist.thumbnail) ||
                                            'https://music.youtube.com/img/on_platform_logo.svg'
                                        }
                                    />
                                </div>
                                <h4 className={styles.itemCardTitle} style={{ textAlign: 'center' }}>
                                    {artist.title}
                                </h4>
                                <span
                                    className={styles.itemCardSubtitle}
                                    style={{ textAlign: 'center' }}
                                >
                                    Artist
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* 5. PLAYLISTS */}
            {playlistsShelf && playlistsShelf.items.length > 0 && (
                <div className={styles.section}>
                    <div className={styles.sectionHeader}>
                        <h2 className={styles.sectionTitle}>Playlists</h2>
                    </div>
                    <div className={styles.cardGrid}>
                        {playlistsShelf.items.slice(0, 6).map((pl: EchoPlaylistItem) => (
                            <div
                                className={styles.itemCard}
                                key={pl.id}
                                onClick={() => navigate(`/playlists/${pl.id}/songs`)}
                                role="button"
                            >
                                <div className={styles.itemCardArtworkWrapper}>
                                    <img
                                        alt={pl.title}
                                        className={styles.itemCardArtwork}
                                        src={upgradeThumbnailUrl(pl.thumbnail) || ''}
                                    />
                                </div>
                                <h4 className={styles.itemCardTitle}>{pl.title}</h4>
                                <span className={styles.itemCardSubtitle}>
                                    {pl.author?.name || 'Playlist'}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}

            {/* 6. ALBUMS */}
            {albumsShelf && albumsShelf.items.length > 0 && (
                <div className={styles.section}>
                    <div className={styles.sectionHeader}>
                        <h2 className={styles.sectionTitle}>Albums</h2>
                    </div>
                    <div className={styles.cardGrid}>
                        {albumsShelf.items.slice(0, 6).map((al: EchoAlbumItem) => (
                            <div
                                className={styles.itemCard}
                                key={al.id}
                                onClick={() => navigate(`/library/albums/${al.id || al.browseId}`)}
                                role="button"
                            >
                                <div className={styles.itemCardArtworkWrapper}>
                                    <img
                                        alt={al.title}
                                        className={styles.itemCardArtwork}
                                        src={upgradeThumbnailUrl(al.thumbnail) || ''}
                                    />
                                </div>
                                <h4 className={styles.itemCardTitle}>{al.title}</h4>
                                <span className={styles.itemCardSubtitle}>
                                    {al.artists?.map((a) => a.name).join(', ') || 'Album'}
                                </span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
};

interface FilteredResultsViewProps {
    activeFilter: FilterKey;
    currentSongId?: string;
    favoritesState: Record<string, boolean>;
    items: any[];
    navigate: (path: string) => void;
    onPlaySong: (song: EchoSongItem, allSongs?: EchoSongItem[]) => void;
    onToggleFavorite: (e: React.MouseEvent, song: EchoSongItem) => void;
}

const FilteredResultsView = ({
    activeFilter,
    currentSongId,
    favoritesState,
    items,
    navigate,
    onPlaySong,
    onToggleFavorite,
}: FilteredResultsViewProps) => {
    if (activeFilter === 'songs') {
        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
                {items.map((song) => (
                    <SongRow
                        isCurrent={currentSongId === song.id}
                        isFav={favoritesState[song.id] ?? isSongFavorite(song.id)}
                        key={song.id}
                        onPlay={() => onPlaySong(song, items)}
                        onToggleFav={(e) => onToggleFavorite(e, song)}
                        song={song}
                    />
                ))}
            </div>
        );
    }

    if (activeFilter === 'videos') {
        return (
            <div className={styles.videoGrid}>
                {items.map((video) => (
                    <div
                        className={styles.videoCard}
                        key={video.id}
                        onClick={() => onPlaySong(video, items)}
                        role="button"
                    >
                        <div className={styles.videoThumbnailWrapper}>
                            <img
                                alt={video.title}
                                className={styles.videoThumbnail}
                                src={
                                    upgradeThumbnailUrl(video.thumbnail) ||
                                    `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`
                                }
                            />
                            {video.durationText && (
                                <span className={styles.videoDurationBadge}>
                                    {video.durationText}
                                </span>
                            )}
                            <div className={styles.videoPlayOverlay}>
                                <Icon icon="mediaPlay" size="xl" />
                            </div>
                        </div>
                        <h4 className={styles.itemCardTitle}>{video.title}</h4>
                        <span className={styles.itemCardSubtitle}>
                            {video.artists?.map((a: any) => a.name).join(', ') || 'Video'}
                        </span>
                    </div>
                ))}
            </div>
        );
    }

    if (activeFilter === 'artists') {
        return (
            <div className={styles.cardGrid}>
                {items.map((artist: EchoArtistItem) => (
                    <div
                        className={styles.itemCard}
                        key={artist.id}
                        onClick={() => navigate(`/library/artists/${artist.id}`)}
                        role="button"
                    >
                        <div
                            className={`${styles.itemCardArtworkWrapper} ${styles.itemCardArtworkRound}`}
                        >
                            <img
                                alt={artist.title}
                                className={styles.itemCardArtwork}
                                src={
                                    upgradeThumbnailUrl(artist.thumbnail) ||
                                    'https://music.youtube.com/img/on_platform_logo.svg'
                                }
                            />
                        </div>
                        <h4 className={styles.itemCardTitle} style={{ textAlign: 'center' }}>
                            {artist.title}
                        </h4>
                        <span className={styles.itemCardSubtitle} style={{ textAlign: 'center' }}>
                            Artist
                        </span>
                    </div>
                ))}
            </div>
        );
    }

    if (activeFilter === 'albums') {
        return (
            <div className={styles.cardGrid}>
                {items.map((album: EchoAlbumItem) => (
                    <div
                        className={styles.itemCard}
                        key={album.id}
                        onClick={() => navigate(`/library/albums/${album.id || album.browseId}`)}
                        role="button"
                    >
                        <div className={styles.itemCardArtworkWrapper}>
                            <img
                                alt={album.title}
                                className={styles.itemCardArtwork}
                                src={upgradeThumbnailUrl(album.thumbnail) || ''}
                            />
                        </div>
                        <h4 className={styles.itemCardTitle}>{album.title}</h4>
                        <span className={styles.itemCardSubtitle}>
                            {album.artists?.map((a) => a.name).join(', ') || 'Album'}
                        </span>
                    </div>
                ))}
            </div>
        );
    }

    // community_playlists or featured_playlists
    return (
        <div className={styles.cardGrid}>
            {items.map((pl: EchoPlaylistItem) => (
                <div
                    className={styles.itemCard}
                    key={pl.id}
                    onClick={() => navigate(`/playlists/${pl.id}/songs`)}
                    role="button"
                >
                    <div className={styles.itemCardArtworkWrapper}>
                        <img
                            alt={pl.title}
                            className={styles.itemCardArtwork}
                            src={upgradeThumbnailUrl(pl.thumbnail) || ''}
                        />
                    </div>
                    <h4 className={styles.itemCardTitle}>{pl.title}</h4>
                    <span className={styles.itemCardSubtitle}>
                        {pl.author?.name || 'Playlist'}
                    </span>
                </div>
            ))}
        </div>
    );
};

interface SongRowProps {
    isCurrent: boolean;
    isFav: boolean;
    onPlay: () => void;
    onToggleFav: (e: React.MouseEvent) => void;
    song: EchoSongItem;
}

const SongRow = ({ isCurrent, isFav, onPlay, onToggleFav, song }: SongRowProps) => {
    return (
        <div
            className={`${styles.songRow} ${isCurrent ? styles.songRowActive : ''}`}
            onClick={onPlay}
            role="button"
        >
            <div className={styles.songThumbContainer}>
                <img
                    alt={song.title}
                    className={styles.songThumb}
                    src={
                        upgradeThumbnailUrl(song.thumbnail) ||
                        `https://i.ytimg.com/vi/${song.id}/hqdefault.jpg`
                    }
                />
                <div className={styles.songPlayOverlay}>
                    <Icon icon="mediaPlay" size="md" />
                </div>
            </div>
            <div className={styles.songDetails}>
                <span className={styles.songTitle}>{song.title}</span>
                <span className={styles.songSubtitle}>
                    {song.explicit && <span className={styles.badge}>E</span>}
                    {song.artists?.map((a) => a.name).join(', ') || 'Unknown Artist'}
                    {song.album?.name && ` • ${song.album.name}`}
                </span>
            </div>
            {song.durationText && <span className={styles.songDuration}>{song.durationText}</span>}
            <button
                className={`${styles.favButton} ${isFav ? styles.favButtonActive : ''}`}
                onClick={onToggleFav}
                title={isFav ? 'Remove from favorites' : 'Add to favorites'}
                type="button"
            >
                <Icon fill={isFav ? 'primary' : undefined} icon="favorite" size="md" />
            </button>
        </div>
    );
};
