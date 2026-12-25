import { useQuery, useQueryClient } from '@tanstack/react-query';
import axios from 'axios';
import isElectron from 'is-electron';
import {
    KeyboardEvent as ReactKeyboardEvent,
    MouseEvent as ReactMouseEvent,
    useCallback,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate, useNavigationType, useSearchParams } from 'react-router';

import styles from './echo-search-view.module.css';

import {
    cacheEchoSongs,
    fetchEchoLocalLibrary,
    getEchoFavoriteSongsList,
    getEchoUserPlaylistsList,
    getStoredPlaylistSongs,
    prefetchEchoAlbumPage,
    prefetchEchoArtistPage,
    prefetchEchoPlaylistPage,
    toggleEchoFavoriteSong,
    useEchoArtistCover,
} from '/@/renderer/api/echo/echo-controller';
import {
    EchoAlbumItem,
    EchoArtistItem,
    EchoPlaylistItem,
    EchoSongItem,
    mapEchoAlbumToFeishinAlbum,
    mapEchoArtistToFeishinAlbumArtist,
    mapEchoPlaylistToFeishinPlaylist,
    mapEchoSongToFeishinSong,
    SERVER_ID_ECHO,
    upgradeThumbnailUrl,
} from '/@/renderer/api/echo/echo-data-adapter';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    FilterKey,
    formatSearchDuration,
    isNonVideoSearchItem,
    normalizeSearchFilter,
    sanitizeSearchSummaries,
    SEARCH_FILTER_OPTIONS,
    SearchSummaryShelf,
} from '/@/renderer/features/search/utils/echo-search-utils';
import {
    EchoEmptyState,
    EchoSongRow,
} from '/@/renderer/features/shared/components/echo-library-items';
import {
    CenteredLoader,
    PageLoadTransition,
} from '/@/renderer/features/shared/components/page-skeletons';
import { deriveSearchFilteredState } from '/@/renderer/features/shared/utils/navigation-state';
import { AppRoute } from '/@/renderer/router/routes';
import { useIsOnline, usePlayerSong, usePlayerStatus } from '/@/renderer/store';
import { isLocalSongId } from '/@/renderer/store/network.store';
import { ExplicitIndicator } from '/@/shared/components/explicit-indicator/explicit-indicator';
import { Icon } from '/@/shared/components/icon/icon';
import { ExplicitStatus, LibraryItem } from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';

const ECHO_API_BASE =
    typeof window !== 'undefined' && !isElectron() && window.location?.origin
        ? `${window.location.origin}/api`
        : 'http://127.0.0.1:5000/api';

interface ArtistRef {
    id?: null | string;
    name: string;
}

interface SearchFilteredResponse {
    continuation: null | string;
    items: any[];
}

interface SearchSummaryResponse {
    summaries: SearchSummaryShelf[];
    topResult: any;
}

function getShelfCategoryFilter(lowerTitle: string): FilterKey | null {
    if (lowerTitle.includes('song')) return 'songs';
    if (lowerTitle.includes('album')) return 'albums';
    if (lowerTitle.includes('artist')) return 'artists';
    if (lowerTitle.includes('community')) return 'community_playlists';
    if (lowerTitle.includes('featured')) return 'featured_playlists';
    if (lowerTitle.includes('playlist')) return 'community_playlists';
    return null;
}

function handleCardKeyDown(e: ReactKeyboardEvent<HTMLElement>, action: () => void) {
    if (e.target !== e.currentTarget) return;
    if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        action();
    }
}

function resolveSearchThumb(item: any): null | string {
    if (!item) return null;
    return (
        upgradeThumbnailUrl(item.thumbnail) ||
        item.thumbnail ||
        (item.id && item.type === 'song' ? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg` : null)
    );
}

function scrollSearchContainerToTop(container: HTMLElement | null) {
    if (!container) return;
    const osViewport = container.closest('[data-overlayscrollbars-viewport]');
    if (osViewport instanceof HTMLElement) {
        osViewport.scrollTop = 0;
    }
    let parent: HTMLElement | null = container.parentElement;
    while (parent) {
        if (parent.scrollTop > 0) {
            parent.scrollTop = 0;
        }
        parent = parent.parentElement;
    }
}

const CutoutPlayIcon = () => {
    const maskId = `echo-search-cutout-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    return (
        <svg aria-hidden="true" className={styles.cardPlaySvg} viewBox="0 0 32 32">
            <defs>
                <mask id={maskId}>
                    <rect fill="white" height="32" width="32" />
                    <path
                        d="M12.4 10.2C12.4 9.5 13.18 9.08 13.76 9.46L22.55 15.26C23.08 15.61 23.08 16.39 22.55 16.74L13.76 22.54C13.18 22.92 12.4 22.5 12.4 21.8Z"
                        fill="black"
                    />
                </mask>
            </defs>
            <circle cx="16" cy="16" fill="currentColor" mask={`url(#${maskId})`} r="15" />
        </svg>
    );
};

export const EchoSearchView = () => {
    const { t } = useTranslation();
    const [searchParams, setSearchParams] = useSearchParams();
    const navigate = useNavigate();
    const navigationType = useNavigationType();
    const queryClient = useQueryClient();
    const player = usePlayer();
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const isOnline = useIsOnline();
    const isPlaybackPaused = playerStatus !== PlayerStatus.PLAYING;
    const containerRef = useRef<HTMLDivElement>(null);

    const query = searchParams.get('query') || '';
    const trimmedQuery = query.trim();
    const rawFilterParam = searchParams.get('filter');
    const activeFilter = normalizeSearchFilter(rawFilterParam);

    // Strip removed filters (such as legacy ?filter=videos) from the URL cleanly.
    useEffect(() => {
        if (rawFilterParam && rawFilterParam !== activeFilter) {
            const next = new URLSearchParams(searchParams);
            next.delete('filter');
            setSearchParams(next, { replace: true });
        }
    }, [activeFilter, rawFilterParam, searchParams, setSearchParams]);

    // Scroll search view cleanly to top when switching filter tabs or starting a new query.
    useEffect(() => {
        if (navigationType === 'POP') return;
        const rafId = requestAnimationFrame(() => {
            scrollSearchContainerToTop(containerRef.current);
        });
        return () => cancelAnimationFrame(rafId);
    }, [activeFilter, navigationType, trimmedQuery]);

    // Synced favorites set backed by echo_user_favorites + live controller event.
    const [favIds, setFavIds] = useState<Set<string>>(
        () => new Set(getEchoFavoriteSongsList().map((s) => s.id)),
    );

    useEffect(() => {
        const refreshFavorites = () => {
            setFavIds(new Set(getEchoFavoriteSongsList().map((s) => s.id)));
        };
        window.addEventListener('echo:favorites-updated', refreshFavorites);
        window.addEventListener('storage', refreshFavorites);
        return () => {
            window.removeEventListener('echo:favorites-updated', refreshFavorites);
            window.removeEventListener('storage', refreshFavorites);
        };
    }, []);

    const handleToggleFavorite = useCallback(
        (song: any) => {
            if (!song?.id) return;
            const feishinSong = mapEchoSongToFeishinSong(song as EchoSongItem, 0);
            toggleEchoFavoriteSong(feishinSong);
            setFavIds(new Set(getEchoFavoriteSongsList().map((s) => s.id)));
            queryClient.invalidateQueries({ queryKey: ['favorites'] });
            queryClient.invalidateQueries({ queryKey: ['songs', 'favorite'] });
        },
        [queryClient],
    );

    const handlePlaySong = useCallback(
        (song: any) => {
            if (!song?.id) return;
            if (currentSong?.id === song.id) {
                player.mediaSeekToTimestamp(0);
                player.mediaPlay();
                return;
            }
            const feishinSong = mapEchoSongToFeishinSong(song as EchoSongItem, 0);
            cacheEchoSongs([feishinSong]);
            player.addToQueueByData([feishinSong], Play.NOW, feishinSong.id, undefined, undefined, {
                contextId: feishinSong.id,
                contextName: feishinSong.name,
                seedSongId: feishinSong.id,
                type: 'song',
            });
        },
        [currentSong?.id, player],
    );

    const handlePlayCollection = useCallback(
        (itemType: LibraryItem, id: string) => {
            if (!id) return;
            player.addToQueueByFetch(SERVER_ID_ECHO, [id], itemType, Play.NOW);
        },
        [player],
    );

    const openArtist = useCallback(
        (artist: ArtistRef, thumbnail?: null | string) => {
            const targetId = artist.id || (artist.name ? `artist_${artist.name}` : '');
            if (!targetId) return;
            const normalizedName = artist.name?.trim().toLowerCase() || '';
            if (
                !targetId.startsWith('UC') &&
                (!normalizedName ||
                    /^(?:unknown artist|various artists|album|artist)$/.test(normalizedName))
            ) {
                return;
            }
            prefetchEchoArtistPage(targetId, artist.name);
            navigate(
                generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                    albumArtistId: targetId,
                }),
                {
                    state: {
                        item: mapEchoArtistToFeishinAlbumArtist({
                            id: targetId,
                            thumbnail: thumbnail || null,
                            title: artist.name,
                            type: 'artist',
                        } as EchoArtistItem),
                    },
                },
            );
        },
        [navigate],
    );

    const openAlbum = useCallback(
        (albumItem: any) => {
            const albumId = albumItem?.id || albumItem?.browseId;
            if (!albumId) {
                if (albumItem?.title || albumItem?.name) {
                    navigate(
                        `/search?query=${encodeURIComponent(albumItem.title || albumItem.name)}&filter=albums`,
                    );
                }
                return;
            }
            const thumb = resolveSearchThumb(albumItem);
            const normalized: EchoAlbumItem = {
                artists: albumItem.artists,
                browseId: albumId,
                explicit: Boolean(albumItem.explicit),
                id: albumId,
                playlistId: albumItem.playlistId || albumId,
                thumbnail: thumb,
                title: albumItem.title || albumItem.name || 'Album',
                type: 'album',
                year: albumItem.year ? Number(albumItem.year) || null : null,
            };
            prefetchEchoAlbumPage(albumId, thumb);
            navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId }), {
                state: { item: mapEchoAlbumToFeishinAlbum(normalized) },
            });
        },
        [navigate],
    );

    const openSongAlbum = useCallback(
        (song: any) => {
            const albumId = song?.album?.id;
            const albumName = song?.album?.name?.trim();
            if (albumId && !albumId.startsWith('album_')) {
                openAlbum({
                    artists: song.artists,
                    explicit: song.explicit,
                    id: albumId,
                    thumbnail: resolveSearchThumb(song),
                    title: albumName || song.title,
                });
                return;
            }
            if (albumName && song?.id) {
                openAlbum({
                    artists: song.artists,
                    explicit: song.explicit,
                    id: `album_${song.id}`,
                    thumbnail: resolveSearchThumb(song),
                    title: albumName,
                });
            }
        },
        [openAlbum],
    );

    const openPlaylist = useCallback(
        (pl: any) => {
            if (!pl?.id) return;
            const thumb = resolveSearchThumb(pl);
            prefetchEchoPlaylistPage(pl.id, thumb);
            navigate(generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, { playlistId: pl.id }), {
                state: {
                    item: mapEchoPlaylistToFeishinPlaylist({
                        author: pl.author || null,
                        id: pl.id,
                        songCountText: pl.songCountText || null,
                        thumbnail: thumb,
                        title: pl.title || 'Playlist',
                        type: 'playlist',
                    } as EchoPlaylistItem),
                },
            });
        },
        [navigate],
    );

    const openSongContextMenu = useCallback((e: ReactMouseEvent, song: any) => {
        e.preventDefault();
        e.stopPropagation();
        if (!song?.id) return;
        const feishinSong = mapEchoSongToFeishinSong(song as EchoSongItem, 0);
        cacheEchoSongs([feishinSong]);
        ContextMenuController.call({
            cmd: { items: [feishinSong], type: LibraryItem.SONG },
            event: e,
        });
    }, []);

    const openAlbumContextMenu = useCallback((e: ReactMouseEvent, albumItem: any) => {
        e.preventDefault();
        e.stopPropagation();
        const albumId = albumItem?.id || albumItem?.browseId;
        if (!albumId) return;
        const mapped = mapEchoAlbumToFeishinAlbum({
            ...(albumItem as EchoAlbumItem),
            browseId: albumId,
            id: albumId,
            title: albumItem.title || albumItem.name || 'Album',
        });
        ContextMenuController.call({
            cmd: { items: [mapped], type: LibraryItem.ALBUM },
            event: e,
        });
    }, []);

    const openArtistContextMenu = useCallback((e: ReactMouseEvent, artistItem: any) => {
        e.preventDefault();
        e.stopPropagation();
        if (!artistItem?.id) return;
        const mapped = mapEchoArtistToFeishinAlbumArtist(artistItem as EchoArtistItem);
        ContextMenuController.call({
            cmd: { items: [mapped], type: LibraryItem.ALBUM_ARTIST },
            event: e,
        });
    }, []);

    const openPlaylistContextMenu = useCallback((e: ReactMouseEvent, pl: any) => {
        e.preventDefault();
        e.stopPropagation();
        if (!pl?.id) return;
        const mapped = mapEchoPlaylistToFeishinPlaylist(pl as EchoPlaylistItem);
        ContextMenuController.call({
            cmd: { items: [mapped], type: LibraryItem.PLAYLIST },
            event: e,
        });
    }, []);

    const handleFilterChange = (filterId: FilterKey) => {
        const next = new URLSearchParams(searchParams);
        if (filterId === 'all') {
            next.delete('filter');
        } else {
            next.set('filter', filterId);
        }
        setSearchParams(next);
    };

    // Query 1: All Results (Summary)
    const summaryQuery = useQuery<SearchSummaryResponse>({
        enabled: isOnline && Boolean(trimmedQuery && activeFilter === 'all'),
        queryFn: async ({ signal }) => {
            const res = await axios.get<SearchSummaryResponse>(`${ECHO_API_BASE}/search/summary`, {
                params: { q: trimmedQuery },
                signal,
            });
            return res.data;
        },
        queryKey: ['echo-search-summary', trimmedQuery],
        staleTime: 60000,
    });

    // Query 2: Filtered Results (keep base items derived from query data so Back/Forward never wipes cached results)
    const filterCacheKey = `${trimmedQuery}::${activeFilter}`;
    const [extraPagesState, setExtraPagesState] = useState<{
        continuation?: null | string;
        items: any[];
        key: string;
    }>({ items: [], key: '' });
    const [isLoadingMore, setIsLoadingMore] = useState(false);

    const filteredQuery = useQuery<SearchFilteredResponse>({
        enabled: isOnline && Boolean(trimmedQuery && activeFilter !== 'all'),
        queryFn: async ({ signal }) => {
            const res = await axios.get<SearchFilteredResponse>(`${ECHO_API_BASE}/search`, {
                params: { filter: activeFilter, q: trimmedQuery },
                signal,
            });
            return res.data;
        },
        queryKey: ['echo-search-filtered', trimmedQuery, activeFilter],
        staleTime: 60000,
    });

    const { continuation: filteredContinuation, items: filteredItems } = useMemo(
        () =>
            deriveSearchFilteredState(
                filteredQuery.data,
                extraPagesState,
                filterCacheKey,
                isNonVideoSearchItem,
            ),
        [extraPagesState, filterCacheKey, filteredQuery.data],
    );

    const sanitizedAll = useMemo(() => {
        if (!summaryQuery.data) {
            return { companionSongs: [], summaries: [], topResult: null };
        }
        return sanitizeSearchSummaries(
            summaryQuery.data.summaries || [],
            summaryQuery.data.topResult,
        );
    }, [summaryQuery.data]);

    // Preload top Echo Artist pages cleanly
    useEffect(() => {
        const topArtistIds = new Set<string>();
        const artists: { id: string; title: string }[] = [];

        if (activeFilter === 'all') {
            if (sanitizedAll.topResult?.type === 'artist' && sanitizedAll.topResult.id) {
                topArtistIds.add(sanitizedAll.topResult.id);
                artists.push({
                    id: sanitizedAll.topResult.id,
                    title: sanitizedAll.topResult.title,
                });
            }
            for (const shelf of sanitizedAll.summaries) {
                for (const item of shelf.items) {
                    if (item.type === 'artist' && item.id && !topArtistIds.has(item.id)) {
                        topArtistIds.add(item.id);
                        artists.push({ id: item.id, title: item.title });
                        if (artists.length >= 6) break;
                    }
                }
                if (artists.length >= 6) break;
            }
        } else if (activeFilter === 'artists') {
            for (const item of filteredItems.slice(0, 6)) {
                if (item.id) {
                    artists.push({ id: item.id, title: item.title });
                }
            }
        }

        for (const artist of artists) {
            prefetchEchoArtistPage(artist.id, artist.title);
        }
    }, [activeFilter, filteredItems, sanitizedAll]);

    const handleLoadMore = async () => {
        if (!filteredContinuation || isLoadingMore) return;
        const requestKey = filterCacheKey;
        setIsLoadingMore(true);
        try {
            const res = await axios.get<SearchFilteredResponse>(`${ECHO_API_BASE}/search`, {
                params: {
                    continuation: filteredContinuation,
                    filter: activeFilter,
                    q: trimmedQuery,
                },
            });
            const newItems = (res.data?.items || []).filter(isNonVideoSearchItem);
            setExtraPagesState((prev) => {
                const prevItems = prev.key === requestKey ? prev.items : [];
                const existingIds = new Set(prevItems.map((i) => i.id));
                const unique = newItems.filter((item) => !existingIds.has(item.id));
                return {
                    continuation: res.data?.continuation || null,
                    items: [...prevItems, ...unique],
                    key: requestKey,
                };
            });
        } catch {
            // Keep existing items on pagination error
        } finally {
            setIsLoadingMore(false);
        }
    };

    const localLibraryQuery = useQuery({
        enabled: !isOnline && Boolean(trimmedQuery),
        networkMode: 'always',
        queryFn: fetchEchoLocalLibrary,
        queryKey: ['echo-local-library'],
        refetchOnWindowFocus: false,
        staleTime: 1000 * 30,
    });

    const offlineMatchedSongs = useMemo(() => {
        if (isOnline || !trimmedQuery) return [];
        const needle = trimmedQuery.toLowerCase();
        const seen = new Set<string>();
        const matches: any[] = [];
        const candidates = [
            ...(localLibraryQuery.data?.entries || []).map((entry) => entry.song),
            ...getEchoFavoriteSongsList(),
            ...getEchoUserPlaylistsList().flatMap((pl) => getStoredPlaylistSongs(pl.id)),
        ];
        for (const song of candidates) {
            if (!song?.id || seen.has(song.id)) continue;
            const hay =
                `${song.name || ''} ${song.artistName || ''} ${song.album || ''}`.toLowerCase();
            if (!hay.includes(needle)) continue;
            seen.add(song.id);
            matches.push(song);
        }
        // Keep playable local tracks above online-only cached matches
        matches.sort((a, b) => Number(isLocalSongId(b.id)) - Number(isLocalSongId(a.id)));
        return matches;
    }, [isOnline, localLibraryQuery.data?.entries, trimmedQuery]);

    const isLoading = activeFilter === 'all' ? summaryQuery.isLoading : filteredQuery.isLoading;

    if (!trimmedQuery) {
        return (
            <div className={styles.container} ref={containerRef}>
                <div className={styles.emptyState}>
                    <Icon icon="search" size="2xl" />
                    <h2 className={styles.emptyStateTitle}>
                        {t('page.search.emptyTitle', { defaultValue: 'Search' })}
                    </h2>
                    <p className={styles.emptyStateSubtitle}>
                        {isOnline
                            ? t('page.search.emptyPromptNoVideos', {
                                  defaultValue:
                                      'Use the search bar above to find songs, albums, artists, and playlists.',
                              })
                            : 'Offline - search plays from your local library, favorites, and playlists.'}
                    </p>
                </div>
            </div>
        );
    }

    const hasLoadedOnlineResults =
        activeFilter === 'all' ? Boolean(summaryQuery.data) : Boolean(filteredQuery.data);

    if (!isOnline && !hasLoadedOnlineResults) {
        return (
            <div className={styles.container} ref={containerRef}>
                <div className={styles.filterBar}>
                    <span className={`${styles.filterTab} ${styles.filterTabActive}`}>
                        <Icon icon="wifiOff" size={13} /> Offline - showing local results only
                    </span>
                </div>
                {offlineMatchedSongs.length === 0 ? (
                    <EchoEmptyState
                        description="Connect to search online music."
                        icon="wifiOff"
                        title="No local matches"
                    />
                ) : (
                    <div>
                        {offlineMatchedSongs.map((song, idx) => (
                            <EchoSongRow
                                isFavorite={favIds.has(song.id)}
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
                                onOpenAlbum={openSongAlbum}
                                onOpenArtist={(artistId, artistName) => {
                                    if (!artistName) return;
                                    openArtist({ id: artistId, name: artistName });
                                }}
                                onPlay={() => {
                                    if (currentSong?.id === song.id) {
                                        player.mediaSeekToTimestamp(0);
                                        player.mediaPlay();
                                        return;
                                    }
                                    player.addToQueueByData(
                                        offlineMatchedSongs,
                                        Play.NOW,
                                        song.id,
                                        undefined,
                                        undefined,
                                        {
                                            contextId: `offline-search:${trimmedQuery}`,
                                            contextName: `Search: ${trimmedQuery}`,
                                            type: 'collection',
                                        },
                                    );
                                }}
                                onToggleFavorite={() => toggleEchoFavoriteSong(song)}
                                song={song}
                            />
                        ))}
                    </div>
                )}
            </div>
        );
    }

    return (
        <div className={styles.container} ref={containerRef}>
            {/* Filter Tabs Row (Videos intentionally excluded from Search) */}
            <div className={styles.filterBar} role="tablist">
                {!isOnline && (
                    <span className={`${styles.filterTab} ${styles.filterTabActive}`}>
                        <Icon icon="wifiOff" size={13} /> Offline - showing cached results
                    </span>
                )}
                {SEARCH_FILTER_OPTIONS.map((opt) => (
                    <button
                        aria-selected={activeFilter === opt.id}
                        className={`${styles.filterTab} ${activeFilter === opt.id ? styles.filterTabActive : ''}`}
                        key={opt.id}
                        onClick={() => handleFilterChange(opt.id)}
                        role="tab"
                        type="button"
                    >
                        {opt.label}
                    </button>
                ))}
            </div>

            <PageLoadTransition
                isLoading={isLoading}
                loader={<CenteredLoader className={styles.loadingWrap} variant="page" />}
                variant="page"
            >
                {activeFilter === 'all' && (
                    <AllResultsView
                        companionSongs={sanitizedAll.companionSongs}
                        currentSongId={currentSong?.id}
                        favIds={favIds}
                        isPlaybackPaused={isPlaybackPaused}
                        onMoreClick={handleFilterChange}
                        onOpenAlbum={openAlbum}
                        onOpenAlbumMenu={openAlbumContextMenu}
                        onOpenArtist={openArtist}
                        onOpenArtistMenu={openArtistContextMenu}
                        onOpenPlaylist={openPlaylist}
                        onOpenPlaylistMenu={openPlaylistContextMenu}
                        onOpenSongAlbum={openSongAlbum}
                        onOpenSongMenu={openSongContextMenu}
                        onPlayCollection={handlePlayCollection}
                        onPlaySong={handlePlaySong}
                        onToggleFav={handleToggleFavorite}
                        summaries={sanitizedAll.summaries}
                        topResult={sanitizedAll.topResult}
                    />
                )}

                {activeFilter !== 'all' && (
                    <FilteredResultsView
                        activeFilter={activeFilter}
                        continuation={filteredContinuation}
                        currentSongId={currentSong?.id}
                        favIds={favIds}
                        isLoadingMore={isLoadingMore}
                        isPlaybackPaused={isPlaybackPaused}
                        items={filteredItems}
                        onLoadMore={handleLoadMore}
                        onOpenAlbum={openAlbum}
                        onOpenAlbumMenu={openAlbumContextMenu}
                        onOpenArtist={openArtist}
                        onOpenArtistMenu={openArtistContextMenu}
                        onOpenPlaylist={openPlaylist}
                        onOpenPlaylistMenu={openPlaylistContextMenu}
                        onOpenSongAlbum={openSongAlbum}
                        onOpenSongMenu={openSongContextMenu}
                        onPlayCollection={handlePlayCollection}
                        onPlaySong={handlePlaySong}
                        onToggleFav={handleToggleFavorite}
                    />
                )}
            </PageLoadTransition>
        </div>
    );
};

interface InlineArtistLinksProps {
    artists?: ArtistRef[];
    fallbackThumb?: null | string;
    onOpenArtist: (artist: ArtistRef, thumbnail?: null | string) => void;
}

const InlineArtistLinks = ({ artists, fallbackThumb, onOpenArtist }: InlineArtistLinksProps) => {
    if (!artists || artists.length === 0) return null;

    return (
        <span className={styles.songArtists}>
            {artists.map((artist, idx) => (
                <span key={`${artist.id || artist.name}-${idx}`}>
                    {idx > 0 && ', '}
                    <button
                        className={styles.inlineLink}
                        onClick={(e) => {
                            e.stopPropagation();
                            onOpenArtist(artist, fallbackThumb);
                        }}
                        onMouseEnter={() => {
                            if (artist.id && !artist.id.startsWith('artist_')) {
                                prefetchEchoArtistPage(artist.id, artist.name);
                            }
                        }}
                        type="button"
                    >
                        {artist.name}
                    </button>
                </span>
            ))}
        </span>
    );
};

interface AllResultsViewProps {
    companionSongs: any[];
    currentSongId?: string;
    favIds: Set<string>;
    isPlaybackPaused: boolean;
    onMoreClick: (filter: FilterKey) => void;
    onOpenAlbum: (album: any) => void;
    onOpenAlbumMenu: (e: ReactMouseEvent, album: any) => void;
    onOpenArtist: (artist: ArtistRef, thumbnail?: null | string) => void;
    onOpenArtistMenu: (e: ReactMouseEvent, artist: any) => void;
    onOpenPlaylist: (pl: any) => void;
    onOpenPlaylistMenu: (e: ReactMouseEvent, pl: any) => void;
    onOpenSongAlbum: (song: any) => void;
    onOpenSongMenu: (e: ReactMouseEvent, song: any) => void;
    onPlayCollection: (itemType: LibraryItem, id: string) => void;
    onPlaySong: (song: any) => void;
    onToggleFav: (song: any) => void;
    summaries: SearchSummaryShelf[];
    topResult: any;
}

const AllResultsView = ({
    companionSongs,
    currentSongId,
    favIds,
    isPlaybackPaused,
    onMoreClick,
    onOpenAlbum,
    onOpenAlbumMenu,
    onOpenArtist,
    onOpenArtistMenu,
    onOpenPlaylist,
    onOpenPlaylistMenu,
    onOpenSongAlbum,
    onOpenSongMenu,
    onPlayCollection,
    onPlaySong,
    onToggleFav,
    summaries,
    topResult,
}: AllResultsViewProps) => {
    const resolvedTopArtistThumb = useEchoArtistCover(
        topResult?.type === 'artist' ? topResult : null,
    );

    const visibleShelves = summaries.filter(
        (shelf) => !shelf.title.toLowerCase().includes('top') && shelf.items.length > 0,
    );

    if (!topResult && visibleShelves.length === 0) {
        return (
            <div className={styles.emptyState}>
                <Icon icon="search" size="2xl" />
                <h2 className={styles.emptyStateTitle}>No results found</h2>
                <p className={styles.emptyStateSubtitle}>
                    Try another spelling or search for a different song, artist, album, or playlist.
                </p>
            </div>
        );
    }

    const handleTopResultOpen = () => {
        if (!topResult) return;
        if (topResult.type === 'song') {
            onPlaySong(topResult);
        } else if (topResult.type === 'artist') {
            onOpenArtist(
                { id: topResult.id, name: topResult.title },
                resolvedTopArtistThumb || resolveSearchThumb(topResult),
            );
        } else if (topResult.type === 'album') {
            onOpenAlbum(topResult);
        } else if (topResult.type === 'playlist') {
            onOpenPlaylist(topResult);
        }
    };

    const handleTopResultContextMenu = (e: ReactMouseEvent) => {
        if (!topResult) return;
        if (topResult.type === 'song') onOpenSongMenu(e, topResult);
        else if (topResult.type === 'artist') onOpenArtistMenu(e, topResult);
        else if (topResult.type === 'album') onOpenAlbumMenu(e, topResult);
        else if (topResult.type === 'playlist') onOpenPlaylistMenu(e, topResult);
    };

    const topArtwork =
        topResult?.type === 'artist'
            ? resolvedTopArtistThumb || resolveSearchThumb(topResult)
            : resolveSearchThumb(topResult);
    const hasCompanions = companionSongs.length > 0;
    const isTopArtist = topResult?.type === 'artist';

    return (
        <>
            {/* Top Result + Companion Songs */}
            {topResult && (
                <section className={styles.section}>
                    <div className={styles.sectionHeader}>
                        <h2 className={styles.sectionTitle}>Top result</h2>
                    </div>

                    <div
                        className={`${styles.topResultLayout} ${!hasCompanions ? styles.topResultLayoutSolo : ''}`}
                    >
                        <div className={styles.topResultColumn}>
                            {isTopArtist ? (
                                <div
                                    className={styles.topResultArtist}
                                    onClick={handleTopResultOpen}
                                    onContextMenu={handleTopResultContextMenu}
                                    onKeyDown={(e) => handleCardKeyDown(e, handleTopResultOpen)}
                                    onMouseEnter={() => {
                                        if (topResult.id) {
                                            prefetchEchoArtistPage(topResult.id, topResult.title);
                                        }
                                    }}
                                    role="button"
                                    tabIndex={0}
                                >
                                    <div className={styles.topResultArtistWrap}>
                                        {topArtwork ? (
                                            <img
                                                alt={topResult.title}
                                                className={styles.topResultArtwork}
                                                src={topArtwork}
                                            />
                                        ) : (
                                            <div className={styles.artworkFallbackBox}>
                                                <Icon icon="user" size="xl" />
                                            </div>
                                        )}
                                        <span
                                            aria-hidden="true"
                                            className={styles.topResultArtistDim}
                                        />
                                    </div>
                                    <div className={styles.topResultArtistText}>
                                        <h3 className={styles.topResultArtistName}>
                                            {topResult.title}
                                        </h3>
                                        <span className={styles.topResultArtistRole}>Artist</span>
                                    </div>
                                </div>
                            ) : (
                                <div
                                    className={`${styles.topResultCard} ${!hasCompanions ? styles.topResultCardSolo : ''}`}
                                    onClick={handleTopResultOpen}
                                    onContextMenu={handleTopResultContextMenu}
                                    onKeyDown={(e) => handleCardKeyDown(e, handleTopResultOpen)}
                                    onMouseEnter={() => {
                                        if (topResult.type === 'album') {
                                            prefetchEchoAlbumPage(
                                                topResult.id || topResult.browseId,
                                                topArtwork,
                                            );
                                        } else if (topResult.type === 'playlist') {
                                            prefetchEchoPlaylistPage(topResult.id, topArtwork);
                                        }
                                    }}
                                    role="button"
                                    tabIndex={0}
                                >
                                    <div className={styles.topResultArtworkWrap}>
                                        {topArtwork ? (
                                            <img
                                                alt={topResult.title}
                                                className={styles.topResultArtwork}
                                                src={topArtwork}
                                            />
                                        ) : (
                                            <div className={styles.artworkFallbackBox}>
                                                <Icon icon="disc" size="lg" />
                                            </div>
                                        )}
                                    </div>

                                    <div className={styles.topResultBody}>
                                        <h3 className={styles.topResultTitle}>{topResult.title}</h3>
                                        <div className={styles.topResultMeta}>
                                            <span className={styles.typeLabel}>
                                                {topResult.type}
                                            </span>
                                            {topResult.explicit && (
                                                <ExplicitIndicator
                                                    explicitStatus={ExplicitStatus.EXPLICIT}
                                                    size="sm"
                                                    withSpace={false}
                                                />
                                            )}
                                            {Array.isArray(topResult.artists) &&
                                                topResult.artists.length > 0 && (
                                                    <>
                                                        <span className={styles.metaDot}>-</span>
                                                        <InlineArtistLinks
                                                            artists={topResult.artists}
                                                            onOpenArtist={onOpenArtist}
                                                        />
                                                    </>
                                                )}
                                            {topResult.type === 'song' && topResult.album?.name && (
                                                <>
                                                    <span className={styles.metaDot}>-</span>
                                                    <button
                                                        className={styles.inlineLink}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            onOpenSongAlbum(topResult);
                                                        }}
                                                        type="button"
                                                    >
                                                        {topResult.album.name}
                                                    </button>
                                                </>
                                            )}
                                            {topResult.type === 'album' && topResult.year && (
                                                <>
                                                    <span className={styles.metaDot}>-</span>
                                                    <span>{topResult.year}</span>
                                                </>
                                            )}
                                            {topResult.type === 'playlist' &&
                                                topResult.author?.name && (
                                                    <>
                                                        <span className={styles.metaDot}>-</span>
                                                        <button
                                                            className={styles.inlineLink}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                onOpenArtist(topResult.author);
                                                            }}
                                                            type="button"
                                                        >
                                                            {topResult.author.name}
                                                        </button>
                                                    </>
                                                )}
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        {hasCompanions && (
                            <div className={styles.topResultColumn}>
                                <div className={styles.songList}>
                                    {companionSongs.slice(0, 4).map((song) => (
                                        <SongRow
                                            isCurrent={currentSongId === song.id}
                                            isFav={favIds.has(song.id)}
                                            isPaused={isPlaybackPaused}
                                            key={song.id}
                                            onContextMenu={(e) => onOpenSongMenu(e, song)}
                                            onOpenAlbum={() => onOpenSongAlbum(song)}
                                            onOpenArtist={onOpenArtist}
                                            onPlay={() => onPlaySong(song)}
                                            onToggleFav={() => onToggleFav(song)}
                                            song={song}
                                        />
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </section>
            )}

            {/* Dynamic Category Shelves */}
            {visibleShelves.map((shelf) => {
                const lowerTitle = shelf.title.toLowerCase();
                const categoryFilter = getShelfCategoryFilter(lowerTitle);

                const isSongs =
                    lowerTitle.includes('song') || shelf.items.every((it) => it.type === 'song');
                const isArtists =
                    lowerTitle.includes('artist') ||
                    shelf.items.every((it) => it.type === 'artist');
                const isAlbums =
                    lowerTitle.includes('album') || shelf.items.every((it) => it.type === 'album');
                const isPlaylists =
                    lowerTitle.includes('playlist') ||
                    shelf.items.every((it) => it.type === 'playlist');

                if (isSongs) {
                    return (
                        <section className={styles.section} key={shelf.title}>
                            <div className={styles.sectionHeader}>
                                <h2 className={styles.sectionTitle}>{shelf.title}</h2>
                                {categoryFilter && (
                                    <button
                                        className={styles.showMoreBtn}
                                        onClick={() => onMoreClick(categoryFilter)}
                                        type="button"
                                    >
                                        Show more
                                    </button>
                                )}
                            </div>
                            <div className={styles.songList}>
                                {shelf.items.slice(0, 6).map((song) => (
                                    <SongRow
                                        isCurrent={currentSongId === song.id}
                                        isFav={favIds.has(song.id)}
                                        isPaused={isPlaybackPaused}
                                        key={song.id}
                                        onContextMenu={(e) => onOpenSongMenu(e, song)}
                                        onOpenAlbum={() => onOpenSongAlbum(song)}
                                        onOpenArtist={onOpenArtist}
                                        onPlay={() => onPlaySong(song)}
                                        onToggleFav={() => onToggleFav(song)}
                                        song={song}
                                    />
                                ))}
                            </div>
                        </section>
                    );
                }

                if (isArtists) {
                    return (
                        <section className={styles.section} key={shelf.title}>
                            <div className={styles.sectionHeader}>
                                <h2 className={styles.sectionTitle}>{shelf.title}</h2>
                                {categoryFilter && (
                                    <button
                                        className={styles.showMoreBtn}
                                        onClick={() => onMoreClick(categoryFilter)}
                                        type="button"
                                    >
                                        Show more
                                    </button>
                                )}
                            </div>
                            <div className={styles.shelfCardGrid}>
                                {shelf.items.slice(0, 6).map((artist) => (
                                    <SearchArtistCard
                                        artist={artist}
                                        key={artist.id}
                                        onClick={() =>
                                            onOpenArtist(
                                                { id: artist.id, name: artist.title },
                                                artist.thumbnail,
                                            )
                                        }
                                        onContextMenu={(e) => onOpenArtistMenu(e, artist)}
                                    />
                                ))}
                            </div>
                        </section>
                    );
                }

                if (isAlbums) {
                    return (
                        <section className={styles.section} key={shelf.title}>
                            <div className={styles.sectionHeader}>
                                <h2 className={styles.sectionTitle}>{shelf.title}</h2>
                                {categoryFilter && (
                                    <button
                                        className={styles.showMoreBtn}
                                        onClick={() => onMoreClick(categoryFilter)}
                                        type="button"
                                    >
                                        Show more
                                    </button>
                                )}
                            </div>
                            <div className={styles.shelfCardGrid}>
                                {shelf.items.slice(0, 6).map((album) => (
                                    <SearchAlbumCard
                                        album={album}
                                        key={album.id || album.browseId}
                                        onClick={() => onOpenAlbum(album)}
                                        onContextMenu={(e) => onOpenAlbumMenu(e, album)}
                                        onOpenArtist={onOpenArtist}
                                        onPlay={(e) => {
                                            e.stopPropagation();
                                            onPlayCollection(
                                                LibraryItem.ALBUM,
                                                album.id || album.browseId,
                                            );
                                        }}
                                    />
                                ))}
                            </div>
                        </section>
                    );
                }

                if (isPlaylists) {
                    return (
                        <section className={styles.section} key={shelf.title}>
                            <div className={styles.sectionHeader}>
                                <h2 className={styles.sectionTitle}>{shelf.title}</h2>
                                {categoryFilter && (
                                    <button
                                        className={styles.showMoreBtn}
                                        onClick={() => onMoreClick(categoryFilter)}
                                        type="button"
                                    >
                                        Show more
                                    </button>
                                )}
                            </div>
                            <div className={styles.shelfCardGrid}>
                                {shelf.items.slice(0, 6).map((pl) => (
                                    <SearchPlaylistCard
                                        key={pl.id}
                                        onClick={() => onOpenPlaylist(pl)}
                                        onContextMenu={(e) => onOpenPlaylistMenu(e, pl)}
                                        onOpenArtist={onOpenArtist}
                                        onPlay={(e) => {
                                            e.stopPropagation();
                                            onPlayCollection(LibraryItem.PLAYLIST, pl.id);
                                        }}
                                        playlist={pl}
                                    />
                                ))}
                            </div>
                        </section>
                    );
                }

                // Mixed non-video shelf fallback
                const mixedSongs = shelf.items.filter((it) => it.type === 'song');
                const mixedCards = shelf.items.filter((it) => it.type !== 'song');

                return (
                    <section className={styles.section} key={shelf.title}>
                        <div className={styles.sectionHeader}>
                            <h2 className={styles.sectionTitle}>{shelf.title}</h2>
                        </div>
                        {mixedSongs.length > 0 && (
                            <div className={styles.songList}>
                                {mixedSongs.map((song) => (
                                    <SongRow
                                        isCurrent={currentSongId === song.id}
                                        isFav={favIds.has(song.id)}
                                        isPaused={isPlaybackPaused}
                                        key={song.id}
                                        onContextMenu={(e) => onOpenSongMenu(e, song)}
                                        onOpenAlbum={() => onOpenSongAlbum(song)}
                                        onOpenArtist={onOpenArtist}
                                        onPlay={() => onPlaySong(song)}
                                        onToggleFav={() => onToggleFav(song)}
                                        song={song}
                                    />
                                ))}
                            </div>
                        )}
                        {mixedCards.length > 0 && (
                            <div className={styles.cardGrid}>
                                {mixedCards.map((it) => {
                                    if (it.type === 'artist') {
                                        return (
                                            <SearchArtistCard
                                                artist={it}
                                                key={it.id}
                                                onClick={() =>
                                                    onOpenArtist(
                                                        { id: it.id, name: it.title },
                                                        it.thumbnail,
                                                    )
                                                }
                                                onContextMenu={(e) => onOpenArtistMenu(e, it)}
                                            />
                                        );
                                    }
                                    if (it.type === 'album') {
                                        return (
                                            <SearchAlbumCard
                                                album={it}
                                                key={it.id || it.browseId}
                                                onClick={() => onOpenAlbum(it)}
                                                onContextMenu={(e) => onOpenAlbumMenu(e, it)}
                                                onOpenArtist={onOpenArtist}
                                                onPlay={(e) => {
                                                    e.stopPropagation();
                                                    onPlayCollection(
                                                        LibraryItem.ALBUM,
                                                        it.id || it.browseId,
                                                    );
                                                }}
                                            />
                                        );
                                    }
                                    return (
                                        <SearchPlaylistCard
                                            key={it.id}
                                            onClick={() => onOpenPlaylist(it)}
                                            onContextMenu={(e) => onOpenPlaylistMenu(e, it)}
                                            onOpenArtist={onOpenArtist}
                                            onPlay={(e) => {
                                                e.stopPropagation();
                                                onPlayCollection(LibraryItem.PLAYLIST, it.id);
                                            }}
                                            playlist={it}
                                        />
                                    );
                                })}
                            </div>
                        )}
                    </section>
                );
            })}
        </>
    );
};

interface FilteredResultsViewProps {
    activeFilter: FilterKey;
    continuation: null | string;
    currentSongId?: string;
    favIds: Set<string>;
    isLoadingMore: boolean;
    isPlaybackPaused: boolean;
    items: any[];
    onLoadMore: () => void;
    onOpenAlbum: (album: any) => void;
    onOpenAlbumMenu: (e: ReactMouseEvent, album: any) => void;
    onOpenArtist: (artist: ArtistRef, thumbnail?: null | string) => void;
    onOpenArtistMenu: (e: ReactMouseEvent, artist: any) => void;
    onOpenPlaylist: (pl: any) => void;
    onOpenPlaylistMenu: (e: ReactMouseEvent, pl: any) => void;
    onOpenSongAlbum: (song: any) => void;
    onOpenSongMenu: (e: ReactMouseEvent, song: any) => void;
    onPlayCollection: (itemType: LibraryItem, id: string) => void;
    onPlaySong: (song: any) => void;
    onToggleFav: (song: any) => void;
}

const FilteredResultsView = ({
    activeFilter,
    continuation,
    currentSongId,
    favIds,
    isLoadingMore,
    isPlaybackPaused,
    items,
    onLoadMore,
    onOpenAlbum,
    onOpenAlbumMenu,
    onOpenArtist,
    onOpenArtistMenu,
    onOpenPlaylist,
    onOpenPlaylistMenu,
    onOpenSongAlbum,
    onOpenSongMenu,
    onPlayCollection,
    onPlaySong,
    onToggleFav,
}: FilteredResultsViewProps) => {
    if (items.length === 0) {
        return (
            <div className={styles.emptyState}>
                <Icon icon="search" size="2xl" />
                <h2 className={styles.emptyStateTitle}>No results found</h2>
                <p className={styles.emptyStateSubtitle}>
                    No matching items found in this category. Try another filter or search term.
                </p>
            </div>
        );
    }

    return (
        <section className={styles.section}>
            {activeFilter === 'songs' && (
                <div className={styles.songList}>
                    {items.map((song, idx) => (
                        <SongRow
                            isCurrent={currentSongId === song.id}
                            isFav={favIds.has(song.id)}
                            isPaused={isPlaybackPaused}
                            key={`${song.id}-${idx}`}
                            onContextMenu={(e) => onOpenSongMenu(e, song)}
                            onOpenAlbum={() => onOpenSongAlbum(song)}
                            onOpenArtist={onOpenArtist}
                            onPlay={() => onPlaySong(song)}
                            onToggleFav={() => onToggleFav(song)}
                            song={song}
                        />
                    ))}
                </div>
            )}

            {activeFilter === 'albums' && (
                <div className={styles.cardGrid}>
                    {items.map((album, idx) => (
                        <SearchAlbumCard
                            album={album}
                            key={`${album.id || album.browseId}-${idx}`}
                            onClick={() => onOpenAlbum(album)}
                            onContextMenu={(e) => onOpenAlbumMenu(e, album)}
                            onOpenArtist={onOpenArtist}
                            onPlay={(e) => {
                                e.stopPropagation();
                                onPlayCollection(LibraryItem.ALBUM, album.id || album.browseId);
                            }}
                        />
                    ))}
                </div>
            )}

            {activeFilter === 'artists' && (
                <div className={styles.cardGrid}>
                    {items.map((artist, idx) => (
                        <SearchArtistCard
                            artist={artist}
                            key={`${artist.id}-${idx}`}
                            onClick={() =>
                                onOpenArtist(
                                    { id: artist.id, name: artist.title },
                                    artist.thumbnail,
                                )
                            }
                            onContextMenu={(e) => onOpenArtistMenu(e, artist)}
                        />
                    ))}
                </div>
            )}

            {(activeFilter === 'community_playlists' || activeFilter === 'featured_playlists') && (
                <div className={styles.cardGrid}>
                    {items.map((pl, idx) => (
                        <SearchPlaylistCard
                            key={`${pl.id}-${idx}`}
                            onClick={() => onOpenPlaylist(pl)}
                            onContextMenu={(e) => onOpenPlaylistMenu(e, pl)}
                            onOpenArtist={onOpenArtist}
                            onPlay={(e) => {
                                e.stopPropagation();
                                onPlayCollection(LibraryItem.PLAYLIST, pl.id);
                            }}
                            playlist={pl}
                        />
                    ))}
                </div>
            )}

            {continuation && (
                <div className={styles.loadMoreRow}>
                    <button
                        className={styles.loadMoreButton}
                        disabled={isLoadingMore}
                        onClick={onLoadMore}
                        type="button"
                    >
                        {isLoadingMore ? 'Loading more...' : 'Load more'}
                    </button>
                </div>
            )}
        </section>
    );
};

interface SearchAlbumCardProps {
    album: any;
    onClick: () => void;
    onContextMenu: (e: ReactMouseEvent) => void;
    onOpenArtist: (artist: ArtistRef, thumbnail?: null | string) => void;
    onPlay: (e: ReactMouseEvent) => void;
}

const SearchAlbumCard = ({
    album,
    onClick,
    onContextMenu,
    onOpenArtist,
    onPlay,
}: SearchAlbumCardProps) => {
    const albumId = album.id || album.browseId;
    const thumb = resolveSearchThumb(album);

    return (
        <div
            className={styles.mediaCard}
            onClick={onClick}
            onContextMenu={onContextMenu}
            onKeyDown={(e) => handleCardKeyDown(e, onClick)}
            onMouseEnter={() => prefetchEchoAlbumPage(albumId, thumb)}
            role="button"
            tabIndex={0}
        >
            <div className={styles.mediaCardArtworkWrapper}>
                {thumb ? (
                    <img
                        alt={album.title}
                        className={styles.mediaCardArtwork}
                        loading="lazy"
                        src={thumb}
                    />
                ) : (
                    <div className={styles.artworkFallbackBox}>
                        <Icon icon="album" size="lg" />
                    </div>
                )}

                <span aria-hidden="true" className={styles.cardArtDim} />

                <button
                    aria-label={`Play ${album.title}`}
                    className={styles.cardPlayOverlay}
                    onClick={onPlay}
                    type="button"
                >
                    <CutoutPlayIcon />
                </button>
            </div>

            <div className={styles.mediaCardTitleRow}>
                <span className={styles.mediaCardTitle}>{album.title}</span>
                {album.explicit && (
                    <ExplicitIndicator
                        explicitStatus={ExplicitStatus.EXPLICIT}
                        size="sm"
                        withSpace={false}
                    />
                )}
            </div>

            <div className={styles.mediaCardSubtitle}>
                {Array.isArray(album.artists) && album.artists.length > 0 ? (
                    <InlineArtistLinks artists={album.artists} onOpenArtist={onOpenArtist} />
                ) : (
                    <span>Album</span>
                )}
                {album.year ? (
                    <>
                        <span className={styles.metaDot}>-</span>
                        <span>{album.year}</span>
                    </>
                ) : null}
            </div>
        </div>
    );
};

interface SearchArtistCardProps {
    artist: any;
    onClick: () => void;
    onContextMenu: (e: ReactMouseEvent) => void;
}

const SearchArtistCard = ({ artist, onClick, onContextMenu }: SearchArtistCardProps) => {
    const thumb = useEchoArtistCover(artist);

    return (
        <div
            className={`${styles.mediaCard} ${styles.mediaCardArtist}`}
            onClick={onClick}
            onContextMenu={onContextMenu}
            onKeyDown={(e) => handleCardKeyDown(e, onClick)}
            onMouseEnter={() => artist?.id && prefetchEchoArtistPage(artist.id, artist.title)}
            role="button"
            tabIndex={0}
        >
            <div className={`${styles.mediaCardArtworkWrapper} ${styles.mediaCardArtworkRound}`}>
                {thumb ? (
                    <img
                        alt={artist.title}
                        className={styles.mediaCardArtwork}
                        loading="lazy"
                        src={thumb}
                    />
                ) : (
                    <div className={styles.artworkFallbackBox}>
                        <Icon icon="user" size="lg" />
                    </div>
                )}
                <span aria-hidden="true" className={styles.cardArtDim} />
            </div>

            <div className={styles.mediaCardTitleRow}>
                <span className={styles.mediaCardTitle}>{artist.title}</span>
            </div>
            <div className={styles.mediaCardSubtitle}>
                <span>{artist.subscriberCountText || 'Artist'}</span>
            </div>
        </div>
    );
};

interface SearchPlaylistCardProps {
    onClick: () => void;
    onContextMenu: (e: ReactMouseEvent) => void;
    onOpenArtist: (artist: ArtistRef, thumbnail?: null | string) => void;
    onPlay: (e: ReactMouseEvent) => void;
    playlist: any;
}

const SearchPlaylistCard = ({
    onClick,
    onContextMenu,
    onOpenArtist,
    onPlay,
    playlist,
}: SearchPlaylistCardProps) => {
    const thumb = resolveSearchThumb(playlist);

    return (
        <div
            className={styles.mediaCard}
            onClick={onClick}
            onContextMenu={onContextMenu}
            onKeyDown={(e) => handleCardKeyDown(e, onClick)}
            onMouseEnter={() => prefetchEchoPlaylistPage(playlist.id, thumb)}
            role="button"
            tabIndex={0}
        >
            <div className={styles.mediaCardArtworkWrapper}>
                {thumb ? (
                    <img
                        alt={playlist.title}
                        className={styles.mediaCardArtwork}
                        loading="lazy"
                        src={thumb}
                    />
                ) : (
                    <div className={styles.artworkFallbackBox}>
                        <Icon icon="playlist" size="lg" />
                    </div>
                )}

                <span aria-hidden="true" className={styles.cardArtDim} />

                <button
                    aria-label={`Play ${playlist.title}`}
                    className={styles.cardPlayOverlay}
                    onClick={onPlay}
                    type="button"
                >
                    <CutoutPlayIcon />
                </button>
            </div>

            <div className={styles.mediaCardTitleRow}>
                <span className={styles.mediaCardTitle}>{playlist.title}</span>
            </div>
            <div className={styles.mediaCardSubtitle}>
                {playlist.author?.name ? (
                    <button
                        className={styles.inlineLink}
                        onClick={(e) => {
                            e.stopPropagation();
                            onOpenArtist(playlist.author);
                        }}
                        type="button"
                    >
                        {playlist.author.name}
                    </button>
                ) : (
                    <span>Playlist</span>
                )}
                {playlist.songCountText ? (
                    <>
                        <span className={styles.metaDot}>-</span>
                        <span>{playlist.songCountText}</span>
                    </>
                ) : null}
            </div>
        </div>
    );
};

interface SongRowProps {
    isCurrent: boolean;
    isFav: boolean;
    isPaused: boolean;
    onContextMenu: (e: ReactMouseEvent) => void;
    onOpenAlbum: () => void;
    onOpenArtist: (artist: ArtistRef, thumbnail?: null | string) => void;
    onPlay: () => void;
    onToggleFav: () => void;
    song: any;
}

const SongRow = ({
    isCurrent,
    isFav,
    isPaused,
    onContextMenu,
    onOpenAlbum,
    onOpenArtist,
    onPlay,
    onToggleFav,
    song,
}: SongRowProps) => {
    const albumId = song.album?.id;
    const albumName = song.album?.name?.trim() || '';
    const thumb = resolveSearchThumb(song);
    const durationLabel = formatSearchDuration(song.duration, song.durationText);

    const handleAlbumHover = () => {
        const targetId = albumId && !albumId.startsWith('album_') ? albumId : `album_${song.id}`;
        if (targetId && albumName) {
            prefetchEchoAlbumPage(targetId, thumb);
        }
    };

    return (
        <div
            className={`${styles.songRow} ${isCurrent ? styles.songRowActive : ''}`}
            onClick={onPlay}
            onContextMenu={onContextMenu}
            onKeyDown={(e) => handleCardKeyDown(e, onPlay)}
            role="button"
            tabIndex={0}
        >
            <div className={styles.songThumbContainer}>
                {thumb ? (
                    <img alt={song.title} className={styles.songThumb} loading="lazy" src={thumb} />
                ) : (
                    <div className={styles.artworkFallbackBox}>
                        <Icon icon="itemSong" size="sm" />
                    </div>
                )}

                <div className={styles.songPlayOverlay}>
                    {isCurrent && (
                        <div
                            className={`${styles.playingEq} ${isPaused ? styles.playingEqPaused : ''}`}
                        >
                            <span className={styles.playingEqBar} />
                            <span className={styles.playingEqBar} />
                            <span className={styles.playingEqBar} />
                            <span className={styles.playingEqBar} />
                        </div>
                    )}
                    <span className={styles.songHoverGlyph}>
                        <Icon
                            fill="inherit"
                            icon={isCurrent && !isPaused ? 'mediaPause' : 'mediaPlay'}
                            size="sm"
                        />
                    </span>
                </div>
            </div>

            <div className={styles.songDetails}>
                <div className={styles.songTitleRow}>
                    <span className={styles.songTitle}>{song.title}</span>
                    {song.explicit && (
                        <ExplicitIndicator
                            explicitStatus={ExplicitStatus.EXPLICIT}
                            size="sm"
                            withSpace={false}
                        />
                    )}
                </div>
                <div className={styles.songSubtitle}>
                    {Array.isArray(song.artists) && song.artists.length > 0 && (
                        <InlineArtistLinks
                            artists={song.artists}
                            fallbackThumb={thumb}
                            onOpenArtist={onOpenArtist}
                        />
                    )}
                    {albumName && (
                        <span className={styles.songMobileAlbumInline}>
                            {Array.isArray(song.artists) && song.artists.length > 0 && (
                                <span className={styles.metaDot}>-</span>
                            )}
                            <button
                                className={styles.inlineLink}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenAlbum();
                                }}
                                onMouseEnter={handleAlbumHover}
                                title={albumName}
                                type="button"
                            >
                                {albumName}
                            </button>
                        </span>
                    )}
                </div>
            </div>

            {/* Center Album Column */}
            <div className={styles.songAlbumCell}>
                {albumName && (
                    <button
                        className={styles.songAlbumLink}
                        onClick={(e) => {
                            e.stopPropagation();
                            onOpenAlbum();
                        }}
                        onMouseEnter={handleAlbumHover}
                        title={albumName}
                        type="button"
                    >
                        {albumName}
                    </button>
                )}
            </div>

            <div className={styles.songMetaControls}>
                <button
                    aria-label={isFav ? 'Remove from favorites' : 'Add to favorites'}
                    className={`${styles.rowActionBtn} ${isFav ? styles.rowActionBtnActive : ''}`}
                    onClick={(e) => {
                        e.stopPropagation();
                        onToggleFav();
                    }}
                    title={isFav ? 'Remove from favorites' : 'Add to favorites'}
                    type="button"
                >
                    <Icon
                        color={isFav ? 'primary' : undefined}
                        fill={isFav ? 'primary' : undefined}
                        icon="favorite"
                        size="sm"
                    />
                </button>

                {durationLabel && <span className={styles.songDuration}>{durationLabel}</span>}

                <button
                    aria-label={`More options for ${song.title}`}
                    className={`${styles.rowActionBtn} ${styles.songRowMoreBtn}`}
                    onClick={onContextMenu}
                    title="More options"
                    type="button"
                >
                    <Icon icon="ellipsisHorizontal" size="sm" />
                </button>
            </div>
        </div>
    );
};
