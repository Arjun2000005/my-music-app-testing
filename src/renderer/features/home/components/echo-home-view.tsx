import type { KeyboardEvent, MouseEvent } from 'react';

import { useDisclosure } from '@mantine/hooks';
import clsx from 'clsx';
import { FastAverageColor } from 'fast-average-color';
import isElectron from 'is-electron';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { generatePath, useNavigate } from 'react-router';

import {
    AuroraAuraStops,
    BanglePalette,
    buildAuraStopsFromRgb,
    buildBanglePaletteFromRgb,
    extractCoverAuraStopsFromPixels,
    extractCoverBanglePaletteFromPixels,
} from './audio-reactive-blobs-math';
import { AuroraBackground } from './aurora-background';
import { EchoAudioReactiveBlobs } from './echo-audio-reactive-blobs';
import styles from './echo-home-view.module.css';

import {
    EchoChartSection,
    EchoHomeSection,
    EchoMoodGenreItem,
    fetchEchoBrowsePage,
    fetchEchoChartsPage,
    fetchEchoExplorePage,
    fetchEchoHomePage,
    fetchEchoRelatedPage,
    getEchoAllPlaylistSongs,
    getEchoFavoriteSongsList,
    getEchoHiddenQuickPickIds,
    getEchoPlayHistory,
    hideEchoQuickPickSong,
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
    EchoYTItem,
    mapEchoAlbumToFeishinAlbum,
    mapEchoArtistToFeishinAlbumArtist,
    mapEchoPlaylistToFeishinPlaylist,
    mapEchoSongToFeishinSong,
    SERVER_ID_ECHO,
    upgradeThumbnailUrl,
} from '/@/renderer/api/echo/echo-data-adapter';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import {
    buildQuickPicksList,
    extractArtistsFromSongs,
    getTimeContext,
    HeroSpotlightItem,
    HOME_LANGUAGE_OPTIONS,
    interleaveLists,
    isAllLanguagesSelection,
    resolveExploreTargetsForLanguages,
    selectHeroSpotlightSongs,
    selectKeepListening,
    selectTasteSeeds,
} from '/@/renderer/features/home/utils/echo-home-engine';
import { fetchSquareSource } from '/@/renderer/features/player/components/kawarp-engine';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useCurrentServer,
    useFullScreenPlayerStore,
    usePlayerSong,
    usePlayerStatus,
} from '/@/renderer/store';
import { useAppTheme } from '/@/renderer/themes/use-app-theme';
import { Button } from '/@/shared/components/button/button';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { Modal } from '/@/shared/components/modal/modal';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';
import { resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

const LANGUAGE_STORAGE_KEY = 'echo_home_languages';
const USERNAME_STORAGE_KEY = 'echo_home_username';
const CACHED_OS_USER_STORAGE_KEY = 'echo_home_cached_os_user';
const MAX_USERNAME_LENGTH = 10;
const MAX_PALETTE_CACHE = 64;
const DEFAULT_AURORA_STOPS: AuroraAuraStops = ['#3b336b', '#4d448a', '#352e63'];

interface CoverVisuals {
    auraStops: AuroraAuraStops | null;
    palette: BanglePalette | null;
}

const coverVisualsCache = new Map<string, CoverVisuals>();

interface EchoHomeState {
    artists: EchoArtistItem[];
    heroSlides: HeroSpotlightItem[];
    jumpBackIn: Song[];
    madeForYou: MadeForYouEntry[];
    quickPicks: Song[];
}

type MadeForYouEntry =
    | {
          data: EchoAlbumItem;
          id: string;
          kind: 'album';
          subtitle: string;
          thumbnail: string;
          title: string;
      }
    | {
          data: EchoPlaylistItem;
          id: string;
          kind: 'playlist';
          subtitle: string;
          thumbnail: string;
          title: string;
      };

function extractPixelsFromDrawable(
    drawable: HTMLCanvasElement | HTMLImageElement | ImageBitmap,
): null | Uint8ClampedArray {
    if (drawable instanceof HTMLCanvasElement) {
        return drawable.getContext('2d')?.getImageData(0, 0, 32, 32).data ?? null;
    }

    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(drawable, 0, 0, 32, 32);
    return ctx.getImageData(0, 0, 32, 32).data;
}

function formatDisplayName(raw?: null | string): string {
    if (!raw) return '';
    const cleaned = raw.trim().replace(/[._-]+/g, ' ');
    if (!cleaned) return '';
    return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

async function sampleCoverVisuals(url: string): Promise<CoverVisuals | null> {
    const drawable = await fetchSquareSource(url, 32);
    try {
        const pixels = extractPixelsFromDrawable(drawable);
        if (!pixels) return null;
        return {
            auraStops: extractCoverAuraStopsFromPixels(pixels),
            palette: extractCoverBanglePaletteFromPixels(pixels),
        };
    } finally {
        if (typeof ImageBitmap !== 'undefined' && drawable instanceof ImageBitmap) {
            drawable.close();
        }
    }
}

function storeCachedVisuals(url: string, visuals: CoverVisuals) {
    if (coverVisualsCache.size >= MAX_PALETTE_CACHE) {
        const oldestKey = coverVisualsCache.keys().next().value;
        if (oldestKey !== undefined) {
            coverVisualsCache.delete(oldestKey);
        }
    }
    coverVisualsCache.set(url, visuals);
}

const EMPTY_HOME_STATE: EchoHomeState = {
    artists: [],
    heroSlides: [],
    jumpBackIn: [],
    madeForYou: [],
    quickPicks: [],
};

interface ArtworkProps {
    alt: string;
    className: string;
    fallbackIcon?: keyof typeof AppIcon;
    seed?: number;
    src?: null | string;
}

function dedupeArtists(artists: EchoArtistItem[], limit = 12): EchoArtistItem[] {
    const seen = new Set<string>();
    const out: EchoArtistItem[] = [];
    for (const artist of artists) {
        const nameKey = artist.title.trim().toLowerCase();
        const idKey = artist.id?.trim();
        if (!nameKey || seen.has(nameKey) || (idKey && seen.has(idKey))) {
            continue;
        }
        seen.add(nameKey);
        if (idKey) {
            seen.add(idKey);
        }
        out.push(artist);
        if (out.length >= limit) {
            break;
        }
    }
    return out;
}

function dedupeCollections(entries: MadeForYouEntry[], limit = 12): MadeForYouEntry[] {
    const seen = new Set<string>();
    const out: MadeForYouEntry[] = [];
    for (const entry of entries) {
        if (!entry.id || seen.has(entry.id)) {
            continue;
        }
        seen.add(entry.id);
        out.push(entry);
        if (out.length >= limit) {
            break;
        }
    }
    return out;
}

function dedupeSongs(songs: Song[], excludedIds: Set<string>): Song[] {
    const seen = new Set<string>();
    const out: Song[] = [];
    for (const song of songs) {
        const key = resolveSongVideoId(song) || song.id;
        if (!key || seen.has(key) || excludedIds.has(key) || excludedIds.has(song.id)) {
            continue;
        }
        seen.add(key);
        out.push(song);
    }
    return out;
}

function extractChartsData(
    sections: EchoChartSection[],
    selectedLanguages: string[],
    isAll: boolean,
): {
    artists: EchoArtistItem[];
    playlists: EchoPlaylistItem[];
} {
    const artists: EchoArtistItem[] = [];
    const playlists: EchoPlaylistItem[] = [];
    const matchTokens = selectedLanguages
        .map((id) => HOME_LANGUAGE_OPTIONS.find((opt) => opt.id === id))
        .filter((opt): opt is NonNullable<typeof opt> => Boolean(opt))
        .flatMap((opt) => [opt.chartMatch.toLowerCase(), opt.label.toLowerCase()]);

    for (const section of sections) {
        for (const item of section.items || []) {
            if (isAll && isArtistItem(item)) {
                artists.push(item);
                continue;
            }
            if (isPlaylistItem(item)) {
                if (isAll) {
                    playlists.push(item);
                } else {
                    const lowerTitle = item.title.toLowerCase();
                    if (matchTokens.some((token) => lowerTitle.includes(token))) {
                        playlists.push(item);
                    }
                }
            }
        }
    }

    return { artists, playlists };
}

function extractSectionsFromHomeResponse(sections: EchoHomeSection[]): {
    albums: EchoAlbumItem[];
    artists: EchoArtistItem[];
    playlists: EchoPlaylistItem[];
    songs: Song[];
} {
    const songs: Song[] = [];
    const playlists: EchoPlaylistItem[] = [];
    const albums: EchoAlbumItem[] = [];
    const artists: EchoArtistItem[] = [];

    for (const section of sections) {
        for (const item of section.items || []) {
            if (isSongItem(item)) {
                songs.push(mapEchoSongToFeishinSong(item, songs.length));
            } else if (isAlbumItem(item)) {
                albums.push(item);
            } else if (isPlaylistItem(item)) {
                playlists.push(item);
            } else if (isArtistItem(item)) {
                artists.push(item);
            }
        }
    }

    return { albums, artists, playlists, songs };
}

function isAlbumItem(item: EchoYTItem): item is EchoAlbumItem {
    return item.type === 'album' || ('browseId' in item && 'playlistId' in item);
}

function isArtistItem(item: EchoYTItem): item is EchoArtistItem {
    return (
        item.type === 'artist' || (!isSongItem(item) && !isAlbumItem(item) && !isPlaylistItem(item))
    );
}

function isPlaylistItem(item: EchoYTItem): item is EchoPlaylistItem {
    return (
        item.type === 'playlist' ||
        ('songCountText' in item && !('browseId' in item) && !('artists' in item))
    );
}

function isSongItem(item: EchoYTItem): item is EchoSongItem {
    return item.type === 'song' || ('artists' in item && !('browseId' in item));
}

function readStoredLanguages(): { hasSavedPreference: boolean; languages: string[] } {
    try {
        const raw = localStorage.getItem(LANGUAGE_STORAGE_KEY);
        if (raw === null) {
            return { hasSavedPreference: false, languages: ['all'] };
        }
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed) || parsed.length === 0) {
            return { hasSavedPreference: true, languages: ['all'] };
        }
        const validIds = new Set<string>(['all', ...HOME_LANGUAGE_OPTIONS.map((opt) => opt.id)]);
        const cleaned = parsed.filter(
            (id): id is string => typeof id === 'string' && validIds.has(id),
        );
        return {
            hasSavedPreference: true,
            languages: cleaned.length > 0 ? cleaned : ['all'],
        };
    } catch {
        return { hasSavedPreference: false, languages: ['all'] };
    }
}

function readStoredUsername(): { hasSavedUsername: boolean; username: string } {
    try {
        const raw = localStorage.getItem(USERNAME_STORAGE_KEY);
        if (raw === null) {
            return { hasSavedUsername: false, username: '' };
        }
        return {
            hasSavedUsername: true,
            username: raw.trim().slice(0, MAX_USERNAME_LENGTH),
        };
    } catch {
        return { hasSavedUsername: false, username: '' };
    }
}

function toAlbumEntry(album: EchoAlbumItem): MadeForYouEntry {
    const artistText = album.artists
        ?.map((artist) => artist.name)
        .filter(Boolean)
        .join(', ');
    const parts = [artistText || 'Album', album.year ? String(album.year) : null].filter(Boolean);
    return {
        data: album,
        id: `album:${album.browseId || album.id}`,
        kind: 'album',
        subtitle: parts.join(' - '),
        thumbnail: upgradeThumbnailUrl(album.thumbnail, 'square') || '',
        title: album.title,
    };
}

function toPlaylistEntry(
    playlist: EchoPlaylistItem,
    subtitleFallback = 'Updated today',
): MadeForYouEntry {
    const authorText = playlist.author?.name?.trim();
    const countText = playlist.songCountText?.trim();
    const parts = [authorText, countText].filter(Boolean);
    return {
        data: playlist,
        id: `playlist:${playlist.id}`,
        kind: 'playlist',
        subtitle: parts.length > 0 ? parts.join(' - ') : subtitleFallback,
        thumbnail: upgradeThumbnailUrl(playlist.thumbnail, 'square') || '',
        title: playlist.title,
    };
}

const HomeArtwork = memo(
    ({ alt, className, fallbackIcon = 'album', seed = 0, src }: ArtworkProps) => {
        const [failed, setFailed] = useState(false);

        useEffect(() => {
            setFailed(false);
        }, [src]);

        const normalizedUrl = src ? upgradeThumbnailUrl(src, 'square') : '';

        if (normalizedUrl && !failed) {
            return (
                <img
                    alt={alt}
                    className={clsx(styles.artworkImg, className)}
                    decoding="async"
                    loading="lazy"
                    onError={() => setFailed(true)}
                    src={normalizedUrl}
                />
            );
        }

        const hueA = (seed * 47) % 360;
        const hueB = (seed * 47 + 60) % 360;

        return (
            <span
                aria-hidden="true"
                className={clsx(styles.artworkFallback, className)}
                style={{
                    background: `radial-gradient(circle at 70% 30%, hsl(${hueB} 85% 65% / 45%) 0 22%, transparent 24%), linear-gradient(145deg, hsl(${hueA} 68% 48%), hsl(${hueB} 60% 18%))`,
                }}
            >
                <Icon icon={fallbackIcon} size="md" />
            </span>
        );
    },
);

HomeArtwork.displayName = 'HomeArtwork';

interface ArtistCardProps {
    artist: EchoArtistItem;
    index: number;
    onContextMenu: (event: MouseEvent<HTMLElement>, artist: EchoArtistItem) => void;
    onOpen: (artist: EchoArtistItem) => void;
}

const EchoHomeArtistCard = memo(({ artist, index, onContextMenu, onOpen }: ArtistCardProps) => {
    const resolvedCover = useEchoArtistCover(artist);

    useEffect(() => {
        if (!resolvedCover && artist.id && !artist.id.startsWith('artist_')) {
            prefetchEchoArtistPage(artist.id, artist.title);
        }
    }, [artist.id, artist.title, resolvedCover]);

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            onOpen(artist);
        }
    };

    const subtitle = artist.subscriberCountText?.trim() || 'Artist';

    return (
        <div
            className={clsx(styles.item, styles.round)}
            onClick={() => onOpen(artist)}
            onContextMenu={(event) => onContextMenu(event, artist)}
            onKeyDown={handleKeyDown}
            role="button"
            tabIndex={0}
        >
            <div className={styles.roundArtWrap}>
                <HomeArtwork
                    alt={artist.title}
                    className={styles.roundArt}
                    fallbackIcon="artist"
                    seed={index + 1}
                    src={resolvedCover}
                />
            </div>
            <b className={styles.itemTitle}>{artist.title}</b>
            <small className={styles.muted}>{subtitle}</small>
        </div>
    );
});

EchoHomeArtistCard.displayName = 'EchoHomeArtistCard';

export const EchoHomeView = memo(() => {
    const navigate = useNavigate();
    const player = usePlayer();
    const currentServer = useCurrentServer();
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const { mode: themeMode } = useAppTheme();
    const isFullScreenActive = useFullScreenPlayerStore(
        (state) => state.expanded || state.visualizerExpanded,
    );

    const [osUsername, setOsUsername] = useState<string>(() => {
        try {
            return localStorage.getItem(CACHED_OS_USER_STORAGE_KEY) || '';
        } catch {
            return '';
        }
    });

    useEffect(() => {
        if (!isElectron() || !window.api?.utils?.getSystemUsername) {
            return;
        }
        window.api.utils
            .getSystemUsername()
            .then((name) => {
                const formatted = formatDisplayName(name);
                if (formatted) {
                    setOsUsername(formatted);
                    try {
                        localStorage.setItem(CACHED_OS_USER_STORAGE_KEY, formatted);
                    } catch {
                        // ignore storage errors
                    }
                }
            })
            .catch(() => {});
    }, []);

    const initialUsername = useMemo(() => readStoredUsername(), []);
    const [savedUsername, setSavedUsername] = useState<string>(initialUsername.username);
    const [usernameDraft, setUsernameDraft] = useState<string>('');
    const [nameModalOpened, nameModalHandlers] = useDisclosure(!initialUsername.hasSavedUsername);

    const initialStored = useMemo(() => readStoredLanguages(), []);
    const [selectedLanguages, setSelectedLanguages] = useState<string[]>(initialStored.languages);
    const [draftLanguages, setDraftLanguages] = useState<string[]>(initialStored.languages);
    const [languageModalOpened, languageModalHandlers] = useDisclosure(
        !initialStored.hasSavedPreference,
    );

    const [homeState, setHomeState] = useState<EchoHomeState>(EMPTY_HOME_STATE);
    const [heroIndex, setHeroIndex] = useState(0);
    const [isLoading, setIsLoading] = useState(true);
    const [isRadioBusy, setIsRadioBusy] = useState(false);
    const [favoriteMap, setFavoriteMap] = useState<Record<string, boolean>>(() => {
        const map: Record<string, boolean> = {};
        for (const fav of getEchoFavoriteSongsList()) {
            const key = resolveSongVideoId(fav) || fav.id;
            if (key) map[key] = true;
            if (fav.id) map[fav.id] = true;
        }
        return map;
    });

    const loadGenerationRef = useRef(0);
    const timeContext = useMemo(() => getTimeContext(), []);
    const isPlaying = playerStatus === PlayerStatus.PLAYING;

    const isSongFavorited = useCallback(
        (song: Song): boolean => {
            const key = resolveSongVideoId(song) || song.id;
            return Boolean(favoriteMap[song.id] || (key && favoriteMap[key]) || song.userFavorite);
        },
        [favoriteMap],
    );

    const isSongActiveTrack = useCallback(
        (song: Song): boolean => {
            if (!currentSong) return false;
            const targetKey = resolveSongVideoId(song) || song.id;
            const currentKey = resolveSongVideoId(currentSong) || currentSong.id;
            return currentSong.id === song.id || Boolean(targetKey && targetKey === currentKey);
        },
        [currentSong],
    );

    const isSongCurrentlyPlaying = useCallback(
        (song: Song): boolean => {
            return isPlaying && isSongActiveTrack(song);
        },
        [isPlaying, isSongActiveTrack],
    );

    const loadHomeFeed = useCallback(
        async (languagesToLoad: string[]) => {
            const generation = ++loadGenerationRef.current;
            setIsLoading(true);

            try {
                const allMode = isAllLanguagesSelection(languagesToLoad);
                const favorites = getEchoFavoriteSongsList();
                const history = getEchoPlayHistory();
                const playlistSongs = getEchoAllPlaylistSongs();
                const hiddenIds = new Set(getEchoHiddenQuickPickIds());

                const [exploreRes, chartsRes, homeRes] = await Promise.all([
                    fetchEchoExplorePage().catch(() => null),
                    fetchEchoChartsPage().catch(() => null),
                    allMode ? fetchEchoHomePage().catch(() => null) : Promise.resolve(null),
                ]);

                if (generation !== loadGenerationRef.current) return;

                const chartsData = extractChartsData(
                    chartsRes?.sections || [],
                    languagesToLoad,
                    allMode,
                );

                if (allMode) {
                    let allHomeSections = homeRes?.sections || [];
                    if (allHomeSections.length < 4 && homeRes?.continuation) {
                        const cont = await fetchEchoHomePage({
                            continuation: homeRes.continuation,
                        }).catch(() => null);
                        if (generation !== loadGenerationRef.current) return;
                        if (cont?.sections?.length) {
                            allHomeSections = [...allHomeSections, ...cont.sections];
                        }
                    }

                    const extracted = extractSectionsFromHomeResponse(allHomeSections);
                    const editorialSongs = dedupeSongs(extracted.songs, hiddenIds);

                    const seeds = selectTasteSeeds({
                        favorites,
                        history,
                        limit: 2,
                        playlistSongs,
                        timeOfDay: timeContext.timeOfDay,
                    });

                    let relatedSongs: Song[] = [];
                    if (seeds.length > 0) {
                        const firstSeedId = resolveSongVideoId(seeds[0]) || seeds[0].id;
                        if (firstSeedId) {
                            const relatedRes = await fetchEchoRelatedPage(firstSeedId).catch(
                                () => null,
                            );
                            if (generation !== loadGenerationRef.current) return;
                            if (relatedRes?.sections?.length) {
                                relatedSongs = extractSectionsFromHomeResponse(
                                    relatedRes.sections,
                                ).songs;
                            }
                        }
                    }

                    const jumpCandidates = selectKeepListening({
                        history,
                        limit: 8,
                    });
                    const jumpBackIn = dedupeSongs(jumpCandidates, hiddenIds).slice(0, 8);

                    const heroSlides = selectHeroSpotlightSongs({
                        discoveredSongs: editorialSongs,
                        excludedIds: hiddenIds,
                        librarySongs: [...favorites, ...playlistSongs],
                        limit: 5,
                        recentSongs: history.map((entry) => entry.song),
                    });

                    const jumpExcluded = new Set<string>(hiddenIds);
                    for (const song of jumpBackIn) {
                        const key = resolveSongVideoId(song) || song.id;
                        if (key) jumpExcluded.add(key);
                    }

                    const quickPicks = buildQuickPicksList({
                        editorialSongs,
                        excludedIds: jumpExcluded,
                        favorites,
                        history,
                        limit: 12,
                        playlistSongs,
                        relatedSongs,
                    });

                    const madeForYou = dedupeCollections(
                        [
                            ...extracted.playlists.map((pl) => toPlaylistEntry(pl)),
                            ...chartsData.playlists.map((pl) =>
                                toPlaylistEntry(pl, 'Chart playlist'),
                            ),
                            ...extracted.albums.map((alb) => toAlbumEntry(alb)),
                            ...(exploreRes?.newReleaseAlbums || []).map((alb) => toAlbumEntry(alb)),
                        ],
                        12,
                    );

                    const artists = dedupeArtists(
                        [
                            ...extracted.artists,
                            ...chartsData.artists,
                            ...extractArtistsFromSongs(
                                [...jumpBackIn, ...quickPicks, ...editorialSongs],
                                12,
                            ),
                        ],
                        12,
                    );

                    setHeroIndex(0);
                    setHomeState({
                        artists,
                        heroSlides,
                        jumpBackIn,
                        madeForYou,
                        quickPicks,
                    });
                    return;
                }

                // Specific language(s) branch: fetch dedicated mood & genre language browse feeds
                const moodItems: EchoMoodGenreItem[] = (exploreRes?.moodAndGenres || []).flatMap(
                    (category) => category.items || [],
                );
                const targets = resolveExploreTargetsForLanguages(languagesToLoad, moodItems);

                const browseResponses = await Promise.all(
                    targets.map((target) =>
                        fetchEchoBrowsePage({
                            browseId: target.browseId,
                            params: target.params,
                        }).catch(() => null),
                    ),
                );
                if (generation !== loadGenerationRef.current) return;

                const perLanguageSongs: Song[][] = [];
                const perLanguageCollections: MadeForYouEntry[][] = [];

                for (const response of browseResponses) {
                    if (!response?.sections?.length) continue;
                    const parsed = extractSectionsFromHomeResponse(response.sections);
                    if (parsed.songs.length > 0) {
                        perLanguageSongs.push(parsed.songs);
                    }
                    const collections: MadeForYouEntry[] = [
                        ...parsed.playlists.map((pl) => toPlaylistEntry(pl)),
                        ...parsed.albums.map((alb) => toAlbumEntry(alb)),
                    ];
                    if (collections.length > 0) {
                        perLanguageCollections.push(collections);
                    }
                }

                const languageSongs = dedupeSongs(interleaveLists(perLanguageSongs), hiddenIds);

                let relatedLangSongs: Song[] = [];
                const topLangSong = languageSongs[0];
                const topLangVideoId = topLangSong
                    ? resolveSongVideoId(topLangSong) || topLangSong.id
                    : '';
                if (topLangVideoId) {
                    const relatedRes = await fetchEchoRelatedPage(topLangVideoId).catch(() => null);
                    if (generation !== loadGenerationRef.current) return;
                    if (relatedRes?.sections?.length) {
                        relatedLangSongs = dedupeSongs(
                            extractSectionsFromHomeResponse(relatedRes.sections).songs,
                            hiddenIds,
                        );
                    }
                }

                const languagePool = [...languageSongs, ...relatedLangSongs];
                const languageSongIds = new Set(
                    languagePool.map((song) => resolveSongVideoId(song) || song.id).filter(Boolean),
                );
                const languageArtistIds = new Set(
                    languagePool
                        .flatMap((song) => song.artists.map((artist) => artist.id))
                        .filter((id): id is string => Boolean(id)),
                );
                const matchingHistoryEntries = history.filter((entry) => {
                    const key = resolveSongVideoId(entry.song) || entry.song.id;
                    if (languageSongIds.has(key)) return true;
                    return entry.song.artists.some(
                        (artist) => artist.id && languageArtistIds.has(artist.id),
                    );
                });
                const matchingHistorySongs = selectKeepListening({
                    history: matchingHistoryEntries,
                    limit: 8,
                });

                const jumpBackIn = dedupeSongs(matchingHistorySongs, hiddenIds).slice(0, 8);

                const heroSlides = selectHeroSpotlightSongs({
                    discoveredSongs: languageSongs,
                    excludedIds: hiddenIds,
                    librarySongs: matchingHistorySongs,
                    limit: 5,
                    recentSongs: matchingHistorySongs,
                });

                const quickExcluded = new Set<string>(hiddenIds);
                if (languageSongs.length >= 16) {
                    for (const song of jumpBackIn) {
                        const key = resolveSongVideoId(song) || song.id;
                        if (key) quickExcluded.add(key);
                    }
                }

                const quickPicks = dedupeSongs(
                    [...relatedLangSongs.slice(0, 4), ...languageSongs],
                    quickExcluded,
                ).slice(0, 12);

                const interleavedCollections = interleaveLists(perLanguageCollections);
                const madeForYou = dedupeCollections(
                    [
                        ...interleavedCollections,
                        ...chartsData.playlists.map((pl) => toPlaylistEntry(pl, 'Language chart')),
                    ],
                    12,
                );

                const artists = dedupeArtists(
                    extractArtistsFromSongs(
                        [...languageSongs, ...quickPicks, ...relatedLangSongs],
                        12,
                    ),
                    12,
                );

                setHeroIndex(0);
                setHomeState({
                    artists,
                    heroSlides,
                    jumpBackIn,
                    madeForYou,
                    quickPicks,
                });
            } finally {
                if (generation === loadGenerationRef.current) {
                    setIsLoading(false);
                }
            }
        },
        [timeContext.timeOfDay],
    );

    useEffect(() => {
        void loadHomeFeed(selectedLanguages);
    }, [loadHomeFeed, selectedLanguages]);

    const handlePlaySongs = useCallback(
        (songs: Song[], startSongId?: string) => {
            if (songs.length === 0) return;
            const target = startSongId ? songs.find((s) => s.id === startSongId) : songs[0];

            if (target && isSongActiveTrack(target)) {
                if (isPlaying) {
                    player.mediaPause();
                } else {
                    player.mediaPlay();
                }
                return;
            }

            player.addToQueueByData(songs, Play.NOW, target?.id || songs[0].id);
        },
        [isPlaying, isSongActiveTrack, player],
    );

    const handleStartRadio = useCallback(
        async (seedSong: Song) => {
            if (isRadioBusy) return;
            setIsRadioBusy(true);
            try {
                const videoId = resolveSongVideoId(seedSong) || seedSong.id;
                const relatedRes = videoId
                    ? await fetchEchoRelatedPage(videoId).catch(() => null)
                    : null;
                const relatedSongs = relatedRes?.sections?.length
                    ? extractSectionsFromHomeResponse(relatedRes.sections).songs
                    : [];
                const queue = dedupeSongs(
                    [seedSong, ...relatedSongs, ...homeState.quickPicks],
                    new Set(),
                );
                player.addToQueueByData(
                    queue.length > 0 ? queue : [seedSong],
                    Play.NOW,
                    seedSong.id,
                );
            } finally {
                setIsRadioBusy(false);
            }
        },
        [homeState.quickPicks, isRadioBusy, player],
    );

    const handleToggleFavorite = useCallback((event: MouseEvent, song: Song) => {
        event.stopPropagation();
        const isNowFavorite = toggleEchoFavoriteSong(song);
        const key = resolveSongVideoId(song) || song.id;
        setFavoriteMap((prev) => ({
            ...prev,
            ...(key ? { [key]: isNowFavorite } : {}),
            [song.id]: isNowFavorite,
        }));
    }, []);

    const handleHideQuickPick = useCallback((event: MouseEvent, song: Song) => {
        event.stopPropagation();
        hideEchoQuickPickSong(song.id);
        setHomeState((prev) => ({
            ...prev,
            quickPicks: prev.quickPicks.filter((s) => s.id !== song.id),
        }));
    }, []);

    const handleSongContextMenu = useCallback((event: MouseEvent<HTMLElement>, song: Song) => {
        event.preventDefault();
        ContextMenuController.call({
            cmd: {
                items: [song],
                type: LibraryItem.SONG,
            },
            event,
        });
    }, []);

    const handleOpenMadeForYou = useCallback(
        (entry: MadeForYouEntry) => {
            if (entry.kind === 'album') {
                const album = mapEchoAlbumToFeishinAlbum(entry.data);
                prefetchEchoAlbumPage(album.id, entry.thumbnail);
                navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: album.id }), {
                    state: { item: album },
                });
                return;
            }
            const playlist = mapEchoPlaylistToFeishinPlaylist(entry.data);
            prefetchEchoPlaylistPage(playlist.id, entry.thumbnail);
            navigate(generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, { playlistId: playlist.id }), {
                state: { item: playlist },
            });
        },
        [navigate],
    );

    const handlePlayMadeForYou = useCallback(
        (event: MouseEvent, entry: MadeForYouEntry) => {
            event.stopPropagation();
            if (entry.kind === 'album') {
                const album = mapEchoAlbumToFeishinAlbum(entry.data);
                player.addToQueueByFetch(SERVER_ID_ECHO, [album.id], LibraryItem.ALBUM, Play.NOW);
                return;
            }
            player.addToQueueByFetch(
                SERVER_ID_ECHO,
                [entry.data.id],
                LibraryItem.PLAYLIST,
                Play.NOW,
            );
        },
        [player],
    );

    const handleMadeForYouContextMenu = useCallback(
        (event: MouseEvent<HTMLElement>, entry: MadeForYouEntry) => {
            event.preventDefault();
            if (entry.kind === 'album') {
                ContextMenuController.call({
                    cmd: {
                        items: [mapEchoAlbumToFeishinAlbum(entry.data)],
                        type: LibraryItem.ALBUM,
                    },
                    event,
                });
                return;
            }
            ContextMenuController.call({
                cmd: {
                    items: [mapEchoPlaylistToFeishinPlaylist(entry.data)],
                    type: LibraryItem.PLAYLIST,
                },
                event,
            });
        },
        [],
    );

    const handleOpenArtist = useCallback(
        (artist: EchoArtistItem) => {
            const albumArtist = mapEchoArtistToFeishinAlbumArtist(artist);
            prefetchEchoArtistPage(artist.id, artist.title);
            navigate(
                generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                    albumArtistId: albumArtist.id,
                }),
                { state: { item: albumArtist } },
            );
        },
        [navigate],
    );

    const handleArtistContextMenu = useCallback(
        (event: MouseEvent<HTMLElement>, artist: EchoArtistItem) => {
            event.preventDefault();
            ContextMenuController.call({
                cmd: {
                    items: [mapEchoArtistToFeishinAlbumArtist(artist)],
                    type: LibraryItem.ALBUM_ARTIST,
                },
                event,
            });
        },
        [],
    );

    const handleToggleDraftLanguage = useCallback((langId: string) => {
        if (langId === 'all') {
            setDraftLanguages(['all']);
            return;
        }
        setDraftLanguages((prev) => {
            const withoutAll = prev.filter((id) => id !== 'all');
            if (withoutAll.includes(langId)) {
                const next = withoutAll.filter((id) => id !== langId);
                return next.length > 0 ? next : ['all'];
            }
            return [...withoutAll, langId];
        });
    }, []);

    const handleSaveLanguages = useCallback(() => {
        const next = draftLanguages.length > 0 ? draftLanguages : ['all'];
        try {
            localStorage.setItem(LANGUAGE_STORAGE_KEY, JSON.stringify(next));
        } catch {
            // ignore storage errors
        }
        setSelectedLanguages(next);
        languageModalHandlers.close();
    }, [draftLanguages, languageModalHandlers]);

    const handleCloseLanguageModal = useCallback(() => {
        try {
            if (localStorage.getItem(LANGUAGE_STORAGE_KEY) === null) {
                localStorage.setItem(LANGUAGE_STORAGE_KEY, JSON.stringify(selectedLanguages));
            }
        } catch {
            // ignore storage errors
        }
        languageModalHandlers.close();
    }, [languageModalHandlers, selectedLanguages]);

    const handleSaveUsername = useCallback(() => {
        const trimmed = usernameDraft.trim().slice(0, MAX_USERNAME_LENGTH);
        if (!trimmed) {
            return;
        }
        try {
            localStorage.setItem(USERNAME_STORAGE_KEY, trimmed);
        } catch {
            // ignore storage errors
        }
        setSavedUsername(trimmed);
        nameModalHandlers.close();
    }, [nameModalHandlers, usernameDraft]);

    const handleCloseNameModal = useCallback(() => {
        try {
            if (localStorage.getItem(USERNAME_STORAGE_KEY) === null) {
                localStorage.setItem(USERNAME_STORAGE_KEY, '');
            }
        } catch {
            // ignore storage errors
        }
        nameModalHandlers.close();
    }, [nameModalHandlers]);

    const activeHero =
        homeState.heroSlides.length > 0
            ? homeState.heroSlides[heroIndex % homeState.heroSlides.length]
            : null;
    const isHeroPlaying = activeHero ? isSongCurrentlyPlaying(activeHero.song) : false;

    const serverUsername =
        currentServer?.username && currentServer.username.toLowerCase() !== 'echo'
            ? formatDisplayName(currentServer.username)
            : '';
    const displayName = savedUsername || serverUsername || osUsername || 'Listener';

    const playingSongCoverUrl = useItemImageUrl({
        id: currentSong?.imageId || undefined,
        imageUrl: currentSong?.imageUrl,
        itemType: LibraryItem.SONG,
        serverId: currentSong?._serverId,
        type: 'itemCard',
    });

    const ambientCoverUrl = useMemo(() => {
        const rawUrl =
            playingSongCoverUrl ||
            activeHero?.song.imageUrl ||
            homeState.jumpBackIn[0]?.imageUrl ||
            homeState.quickPicks[0]?.imageUrl ||
            null;
        if (!rawUrl) return null;
        return upgradeThumbnailUrl(rawUrl, 'square') || rawUrl;
    }, [
        activeHero?.song.imageUrl,
        homeState.jumpBackIn,
        homeState.quickPicks,
        playingSongCoverUrl,
    ]);

    const [coverVisuals, setCoverVisuals] = useState<CoverVisuals | null>(null);

    useEffect(() => {
        if (!ambientCoverUrl) {
            setCoverVisuals(null);
            return;
        }

        const cached = coverVisualsCache.get(ambientCoverUrl);
        if (cached) {
            setCoverVisuals(cached);
            return;
        }

        let cancelled = false;
        const fac = new FastAverageColor();

        const extractDominantColor = async () => {
            try {
                const visuals = await sampleCoverVisuals(ambientCoverUrl);
                if (!cancelled && visuals && (visuals.palette || visuals.auraStops)) {
                    storeCachedVisuals(ambientCoverUrl, visuals);
                    setCoverVisuals(visuals);
                    return;
                }
            } catch {
                // Fall back to FastAverageColor if pixel canvas extraction fails
            }

            if (cancelled) return;

            try {
                const fallbackResult = await fac.getColorAsync(ambientCoverUrl, {
                    algorithm: 'dominant',
                    ignoredColor: [
                        [255, 255, 255, 255, 75],
                        [0, 0, 0, 255, 35],
                        [0, 0, 0, 0, 40],
                    ],
                    mode: 'speed',
                });
                const fallbackVisuals: CoverVisuals = {
                    auraStops: buildAuraStopsFromRgb(fallbackResult.rgb),
                    palette: buildBanglePaletteFromRgb(fallbackResult.rgb),
                };
                if (!cancelled && (fallbackVisuals.palette || fallbackVisuals.auraStops)) {
                    storeCachedVisuals(ambientCoverUrl, fallbackVisuals);
                    setCoverVisuals(fallbackVisuals);
                }
            } catch {
                // Keep previous visuals or default until a cover resolves cleanly
            }
        };

        void extractDominantColor();

        return () => {
            cancelled = true;
            fac.destroy();
        };
    }, [ambientCoverUrl]);

    const resolvedVisuals =
        (ambientCoverUrl ? coverVisualsCache.get(ambientCoverUrl) : undefined) ?? coverVisuals;
    const auroraStops = resolvedVisuals?.auraStops ?? DEFAULT_AURORA_STOPS;

    return (
        <main className={styles.main}>
            <div aria-hidden="true" className={styles.heroBackdrop}>
                <AuroraBackground
                    amplitude={0.85}
                    blend={0.55}
                    brightness={themeMode === 'light' ? 0.92 : 0.86}
                    className={styles.heroAurora}
                    colorStops={auroraStops}
                    direction="top"
                    dpr={0.85}
                    glow={0.52}
                    height={0.38}
                    intro={false}
                    layers={2}
                    lightMode={themeMode === 'light'}
                    mouseInteraction={false}
                    opacity={themeMode === 'light' ? 0.62 : 0.92}
                    paused={isFullScreenActive}
                    scale={1}
                    speed={0.85}
                />
            </div>
            <header className={styles.header}>
                <div className={styles.welcomeBlock}>
                    <p className={styles.welcomeLabel}>{timeContext.greeting}</p>
                    <h1 className={styles.userName}>{displayName}</h1>
                </div>
                <div className={styles.headerVisual}>
                    <EchoAudioReactiveBlobs palette={resolvedVisuals?.palette ?? null} />
                </div>
            </header>

            {isLoading &&
            homeState.jumpBackIn.length === 0 &&
            homeState.quickPicks.length === 0 &&
            !activeHero ? (
                <div className={styles.loadingState}>
                    <Spinner container />
                </div>
            ) : (
                <>
                    {homeState.jumpBackIn.length > 0 && (
                        <section className={styles.section}>
                            <h2 className={styles.sectionTitle}>Jump back in</h2>
                            <div className={styles.jumpList}>
                                {homeState.jumpBackIn.map((song, idx) => {
                                    const active = isSongActiveTrack(song);
                                    const playing = active && isPlaying;
                                    return (
                                        <button
                                            className={styles.tile}
                                            key={song.id}
                                            onClick={() =>
                                                handlePlaySongs(homeState.jumpBackIn, song.id)
                                            }
                                            onContextMenu={(e) => handleSongContextMenu(e, song)}
                                            type="button"
                                        >
                                            <HomeArtwork
                                                alt={song.name}
                                                className={styles.tileArt}
                                                seed={idx}
                                                src={song.imageUrl}
                                            />
                                            <span
                                                className={clsx(
                                                    styles.tileText,
                                                    active && styles.activeTileText,
                                                )}
                                            >
                                                {song.name}
                                            </span>
                                            {active && (
                                                <span
                                                    aria-hidden="true"
                                                    className={clsx(
                                                        styles.playingEq,
                                                        !playing && styles.playingEqPaused,
                                                    )}
                                                >
                                                    <span className={styles.playingEqBar} />
                                                    <span className={styles.playingEqBar} />
                                                    <span className={styles.playingEqBar} />
                                                    <span className={styles.playingEqBar} />
                                                </span>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        </section>
                    )}

                    {activeHero && (
                        <section className={styles.hero}>
                            {activeHero.song.imageUrl && (
                                <img
                                    alt=""
                                    aria-hidden="true"
                                    className={styles.heroBackdropImg}
                                    src={
                                        upgradeThumbnailUrl(activeHero.song.imageUrl, 'square') ||
                                        ''
                                    }
                                />
                            )}
                            <div aria-hidden="true" className={styles.heroScrim} />
                            <div className={styles.heroArtWrap}>
                                <HomeArtwork
                                    alt={activeHero.song.name}
                                    className={styles.heroArt}
                                    seed={heroIndex + 6}
                                    src={activeHero.song.imageUrl}
                                />
                            </div>
                            <div className={styles.heroContent}>
                                <span className={styles.heroBadge}>{activeHero.badge}</span>
                                <h2 className={styles.heroTitle}>{activeHero.song.name}</h2>
                                <p className={styles.heroSubtitle}>
                                    {activeHero.song.artistName || 'Echo Music'}
                                    {isAllLanguagesSelection(selectedLanguages)
                                        ? ' - Picked for your listening mood.'
                                        : ` - Top pick in ${
                                              selectedLanguages
                                                  .map(
                                                      (id) =>
                                                          HOME_LANGUAGE_OPTIONS.find(
                                                              (opt) => opt.id === id,
                                                          )?.label,
                                                  )
                                                  .filter(Boolean)
                                                  .slice(0, 2)
                                                  .join(', ') || 'your languages'
                                          }.`}
                                </p>
                                <div className={styles.heroActions}>
                                    <button
                                        className={clsx(styles.heroPlayButton, styles.pri)}
                                        onClick={() =>
                                            handlePlaySongs(
                                                homeState.heroSlides.map((slide) => slide.song),
                                                activeHero.song.id,
                                            )
                                        }
                                        type="button"
                                    >
                                        <Icon
                                            icon={isHeroPlaying ? 'mediaPause' : 'mediaPlay'}
                                            size="sm"
                                        />
                                        <span>{isHeroPlaying ? 'Pause' : 'Play now'}</span>
                                    </button>
                                    <button
                                        className={styles.heroSecondaryButton}
                                        disabled={isRadioBusy}
                                        onClick={() => void handleStartRadio(activeHero.song)}
                                        type="button"
                                    >
                                        <Icon icon="radio" size="sm" />
                                        <span>Start radio</span>
                                    </button>
                                    <button
                                        aria-label="Favorite spotlight song"
                                        className={clsx(
                                            styles.heroIconButton,
                                            isSongFavorited(activeHero.song) &&
                                                styles.favoritedIcon,
                                        )}
                                        onClick={(e) => handleToggleFavorite(e, activeHero.song)}
                                        type="button"
                                    >
                                        <Icon
                                            fill={
                                                isSongFavorited(activeHero.song)
                                                    ? 'primary'
                                                    : undefined
                                            }
                                            icon="favorite"
                                            size="sm"
                                        />
                                    </button>
                                    {homeState.heroSlides.length > 1 && (
                                        <div className={styles.heroPager}>
                                            <button
                                                aria-label="Previous spotlight"
                                                className={styles.heroIconButton}
                                                onClick={() =>
                                                    setHeroIndex(
                                                        (prev) =>
                                                            (prev -
                                                                1 +
                                                                homeState.heroSlides.length) %
                                                            homeState.heroSlides.length,
                                                    )
                                                }
                                                type="button"
                                            >
                                                <Icon icon="arrowLeftS" size="sm" />
                                            </button>
                                            <button
                                                aria-label="Next spotlight"
                                                className={styles.heroIconButton}
                                                onClick={() =>
                                                    setHeroIndex(
                                                        (prev) =>
                                                            (prev + 1) %
                                                            homeState.heroSlides.length,
                                                    )
                                                }
                                                type="button"
                                            >
                                                <Icon icon="arrowRightS" size="sm" />
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </section>
                    )}

                    {homeState.quickPicks.length > 0 && (
                        <section className={styles.section}>
                            <div className={styles.sectionHeader}>
                                <h2 className={styles.sectionTitle}>Quick picks</h2>
                                <button
                                    className={styles.sectionAction}
                                    onClick={() => handlePlaySongs(homeState.quickPicks)}
                                    type="button"
                                >
                                    <Icon icon="mediaPlay" size="xs" />
                                    <span>Play all</span>
                                </button>
                            </div>
                            <div className={styles.list}>
                                {homeState.quickPicks.map((song, idx) => {
                                    const playing = isSongCurrentlyPlaying(song);
                                    const favorited = isSongFavorited(song);
                                    return (
                                        <div
                                            className={clsx(
                                                styles.row,
                                                playing && styles.activeRow,
                                            )}
                                            key={song.id}
                                            onClick={() =>
                                                handlePlaySongs(homeState.quickPicks, song.id)
                                            }
                                            onContextMenu={(e) => handleSongContextMenu(e, song)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter' || e.key === ' ') {
                                                    e.preventDefault();
                                                    handlePlaySongs(homeState.quickPicks, song.id);
                                                }
                                            }}
                                            role="button"
                                            tabIndex={0}
                                        >
                                            <HomeArtwork
                                                alt={song.name}
                                                className={styles.rowArt}
                                                seed={idx + 3}
                                                src={song.imageUrl}
                                            />
                                            <span className={styles.rowMeta}>
                                                <b className={styles.rowTitle}>{song.name}</b>
                                                <small className={styles.muted}>
                                                    {song.artistName || 'Unknown artist'}
                                                </small>
                                            </span>
                                            <div className={styles.rowActions}>
                                                <button
                                                    aria-label={
                                                        favorited ? 'Unfavorite' : 'Favorite'
                                                    }
                                                    className={clsx(
                                                        styles.rowIconButton,
                                                        favorited && styles.favoritedIcon,
                                                    )}
                                                    onClick={(e) => handleToggleFavorite(e, song)}
                                                    type="button"
                                                >
                                                    <Icon
                                                        fill={favorited ? 'primary' : undefined}
                                                        icon="favorite"
                                                        size="xs"
                                                    />
                                                </button>
                                                <button
                                                    aria-label="Hide from quick picks"
                                                    className={styles.rowIconButton}
                                                    onClick={(e) => handleHideQuickPick(e, song)}
                                                    type="button"
                                                >
                                                    <Icon icon="x" size="xs" />
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </section>
                    )}

                    {homeState.madeForYou.length > 0 && (
                        <section className={styles.section}>
                            <h2 className={styles.sectionTitle}>Made for you</h2>
                            <div className={styles.grid}>
                                {homeState.madeForYou.map((entry, idx) => (
                                    <div
                                        className={styles.item}
                                        key={entry.id}
                                        onClick={() => handleOpenMadeForYou(entry)}
                                        onContextMenu={(e) => handleMadeForYouContextMenu(e, entry)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                handleOpenMadeForYou(entry);
                                            }
                                        }}
                                        role="button"
                                        tabIndex={0}
                                    >
                                        <div className={styles.cardArtWrap}>
                                            <HomeArtwork
                                                alt={entry.title}
                                                className={styles.itemArt}
                                                fallbackIcon={
                                                    entry.kind === 'playlist' ? 'playlist' : 'album'
                                                }
                                                seed={idx + 2}
                                                src={entry.thumbnail}
                                            />
                                            <button
                                                aria-label={`Play ${entry.title}`}
                                                className={styles.cardPlayOverlay}
                                                onClick={(e) => handlePlayMadeForYou(e, entry)}
                                                type="button"
                                            >
                                                <Icon icon="mediaPlay" size="sm" />
                                            </button>
                                        </div>
                                        <b className={styles.itemTitle}>{entry.title}</b>
                                        <small className={styles.muted}>{entry.subtitle}</small>
                                    </div>
                                ))}
                            </div>
                        </section>
                    )}

                    {homeState.artists.length > 0 && (
                        <section className={styles.section}>
                            <h2 className={styles.sectionTitle}>Your artists</h2>
                            <div className={styles.grid}>
                                {homeState.artists.map((artist, idx) => (
                                    <EchoHomeArtistCard
                                        artist={artist}
                                        index={idx}
                                        key={artist.id || artist.title}
                                        onContextMenu={handleArtistContextMenu}
                                        onOpen={handleOpenArtist}
                                    />
                                ))}
                            </div>
                        </section>
                    )}
                </>
            )}

            <Modal
                handlers={{
                    close: handleCloseNameModal,
                    open: nameModalHandlers.open,
                    toggle: nameModalHandlers.toggle,
                }}
                opened={nameModalOpened}
                size="sm"
                title="Welcome to Echo"
            >
                <form
                    className={styles.languageModalBody}
                    onSubmit={(e) => {
                        e.preventDefault();
                        handleSaveUsername();
                    }}
                >
                    <p className={styles.languageModalDesc}>
                        Enter your name (max {MAX_USERNAME_LENGTH} characters) to show on Echo Home.
                    </p>
                    <TextInput
                        autoFocus
                        label="Your name"
                        maxLength={MAX_USERNAME_LENGTH}
                        onChange={(e) =>
                            setUsernameDraft(
                                e.currentTarget.value
                                    .replace(/[\r\n]/g, '')
                                    .slice(0, MAX_USERNAME_LENGTH),
                            )
                        }
                        placeholder="Enter name"
                        rightSection={
                            <span style={{ fontSize: 12, opacity: 0.65 }}>
                                {usernameDraft.length}/{MAX_USERNAME_LENGTH}
                            </span>
                        }
                        rightSectionWidth={52}
                        size="md"
                        value={usernameDraft}
                    />
                    <div className={styles.languageModalFooter}>
                        <Button onClick={handleCloseNameModal} type="button" variant="subtle">
                            Skip
                        </Button>
                        <Button
                            disabled={usernameDraft.trim().length === 0}
                            type="submit"
                            variant="filled"
                        >
                            Continue
                        </Button>
                    </div>
                </form>
            </Modal>

            <Modal
                handlers={{
                    close: handleCloseLanguageModal,
                    open: languageModalHandlers.open,
                    toggle: languageModalHandlers.toggle,
                }}
                opened={languageModalOpened && !nameModalOpened}
                size="lg"
                title="Choose your music languages"
            >
                <div className={styles.languageModalBody}>
                    <p className={styles.languageModalDesc}>
                        Pick the languages you want featured across Jump back in, Hero, Quick picks,
                        Made for you, and Your artists.
                    </p>
                    <div className={styles.languageOptionGrid}>
                        <button
                            className={clsx(
                                styles.languageOption,
                                isAllLanguagesSelection(draftLanguages) &&
                                    styles.languageOptionSelected,
                            )}
                            onClick={() => handleToggleDraftLanguage('all')}
                            type="button"
                        >
                            <span>All languages</span>
                            {isAllLanguagesSelection(draftLanguages) && (
                                <Icon icon="check" size="sm" />
                            )}
                        </button>
                        {HOME_LANGUAGE_OPTIONS.map((option) => {
                            const selected =
                                !isAllLanguagesSelection(draftLanguages) &&
                                draftLanguages.includes(option.id);
                            return (
                                <button
                                    className={clsx(
                                        styles.languageOption,
                                        selected && styles.languageOptionSelected,
                                    )}
                                    key={option.id}
                                    onClick={() => handleToggleDraftLanguage(option.id)}
                                    type="button"
                                >
                                    <span>{option.label}</span>
                                    {selected && <Icon icon="check" size="sm" />}
                                </button>
                            );
                        })}
                    </div>
                    <div className={styles.languageModalFooter}>
                        <Button onClick={() => setDraftLanguages(['all'])} variant="subtle">
                            Reset to All
                        </Button>
                        <Button onClick={handleSaveLanguages} variant="filled">
                            Apply languages
                        </Button>
                    </div>
                </div>
            </Modal>
        </main>
    );
});

EchoHomeView.displayName = 'EchoHomeView';
