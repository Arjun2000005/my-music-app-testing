import axios from 'axios';
import isElectron from 'is-electron';
import {
    ChangeEvent,
    FormEvent,
    KeyboardEvent,
    MouseEvent as ReactMouseEvent,
    useCallback,
    useEffect,
    useRef,
    useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
    generatePath,
    useLocation,
    useNavigate,
    useNavigationType,
    useSearchParams,
} from 'react-router';

import styles from './top-search-bar.module.css';

import {
    cacheEchoSongs,
    prefetchEchoAlbumPage,
    prefetchEchoArtistPage,
    prefetchEchoPlaylistPage,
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
    upgradeThumbnailUrl,
} from '/@/renderer/api/echo/echo-data-adapter';
import {
    computeHistoryNavState,
    readWindowHistoryIdx,
} from '/@/renderer/features/shared/utils/navigation-state';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerActions } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Play } from '/@/shared/types/types';

const ECHO_API_BASE =
    typeof window !== 'undefined' && !isElectron() && window.location?.origin
        ? `${window.location.origin}/api`
        : 'http://127.0.0.1:5000/api';

const RECENT_SEARCHES_KEY = 'echo_recent_searches';
const SUGGESTION_CACHE_MAX = 60;
const searchSuggestionCache = new Map<string, { queries: string[]; recommendedItems: any[] }>();

function cacheSearchSuggestion(
    key: string,
    value: { queries: string[]; recommendedItems: any[] },
): void {
    if (searchSuggestionCache.size >= SUGGESTION_CACHE_MAX) {
        const oldestKey = searchSuggestionCache.keys().next().value;
        if (oldestKey !== undefined) {
            searchSuggestionCache.delete(oldestKey);
        }
    }
    searchSuggestionCache.set(key, value);
}

export const TopSearchBar = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const location = useLocation();
    const navigationType = useNavigationType();
    const [searchParams] = useSearchParams();
    const { addToQueueByType } = usePlayerActions();

    const maxHistoryIdxRef = useRef(readWindowHistoryIdx());
    const historyNav = computeHistoryNavState(
        maxHistoryIdxRef.current,
        readWindowHistoryIdx(),
        navigationType,
    );

    const inputRef = useRef<HTMLInputElement>(null);
    const containerRef = useRef<HTMLDivElement>(null);

    const isSearchRoute = location.pathname.startsWith('/search');
    const queryFromUrl = isSearchRoute ? searchParams.get('query') || '' : '';
    const [query, setQuery] = useState(queryFromUrl);

    // Suggestions state
    const [dropdownOpen, setDropdownOpen] = useState(false);
    const [queries, setQueries] = useState<string[]>([]);
    const [recommendedItems, setRecommendedItems] = useState<any[]>([]);
    const [recentSearches, setRecentSearches] = useState<string[]>(() => {
        try {
            const raw = localStorage.getItem(RECENT_SEARCHES_KEY);
            return raw ? JSON.parse(raw) : [];
        } catch {
            return [];
        }
    });
    const [selectedIndex, setSelectedIndex] = useState(-1);

    // Sync history upper bound and dismiss any open dropdown across Back/Forward navigations
    useEffect(() => {
        maxHistoryIdxRef.current = historyNav.maxIdx;
    }, [historyNav.maxIdx]);

    useEffect(() => {
        setDropdownOpen(false);
        setSelectedIndex(-1);
    }, [location.key]);

    // Sync input with search route changes
    useEffect(() => {
        if (location.pathname.startsWith('/search')) {
            setQuery(searchParams.get('query') || '');
        }
    }, [location.pathname, searchParams]);

    // Save recent search helper
    const saveRecentSearch = useCallback((text: string) => {
        const trimmed = text.trim();
        if (!trimmed) return;
        setRecentSearches((prev) => {
            const updated = [
                trimmed,
                ...prev.filter((item) => item.toLowerCase() !== trimmed.toLowerCase()),
            ].slice(0, 8);
            try {
                localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated));
            } catch {
                // ignore
            }
            return updated;
        });
    }, []);

    // Remove single recent search
    const removeRecentSearch = (e: ReactMouseEvent, text: string) => {
        e.stopPropagation();
        setRecentSearches((prev) => {
            const updated = prev.filter((item) => item !== text);
            try {
                localStorage.setItem(RECENT_SEARCHES_KEY, JSON.stringify(updated));
            } catch {
                // ignore
            }
            return updated;
        });
    };

    // Clear all recent searches
    const clearAllRecentSearches = (e: ReactMouseEvent) => {
        e.stopPropagation();
        setRecentSearches([]);
        try {
            localStorage.removeItem(RECENT_SEARCHES_KEY);
        } catch {
            // ignore
        }
    };

    // Fetch live suggestions (0ms cache hit, otherwise debounced 80ms)
    useEffect(() => {
        const trimmed = query.trim();
        if (!trimmed) {
            setQueries([]);
            setRecommendedItems([]);
            setSelectedIndex(-1);
            return;
        }

        const cacheKey = trimmed.toLowerCase();
        const cached = searchSuggestionCache.get(cacheKey);
        if (cached) {
            setQueries(cached.queries);
            setRecommendedItems(cached.recommendedItems);
            setSelectedIndex(-1);
            return;
        }

        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const res = await axios.get(`${ECHO_API_BASE}/search/suggestions`, {
                    params: { q: trimmed },
                    signal: controller.signal,
                });
                const rawRecommended = Array.isArray(res.data?.recommendedItems)
                    ? res.data.recommendedItems
                    : [];
                const nextValue = {
                    queries: res.data?.queries || [],
                    recommendedItems: rawRecommended.filter(
                        (item: any) =>
                            item &&
                            item.type !== 'video' &&
                            !(item.type === 'song' && item.isVideoSong),
                    ),
                };
                cacheSearchSuggestion(cacheKey, nextValue);
                setQueries(nextValue.queries);
                setRecommendedItems(nextValue.recommendedItems);
                setSelectedIndex(-1);
            } catch (err) {
                if (axios.isCancel(err)) return;
                setQueries([]);
                setRecommendedItems([]);
            }
        }, 80);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [query]);

    // Handle clicks outside the container to dismiss dropdown
    useEffect(() => {
        const handleClickOutside = (event: MouseEvent) => {
            if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
                setDropdownOpen(false);
            }
        };

        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    const executeSearch = (searchVal: string) => {
        const trimmed = searchVal.trim();
        if (trimmed) {
            saveRecentSearch(trimmed);
            setDropdownOpen(false);
            navigate(`/search?query=${encodeURIComponent(trimmed)}`);
        } else if (isSearchRoute) {
            setDropdownOpen(false);
            navigate('/search');
        }
    };

    const handleSubmit = (e?: FormEvent) => {
        if (e) e.preventDefault();
        executeSearch(query);
    };

    const handleSelectQuery = (q: string) => {
        setQuery(q);
        executeSearch(q);
    };

    const handleSelectItem = (item: any) => {
        saveRecentSearch(item.title);
        setDropdownOpen(false);

        if (item.type === 'song') {
            const feishinSong = mapEchoSongToFeishinSong(item as EchoSongItem, 0);
            cacheEchoSongs([feishinSong]);
            addToQueueByType([feishinSong], Play.NOW, feishinSong.id, {
                contextId: feishinSong.id,
                contextName: feishinSong.name,
                seedSongId: feishinSong.id,
                type: 'song',
            });
        } else if (item.type === 'artist') {
            navigate(
                generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                    albumArtistId: item.id,
                }),
                {
                    state: {
                        item: mapEchoArtistToFeishinAlbumArtist(item as EchoArtistItem),
                    },
                },
            );
        } else if (item.type === 'album') {
            const targetId = item.id || item.browseId;
            navigate(
                generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                    albumId: targetId,
                }),
                {
                    state: {
                        item: mapEchoAlbumToFeishinAlbum({
                            ...(item as EchoAlbumItem),
                            browseId: item.browseId || targetId,
                            id: targetId,
                        }),
                    },
                },
            );
        } else if (item.type === 'playlist') {
            navigate(
                generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, {
                    playlistId: item.id,
                }),
                {
                    state: {
                        item: mapEchoPlaylistToFeishinPlaylist(item as EchoPlaylistItem),
                    },
                },
            );
        }
    };

    const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
        const val = e.target.value;
        setQuery(val);
        setDropdownOpen(true);
        if (isSearchRoute) {
            navigate(`/search?query=${encodeURIComponent(val)}`, { replace: true });
        }
    };

    const handleClear = () => {
        setQuery('');
        setQueries([]);
        setRecommendedItems([]);
        if (isSearchRoute) {
            navigate('/search', { replace: true });
        }
        inputRef.current?.focus();
    };

    // Build selectable items list for keyboard navigation
    const hasQuery = Boolean(query.trim());
    const totalSelectable = hasQuery
        ? recommendedItems.length + queries.length + 1 // +1 for "See all results"
        : recentSearches.length;

    const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
        if (!dropdownOpen) {
            if (e.key === 'ArrowDown') {
                e.preventDefault();
                setDropdownOpen(true);
            }
            return;
        }

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            if (totalSelectable > 0) {
                setSelectedIndex((prev) => (prev + 1) % totalSelectable);
            }
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            if (totalSelectable > 0) {
                setSelectedIndex((prev) => (prev <= 0 ? totalSelectable - 1 : prev - 1));
            }
        } else if (e.key === 'Escape') {
            e.preventDefault();
            setDropdownOpen(false);
            setSelectedIndex(-1);
        } else if (e.key === 'Enter') {
            if (selectedIndex >= 0 && selectedIndex < totalSelectable) {
                e.preventDefault();
                if (hasQuery) {
                    if (selectedIndex < recommendedItems.length) {
                        handleSelectItem(recommendedItems[selectedIndex]);
                    } else if (selectedIndex < recommendedItems.length + queries.length) {
                        const qIdx = selectedIndex - recommendedItems.length;
                        handleSelectQuery(queries[qIdx]);
                    } else {
                        // "See all results" selected
                        executeSearch(query);
                    }
                } else {
                    // Recent search selected
                    handleSelectQuery(recentSearches[selectedIndex]);
                }
            } else {
                handleSubmit(e);
            }
        }
    };

    const getItemSubtitle = (item: any): string => {
        const typeStr = item.type ? item.type.charAt(0).toUpperCase() + item.type.slice(1) : '';
        const artistStr = item.artists?.map((a: any) => a.name).join(', ') || '';
        const extra = item.year || item.subscriberCountText || '';

        const parts = [typeStr, artistStr, extra].filter(Boolean);
        return parts.join(' • ');
    };

    return (
        <div className={styles.barWrapper}>
            <button
                aria-label={t('common.back', 'Back')}
                className={styles.navButton}
                disabled={!historyNav.canGoBack}
                onClick={() => {
                    if (!historyNav.canGoBack) return;
                    setDropdownOpen(false);
                    navigate(-1);
                }}
                title={t('common.back', 'Back')}
                type="button"
            >
                <Icon icon="arrowLeft" size="sm" />
            </button>

            <div className={styles.container} data-tour="top-search" ref={containerRef}>
                <form className={styles.searchForm} onSubmit={handleSubmit} role="search">
                    <div className={styles.searchWrapper}>
                        <span className={styles.iconWrapper}>
                            <Icon icon="search" size="sm" />
                        </span>
                        <input
                            autoComplete="off"
                            className={styles.input}
                            onChange={handleChange}
                            onFocus={() => setDropdownOpen(true)}
                            onKeyDown={handleKeyDown}
                            placeholder={t(
                                'common.searchPlaceholder',
                                'Search songs, albums, artists...',
                            )}
                            ref={inputRef}
                            spellCheck={false}
                            type="text"
                            value={query}
                        />
                        {query.length > 0 && (
                            <button
                                className={styles.clearButton}
                                onClick={handleClear}
                                tabIndex={-1}
                                title={t('common.clear', 'Clear')}
                                type="button"
                            >
                                <Icon icon="x" size="xs" />
                            </button>
                        )}
                    </div>
                </form>

                {/* Suggestions & Typeahead Dropdown */}
                {dropdownOpen && (
                    <div className={styles.suggestionsDropdown}>
                        {hasQuery ? (
                            <>
                                {/* Direct Recommended Items (Songs / Artists / Albums) */}
                                {recommendedItems.length > 0 && (
                                    <>
                                        <div className={styles.sectionHeader}>
                                            <span>
                                                {t('page.search.topResults', 'Top Matches')}
                                            </span>
                                        </div>
                                        {recommendedItems.map((item, idx) => (
                                            <SuggestedRecommendationRow
                                                getSubtitle={getItemSubtitle}
                                                isSelected={selectedIndex === idx}
                                                item={item}
                                                key={`item-${item.id || idx}`}
                                                onSelect={handleSelectItem}
                                            />
                                        ))}
                                    </>
                                )}

                                {/* Divider between Recommended Items and Query Suggestions */}
                                {recommendedItems.length > 0 && queries.length > 0 && (
                                    <div className={styles.divider} />
                                )}

                                {/* Query Suggestions */}
                                {queries.length > 0 && (
                                    <>
                                        <div className={styles.sectionHeader}>
                                            <span>
                                                {t('page.search.suggestions', 'Suggestions')}
                                            </span>
                                        </div>
                                        {queries.map((q, idx) => {
                                            const overallIdx = recommendedItems.length + idx;
                                            const isSelected = selectedIndex === overallIdx;

                                            return (
                                                <div
                                                    className={`${styles.queryItem} ${isSelected ? styles.queryItemActive : ''}`}
                                                    key={`query-${q}`}
                                                    onClick={() => handleSelectQuery(q)}
                                                    role="button"
                                                    tabIndex={0}
                                                >
                                                    <span className={styles.queryIcon}>
                                                        <Icon icon="search" size="xs" />
                                                    </span>
                                                    <span className={styles.queryText}>{q}</span>
                                                    <Icon
                                                        icon="arrowUpToLine"
                                                        size="xs"
                                                        style={{
                                                            opacity: 0.4,
                                                            transform: 'rotate(45deg)',
                                                        }}
                                                    />
                                                </div>
                                            );
                                        })}
                                    </>
                                )}

                                {/* Bottom Row: See all results */}
                                <div
                                    className={`${styles.seeAllRow} ${selectedIndex === totalSelectable - 1 ? styles.seeAllRowActive : ''}`}
                                    onClick={() => executeSearch(query)}
                                    role="button"
                                    tabIndex={0}
                                >
                                    <span>
                                        {t('page.search.seeAll', 'See all results for')} &ldquo;
                                        {query}&rdquo;
                                    </span>
                                    <Icon icon="arrowRight" size="xs" />
                                </div>
                            </>
                        ) : (
                            /* Empty Query: Show Recent Searches */
                            <>
                                {recentSearches.length > 0 ? (
                                    <>
                                        <div className={styles.sectionHeader}>
                                            <span>
                                                {t('page.search.recentSearches', 'Recent Searches')}
                                            </span>
                                            <button
                                                className={styles.clearHistoryBtn}
                                                onClick={clearAllRecentSearches}
                                                type="button"
                                            >
                                                {t('common.clearAll', 'Clear all')}
                                            </button>
                                        </div>
                                        {recentSearches.map((term, idx) => {
                                            const isSelected = selectedIndex === idx;

                                            return (
                                                <div
                                                    className={`${styles.queryItem} ${isSelected ? styles.queryItemActive : ''}`}
                                                    key={`recent-${term}`}
                                                    onClick={() => handleSelectQuery(term)}
                                                    role="button"
                                                    tabIndex={0}
                                                >
                                                    <span className={styles.queryIcon}>
                                                        <Icon icon="duration" size="xs" />
                                                    </span>
                                                    <span className={styles.queryText}>{term}</span>
                                                    <button
                                                        aria-label="Remove search"
                                                        className={styles.removeHistoryItemBtn}
                                                        onClick={(e) => removeRecentSearch(e, term)}
                                                        title="Remove"
                                                        type="button"
                                                    >
                                                        <Icon icon="x" size="xs" />
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </>
                                ) : (
                                    <div
                                        style={{
                                            color: 'rgba(255, 255, 255, 0.4)',
                                            fontSize: '13px',
                                            padding: '12px 14px',
                                            textAlign: 'center',
                                        }}
                                    >
                                        {t(
                                            'page.search.prompt',
                                            'Type to search songs, albums, and artists',
                                        )}
                                    </div>
                                )}
                            </>
                        )}
                    </div>
                )}
            </div>

            <button
                aria-label={t('common.forward', 'Forward')}
                className={styles.navButton}
                disabled={!historyNav.canGoForward}
                onClick={() => {
                    if (!historyNav.canGoForward) return;
                    setDropdownOpen(false);
                    navigate(1);
                }}
                title={t('common.forward', 'Forward')}
                type="button"
            >
                <Icon icon="arrowRight" size="sm" />
            </button>
        </div>
    );
};

interface SuggestedRecommendationRowProps {
    getSubtitle: (item: any) => string;
    isSelected: boolean;
    item: any;
    onSelect: (item: any) => void;
}

const SuggestedRecommendationRow = ({
    getSubtitle,
    isSelected,
    item,
    onSelect,
}: SuggestedRecommendationRowProps) => {
    const isArtist = item.type === 'artist';
    const artistCover = useEchoArtistCover(isArtist ? item : null);
    const thumb = isArtist
        ? artistCover
        : upgradeThumbnailUrl(item.thumbnail) ||
          item.thumbnail ||
          (item.id ? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg` : '');

    return (
        <div
            className={`${styles.suggestionItem} ${isSelected ? styles.suggestionItemActive : ''}`}
            onClick={() => onSelect(item)}
            onMouseEnter={() => {
                if (isArtist) {
                    prefetchEchoArtistPage(item.id, item.title);
                } else if (item.type === 'album') {
                    prefetchEchoAlbumPage(item.id || item.browseId, thumb);
                } else if (item.type === 'playlist') {
                    prefetchEchoPlaylistPage(item.id, thumb);
                }
            }}
            role="button"
            tabIndex={0}
        >
            {thumb ? (
                <img
                    alt=""
                    className={`${styles.itemImage} ${isArtist ? styles.itemImageArtist : ''}`}
                    src={thumb}
                />
            ) : (
                <div
                    className={`${styles.itemImage} ${isArtist ? styles.itemImageArtist : ''}`}
                    style={{
                        alignItems: 'center',
                        display: 'flex',
                        justifyContent: 'center',
                    }}
                >
                    <Icon icon={isArtist ? 'user' : 'disc'} size="sm" />
                </div>
            )}
            <div className={styles.itemInfo}>
                <div className={styles.itemTitle}>{item.title}</div>
                <div className={styles.itemSubtitle}>{getSubtitle(item)}</div>
            </div>
            <span className={styles.typeBadge}>{item.type || 'Result'}</span>
        </div>
    );
};
