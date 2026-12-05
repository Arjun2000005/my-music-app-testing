import axios from 'axios';
import isElectron from 'is-electron';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate, useSearchParams } from 'react-router';

import styles from './echo-search-view.module.css';

import {
    prefetchEchoArtistPage,
    prefetchEchoVideoInfo,
    useEchoArtistCover,
} from '/@/renderer/api/echo/echo-controller';
import {
    EchoAlbumItem,
    EchoArtistItem,
    EchoPlaylistItem,
    EchoSongItem,
    isSongFavorite,
    mapEchoSongToFeishinSong,
    upgradeThumbnailUrl,
} from '/@/renderer/api/echo/echo-data-adapter';
import { usePlayerActions, usePlayerSong } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Image } from '/@/shared/components/image/image';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Play } from '/@/shared/types/types';

const ECHO_API_BASE =
    typeof window !== 'undefined' && !isElectron() && window.location?.origin
        ? `${window.location.origin}/api`
        : 'http://127.0.0.1:5000/api';

export type FilterKey =
    | 'albums'
    | 'all'
    | 'artists'
    | 'community_playlists'
    | 'featured_playlists'
    | 'songs'
    | 'videos';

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
    const currentSong = usePlayerSong();

    const query = searchParams.get('query') || '';
    const activeFilter = (searchParams.get('filter') as FilterKey) || 'all';

    const [loading, setLoading] = useState(false);
    const [loadingMore, setLoadingMore] = useState(false);
    const [continuation, setContinuation] = useState<null | string>(null);
    const [summaryData, setSummaryData] = useState<null | SearchSummaryResponse>(null);
    const [filteredItems, setFilteredItems] = useState<any[]>([]);
    const [favoritesState, setFavoritesState] = useState<Record<string, boolean>>({});

    const sentinelRef = useRef<HTMLDivElement | null>(null);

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
                    ...mapEchoSongToFeishinSong(song),
                    userFavorite: true,
                });
            }
            localStorage.setItem('echo_user_favorites', JSON.stringify(favs));
            setFavoritesState((prev) => ({ ...prev, [song.id]: !isFav }));
        } catch (err) {
            console.error('Failed to toggle favorite', err);
        }
    };

    const playSongItem = useCallback(
        (song: EchoSongItem, allSongs?: EchoSongItem[], asVideo = false) => {
            const songList = allSongs && allSongs.length > 0 ? allSongs : [song];
            if (asVideo) {
                prefetchEchoVideoInfo(song.id);
            }
            const feishinSongs = songList.map((s, idx) => {
                const mapped = mapEchoSongToFeishinSong(s, idx);
                return asVideo
                    ? { ...mapped, _isVideo: true, _videoCategory: 'video' as const }
                    : mapped;
            });
            addToQueueByType(feishinSongs, Play.NOW, song.id);
        },
        [addToQueueByType],
    );

    // Initial search fetch when query or activeFilter changes
    useEffect(() => {
        if (!query.trim()) {
            setSummaryData(null);
            setFilteredItems([]);
            setContinuation(null);
            setLoading(false);
            setLoadingMore(false);
            return;
        }

        let isCancelled = false;
        setLoading(true);
        setContinuation(null);
        setLoadingMore(false);

        const fetchData = async () => {
            try {
                if (activeFilter === 'all') {
                    const res = await axios.get(`${ECHO_API_BASE}/search/summary`, {
                        params: { q: query.trim() },
                    });
                    if (!isCancelled) {
                        setSummaryData(res.data);
                        setFilteredItems([]);
                        setContinuation(null);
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
                        setContinuation(res.data?.continuation || null);
                        setSummaryData(null);
                    }
                }
            } catch (err) {
                console.error('Search request failed', err);
                if (!isCancelled) {
                    setSummaryData(null);
                    setFilteredItems([]);
                    setContinuation(null);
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

    useEffect(() => {
        const artistsToWarm: Array<{ id: string; title?: string }> = [];
        if (summaryData?.topResult?.type === 'artist' && summaryData.topResult.id) {
            artistsToWarm.push({
                id: summaryData.topResult.id,
                title: summaryData.topResult.title,
            });
        }
        if (summaryData?.summaries) {
            for (const shelf of summaryData.summaries) {
                for (const item of shelf.items || []) {
                    if (item?.type === 'artist' && item.id) {
                        artistsToWarm.push({ id: item.id, title: item.title });
                    }
                }
            }
        }
        if (activeFilter === 'artists' && filteredItems.length > 0) {
            for (const item of filteredItems) {
                if ((item?.type === 'artist' || item?.id?.startsWith?.('UC')) && item.id) {
                    artistsToWarm.push({ id: item.id, title: item.title });
                }
            }
        }

        const seen = new Set<string>();
        for (const artist of artistsToWarm) {
            if (seen.has(artist.id)) continue;
            seen.add(artist.id);
            prefetchEchoArtistPage(artist.id, artist.title);
            if (seen.size >= 1) break;
        }
    }, [activeFilter, filteredItems, summaryData]);

    // Infinite scroll loadMore handler for paginated results (e.g. next 10, next 20 songs)
    const loadMore = useCallback(async () => {
        if (!continuation || loadingMore || loading || activeFilter === 'all') return;
        setLoadingMore(true);
        try {
            const res = await axios.get(`${ECHO_API_BASE}/search`, {
                params: {
                    continuation,
                    filter: activeFilter,
                    q: query.trim(),
                },
            });
            const newItems: any[] = res.data?.items || [];
            if (newItems.length > 0) {
                setFilteredItems((prev) => {
                    const seenIds = new Set(prev.map((i) => i.id));
                    const uniqueNew = newItems.filter((i) => !seenIds.has(i.id));
                    return [...prev, ...uniqueNew];
                });
            }
            setContinuation(res.data?.continuation || null);
        } catch (err) {
            console.error('Failed to load more search results', err);
        } finally {
            setLoadingMore(false);
        }
    }, [continuation, loadingMore, loading, activeFilter, query]);

    // IntersectionObserver observing bottom sentinel to dynamically trigger loadMore
    useEffect(() => {
        if (!continuation || loadingMore || loading || activeFilter === 'all') return;
        const currentSentinel = sentinelRef.current;
        if (!currentSentinel) return;

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0]?.isIntersecting) {
                    loadMore();
                }
            },
            { rootMargin: '400px' },
        );

        observer.observe(currentSentinel);
        return () => {
            observer.disconnect();
        };
    }, [continuation, loadingMore, loading, activeFilter, loadMore]);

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
                    onSelectFilter={handleSelectFilter}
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

            {/* Bottom Sentinel and Loader for Infinite Scroll */}
            {!loading && activeFilter !== 'all' && continuation && (
                <div
                    ref={sentinelRef}
                    style={{
                        alignItems: 'center',
                        display: 'flex',
                        justifyContent: 'center',
                        minHeight: '48px',
                        padding: '24px 0',
                        width: '100%',
                    }}
                >
                    {loadingMore && <Spinner container />}
                </div>
            )}

            {!loading &&
                activeFilter === 'all' &&
                (!summaryData || (!summaryData.topResult && !summaryData.summaries?.length)) && (
                    <div className={styles.emptyState}>
                        <Icon color="muted" icon="search" size="3xl" />
                        <span className={styles.emptyStateTitle}>
                            {t('page.search.noResults', 'No results found')}
                        </span>
                        <span>
                            {t('page.search.tryDifferent', 'Try searching for something else')}
                        </span>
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
    onPlaySong: (song: EchoSongItem, allSongs?: EchoSongItem[], asVideo?: boolean) => void;
    onSelectFilter: (filterKey: FilterKey) => void;
    onToggleFavorite: (e: React.MouseEvent, song: EchoSongItem) => void;
    summaryData: SearchSummaryResponse;
}

const AllResultsView = ({
    currentSongId,
    favoritesState,
    navigate,
    onPlaySong,
    onSelectFilter,
    onToggleFavorite,
    summaryData,
}: AllResultsViewProps) => {
    const topResult = summaryData?.topResult;
    const topArtistCover = useEchoArtistCover(
        topResult?.type === 'artist' ? (topResult as EchoArtistItem) : null,
    );

    // Build top-level sections only when summaryData is populated
    const { summaries } = summaryData || { summaries: [] };

    // Check top result shelf for companion songs
    const topShelf = summaries.find((s) => s.title.toLowerCase().includes('top'));
    const companionSongs = (topShelf?.items || []).filter(
        (item) => item.id !== topResult?.id && item.type === 'song' && !item.isVideoSong,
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
            {/* 1. TOP RESULT (Matching YouTube Music & Echo Music SearchSummaryPage.kt) */}
            {topResult && (
                <div className={styles.section}>
                    <div className={styles.sectionHeader}>
                        <h2 className={styles.sectionTitle}>Top result</h2>
                    </div>
                    <div className={styles.topResultLayout}>
                        <div
                            className={styles.topResultCard}
                            onClick={() => handleItemClick(topResult)}
                            onMouseEnter={() => {
                                if (topResult.type === 'artist') {
                                    prefetchEchoArtistPage(topResult.id, topResult.title);
                                }
                            }}
                            role="button"
                        >
                            <Image
                                alt={topResult.title}
                                className={`${styles.topResultArtwork} ${
                                    topResult.type === 'artist' ? styles.topResultArtworkRound : ''
                                }`}
                                containerClassName={`${styles.topResultArtwork} ${
                                    topResult.type === 'artist' ? styles.topResultArtworkRound : ''
                                }`}
                                src={
                                    topResult.type === 'artist'
                                        ? topArtistCover
                                        : upgradeThumbnailUrl(topResult.thumbnail) ||
                                          (topResult.id
                                              ? `https://i.ytimg.com/vi/${topResult.id}/hqdefault.jpg`
                                              : '')
                                }
                                unloaderIcon={
                                    topResult.type === 'artist'
                                        ? 'emptyArtistImage'
                                        : 'emptySongImage'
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

            {/* 2. DYNAMIC SHELVES - Render all shelves returned by InnerTube for the search query */}
            {summaries.map((shelf) => {
                if (shelf.title.toLowerCase().includes('top')) return null;
                if (!shelf.items || shelf.items.length === 0) return null;

                const lowerTitle = shelf.title.toLowerCase();

                const isVideoShelf =
                    lowerTitle.includes('video') || shelf.items.every((it: any) => it.isVideoSong);

                const isArtistShelf =
                    lowerTitle.includes('artist') ||
                    shelf.items.every((it: any) => it.type === 'artist');

                const isAlbumShelf =
                    lowerTitle.includes('album') ||
                    lowerTitle.includes('single') ||
                    lowerTitle.includes('ep') ||
                    shelf.items.every((it: any) => it.type === 'album');

                const isPlaylistShelf =
                    lowerTitle.includes('playlist') ||
                    shelf.items.every((it: any) => it.type === 'playlist');

                const isSongShelf =
                    lowerTitle.includes('song') ||
                    lowerTitle.includes('track') ||
                    shelf.items.every((it: any) => it.type === 'song' && !it.isVideoSong);

                let matchingFilter: FilterKey | null = null;
                if (isSongShelf) matchingFilter = 'songs';
                else if (isVideoShelf) matchingFilter = 'videos';
                else if (isAlbumShelf) matchingFilter = 'albums';
                else if (isArtistShelf) matchingFilter = 'artists';
                else if (isPlaylistShelf) {
                    if (lowerTitle.includes('community')) matchingFilter = 'community_playlists';
                    else if (lowerTitle.includes('featured')) matchingFilter = 'featured_playlists';
                    else matchingFilter = 'community_playlists';
                }

                return (
                    <div className={styles.section} key={shelf.title}>
                        <div className={styles.sectionHeader}>
                            <h2 className={styles.sectionTitle}>{shelf.title}</h2>
                            {matchingFilter && (
                                <button
                                    className={styles.chip}
                                    onClick={() => onSelectFilter(matchingFilter!)}
                                    style={{
                                        cursor: 'pointer',
                                        fontSize: '0.8rem',
                                        padding: '4px 12px',
                                    }}
                                    type="button"
                                >
                                    More
                                </button>
                            )}
                        </div>

                        {/* Videos Shelf */}
                        {isVideoShelf && (
                            <div className={styles.videoGrid}>
                                {shelf.items.map((video) => (
                                    <div
                                        className={styles.videoCard}
                                        key={video.id}
                                        onClick={() => onPlaySong(video, shelf.items, true)}
                                        onMouseEnter={() =>
                                            video.id && prefetchEchoVideoInfo(video.id)
                                        }
                                        role="button"
                                    >
                                        <div className={styles.videoThumbnailWrapper}>
                                            <Image
                                                alt={video.title}
                                                className={styles.videoThumbnail}
                                                containerClassName={styles.videoThumbnail}
                                                src={
                                                    upgradeThumbnailUrl(video.thumbnail) ||
                                                    `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`
                                                }
                                                unloaderIcon="emptyImage"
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
                                            {video.artists?.map((a: any) => a.name).join(', ') ||
                                                'Video'}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}

                        {/* Songs Shelf - Only songs, no videos */}
                        {!isVideoShelf && isSongShelf && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                {shelf.items
                                    .filter((s) => !s.isVideoSong)
                                    .map((song) => (
                                        <SongRow
                                            isCurrent={currentSongId === song.id}
                                            isFav={
                                                favoritesState[song.id] ?? isSongFavorite(song.id)
                                            }
                                            key={song.id}
                                            onPlay={() =>
                                                onPlaySong(
                                                    song,
                                                    shelf.items.filter(
                                                        (it: any) => !it.isVideoSong,
                                                    ),
                                                )
                                            }
                                            onToggleFav={(e) => onToggleFavorite(e, song)}
                                            song={song}
                                        />
                                    ))}
                            </div>
                        )}

                        {/* Artists Shelf */}
                        {!isVideoShelf && !isSongShelf && isArtistShelf && (
                            <div className={styles.cardGrid}>
                                {shelf.items.map((artist: EchoArtistItem) => (
                                    <SearchArtistCard
                                        artist={artist}
                                        key={artist.id}
                                        onNavigate={(id) => navigate(`/library/artists/${id}`)}
                                    />
                                ))}
                            </div>
                        )}

                        {/* Albums Shelf */}
                        {!isVideoShelf && !isSongShelf && !isArtistShelf && isAlbumShelf && (
                            <div className={styles.cardGrid}>
                                {shelf.items.map((al: EchoAlbumItem) => (
                                    <div
                                        className={styles.itemCard}
                                        key={al.id}
                                        onClick={() =>
                                            navigate(`/library/albums/${al.id || al.browseId}`)
                                        }
                                        role="button"
                                    >
                                        <div className={styles.itemCardArtworkWrapper}>
                                            <Image
                                                alt={al.title}
                                                className={styles.itemCardArtwork}
                                                containerClassName={styles.itemCardArtwork}
                                                src={
                                                    upgradeThumbnailUrl(al.thumbnail) ||
                                                    al.thumbnail ||
                                                    ''
                                                }
                                                unloaderIcon="emptyAlbumImage"
                                            />
                                        </div>
                                        <h4 className={styles.itemCardTitle}>{al.title}</h4>
                                        <span className={styles.itemCardSubtitle}>
                                            {al.artists?.map((a) => a.name).join(', ') || 'Album'}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}

                        {/* Playlists Shelf */}
                        {!isVideoShelf && !isSongShelf && !isArtistShelf && !isAlbumShelf && (
                            <div className={styles.cardGrid}>
                                {shelf.items.map((pl: EchoPlaylistItem) => (
                                    <div
                                        className={styles.itemCard}
                                        key={pl.id}
                                        onClick={() => navigate(`/playlists/${pl.id}/songs`)}
                                        role="button"
                                    >
                                        <div className={styles.itemCardArtworkWrapper}>
                                            <Image
                                                alt={pl.title}
                                                className={styles.itemCardArtwork}
                                                containerClassName={styles.itemCardArtwork}
                                                src={
                                                    upgradeThumbnailUrl(pl.thumbnail) ||
                                                    pl.thumbnail ||
                                                    ''
                                                }
                                                unloaderIcon="emptyPlaylistImage"
                                            />
                                        </div>
                                        <h4 className={styles.itemCardTitle}>{pl.title}</h4>
                                        <span className={styles.itemCardSubtitle}>
                                            {pl.author?.name || 'Playlist'}
                                        </span>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
};

interface FilteredResultsViewProps {
    activeFilter: FilterKey;
    currentSongId?: string;
    favoritesState: Record<string, boolean>;
    items: any[];
    navigate: (path: string) => void;
    onPlaySong: (song: EchoSongItem, allSongs?: EchoSongItem[], asVideo?: boolean) => void;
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
    // 1. SONGS: Filter strictly to audio songs, excluding all video songs & UGC
    if (activeFilter === 'songs') {
        const displaySongs = items.filter(
            (song: EchoSongItem) => song.type === 'song' && !song.isVideoSong,
        );

        return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, width: '100%' }}>
                {displaySongs.map((song) => (
                    <SongRow
                        isCurrent={currentSongId === song.id}
                        isFav={favoritesState[song.id] ?? isSongFavorite(song.id)}
                        key={song.id}
                        onPlay={() => onPlaySong(song, displaySongs)}
                        onToggleFav={(e) => onToggleFavorite(e, song)}
                        song={song}
                    />
                ))}
            </div>
        );
    }

    // 2. VIDEOS: Video songs & music videos
    if (activeFilter === 'videos') {
        const displayVideos = items.filter(
            (item: any) => item.isVideoSong || item.type === 'video' || item.durationText,
        );

        return (
            <div className={styles.videoGrid}>
                {displayVideos.map((video) => (
                    <div
                        className={styles.videoCard}
                        key={video.id}
                        onClick={() => onPlaySong(video, displayVideos, true)}
                        onMouseEnter={() => video.id && prefetchEchoVideoInfo(video.id)}
                        role="button"
                    >
                        <div className={styles.videoThumbnailWrapper}>
                            <Image
                                alt={video.title}
                                className={styles.videoThumbnail}
                                containerClassName={styles.videoThumbnail}
                                src={
                                    upgradeThumbnailUrl(video.thumbnail) ||
                                    `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`
                                }
                                unloaderIcon="emptyImage"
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

    // 3. ARTISTS: Channel & Artist items only
    if (activeFilter === 'artists') {
        const displayArtists = items.filter(
            (item: any) => item.type === 'artist' || item.id?.startsWith('UC'),
        );

        return (
            <div className={styles.cardGrid}>
                {displayArtists.map((artist: EchoArtistItem) => (
                    <SearchArtistCard
                        artist={artist}
                        key={artist.id}
                        onNavigate={(id) => navigate(`/library/artists/${id}`)}
                    />
                ))}
            </div>
        );
    }

    // 4. ALBUMS: Strictly albums only
    if (activeFilter === 'albums') {
        const displayAlbums = items.filter(
            (item: any) =>
                item.type === 'album' ||
                (!item.type &&
                    (item.browseId?.startsWith('MPREb_') || item.browseId?.startsWith('OLAK5uy_'))),
        );

        return (
            <div className={styles.cardGrid}>
                {displayAlbums.map((album: EchoAlbumItem) => (
                    <div
                        className={styles.itemCard}
                        key={album.id}
                        onClick={() => navigate(`/library/albums/${album.id || album.browseId}`)}
                        role="button"
                    >
                        <div className={styles.itemCardArtworkWrapper}>
                            <Image
                                alt={album.title}
                                className={styles.itemCardArtwork}
                                containerClassName={styles.itemCardArtwork}
                                src={upgradeThumbnailUrl(album.thumbnail) || album.thumbnail || ''}
                                unloaderIcon="emptyAlbumImage"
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

    // 5. PLAYLISTS: Community or featured playlists
    const displayPlaylists = items.filter(
        (item: any) => item.type === 'playlist' || item.id?.startsWith('VL'),
    );

    return (
        <div className={styles.cardGrid}>
            {displayPlaylists.map((pl: EchoPlaylistItem) => (
                <div
                    className={styles.itemCard}
                    key={pl.id}
                    onClick={() => navigate(`/playlists/${pl.id}/songs`)}
                    role="button"
                >
                    <div className={styles.itemCardArtworkWrapper}>
                        <Image
                            alt={pl.title}
                            className={styles.itemCardArtwork}
                            containerClassName={styles.itemCardArtwork}
                            src={upgradeThumbnailUrl(pl.thumbnail) || pl.thumbnail || ''}
                            unloaderIcon="emptyPlaylistImage"
                        />
                    </div>
                    <h4 className={styles.itemCardTitle}>{pl.title}</h4>
                    <span className={styles.itemCardSubtitle}>{pl.author?.name || 'Playlist'}</span>
                </div>
            ))}
        </div>
    );
};

interface SearchArtistCardProps {
    artist: EchoArtistItem;
    onNavigate: (id: string) => void;
}

const SearchArtistCard = ({ artist, onNavigate }: SearchArtistCardProps) => {
    const artistCover = useEchoArtistCover(artist);
    return (
        <div
            className={styles.itemCard}
            onClick={() => onNavigate(artist.id)}
            onMouseEnter={() => prefetchEchoArtistPage(artist.id, artist.title)}
            role="button"
        >
            <div className={`${styles.itemCardArtworkWrapper} ${styles.itemCardArtworkRound}`}>
                <Image
                    alt={artist.title}
                    className={styles.itemCardArtwork}
                    containerClassName={styles.itemCardArtwork}
                    src={artistCover}
                    unloaderIcon="emptyArtistImage"
                />
            </div>
            <h4 className={styles.itemCardTitle} style={{ textAlign: 'center' }}>
                {artist.title}
            </h4>
            <span className={styles.itemCardSubtitle} style={{ textAlign: 'center' }}>
                Artist
            </span>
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
                <Image
                    alt={song.title}
                    className={styles.songThumb}
                    containerClassName={styles.songThumb}
                    src={
                        upgradeThumbnailUrl(song.thumbnail) ||
                        (song.id ? `https://i.ytimg.com/vi/${song.id}/hqdefault.jpg` : '')
                    }
                    unloaderIcon="emptySongImage"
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
