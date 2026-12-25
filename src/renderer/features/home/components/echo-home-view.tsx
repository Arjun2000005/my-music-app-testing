import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from 'react';

import { useDisclosure } from '@mantine/hooks';
import clsx from 'clsx';
import formatDuration from 'format-duration';
import {
    Fragment,
    memo,
    startTransition,
    useCallback,
    useEffect,
    useId,
    useMemo,
    useRef,
    useState,
} from 'react';
import { generatePath, useNavigate } from 'react-router';

import { EchoAudioReactiveBlobs } from './echo-audio-reactive-blobs';
import styles from './echo-home-view.module.css';

import {
    EchoChartSection,
    EchoHomeSection,
    EchoMoodGenreItem,
    fetchEchoArtistPage,
    fetchEchoBrowsePage,
    fetchEchoChartsPage,
    fetchEchoExplorePage,
    fetchEchoHomePage,
    fetchEchoNextRadio,
    fetchEchoRelatedPage,
    getCachedEchoAlbumDetail,
    getCachedEchoSong,
    getEchoAlbumHistory,
    getEchoAllPlaylistSongs,
    getEchoFavoriteAlbumsList,
    getEchoFavoriteArtistsList,
    getEchoFavoriteSongsList,
    getEchoPlayHistory,
    isEchoArtistCoverResolvedOrCached,
    prefetchEchoAlbumPage,
    prefetchEchoArtistPage,
    prefetchEchoPlaylistPage,
    recordEchoAlbumPlay,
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
    type ThumbnailVariant,
    upgradeThumbnailUrl,
} from '/@/renderer/api/echo/echo-data-adapter';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import {
    buildSongExcludeSet,
    buildUserTasteProfile,
    countQualifyingPlays,
    createDefaultHomeShelfMeta,
    EchoHomeAlbumEntry,
    EchoHomeCollectionEntry,
    EchoHomeSnapshotState,
    extractArtistsFromSongs,
    getLocalDayKey,
    getTimeContext,
    HOME_LANGUAGE_OPTIONS,
    type HomeShelfMeta,
    interleaveLists,
    isAllLanguagesSelection,
    isExcludedHomeArtist,
    isExcludedHomeSong,
    JumpBackInAlbum,
    ListenerStage,
    rankMadeForYouCollections,
    rankQuickPicksPersonalized,
    readHomeSnapshot,
    resolveExploreTargetsForLanguages,
    selectForgottenFavorites,
    selectFrequentListeningSongs,
    selectJumpBackInAlbums,
    selectPersonalizedAlbums,
    shouldRefreshHomeShelf,
    stabilizeShelfWithHysteresis,
    TimeOfDay,
    UserTasteProfile,
    writeHomeSnapshot,
} from '/@/renderer/features/home/utils/echo-home-engine';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { getPlaybackHistorySnapshot } from '/@/renderer/features/player/engine/playback-history';
import { OfflineState } from '/@/renderer/features/shared/components/offline-state';
import { PageLoadTransition } from '/@/renderer/features/shared/components/page-skeletons';
import {
    buildHomeLanguageCacheKey,
    createTimedMemoryCache,
} from '/@/renderer/features/shared/utils/navigation-state';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerSongProperties, usePlayerStoreBase, useVisualEffects } from '/@/renderer/store';
import { isOfflineNow, useIsOnline } from '/@/renderer/store/network.store';
import { ONBOARDING_STORAGE_KEY } from '/@/renderer/store/onboarding.store';
import { useProfileStore } from '/@/renderer/store/profile.store';
import {
    CoverVisuals,
    getCachedCoverVisuals,
    resolveCoverVisuals,
} from '/@/renderer/utils/cover-palette';
import { Button } from '/@/shared/components/button/button';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { Modal } from '/@/shared/components/modal/modal';
import { Spinner } from '/@/shared/components/spinner/spinner';
import {
    Album,
    ExplicitStatus,
    LibraryItem,
    QueueSong,
    ServerType,
    Song,
} from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';
import { resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

const LANGUAGE_STORAGE_KEY = 'echo_home_languages';

interface CachedEchoHomeEntry {
    data: EchoHomeState;
    jumpBackInContext: JumpBackInFilterContext;
    meta?: HomeShelfMeta;
}

type EchoHomeState = EchoHomeSnapshotState;

const ECHO_HOME_CACHE_TTL_MS = 1000 * 60 * 60 * 4;
const echoHomeFeedCache = createTimedMemoryCache<CachedEchoHomeEntry>(ECHO_HOME_CACHE_TTL_MS);
let latestHistoryDirtyAt = 0;
let latestTasteDirtyAt = 0;
let homeDirtyListenersAttached = false;
const EMPTY_EXCLUDED_IDS = new Set<string>();
const MAX_LOCAL_BASELINE_CACHE = 4;

interface CachedLocalBaselineEntry {
    hasAnyLocalOrCachedContent: boolean;
    key: string;
    state: EchoHomeState;
    tasteProfile: UserTasteProfile;
}

const localBaselineCache = new Map<string, CachedLocalBaselineEntry>();
const snapshotRawCache = new Map<
    string,
    { parsed: ReturnType<typeof readHomeSnapshot>; rawSig: string }
>();

const EMPTY_HOME_STATE: EchoHomeState = {
    albumsForYou: [],
    artists: [],
    forgottenFavorites: [],
    frequentSongs: [],
    jumpBackIn: [],
    madeForYou: [],
    quickPicks: [],
    stage: 'new',
};

interface ArtworkProps {
    alt: string;
    className: string;
    fallbackIcon?: keyof typeof AppIcon;
    lazy?: boolean;
    seed?: number;
    sizeVariant?: ThumbnailVariant;
    src?: null | string;
}

interface JumpBackInFilterContext {
    allMode: boolean;
    fallbackAlbums: Album[];
    favorites: Song[];
    languageAlbumIds: Set<string>;
    languageArtistNames: Set<string>;
    languageSongIds: Set<string>;
    playlistSongs: Song[];
}

function areArtistListsEquivalent(a: EchoArtistItem[], b: EchoArtistItem[]): boolean {
    if (a === b) return true;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (
            a[i].id !== b[i].id ||
            a[i].title !== b[i].title ||
            a[i].thumbnail !== b[i].thumbnail ||
            a[i].subscriberCountText !== b[i].subscriberCountText
        ) {
            return false;
        }
    }
    return true;
}

function areCollectionEntriesEquivalent(
    a: EchoHomeCollectionEntry[],
    b: EchoHomeCollectionEntry[],
): boolean {
    if (a === b) return true;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (
            a[i].id !== b[i].id ||
            a[i].title !== b[i].title ||
            a[i].subtitle !== b[i].subtitle ||
            a[i].thumbnail !== b[i].thumbnail
        ) {
            return false;
        }
    }
    return true;
}

function areHomeStatesEquivalent(a: EchoHomeState, b: EchoHomeState): boolean {
    if (a === b) return true;
    if (a.stage !== b.stage) return false;
    if (!areJumpBackInListsEquivalent(a.jumpBackIn, b.jumpBackIn)) return false;
    if (!areCollectionEntriesEquivalent(a.albumsForYou, b.albumsForYou)) return false;
    if (!areCollectionEntriesEquivalent(a.madeForYou, b.madeForYou)) return false;
    if (!areSongListsEquivalent(a.frequentSongs, b.frequentSongs)) return false;
    if (!areSongListsEquivalent(a.quickPicks, b.quickPicks)) return false;
    if (!areSongListsEquivalent(a.forgottenFavorites, b.forgottenFavorites)) return false;
    return areArtistListsEquivalent(a.artists, b.artists);
}

function areJumpBackInListsEquivalent(a: JumpBackInAlbum[], b: JumpBackInAlbum[]): boolean {
    if (a === b) return true;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (
            a[i].id !== b[i].id ||
            a[i].name !== b[i].name ||
            a[i].imageUrl !== b[i].imageUrl ||
            a[i].playCount !== b[i].playCount
        ) {
            return false;
        }
    }
    return true;
}

function areSongListsEquivalent(a: Song[], b: Song[]): boolean {
    if (a === b) return true;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
        if (
            a[i].id !== b[i].id ||
            a[i].name !== b[i].name ||
            a[i].duration !== b[i].duration ||
            a[i].imageUrl !== b[i].imageUrl
        ) {
            return false;
        }
    }
    return true;
}

function buildBaselineCacheKey(args: {
    allMode: boolean;
    cacheKey: string;
    contextUpdatedAt: number;
    hasContextAlbums: boolean;
    timeOfDay: TimeOfDay;
}): string {
    return `${args.cacheKey}|${args.allMode ? '1' : '0'}|${args.timeOfDay}|${args.contextUpdatedAt}|${args.hasContextAlbums ? '1' : '0'}|${getHistoryStorageVersion()}`;
}

function buildExcludedAlbumSet(
    jumpBackIn: JumpBackInAlbum[],
    extra?: EchoHomeAlbumEntry[],
): Set<string> {
    const out = new Set<string>();
    for (const alb of jumpBackIn) {
        if (alb.id) out.add(alb.id);
        const sig = buildSimpleAlbumSig(alb.name, alb.albumArtistName);
        if (sig) out.add(`sig:${sig}`);
    }
    if (extra) {
        for (const entry of extra) {
            const cleanId = entry.data.browseId || entry.data.id;
            if (cleanId) out.add(cleanId);
        }
    }
    return out;
}

function buildSimpleAlbumSig(name?: null | string, artist?: null | string): string {
    const cleanName = (name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const cleanArtist = (artist || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (
        !cleanName ||
        !cleanArtist ||
        cleanArtist === 'various artists' ||
        cleanArtist === 'album'
    ) {
        return cleanName;
    }
    return `${cleanName}::${cleanArtist}`;
}

function computeLocalHomeBaseline(args: {
    allMode: boolean;
    jumpBackInContext: JumpBackInFilterContext;
    snapshotData?: EchoHomeState | null;
    timeOfDay: TimeOfDay;
}): {
    hasAnyLocalOrCachedContent: boolean;
    state: EchoHomeState;
    tasteProfile: UserTasteProfile;
} {
    const { allMode, jumpBackInContext, snapshotData, timeOfDay } = args;
    const { albumHistory, favoriteAlbums, favoriteArtists, favorites, history, playlistSongs } =
        readHomeTasteSignals();
    const hiddenIds = EMPTY_EXCLUDED_IDS;
    const playbackSnapshot = getPlaybackHistorySnapshot({ externalHistory: history });

    const tasteProfile = buildUserTasteProfile({
        albumHistory,
        excludedIds: hiddenIds,
        favoriteAlbums,
        favoriteArtists,
        favorites,
        history,
        playbackSnapshot,
        playlistSongs,
        timeOfDay,
    });

    const snapshotAlbumFallbacks = [
        ...jumpBackInContext.fallbackAlbums,
        ...(snapshotData?.albumsForYou.map((entry) => mapEchoAlbumToFeishinAlbum(entry.data)) ||
            []),
    ];
    const jumpBackIn = allMode
        ? selectJumpBackInAlbums({
              albumHistory,
              fallbackAlbums: snapshotAlbumFallbacks,
              favoriteSongs: favorites,
              history,
              limit: 8,
              playlistSongs,
          })
        : snapshotData?.jumpBackIn?.length
          ? snapshotData.jumpBackIn
          : selectJumpBackInAlbums({
                albumHistory,
                fallbackAlbums: snapshotAlbumFallbacks,
                favoriteSongs: favorites,
                history,
                limit: 8,
                playlistSongs,
            });

    const frequentSongs = selectFrequentListeningSongs({
        excludedIds: hiddenIds,
        favorites,
        history,
        limit: 6,
        playbackSnapshot,
        skippedIds: tasteProfile.skippedIds,
    });

    const localAlbums = selectPersonalizedAlbums({
        excludeAlbumIds: buildExcludedAlbumSet(jumpBackIn),
        favoriteAlbums,
        favorites,
        homeAlbums: snapshotData?.albumsForYou.map((e) => e.data) || [],
        limit: 8,
        relatedSongs: history.slice(0, 12).map((e) => e.song),
        tasteProfile,
    });

    const localQuickPicks = rankQuickPicksPersonalized({
        avoidIds: buildSongExcludeSet(frequentSongs),
        editorialSongs: snapshotData?.quickPicks || [],
        excludedIds: hiddenIds,
        favorites,
        history,
        limit: 12,
        playbackSnapshot,
        playlistSongs,
        relatedSongs: [],
        tasteProfile,
    });

    const localArtists = dedupeArtists(
        [
            ...tasteProfile.topArtists,
            ...(tasteProfile.stage === 'established' && tasteProfile.topArtists.length >= 6
                ? []
                : snapshotData?.artists || []),
        ],
        12,
    );

    const albumsForYou = localAlbums.length > 0 ? localAlbums : snapshotData?.albumsForYou || [];
    const quickPicks =
        localQuickPicks.length > 0 ? localQuickPicks : snapshotData?.quickPicks || [];
    const forgottenFavorites = selectForgottenFavorites({
        excludeIds: buildSongExcludeSet([...frequentSongs, ...quickPicks]),
        favorites,
        history,
        limit: 6,
    });
    const madeForYou = snapshotData?.madeForYou || [];
    const artists = (localArtists.length > 0 ? localArtists : snapshotData?.artists || []).filter(
        (artist) => !isExcludedHomeArtist(artist),
    );
    const stage: ListenerStage = tasteProfile.stage;

    const hasAnyLocalOrCachedContent =
        jumpBackIn.length > 0 ||
        albumsForYou.length > 0 ||
        frequentSongs.length > 0 ||
        quickPicks.length > 0 ||
        forgottenFavorites.length > 0 ||
        madeForYou.length > 0 ||
        artists.length > 0;

    return {
        hasAnyLocalOrCachedContent,
        state: {
            albumsForYou,
            artists,
            forgottenFavorites,
            frequentSongs,
            jumpBackIn,
            madeForYou,
            quickPicks,
            stage,
        },
        tasteProfile,
    };
}

function dedupeArtists(artists: EchoArtistItem[], limit = 12): EchoArtistItem[] {
    const seen = new Set<string>();
    const out: EchoArtistItem[] = [];
    for (const artist of artists) {
        if (isExcludedHomeArtist(artist)) {
            continue;
        }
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

function extractAlbumsAndSimilarArtistsFromArtistPages(
    pages: Array<Awaited<ReturnType<typeof fetchEchoArtistPage>>>,
): {
    albums: EchoAlbumItem[];
    similarArtists: EchoArtistItem[];
    songs: Song[];
} {
    const albums: EchoAlbumItem[] = [];
    const similarArtists: EchoArtistItem[] = [];
    const songs: Song[] = [];

    for (const page of pages) {
        if (!page?.sections?.length) continue;
        for (const section of page.sections) {
            if (section.type === 'similar') {
                for (const item of section.items || []) {
                    if (isArtistItem(item)) {
                        similarArtists.push(item);
                    }
                }
                continue;
            }
            for (const item of section.items || []) {
                if (isSongItem(item)) {
                    songs.push(mapEchoSongToFeishinSong(item, songs.length));
                } else if (isAlbumItem(item)) {
                    albums.push({
                        ...item,
                        artists: item.artists?.length
                            ? item.artists
                            : page.artist
                              ? [{ id: page.artist.id, name: page.artist.title }]
                              : [],
                    });
                }
            }
        }
    }

    return { albums, similarArtists, songs };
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

function getHistoryStorageVersion(): string {
    try {
        if (typeof localStorage === 'undefined') return 'no-storage';
        const playRaw = localStorage.getItem('echo_play_history') || '';
        const albumRaw = localStorage.getItem('echo_album_history') || '';
        return `${playRaw.length}:${playRaw.slice(0, 96)}|${albumRaw.length}:${albumRaw.slice(0, 96)}`;
    } catch {
        return 'err';
    }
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

function readHomeSnapshotCached(cacheKey: string): ReturnType<typeof readHomeSnapshot> {
    try {
        if (typeof localStorage === 'undefined') return null;
        const raw = localStorage.getItem(`echo_home_snapshot_v3:${cacheKey}`) || '';
        const rawSig = `${raw.length}:${raw.slice(0, 64)}:${raw.slice(-48)}`;
        const hit = snapshotRawCache.get(cacheKey);
        if (hit && hit.rawSig === rawSig) {
            return hit.parsed;
        }
        const parsed = readHomeSnapshot(cacheKey);
        if (snapshotRawCache.size >= MAX_LOCAL_BASELINE_CACHE) {
            const oldest = snapshotRawCache.keys().next().value;
            if (oldest !== undefined) snapshotRawCache.delete(oldest);
        }
        snapshotRawCache.set(cacheKey, { parsed, rawSig });
        return parsed;
    } catch {
        return readHomeSnapshot(cacheKey);
    }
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

function resolveJumpBackInAlbumsForContext(ctx: JumpBackInFilterContext): JumpBackInAlbum[] {
    const albumHistory = getEchoAlbumHistory();
    const history = getEchoPlayHistory().filter((entry) => !isExcludedHomeSong(entry.song));

    if (ctx.allMode) {
        return selectJumpBackInAlbums({
            albumHistory,
            fallbackAlbums: ctx.fallbackAlbums,
            favoriteSongs: ctx.favorites,
            history,
            limit: 8,
            playlistSongs: ctx.playlistSongs,
        });
    }

    const matchesArtist = (artistName?: null | string) => {
        if (!artistName) return false;
        const lower = artistName.toLowerCase();
        for (const token of ctx.languageArtistNames) {
            if (lower.includes(token)) return true;
        }
        return false;
    };

    const filteredAlbumHistory = albumHistory.filter((entry) => {
        if (ctx.languageAlbumIds.has(entry.albumId)) return true;
        if (entry.lastTrackId && ctx.languageSongIds.has(entry.lastTrackId)) return true;
        return matchesArtist(entry.albumArtistName);
    });

    const filteredHistory = history.filter((entry) => {
        const key = resolveSongVideoId(entry.song) || entry.song.id;
        if (key && ctx.languageSongIds.has(key)) return true;
        if (entry.song.albumId && ctx.languageAlbumIds.has(entry.song.albumId)) return true;
        return entry.song.artists.some((artist) =>
            ctx.languageArtistNames.has(artist.name.trim().toLowerCase()),
        );
    });

    const filteredJumpBackIn = selectJumpBackInAlbums({
        albumHistory: filteredAlbumHistory,
        fallbackAlbums: ctx.fallbackAlbums,
        history: filteredHistory,
        limit: 8,
    });
    if (filteredJumpBackIn.length > 0) {
        return filteredJumpBackIn;
    }

    // Keep Jump back in populated even when a chosen language has no matching history yet.
    return selectJumpBackInAlbums({
        albumHistory,
        fallbackAlbums: ctx.fallbackAlbums,
        favoriteSongs: ctx.favorites,
        history,
        limit: 8,
        playlistSongs: ctx.playlistSongs,
    });
}

function resolveSongListColumns(width: number): 1 | 2 | 3 {
    if (width <= 620) return 1;
    if (width <= 980) return 2;
    return 3;
}

function scheduleIdleBaselineWork(task: () => void): () => void {
    const win = window as Window & {
        cancelIdleCallback?: (id: number) => void;
        requestIdleCallback?: (cb: () => void, opts?: { timeout?: number }) => number;
    };
    if (typeof win.requestIdleCallback === 'function') {
        const id = win.requestIdleCallback(task, { timeout: 120 });
        return () => win.cancelIdleCallback?.(id);
    }
    const timer = setTimeout(task, 16);
    return () => clearTimeout(timer);
}

const SNAPSHOT_WRITE_DEBOUNCE_MS = 400;
const ARTIST_PREFETCH_CONCURRENCY = 2;
const DURATION_HYDRATION_CONCURRENCY = 2;
const attemptedDurationVideoIds = new Set<string>();
const hydratedDurationCache = new Map<string, number>();
const prefetchedHomeArtistIds = new Set<string>();
const lastWrittenSnapshotState = new Map<string, EchoHomeState>();
const pendingSnapshotTimers = new Map<string, ReturnType<typeof setTimeout>>();
const pendingSnapshotIdleCancels = new Map<string, () => void>();

function applyShelfStabilityPolicy(args: {
    candidateState: EchoHomeState;
    forceTasteRefresh?: boolean;
    latestContainerPlayAt: number;
    now: number;
    prevData: EchoHomeState | null;
    prevMeta: HomeShelfMeta | undefined;
    qualifyingPlays: number;
    timeOfDay: TimeOfDay;
}): { meta: HomeShelfMeta; state: EchoHomeState } {
    const {
        candidateState,
        forceTasteRefresh = false,
        latestContainerPlayAt,
        now,
        prevData,
        prevMeta,
        qualifyingPlays,
        timeOfDay,
    } = args;

    const baseMeta = prevMeta ?? createDefaultHomeShelfMeta(0, timeOfDay);
    const localDay = getLocalDayKey(now);

    const refreshJumpBackIn =
        forceTasteRefresh ||
        shouldRefreshHomeShelf({
            hasItems: Boolean(prevData?.jumpBackIn.length),
            latestContainerPlayAt,
            meta: prevMeta,
            now,
            qualifyingPlays,
            shelf: 'jumpBackIn',
            timeOfDay,
        });
    const refreshFrequent =
        forceTasteRefresh ||
        shouldRefreshHomeShelf({
            hasItems: Boolean(prevData?.frequentSongs.length),
            latestContainerPlayAt,
            meta: prevMeta,
            now,
            qualifyingPlays,
            shelf: 'frequentSongs',
            timeOfDay,
        });
    const refreshAlbums =
        forceTasteRefresh ||
        shouldRefreshHomeShelf({
            hasItems: Boolean(prevData?.albumsForYou.length),
            latestContainerPlayAt,
            meta: prevMeta,
            now,
            qualifyingPlays,
            shelf: 'albumsForYou',
            timeOfDay,
        });
    const refreshQuickPicks =
        forceTasteRefresh ||
        shouldRefreshHomeShelf({
            hasItems: Boolean(prevData?.quickPicks.length),
            latestContainerPlayAt,
            meta: prevMeta,
            now,
            qualifyingPlays,
            shelf: 'quickPicks',
            timeOfDay,
        });

    const nextJumpBackIn =
        (refreshJumpBackIn || !prevData?.jumpBackIn.length) && candidateState.jumpBackIn.length > 0
            ? candidateState.jumpBackIn
            : prevData?.jumpBackIn || candidateState.jumpBackIn;
    const nextFrequent =
        refreshFrequent || !prevData?.frequentSongs.length
            ? stabilizeShelfWithHysteresis({
                  candidates: candidateState.frequentSongs,
                  getId: (item) => item.id,
                  limit: 6,
                  previous: prevData?.frequentSongs ?? [],
              })
            : prevData.frequentSongs;
    const nextAlbums =
        refreshAlbums || !prevData?.albumsForYou.length
            ? stabilizeShelfWithHysteresis({
                  candidates: candidateState.albumsForYou,
                  getId: (item) => item.id,
                  limit: 8,
                  previous: prevData?.albumsForYou ?? [],
              })
            : prevData.albumsForYou;
    const nextQuickPicks =
        refreshQuickPicks || !prevData?.quickPicks.length
            ? stabilizeShelfWithHysteresis({
                  candidates: candidateState.quickPicks,
                  getId: (item) => item.id,
                  limit: 12,
                  previous: prevData?.quickPicks ?? [],
              })
            : prevData.quickPicks;

    const nextMeta: HomeShelfMeta = {
        albumsForYouAt:
            refreshAlbums || !prevData?.albumsForYou.length ? now : baseMeta.albumsForYouAt,
        albumsForYouDay:
            refreshAlbums || !prevData?.albumsForYou.length ? localDay : baseMeta.albumsForYouDay,
        frequentSongsAt:
            refreshFrequent || !prevData?.frequentSongs.length ? now : baseMeta.frequentSongsAt,
        frequentSongsPlays:
            refreshFrequent || !prevData?.frequentSongs.length
                ? qualifyingPlays
                : baseMeta.frequentSongsPlays,
        jumpBackInAt:
            refreshJumpBackIn || !prevData?.jumpBackIn.length
                ? Math.max(now, latestContainerPlayAt)
                : baseMeta.jumpBackInAt,
        quickPicksAt:
            refreshQuickPicks || !prevData?.quickPicks.length ? now : baseMeta.quickPicksAt,
        quickPicksDayPart:
            refreshQuickPicks || !prevData?.quickPicks.length
                ? timeOfDay
                : baseMeta.quickPicksDayPart,
    };

    return {
        meta: nextMeta,
        state: {
            ...candidateState,
            albumsForYou: nextAlbums,
            frequentSongs: nextFrequent,
            jumpBackIn: nextJumpBackIn,
            quickPicks: nextQuickPicks,
        },
    };
}

function mergeChangedHomeSections(prev: EchoHomeState, next: EchoHomeState): EchoHomeState {
    const albumsForYou = areCollectionEntriesEquivalent(prev.albumsForYou, next.albumsForYou)
        ? prev.albumsForYou
        : next.albumsForYou;
    const artists = areArtistListsEquivalent(prev.artists, next.artists)
        ? prev.artists
        : next.artists;
    const forgottenFavorites = areSongListsEquivalent(
        prev.forgottenFavorites,
        next.forgottenFavorites,
    )
        ? prev.forgottenFavorites
        : next.forgottenFavorites;
    const frequentSongs = areSongListsEquivalent(prev.frequentSongs, next.frequentSongs)
        ? prev.frequentSongs
        : next.frequentSongs;
    const jumpBackIn = areJumpBackInListsEquivalent(prev.jumpBackIn, next.jumpBackIn)
        ? prev.jumpBackIn
        : next.jumpBackIn;
    const madeForYou = areCollectionEntriesEquivalent(prev.madeForYou, next.madeForYou)
        ? prev.madeForYou
        : next.madeForYou;
    const quickPicks = areSongListsEquivalent(prev.quickPicks, next.quickPicks)
        ? prev.quickPicks
        : next.quickPicks;
    const stage = next.stage;

    if (
        albumsForYou === prev.albumsForYou &&
        artists === prev.artists &&
        forgottenFavorites === prev.forgottenFavorites &&
        frequentSongs === prev.frequentSongs &&
        jumpBackIn === prev.jumpBackIn &&
        madeForYou === prev.madeForYou &&
        quickPicks === prev.quickPicks &&
        stage === prev.stage
    ) {
        return prev;
    }

    return {
        albumsForYou,
        artists,
        forgottenFavorites,
        frequentSongs,
        jumpBackIn,
        madeForYou,
        quickPicks,
        stage,
    };
}

function readHomeTasteSignals() {
    const favorites = getEchoFavoriteSongsList().filter((song) => !isExcludedHomeSong(song));
    const favoriteAlbums = getEchoFavoriteAlbumsList().filter(
        (album) =>
            Boolean(album?.id) && !album.id.startsWith('local_') && !album.id.startsWith('pl_'),
    );
    const favoriteArtists = getEchoFavoriteArtistsList().filter(
        (artist) => !isExcludedHomeArtist(artist),
    );
    const playlistSongs = getEchoAllPlaylistSongs().filter((song) => !isExcludedHomeSong(song));
    const history = getEchoPlayHistory().filter((entry) => !isExcludedHomeSong(entry.song));
    const albumHistory = getEchoAlbumHistory();
    return {
        albumHistory,
        favoriteAlbums,
        favoriteArtists,
        favorites,
        history,
        playlistSongs,
    };
}

function resolveArtistFetchTargets(tasteProfile: UserTasteProfile, limit = 3): string[] {
    const targets: string[] = [];
    const seen = new Set<string>();
    for (const id of tasteProfile.topArtistIds) {
        if (targets.length >= limit) return targets;
        if (!id || seen.has(id)) continue;
        seen.add(id);
        targets.push(id);
    }
    for (const artist of tasteProfile.topArtists) {
        if (targets.length >= limit) break;
        const candidateId = artist.id?.trim() || artist.title?.trim();
        if (!candidateId || isExcludedHomeArtist(artist) || seen.has(candidateId)) continue;
        seen.add(candidateId);
        targets.push(candidateId);
    }
    return targets;
}

function resolveLatestIntentPlayAt(
    albumHistory: ReturnType<typeof getEchoAlbumHistory>,
    history: ReturnType<typeof getEchoPlayHistory>,
): number {
    let latest = latestHistoryDirtyAt;
    for (const entry of albumHistory) {
        if (entry.lastPlayedAt > latest) latest = entry.lastPlayedAt;
    }
    for (const entry of history) {
        if ((entry.totalPlayMs >= 30_000 || entry.playCount >= 2) && entry.lastPlayedAt > latest) {
            latest = entry.lastPlayedAt;
        }
    }
    return latest;
}

function scheduleWriteHomeSnapshot(
    cacheKey: string,
    nextState: EchoHomeState,
    meta?: HomeShelfMeta,
): void {
    const prevWritten = lastWrittenSnapshotState.get(cacheKey);
    if (!meta && prevWritten && areHomeStatesEquivalent(prevWritten, nextState)) {
        return;
    }

    const existingTimer = pendingSnapshotTimers.get(cacheKey);
    if (existingTimer !== undefined) {
        clearTimeout(existingTimer);
    }
    const existingIdleCancel = pendingSnapshotIdleCancels.get(cacheKey);
    if (existingIdleCancel) {
        existingIdleCancel();
        pendingSnapshotIdleCancels.delete(cacheKey);
    }

    const timer = setTimeout(() => {
        pendingSnapshotTimers.delete(cacheKey);
        const cancelIdle = scheduleIdleBaselineWork(() => {
            pendingSnapshotIdleCancels.delete(cacheKey);
            const currentWritten = lastWrittenSnapshotState.get(cacheKey);
            if (!meta && currentWritten && areHomeStatesEquivalent(currentWritten, nextState)) {
                return;
            }
            lastWrittenSnapshotState.set(cacheKey, nextState);
            writeHomeSnapshot(cacheKey, nextState, Date.now(), meta);
        });
        pendingSnapshotIdleCancels.set(cacheKey, cancelIdle);
    }, SNAPSHOT_WRITE_DEBOUNCE_MS);
    pendingSnapshotTimers.set(cacheKey, timer);
}

function toFeishinAlbumFromJumpBackIn(item: JumpBackInAlbum): Album {
    const nowIso = new Date().toISOString();
    const artistName = item.albumArtistName || 'Album';
    const isPlaceholderArtist = /^(?:album|artist|unknown artist|various artists)$/i.test(
        artistName.trim(),
    );
    const artistId = `artist_${artistName}`;
    const artists = isPlaceholderArtist
        ? []
        : [
              {
                  id: artistId,
                  imageId: artistId,
                  imageUrl: null,
                  name: artistName,
                  userFavorite: false,
                  userRating: null,
              },
          ];
    return {
        _itemType: LibraryItem.ALBUM,
        _serverId: SERVER_ID_ECHO,
        _serverType: ServerType.SUBSONIC,
        albumArtistName: artistName,
        albumArtists: artists,
        artists,
        blurHash: null,
        comment: null,
        createdAt: nowIso,
        discs: null,
        dominantColor: null,
        duration: null,
        explicitStatus: ExplicitStatus.CLEAN,
        gain: null,
        genres: [],
        id: item.id,
        imageId: item.imageUrl || item.id,
        imageUrl: item.imageUrl,
        isCompilation: false,
        lastPlayedAt: item.lastPlayedAt ? new Date(item.lastPlayedAt).toISOString() : null,
        mbzId: null,
        mbzReleaseGroupId: null,
        missing: false,
        name: item.name,
        originalDate: null,
        originalYear: item.releaseYear ?? null,
        participants: null,
        peak: null,
        playCount: item.playCount,
        ratedAt: null,
        recordLabels: [],
        releaseDate: item.releaseYear ? `${item.releaseYear}-01-01` : null,
        releaseType: 'Album',
        releaseTypes: ['Album'],
        releaseYear: item.releaseYear ?? null,
        size: null,
        songCount: null,
        songs: [],
        sortName: item.name,
        starredAt: null,
        tags: null,
        thumbHash: null,
        trackYearRange: null,
        updatedAt: nowIso,
        userFavorite: false,
        userRating: null,
        version: null,
    };
}

const HomeArtwork = memo(
    ({
        alt,
        className,
        fallbackIcon = 'album',
        lazy = true,
        seed = 0,
        sizeVariant = 'card',
        src,
    }: ArtworkProps) => {
        const [failed, setFailed] = useState(false);

        useEffect(() => {
            setFailed(false);
        }, [src]);

        const normalizedUrl = src ? upgradeThumbnailUrl(src, sizeVariant) : '';

        if (normalizedUrl && !failed) {
            return (
                <img
                    alt={alt}
                    className={clsx(styles.artworkImg, className)}
                    decoding="async"
                    loading={lazy ? 'lazy' : 'eager'}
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
                    background: `radial-gradient(circle at 70% 30%, hsla(${hueB}, 85%, 65%, 0.45) 0%, hsla(${hueB}, 85%, 65%, 0.45) 22%, transparent 24%), linear-gradient(145deg, hsl(${hueA}, 68%, 48%), hsl(${hueB}, 60%, 18%))`,
                }}
            >
                <Icon icon={fallbackIcon} size="md" />
            </span>
        );
    },
);

HomeArtwork.displayName = 'HomeArtwork';

const TilePlayCutoutIcon = memo(({ playing }: { playing: boolean }) => {
    const maskId = `echo-tile-cutout-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
    return (
        <svg aria-hidden="true" className={styles.tilePlaySvg} viewBox="0 0 32 32">
            <defs>
                <mask id={maskId}>
                    <rect fill="white" height="32" width="32" />
                    {playing ? (
                        <>
                            <rect fill="black" height="11" rx="1.4" width="3.4" x="10.8" y="10.5" />
                            <rect fill="black" height="11" rx="1.4" width="3.4" x="17.8" y="10.5" />
                        </>
                    ) : (
                        <path
                            d="M12.4 10.2C12.4 9.5 13.18 9.08 13.76 9.46L22.55 15.26C23.08 15.61 23.08 16.39 22.55 16.74L13.76 22.54C13.18 22.92 12.4 22.5 12.4 21.8Z"
                            fill="black"
                        />
                    )}
                </mask>
            </defs>
            <circle cx="16" cy="16" fill="currentColor" mask={`url(#${maskId})`} r="15" />
        </svg>
    );
});

TilePlayCutoutIcon.displayName = 'TilePlayCutoutIcon';

const HEADER_SONG_COVER_PROPERTIES: (keyof QueueSong)[] = ['_serverId', 'imageId', 'imageUrl'];

function resolveMatchingJumpBackInIndex(
    albums: JumpBackInAlbum[],
    currentSong: null | QueueSong | undefined,
): number {
    if (!currentSong || albums.length === 0) return -1;
    const currentAlbumLower = currentSong.album?.trim().toLowerCase() || '';
    const currentArtistLower = (
        currentSong.albumArtistName ||
        currentSong.artistName ||
        ''
    ).toLowerCase();

    for (let i = 0; i < albums.length; i += 1) {
        const album = albums[i];
        if (currentSong.albumId && currentSong.albumId === album.id) {
            return i;
        }
        if (
            currentAlbumLower &&
            currentAlbumLower === album.name.trim().toLowerCase() &&
            (!album.albumArtistName ||
                album.albumArtistName === 'Album' ||
                currentArtistLower.includes(album.albumArtistName.trim().toLowerCase()))
        ) {
            return i;
        }
    }
    return -1;
}

const HERO_WASH_WIDTH = 128;
const HERO_WASH_HEIGHT = 384;
const HERO_WASH_PEAK_ALPHA = 0.42;
const HERO_WASH_CACHE_LIMIT = 48;
const heroWashUrlCache = new Map<string, string>();
let heroColorProbeCtx: CanvasRenderingContext2D | null = null;
let heroWashCanvas: HTMLCanvasElement | null = null;
let heroWashCtx: CanvasRenderingContext2D | null = null;
let heroWashImageData: ImageData | null = null;

/**
 * Generates a tileable 128x384 TPDF-dithered alpha PNG so dark gradient washes fade
 * cleanly without 8-bit horizontal banding stripes.
 */
function getHeroWashDataUrl(color?: string): null | string {
    if (!color || typeof document === 'undefined') return null;

    const cached = heroWashUrlCache.get(color);
    if (cached) {
        heroWashUrlCache.delete(color);
        heroWashUrlCache.set(color, cached);
        return cached;
    }

    if (!heroColorProbeCtx) {
        const probe = document.createElement('canvas');
        probe.width = 1;
        probe.height = 1;
        heroColorProbeCtx = probe.getContext('2d', { willReadFrequently: true });
    }
    if (!heroWashCanvas || !heroWashCtx || !heroWashImageData) {
        heroWashCanvas = document.createElement('canvas');
        heroWashCanvas.width = HERO_WASH_WIDTH;
        heroWashCanvas.height = HERO_WASH_HEIGHT;
        heroWashCtx = heroWashCanvas.getContext('2d');
        heroWashImageData = heroWashCtx
            ? heroWashCtx.createImageData(HERO_WASH_WIDTH, HERO_WASH_HEIGHT)
            : null;
    }
    if (!heroColorProbeCtx || !heroWashCanvas || !heroWashCtx || !heroWashImageData) return null;

    heroColorProbeCtx.clearRect(0, 0, 1, 1);
    heroColorProbeCtx.fillStyle = 'rgba(0, 0, 0, 0)';
    heroColorProbeCtx.fillStyle = color;
    heroColorProbeCtx.fillRect(0, 0, 1, 1);
    const rgb = heroColorProbeCtx.getImageData(0, 0, 1, 1).data;
    const r = rgb[0];
    const g = rgb[1];
    const b = rgb[2];

    const data = heroWashImageData.data;
    const maxY = HERO_WASH_HEIGHT - 1;
    let seed = 0x6d2b79f5;
    const nextRand = () => {
        seed ^= seed << 13;
        seed ^= seed >>> 17;
        seed ^= seed << 5;
        return (seed >>> 0) / 4_294_967_296;
    };

    for (let y = 0; y < HERO_WASH_HEIGHT; y += 1) {
        const t = y / maxY;
        const aFloat = y === maxY ? 0 : HERO_WASH_PEAK_ALPHA * (1 - t) ** 2.2 * 255;
        const rowOffset = y * HERO_WASH_WIDTH * 4;
        for (let x = 0; x < HERO_WASH_WIDTH; x += 1) {
            const idx = rowOffset + x * 4;
            data[idx] = r;
            data[idx + 1] = g;
            data[idx + 2] = b;
            if (aFloat === 0) {
                data[idx + 3] = 0;
            } else {
                const tpdf = (nextRand() + nextRand() - 1) * 1.4;
                const alpha = Math.round(aFloat + tpdf);
                data[idx + 3] = alpha < 0 ? 0 : alpha > 255 ? 255 : alpha;
            }
        }
    }

    heroWashCtx.putImageData(heroWashImageData, 0, 0);
    const dataUrl = heroWashCanvas.toDataURL('image/png');
    if (heroWashUrlCache.size >= HERO_WASH_CACHE_LIMIT) {
        const oldestKey = heroWashUrlCache.keys().next().value;
        if (oldestKey !== undefined) {
            heroWashUrlCache.delete(oldestKey);
        }
    }
    heroWashUrlCache.set(color, dataUrl);
    return dataUrl;
}

let lastResolvedHomeVisuals: CoverVisuals | null = null;

const EchoHomeHeader = memo(
    ({
        displayName,
        fallbackCoverUrl,
        greeting,
    }: {
        displayName: string;
        fallbackCoverUrl: null | string;
        greeting: string;
    }) => {
        const currentSongCover = usePlayerSongProperties(HEADER_SONG_COVER_PROPERTIES);
        const visualEffects = useVisualEffects();

        const playingSongCoverUrl = useItemImageUrl({
            id: currentSongCover.imageId || undefined,
            imageUrl: currentSongCover.imageUrl,
            itemType: LibraryItem.SONG,
            serverId: currentSongCover._serverId,
            type: 'itemCard',
        });

        const hasPlayingSong = Boolean(currentSongCover.imageUrl || currentSongCover.imageId);
        const ambientCoverUrl = useMemo(() => {
            const rawUrl = hasPlayingSong ? playingSongCoverUrl : fallbackCoverUrl;
            if (!rawUrl) return null;
            return upgradeThumbnailUrl(rawUrl, 'thumb') || rawUrl;
        }, [fallbackCoverUrl, hasPlayingSong, playingSongCoverUrl]);

        const [coverVisuals, setCoverVisuals] = useState<CoverVisuals | null>(
            () => getCachedCoverVisuals(ambientCoverUrl) ?? lastResolvedHomeVisuals,
        );

        useEffect(() => {
            if (!ambientCoverUrl) {
                if (!hasPlayingSong) {
                    lastResolvedHomeVisuals = null;
                    setCoverVisuals(null);
                }
                return;
            }

            const cached = getCachedCoverVisuals(ambientCoverUrl);
            if (cached) {
                lastResolvedHomeVisuals = cached;
                setCoverVisuals(cached);
                return;
            }

            let cancelled = false;
            void resolveCoverVisuals(ambientCoverUrl).then((visuals) => {
                if (!cancelled && visuals && (visuals.palette || visuals.auraStops)) {
                    lastResolvedHomeVisuals = visuals;
                    setCoverVisuals(visuals);
                }
            });

            return () => {
                cancelled = true;
            };
        }, [ambientCoverUrl, hasPlayingSong]);

        const resolvedVisuals =
            getCachedCoverVisuals(ambientCoverUrl) ?? coverVisuals ?? lastResolvedHomeVisuals;
        if (resolvedVisuals) {
            lastResolvedHomeVisuals = resolvedVisuals;
        }
        const heroColor = resolvedVisuals?.auraStops?.[0] ?? resolvedVisuals?.palette?.ring0[0];
        const heroWashUrl = useMemo(() => getHeroWashDataUrl(heroColor), [heroColor]);

        const handleResetOnboarding = useCallback(() => {
            try {
                localStorage.removeItem(ONBOARDING_STORAGE_KEY);
            } catch {
                // Ignore storage unavailability
            }
            window.location.reload();
        }, []);

        return (
            <>
                <div
                    aria-hidden="true"
                    className={clsx(styles.heroWash, heroWashUrl && styles.heroWashVisible)}
                    style={heroWashUrl ? { backgroundImage: `url("${heroWashUrl}")` } : undefined}
                />
                <header className={styles.header} data-tour="home-header">
                    <div className={styles.welcomeBlock}>
                        <p className={styles.welcomeLabel}>{greeting}</p>
                        <h1 className={styles.userName}>{displayName}</h1>
                    </div>
                    <div className={styles.headerVisual}>
                        {visualEffects && (
                            <EchoAudioReactiveBlobs palette={resolvedVisuals?.palette ?? null} />
                        )}
                    </div>
                    {import.meta.env.DEV && (
                        <button
                            aria-label="Replay onboarding"
                            className={styles.devOnboardingResetBtn}
                            onClick={handleResetOnboarding}
                            title="Replay onboarding"
                            type="button"
                        >
                            <Icon icon="refresh" size={14} />
                        </button>
                    )}
                </header>
            </>
        );
    },
);

EchoHomeHeader.displayName = 'EchoHomeHeader';

interface JumpBackInTileProps {
    active: boolean;
    album: JumpBackInAlbum;
    index: number;
    onContextMenu: (event: MouseEvent<HTMLElement>, album: JumpBackInAlbum) => void;
    onHoverAlbum: (album: JumpBackInAlbum) => void;
    onOpenAlbum: (album: JumpBackInAlbum) => void;
    onPlayOrPauseAlbum: (
        event: MouseEvent,
        album: JumpBackInAlbum,
        isCurrentlyActive: boolean,
    ) => void;
    playing: boolean;
}

const JumpBackInTile = memo(
    ({
        active,
        album,
        index,
        onContextMenu,
        onHoverAlbum,
        onOpenAlbum,
        onPlayOrPauseAlbum,
        playing,
    }: JumpBackInTileProps) => {
        const handleClick = useCallback(() => {
            onOpenAlbum(album);
        }, [album, onOpenAlbum]);

        const handleContextMenu = useCallback(
            (e: MouseEvent<HTMLElement>) => {
                onContextMenu(e, album);
            },
            [album, onContextMenu],
        );

        const handleKeyDown = useCallback(
            (e: KeyboardEvent<HTMLDivElement>) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    onOpenAlbum(album);
                }
            },
            [album, onOpenAlbum],
        );

        const handleMouseEnter = useCallback(() => {
            onHoverAlbum(album);
        }, [album, onHoverAlbum]);

        const handlePlayClick = useCallback(
            (e: MouseEvent) => {
                onPlayOrPauseAlbum(e, album, active);
            },
            [active, album, onPlayOrPauseAlbum],
        );

        return (
            <div
                className={styles.tile}
                onClick={handleClick}
                onContextMenu={handleContextMenu}
                onKeyDown={handleKeyDown}
                onMouseEnter={handleMouseEnter}
                role="button"
                tabIndex={0}
            >
                <span className={styles.tileArtWrap}>
                    <HomeArtwork
                        alt={album.name}
                        className={styles.tileArt}
                        fallbackIcon="album"
                        lazy={false}
                        seed={index}
                        sizeVariant="thumb"
                        src={album.imageUrl}
                    />
                </span>
                <span className={styles.tileMeta}>
                    <span className={clsx(styles.tileText, active && styles.activeTileText)}>
                        {album.name}
                    </span>
                    <span className={styles.tileSubtext}>{album.albumArtistName || 'Album'}</span>
                </span>
                {active && (
                    <span
                        aria-hidden="true"
                        className={clsx(styles.playingEq, !playing && styles.playingEqPaused)}
                    >
                        <span className={styles.playingEqBar} />
                        <span className={styles.playingEqBar} />
                        <span className={styles.playingEqBar} />
                        <span className={styles.playingEqBar} />
                    </span>
                )}
                <button
                    aria-label={playing ? `Pause ${album.name}` : `Play ${album.name}`}
                    className={styles.tilePlayButton}
                    onClick={handlePlayClick}
                    type="button"
                >
                    <TilePlayCutoutIcon playing={playing} />
                </button>
            </div>
        );
    },
);

JumpBackInTile.displayName = 'JumpBackInTile';

const JumpBackInSection = memo(
    ({
        albums,
        onContextMenu,
        onHoverAlbum,
        onOpenAlbum,
        onPlayOrPauseAlbum,
    }: {
        albums: JumpBackInAlbum[];
        onContextMenu: (event: MouseEvent<HTMLElement>, album: JumpBackInAlbum) => void;
        onHoverAlbum: (album: JumpBackInAlbum) => void;
        onOpenAlbum: (album: JumpBackInAlbum) => void;
        onPlayOrPauseAlbum: (
            event: MouseEvent,
            album: JumpBackInAlbum,
            isCurrentlyActive: boolean,
        ) => void;
    }) => {
        const activeIndex = usePlayerStoreBase((state) =>
            resolveMatchingJumpBackInIndex(albums, state.getCurrentSong()),
        );
        const isSectionPlaying = usePlayerStoreBase(
            (state) => activeIndex >= 0 && state.player.status === PlayerStatus.PLAYING,
        );

        if (albums.length === 0) return null;

        return (
            <section className={styles.section}>
                <div className={styles.sectionHeader}>
                    <h2 className={styles.sectionTitle}>Jump back in</h2>
                </div>
                <div className={styles.jumpList}>
                    {albums.map((album, idx) => {
                        const active = idx === activeIndex;
                        return (
                            <JumpBackInTile
                                active={active}
                                album={album}
                                index={idx}
                                key={album.id}
                                onContextMenu={onContextMenu}
                                onHoverAlbum={onHoverAlbum}
                                onOpenAlbum={onOpenAlbum}
                                onPlayOrPauseAlbum={onPlayOrPauseAlbum}
                                playing={active && isSectionPlaying}
                            />
                        );
                    })}
                </div>
            </section>
        );
    },
);

JumpBackInSection.displayName = 'JumpBackInSection';

interface HomeSongRowProps {
    activeTrack: boolean;
    index: number;
    onContextMenu: (event: MouseEvent<HTMLElement>, song: Song) => void;
    onOpenArtist: (artistId?: null | string, artistName?: string) => void;
    onPlaySong: (song: Song, isActiveTrack: boolean) => void;
    playing: boolean;
    song: Song;
}

const HomeSongRow = memo(
    ({
        activeTrack,
        index,
        onContextMenu,
        onOpenArtist,
        onPlaySong,
        playing,
        song,
    }: HomeSongRowProps) => {
        const durationText =
            song.duration && song.duration > 0 ? formatDuration(song.duration) : '';
        const artists =
            song.artists && song.artists.length > 0
                ? song.artists
                : song.artistName
                  ? [{ id: null, name: song.artistName }]
                  : [];

        const handleClick = useCallback(() => {
            onPlaySong(song, activeTrack);
        }, [activeTrack, onPlaySong, song]);

        const handleContextMenu = useCallback(
            (e: MouseEvent<HTMLElement>) => {
                onContextMenu(e, song);
            },
            [onContextMenu, song],
        );

        const handleKeyDown = useCallback(
            (e: KeyboardEvent<HTMLDivElement>) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    onPlaySong(song, activeTrack);
                }
            },
            [activeTrack, onPlaySong, song],
        );

        return (
            <div
                className={clsx(styles.row, activeTrack && styles.activeRow)}
                onClick={handleClick}
                onContextMenu={handleContextMenu}
                onKeyDown={handleKeyDown}
                role="button"
                tabIndex={0}
            >
                <span className={styles.rowArtWrap}>
                    <HomeArtwork
                        alt={song.name}
                        className={styles.rowArt}
                        fallbackIcon="itemSong"
                        seed={index + 3}
                        sizeVariant="thumb"
                        src={song.imageUrl}
                    />
                    <span
                        aria-hidden="true"
                        className={clsx(
                            styles.rowThumbOverlay,
                            activeTrack && styles.rowThumbOverlayActive,
                        )}
                    >
                        {activeTrack && (
                            <span
                                className={clsx(
                                    styles.playingEq,
                                    styles.rowThumbEq,
                                    !playing && styles.playingEqPaused,
                                )}
                            >
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                            </span>
                        )}
                        <span className={styles.rowThumbPlayIcon}>
                            <Icon icon={playing ? 'mediaPause' : 'mediaPlay'} size="xs" />
                        </span>
                    </span>
                </span>
                <span className={styles.rowMeta}>
                    <b className={styles.rowTitle}>{song.name}</b>
                    <small className={styles.muted}>
                        {artists.length > 0
                            ? artists.map((artist, idx) => (
                                  <Fragment key={`${artist.id || artist.name}_${idx}`}>
                                      {idx > 0 && ', '}
                                      <button
                                          className={styles.rowArtistLink}
                                          onClick={(e) => {
                                              e.stopPropagation();
                                              onOpenArtist(artist.id, artist.name);
                                          }}
                                          onKeyDown={(e) => {
                                              if (e.key === 'Enter' || e.key === ' ') {
                                                  e.stopPropagation();
                                              }
                                          }}
                                          onMouseEnter={() =>
                                              prefetchEchoArtistPage(artist.id, artist.name)
                                          }
                                          type="button"
                                      >
                                          {artist.name}
                                      </button>
                                  </Fragment>
                              ))
                            : 'Unknown artist'}
                    </small>
                </span>
                {durationText && <span className={styles.rowDuration}>{durationText}</span>}
            </div>
        );
    },
);

HomeSongRow.displayName = 'HomeSongRow';

const HomeSongListSection = memo(
    ({
        columns = 3,
        onContextMenu,
        onNearViewportChange,
        onOpenArtist,
        onPlaySong,
        sectionKey,
        songs,
        title,
    }: {
        columns?: 1 | 2 | 3;
        onContextMenu: (event: MouseEvent<HTMLElement>, song: Song) => void;
        onNearViewportChange?: (sectionKey: string, nearViewport: boolean) => void;
        onOpenArtist: (artistId?: null | string, artistName?: string) => void;
        onPlaySong: (song: Song, isActiveTrack: boolean) => void;
        sectionKey: string;
        songs: Song[];
        title: string;
    }) => {
        const sectionRef = useRef<HTMLElement | null>(null);

        const visibleSongs = useMemo(() => {
            if (columns <= 1) return songs;
            const fullRowCount = Math.floor(songs.length / columns) * columns;
            return songs.slice(0, fullRowCount);
        }, [columns, songs]);

        const songKeyToIndex = useMemo(() => {
            const indexMap = new Map<string, number>();
            for (let i = 0; i < visibleSongs.length; i += 1) {
                const s = visibleSongs[i];
                if (s.id && !indexMap.has(s.id)) {
                    indexMap.set(s.id, i);
                }
                const targetKey = resolveSongVideoId(s);
                if (targetKey && !indexMap.has(targetKey)) {
                    indexMap.set(targetKey, i);
                }
            }
            return indexMap;
        }, [visibleSongs]);

        const activeIndex = usePlayerStoreBase((state) => {
            if (songKeyToIndex.size === 0) return -1;
            const song = state.getCurrentSong();
            if (!song) return -1;
            const direct = songKeyToIndex.get(song.id);
            if (direct !== undefined) return direct;
            const vid = resolveSongVideoId(song);
            return vid ? (songKeyToIndex.get(vid) ?? -1) : -1;
        });
        const isSectionPlaying = usePlayerStoreBase(
            (state) => activeIndex >= 0 && state.player.status === PlayerStatus.PLAYING,
        );

        useEffect(() => {
            if (!onNearViewportChange) return undefined;
            if (visibleSongs.length === 0) {
                onNearViewportChange(sectionKey, false);
                return undefined;
            }
            const el = sectionRef.current;
            if (!el || typeof IntersectionObserver === 'undefined') {
                onNearViewportChange(sectionKey, true);
                return () => onNearViewportChange(sectionKey, false);
            }
            const observer = new IntersectionObserver(
                (entries) => {
                    onNearViewportChange(
                        sectionKey,
                        entries.some((entry) => entry.isIntersecting),
                    );
                },
                { rootMargin: '250px 0px' },
            );
            observer.observe(el);
            return () => {
                observer.disconnect();
                onNearViewportChange(sectionKey, false);
            };
        }, [onNearViewportChange, sectionKey, visibleSongs.length]);

        if (visibleSongs.length === 0) return null;

        const estimatedHeight = 38 + Math.ceil(visibleSongs.length / Math.max(1, columns)) * 60;

        return (
            <section
                className={clsx(styles.section, styles.songListSection)}
                ref={sectionRef}
                style={
                    {
                        '--song-list-intrinsic-height': `${estimatedHeight}px`,
                    } as CSSProperties
                }
            >
                <div className={styles.sectionHeader}>
                    <h2 className={styles.sectionTitle}>{title}</h2>
                </div>
                <div className={styles.list}>
                    {visibleSongs.map((song, idx) => {
                        const activeTrack = idx === activeIndex;
                        return (
                            <HomeSongRow
                                activeTrack={activeTrack}
                                index={idx}
                                key={song.id}
                                onContextMenu={onContextMenu}
                                onOpenArtist={onOpenArtist}
                                onPlaySong={onPlaySong}
                                playing={activeTrack && isSectionPlaying}
                                song={song}
                            />
                        );
                    })}
                </div>
            </section>
        );
    },
);

HomeSongListSection.displayName = 'HomeSongListSection';

const HomeShelfSection = memo(
    ({ children, itemCount, title }: { children: ReactNode; itemCount: number; title: string }) => {
        const shelfRef = useRef<HTMLDivElement | null>(null);
        const [scrollState, setScrollState] = useState({
            canScrollLeft: false,
            canScrollRight: false,
        });

        useEffect(() => {
            const el = shelfRef.current;
            if (!el) return undefined;

            let rafId = 0;
            let lastClientWidth = -1;
            let lastScrollLeft = -1;
            let lastScrollWidth = -1;

            const measureAndSync = () => {
                rafId = 0;
                const clientWidth = el.clientWidth;
                const scrollWidth = el.scrollWidth;
                const scrollLeft = el.scrollLeft;
                if (
                    clientWidth === lastClientWidth &&
                    scrollWidth === lastScrollWidth &&
                    scrollLeft === lastScrollLeft
                ) {
                    return;
                }
                lastClientWidth = clientWidth;
                lastScrollWidth = scrollWidth;
                lastScrollLeft = scrollLeft;

                const maxScrollLeft = scrollWidth - clientWidth;
                const nextLeft = scrollLeft > 4;
                const nextRight = maxScrollLeft > 4 && scrollLeft < maxScrollLeft - 4;

                setScrollState((prev) =>
                    prev.canScrollLeft === nextLeft && prev.canScrollRight === nextRight
                        ? prev
                        : { canScrollLeft: nextLeft, canScrollRight: nextRight },
                );
            };

            const scheduleUpdate = () => {
                if (!rafId) {
                    rafId = requestAnimationFrame(measureAndSync);
                }
            };

            measureAndSync();
            el.addEventListener('scroll', scheduleUpdate, { passive: true });

            if (typeof ResizeObserver !== 'undefined') {
                const observer = new ResizeObserver(scheduleUpdate);
                observer.observe(el);
                return () => {
                    if (rafId) cancelAnimationFrame(rafId);
                    el.removeEventListener('scroll', scheduleUpdate);
                    observer.disconnect();
                };
            }

            window.addEventListener('resize', scheduleUpdate, { passive: true });
            return () => {
                if (rafId) cancelAnimationFrame(rafId);
                el.removeEventListener('scroll', scheduleUpdate);
                window.removeEventListener('resize', scheduleUpdate);
            };
        }, [itemCount]);

        const handleScrollBy = useCallback((direction: -1 | 1) => {
            const el = shelfRef.current;
            if (!el) return;
            const step = Math.max(240, Math.round(el.clientWidth * 0.78));
            el.scrollBy({
                behavior: 'smooth',
                left: direction * step,
            });
        }, []);

        const showControls = scrollState.canScrollLeft || scrollState.canScrollRight;

        return (
            <section className={styles.section}>
                <div className={styles.sectionHeader}>
                    <h2 className={styles.sectionTitle}>{title}</h2>
                    {showControls && (
                        <div className={styles.shelfControls}>
                            <button
                                aria-label={`Scroll ${title} left`}
                                className={styles.shelfControlButton}
                                disabled={!scrollState.canScrollLeft}
                                onClick={() => handleScrollBy(-1)}
                                type="button"
                            >
                                <Icon icon="arrowLeftS" size="sm" />
                            </button>
                            <button
                                aria-label={`Scroll ${title} right`}
                                className={styles.shelfControlButton}
                                disabled={!scrollState.canScrollRight}
                                onClick={() => handleScrollBy(1)}
                                type="button"
                            >
                                <Icon icon="arrowRightS" size="sm" />
                            </button>
                        </div>
                    )}
                </div>
                <div className={styles.shelf} ref={shelfRef}>
                    {children}
                </div>
            </section>
        );
    },
);

HomeShelfSection.displayName = 'HomeShelfSection';

const PLACEHOLDER_ARTIST_NAME_RE = /^(?:album|artist|unknown artist|various artists)$/i;

interface HomeCollectionCardProps {
    entry: EchoHomeCollectionEntry;
    index: number;
    lazy: boolean;
    onContextMenu: (event: MouseEvent<HTMLElement>, entry: EchoHomeCollectionEntry) => void;
    onHoverEntry: (entry: EchoHomeCollectionEntry) => void;
    onOpen: (entry: EchoHomeCollectionEntry) => void;
    onOpenArtist: (artistId?: null | string, artistName?: string) => void;
}

const HomeCollectionCard = memo(
    ({
        entry,
        index,
        lazy,
        onContextMenu,
        onHoverEntry,
        onOpen,
        onOpenArtist,
    }: HomeCollectionCardProps) => {
        const handleClick = useCallback(() => {
            onOpen(entry);
        }, [entry, onOpen]);

        const handleContextMenu = useCallback(
            (e: MouseEvent<HTMLElement>) => {
                onContextMenu(e, entry);
            },
            [entry, onContextMenu],
        );

        const handleKeyDown = useCallback(
            (e: KeyboardEvent<HTMLDivElement>) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    onOpen(entry);
                }
            },
            [entry, onOpen],
        );

        const handleMouseEnter = useCallback(() => {
            onHoverEntry(entry);
        }, [entry, onHoverEntry]);

        const clickableArtists = useMemo(() => {
            if (entry.kind === 'album') {
                return (entry.data.artists || []).filter(
                    (a) =>
                        Boolean(a?.name?.trim()) && !PLACEHOLDER_ARTIST_NAME_RE.test(a.name.trim()),
                );
            }
            const author = entry.data.author;
            if (
                author?.id?.startsWith('UC') &&
                author.name?.trim() &&
                author.name.trim() === entry.subtitle?.trim() &&
                !PLACEHOLDER_ARTIST_NAME_RE.test(author.name.trim())
            ) {
                return [author];
            }
            return [];
        }, [entry]);

        return (
            <div
                className={clsx(styles.item, styles.shelfCard)}
                onClick={handleClick}
                onContextMenu={handleContextMenu}
                onKeyDown={handleKeyDown}
                onMouseEnter={handleMouseEnter}
                role="button"
                tabIndex={0}
            >
                <div className={styles.cardArtWrap}>
                    <HomeArtwork
                        alt={entry.title}
                        className={styles.itemArt}
                        fallbackIcon={entry.kind === 'playlist' ? 'playlist' : 'album'}
                        lazy={lazy}
                        seed={index + 2}
                        src={entry.thumbnail}
                    />
                </div>
                <b className={styles.itemTitle}>{entry.title}</b>
                <small className={styles.muted}>
                    {clickableArtists.length > 0
                        ? clickableArtists.map((artist, idx) => {
                              const targetId = artist.id || `artist_${artist.name}`;
                              return (
                                  <Fragment key={`${targetId}_${idx}`}>
                                      {idx > 0 && ', '}
                                      <button
                                          className={styles.rowArtistLink}
                                          onClick={(e) => {
                                              e.stopPropagation();
                                              onOpenArtist(artist.id, artist.name);
                                          }}
                                          onKeyDown={(e) => {
                                              if (e.key === 'Enter' || e.key === ' ') {
                                                  e.stopPropagation();
                                              }
                                          }}
                                          onMouseEnter={() =>
                                              prefetchEchoArtistPage(targetId, artist.name)
                                          }
                                          type="button"
                                      >
                                          {artist.name}
                                      </button>
                                  </Fragment>
                              );
                          })
                        : entry.subtitle}
                </small>
            </div>
        );
    },
);

HomeCollectionCard.displayName = 'HomeCollectionCard';

const HomeCollectionGridSection = memo(
    ({
        eagerCount = 0,
        entries,
        onContextMenu,
        onHoverEntry,
        onOpen,
        onOpenArtist,
        title,
    }: {
        eagerCount?: number;
        entries: EchoHomeCollectionEntry[];
        onContextMenu: (event: MouseEvent<HTMLElement>, entry: EchoHomeCollectionEntry) => void;
        onHoverEntry: (entry: EchoHomeCollectionEntry) => void;
        onOpen: (entry: EchoHomeCollectionEntry) => void;
        onOpenArtist: (artistId?: null | string, artistName?: string) => void;
        title: string;
    }) => {
        if (entries.length === 0) return null;

        return (
            <HomeShelfSection itemCount={entries.length} title={title}>
                {entries.map((entry, idx) => (
                    <HomeCollectionCard
                        entry={entry}
                        index={idx}
                        key={entry.id}
                        lazy={idx >= eagerCount}
                        onContextMenu={onContextMenu}
                        onHoverEntry={onHoverEntry}
                        onOpen={onOpen}
                        onOpenArtist={onOpenArtist}
                    />
                ))}
            </HomeShelfSection>
        );
    },
);

HomeCollectionGridSection.displayName = 'HomeCollectionGridSection';

interface ArtistCardProps {
    artist: EchoArtistItem;
    index: number;
    onContextMenu: (event: MouseEvent<HTMLElement>, artist: EchoArtistItem) => void;
    onOpen: (artist: EchoArtistItem) => void;
}

const EchoHomeArtistCard = memo(({ artist, index, onContextMenu, onOpen }: ArtistCardProps) => {
    const resolvedCover = useEchoArtistCover(artist);

    const handleClick = useCallback(() => {
        onOpen(artist);
    }, [artist, onOpen]);

    const handleContextMenu = useCallback(
        (event: MouseEvent<HTMLElement>) => {
            onContextMenu(event, artist);
        },
        [artist, onContextMenu],
    );

    const handleKeyDown = useCallback(
        (event: KeyboardEvent<HTMLDivElement>) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                onOpen(artist);
            }
        },
        [artist, onOpen],
    );

    const subtitle = artist.subscriberCountText?.trim() || 'Artist';

    return (
        <div
            className={clsx(styles.item, styles.round, styles.shelfArtistCard)}
            onClick={handleClick}
            onContextMenu={handleContextMenu}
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
    const displayName = useProfileStore((state) => state.displayName);
    const isOnline = useIsOnline();
    const prevOnlineRef = useRef(isOnline);
    const [showOfflineMiddle, setShowOfflineMiddle] = useState(!isOnline);
    const [offlineMiddleVisible, setOfflineMiddleVisible] = useState(!isOnline);
    const [showOnlineContent, setShowOnlineContent] = useState(isOnline);
    const [onlineContentVisible, setOnlineContentVisible] = useState(isOnline);

    useEffect(() => {
        if (!isOnline) {
            setShowOfflineMiddle(true);
            setOnlineContentVisible(false);
            const frame = requestAnimationFrame(() => setOfflineMiddleVisible(true));
            const hideTimer = setTimeout(() => setShowOnlineContent(false), 320);
            return () => {
                cancelAnimationFrame(frame);
                clearTimeout(hideTimer);
            };
        }

        setShowOnlineContent(true);
        setOfflineMiddleVisible(false);
        const frame = requestAnimationFrame(() => setOnlineContentVisible(true));
        const hideTimer = setTimeout(() => setShowOfflineMiddle(false), 320);
        return () => {
            cancelAnimationFrame(frame);
            clearTimeout(hideTimer);
        };
    }, [isOnline]);

    const initialStored = useMemo(() => readStoredLanguages(), []);
    const timeContext = useMemo(() => getTimeContext(), []);

    const initialSetup = useMemo(() => {
        const cacheKey = buildHomeLanguageCacheKey(initialStored.languages);
        const memEntry = echoHomeFeedCache.get(cacheKey);
        const persisted = memEntry ? null : readHomeSnapshotCached(cacheKey);
        const allMode = isAllLanguagesSelection(initialStored.languages);
        const baselineContext: JumpBackInFilterContext = memEntry?.value.jumpBackInContext ?? {
            allMode,
            fallbackAlbums: [],
            favorites: [],
            languageAlbumIds: new Set(),
            languageArtistNames: new Set(),
            languageSongIds: new Set(),
            playlistSongs: [],
        };
        const snapshotData = memEntry?.value.data ?? persisted?.data ?? null;
        const baselineKey = buildBaselineCacheKey({
            allMode,
            cacheKey,
            contextUpdatedAt: memEntry?.updatedAt ?? persisted?.updatedAt ?? 0,
            hasContextAlbums: baselineContext.fallbackAlbums.length > 0,
            timeOfDay: timeContext.timeOfDay,
        });
        const cachedBaseline = localBaselineCache.get(baselineKey);
        if (cachedBaseline) {
            return {
                baselineContext,
                baselineKey,
                hasImmediateContent: cachedBaseline.hasAnyLocalOrCachedContent,
                needsIdleRecompute: false,
                state: cachedBaseline.state,
            };
        }

        if (snapshotData) {
            const hasContent =
                snapshotData.jumpBackIn.length > 0 ||
                snapshotData.albumsForYou.length > 0 ||
                snapshotData.frequentSongs.length > 0 ||
                snapshotData.quickPicks.length > 0 ||
                snapshotData.forgottenFavorites.length > 0 ||
                snapshotData.madeForYou.length > 0 ||
                snapshotData.artists.length > 0;
            return {
                baselineContext,
                baselineKey,
                hasImmediateContent: hasContent,
                needsIdleRecompute: true,
                state: snapshotData,
            };
        }

        return {
            baselineContext,
            baselineKey,
            hasImmediateContent: false,
            needsIdleRecompute: true,
            state: EMPTY_HOME_STATE,
        };
    }, [initialStored.languages, timeContext.timeOfDay]);

    const [selectedLanguages, setSelectedLanguages] = useState<string[]>(initialStored.languages);
    const [draftLanguages, setDraftLanguages] = useState<string[]>(initialStored.languages);
    const [languageModalOpened, languageModalHandlers] = useDisclosure(false);

    useEffect(() => {
        const handleLanguagesUpdated = (event: Event) => {
            const detail = (event as CustomEvent<string[]>).detail;
            if (!Array.isArray(detail) || detail.length === 0) return;
            setSelectedLanguages(detail);
            setDraftLanguages(detail);
        };
        window.addEventListener('echo:languages-updated', handleLanguagesUpdated);
        return () => window.removeEventListener('echo:languages-updated', handleLanguagesUpdated);
    }, []);

    const [homeState, setHomeState] = useState<EchoHomeState>(() => initialSetup.state);
    const [isLoading, setIsLoading] = useState(() => !initialSetup.hasImmediateContent);
    const [songColumns, setSongColumns] = useState<1 | 2 | 3>(3);
    const mainRef = useRef<HTMLElement | null>(null);
    const isActivelyScrollingRef = useRef(false);
    const [nearViewportSongSections, setNearViewportSongSections] = useState<
        Record<string, boolean>
    >({});
    const selectedLanguagesRef = useRef<string[]>(selectedLanguages);
    selectedLanguagesRef.current = selectedLanguages;

    const loadGenerationRef = useRef(0);
    const activeFeedAbortRef = useRef<AbortController | null>(null);
    const jumpBackInContextRef = useRef<JumpBackInFilterContext>(initialSetup.baselineContext);

    const resolveCachedLocalBaseline = useCallback(
        (args: {
            allMode: boolean;
            cacheKey: string;
            contextUpdatedAt: number;
            jumpBackInContext: JumpBackInFilterContext;
            snapshotData?: EchoHomeState | null;
        }): CachedLocalBaselineEntry => {
            const baselineKey = buildBaselineCacheKey({
                allMode: args.allMode,
                cacheKey: args.cacheKey,
                contextUpdatedAt: args.contextUpdatedAt,
                hasContextAlbums: args.jumpBackInContext.fallbackAlbums.length > 0,
                timeOfDay: timeContext.timeOfDay,
            });
            const hit = localBaselineCache.get(baselineKey);
            if (hit) {
                return hit;
            }
            const computed = computeLocalHomeBaseline({
                allMode: args.allMode,
                jumpBackInContext: args.jumpBackInContext,
                snapshotData: args.snapshotData,
                timeOfDay: timeContext.timeOfDay,
            });
            const entry: CachedLocalBaselineEntry = {
                hasAnyLocalOrCachedContent: computed.hasAnyLocalOrCachedContent,
                key: baselineKey,
                state: computed.state,
                tasteProfile: computed.tasteProfile,
            };
            if (localBaselineCache.size >= MAX_LOCAL_BASELINE_CACHE) {
                const oldest = localBaselineCache.keys().next().value;
                if (oldest !== undefined) localBaselineCache.delete(oldest);
            }
            localBaselineCache.set(baselineKey, entry);
            return entry;
        },
        [timeContext.timeOfDay],
    );

    const loadHomeFeed = useCallback(
        async (languagesToLoad: string[]) => {
            const generation = ++loadGenerationRef.current;
            activeFeedAbortRef.current?.abort();
            const controller = new AbortController();
            activeFeedAbortRef.current = controller;
            const { signal } = controller;

            const cacheKey = buildHomeLanguageCacheKey(languagesToLoad);
            const allMode = isAllLanguagesSelection(languagesToLoad);
            const memEntry = echoHomeFeedCache.get(cacheKey);
            const persisted = !memEntry ? readHomeSnapshotCached(cacheKey) : null;
            if (persisted?.data && !lastWrittenSnapshotState.has(cacheKey)) {
                lastWrittenSnapshotState.set(cacheKey, persisted.data);
            }

            const activeContext: JumpBackInFilterContext = memEntry?.value.jumpBackInContext ?? {
                allMode,
                fallbackAlbums: [],
                favorites: [],
                languageAlbumIds: new Set(),
                languageArtistNames: new Set(),
                languageSongIds: new Set(),
                playlistSongs: [],
            };
            jumpBackInContextRef.current = activeContext;

            const stage0Key = buildBaselineCacheKey({
                allMode,
                cacheKey,
                contextUpdatedAt: memEntry?.updatedAt ?? persisted?.updatedAt ?? 0,
                hasContextAlbums: activeContext.fallbackAlbums.length > 0,
                timeOfDay: timeContext.timeOfDay,
            });
            const cachedStage0 = localBaselineCache.get(stage0Key);

            const prevData = memEntry?.value.data ?? persisted?.data ?? null;
            const prevMeta = memEntry?.value.meta ?? persisted?.meta;
            const visitNow = Date.now();
            const visitSignals = readHomeTasteSignals();
            const visitQualifyingPlays = countQualifyingPlays(visitSignals.history);
            const visitLatestPlayAt = resolveLatestIntentPlayAt(
                visitSignals.albumHistory,
                visitSignals.history,
            );
            const needsTasteRefresh =
                !prevMeta ||
                latestTasteDirtyAt >
                    Math.min(prevMeta.quickPicksAt || 0, prevMeta.albumsForYouAt || 0);

            const hasCompleteFreshSnapshot =
                Boolean(prevData && prevMeta) &&
                !needsTasteRefresh &&
                Boolean(prevData?.madeForYou.length) &&
                Boolean(prevData?.artists.length) &&
                !shouldRefreshHomeShelf({
                    hasItems: Boolean(prevData?.albumsForYou.length),
                    meta: prevMeta,
                    now: visitNow,
                    qualifyingPlays: visitQualifyingPlays,
                    shelf: 'albumsForYou',
                    timeOfDay: timeContext.timeOfDay,
                }) &&
                !shouldRefreshHomeShelf({
                    hasItems: Boolean(prevData?.quickPicks.length),
                    meta: prevMeta,
                    now: visitNow,
                    qualifyingPlays: visitQualifyingPlays,
                    shelf: 'quickPicks',
                    timeOfDay: timeContext.timeOfDay,
                }) &&
                !shouldRefreshHomeShelf({
                    hasItems: Boolean(prevData?.frequentSongs.length),
                    meta: prevMeta,
                    now: visitNow,
                    qualifyingPlays: visitQualifyingPlays,
                    shelf: 'frequentSongs',
                    timeOfDay: timeContext.timeOfDay,
                });

            if (hasCompleteFreshSnapshot && prevData && prevMeta) {
                const needsJumpRefresh = shouldRefreshHomeShelf({
                    hasItems: Boolean(prevData.jumpBackIn.length),
                    latestContainerPlayAt: visitLatestPlayAt,
                    meta: prevMeta,
                    now: visitNow,
                    qualifyingPlays: visitQualifyingPlays,
                    shelf: 'jumpBackIn',
                    timeOfDay: timeContext.timeOfDay,
                });
                const hydratedContext: JumpBackInFilterContext =
                    activeContext.fallbackAlbums.length > 0
                        ? {
                              ...activeContext,
                              favorites: visitSignals.favorites,
                              playlistSongs: visitSignals.playlistSongs,
                          }
                        : {
                              ...activeContext,
                              fallbackAlbums: prevData.albumsForYou.map((entry) =>
                                  mapEchoAlbumToFeishinAlbum(entry.data),
                              ),
                              favorites: visitSignals.favorites,
                              playlistSongs: visitSignals.playlistSongs,
                          };
                const refreshedJumpBackIn = needsJumpRefresh
                    ? resolveJumpBackInAlbumsForContext(hydratedContext)
                    : prevData.jumpBackIn;
                const nextData = needsJumpRefresh
                    ? {
                          ...prevData,
                          jumpBackIn:
                              refreshedJumpBackIn.length > 0
                                  ? refreshedJumpBackIn
                                  : prevData.jumpBackIn,
                      }
                    : prevData;
                const nextMeta: HomeShelfMeta = needsJumpRefresh
                    ? { ...prevMeta, jumpBackInAt: Math.max(visitNow, visitLatestPlayAt) }
                    : prevMeta;
                setHomeState((prev) => (areHomeStatesEquivalent(prev, nextData) ? prev : nextData));
                setIsLoading((prev) => (prev ? false : prev));
                if (needsJumpRefresh) {
                    echoHomeFeedCache.set(cacheKey, {
                        data: nextData,
                        jumpBackInContext: activeContext,
                        meta: nextMeta,
                    });
                    scheduleWriteHomeSnapshot(cacheKey, nextData, nextMeta);
                }
                return;
            }

            if (cachedStage0) {
                setHomeState((prev) =>
                    areHomeStatesEquivalent(prev, cachedStage0.state) ? prev : cachedStage0.state,
                );
                setIsLoading((prev) =>
                    prev === !cachedStage0.hasAnyLocalOrCachedContent
                        ? prev
                        : !cachedStage0.hasAnyLocalOrCachedContent,
                );
            } else if (prevData) {
                setHomeState((prev) => (areHomeStatesEquivalent(prev, prevData) ? prev : prevData));
                setIsLoading((prev) => (prev ? false : prev));
            }

            const stage0 = cachedStage0
                ? cachedStage0
                : await new Promise<CachedLocalBaselineEntry>((resolve) => {
                      scheduleIdleBaselineWork(() => {
                          if (signal.aborted || generation !== loadGenerationRef.current) {
                              resolve({
                                  hasAnyLocalOrCachedContent: false,
                                  key: stage0Key,
                                  state: EMPTY_HOME_STATE,
                                  tasteProfile: buildUserTasteProfile({
                                      albumHistory: [],
                                      excludedIds: EMPTY_EXCLUDED_IDS,
                                      favoriteAlbums: [],
                                      favoriteArtists: [],
                                      favorites: [],
                                      history: [],
                                      playlistSongs: [],
                                      timeOfDay: timeContext.timeOfDay,
                                  }),
                              });
                              return;
                          }
                          const computed = resolveCachedLocalBaseline({
                              allMode,
                              cacheKey,
                              contextUpdatedAt: memEntry?.updatedAt ?? persisted?.updatedAt ?? 0,
                              jumpBackInContext: activeContext,
                              snapshotData: memEntry?.value.data ?? persisted?.data ?? null,
                          });
                          startTransition(() => {
                              setHomeState((prev) =>
                                  areHomeStatesEquivalent(prev, computed.state)
                                      ? prev
                                      : computed.state,
                              );
                              setIsLoading((prev) =>
                                  prev === !computed.hasAnyLocalOrCachedContent
                                      ? prev
                                      : !computed.hasAnyLocalOrCachedContent,
                              );
                          });
                          resolve(computed);
                      });
                  });

            if (signal.aborted || generation !== loadGenerationRef.current) {
                return;
            }

            try {
                const { albumHistory, favoriteAlbums, favorites, history, playlistSongs } =
                    visitSignals;
                const hiddenIds = EMPTY_EXCLUDED_IDS;
                const playbackSnapshot = getPlaybackHistorySnapshot({ externalHistory: history });
                const tasteProfile = stage0.tasteProfile;

                // Kick off Stage 2 (editorial discovery) immediately in parallel alongside Stage 1
                const explorePromise = fetchEchoExplorePage({ signal }).catch(() => null);
                const chartsPromise = fetchEchoChartsPage({ signal }).catch(() => null);
                const homePromise = allMode
                    ? fetchEchoHomePage({ signal }).catch(() => null)
                    : Promise.resolve(null);

                if (allMode) {
                    // Stage 1: Listener-seeded Automix (/next), related pools & artist top songs
                    const seedIds = tasteProfile.diverseSeeds
                        .map((s) => resolveSongVideoId(s) || s.id)
                        .filter(Boolean);
                    const artistIds = resolveArtistFetchTargets(tasteProfile, 3);

                    const nextPromise = Promise.allSettled(
                        seedIds
                            .slice(0, 2)
                            .map((id) => fetchEchoNextRadio({ signal, videoId: id })),
                    );
                    const relatedPromise = Promise.allSettled(
                        seedIds.map((id) => fetchEchoRelatedPage(id, signal)),
                    );
                    const artistPagesPromise = Promise.allSettled(
                        artistIds.map((id) => fetchEchoArtistPage(id)),
                    );

                    const [nextSettled, relatedSettled, artistSettled] = await Promise.all([
                        nextPromise,
                        relatedPromise,
                        artistPagesPromise,
                    ]);
                    if (signal.aborted || generation !== loadGenerationRef.current) return;

                    const stage1NextSongs: Song[] = [];
                    for (const res of nextSettled) {
                        if (res.status === 'fulfilled' && res.value?.items?.length) {
                            stage1NextSongs.push(...res.value.items);
                        }
                    }

                    const stage1RelatedSongs: Song[] = [];
                    const stage1RelatedArtistNames: string[] = [];
                    for (const res of relatedSettled) {
                        if (res.status === 'fulfilled' && res.value?.sections?.length) {
                            const extractedRel = extractSectionsFromHomeResponse(
                                res.value.sections,
                            );
                            stage1RelatedSongs.push(...extractedRel.songs);
                            for (const artist of extractedRel.artists) {
                                if (artist.title) stage1RelatedArtistNames.push(artist.title);
                            }
                        }
                    }

                    const resolvedArtistPages = artistSettled
                        .filter(
                            (
                                r,
                            ): r is PromiseFulfilledResult<
                                Awaited<ReturnType<typeof fetchEchoArtistPage>>
                            > => r.status === 'fulfilled',
                        )
                        .map((r) => r.value);
                    const {
                        albums: artistAlbums,
                        similarArtists,
                        songs: artistTopSongs,
                    } = extractAlbumsAndSimilarArtistsFromArtistPages(resolvedArtistPages);

                    for (const artist of similarArtists) {
                        if (artist.title) stage1RelatedArtistNames.push(artist.title);
                    }

                    const stage1JumpBackIn = selectJumpBackInAlbums({
                        albumHistory,
                        fallbackAlbums: stage0.state.jumpBackIn.map(toFeishinAlbumFromJumpBackIn),
                        favoriteSongs: favorites,
                        history,
                        limit: 8,
                        playlistSongs,
                    });

                    const stage1Frequent = selectFrequentListeningSongs({
                        excludedIds: hiddenIds,
                        favorites,
                        history,
                        limit: 6,
                        playbackSnapshot,
                        skippedIds: tasteProfile.skippedIds,
                    });

                    const stage1Albums = selectPersonalizedAlbums({
                        artistDiscographyAlbums: artistAlbums,
                        excludeAlbumIds: buildExcludedAlbumSet(stage1JumpBackIn),
                        favoriteAlbums,
                        favorites,
                        homeAlbums: stage0.state.albumsForYou.map((a) => a.data),
                        limit: 8,
                        relatedSongs: [...stage1NextSongs, ...stage1RelatedSongs],
                        tasteProfile,
                    });

                    const stage1QuickPicks = rankQuickPicksPersonalized({
                        artistSongs: artistTopSongs,
                        avoidIds: buildSongExcludeSet(stage1Frequent),
                        editorialSongs: stage0.state.quickPicks,
                        excludedIds: hiddenIds,
                        favorites,
                        history,
                        limit: 12,
                        nextSongs: stage1NextSongs,
                        playbackSnapshot,
                        playlistSongs,
                        relatedArtistNames: stage1RelatedArtistNames,
                        relatedSongs: stage1RelatedSongs,
                        tasteProfile,
                    });

                    const stage1Forgotten = selectForgottenFavorites({
                        excludeIds: buildSongExcludeSet([...stage1Frequent, ...stage1QuickPicks]),
                        favorites,
                        history,
                        limit: 6,
                    });

                    if (
                        stage1NextSongs.length > 0 ||
                        stage1RelatedSongs.length > 0 ||
                        artistTopSongs.length > 0 ||
                        artistAlbums.length > 0 ||
                        stage0.hasAnyLocalOrCachedContent
                    ) {
                        const nextStage1Artists =
                            tasteProfile.topArtists.length > 0
                                ? dedupeArtists([...tasteProfile.topArtists, ...similarArtists], 12)
                                : null;
                        startTransition(() => {
                            setHomeState((prev) =>
                                mergeChangedHomeSections(prev, {
                                    albumsForYou:
                                        !needsTasteRefresh &&
                                        prevData?.albumsForYou.length &&
                                        !shouldRefreshHomeShelf({
                                            hasItems: true,
                                            meta: prevMeta,
                                            now: visitNow,
                                            qualifyingPlays: visitQualifyingPlays,
                                            shelf: 'albumsForYou',
                                            timeOfDay: timeContext.timeOfDay,
                                        })
                                            ? prevData.albumsForYou
                                            : stage1Albums.length > 0
                                              ? stage1Albums
                                              : prev.albumsForYou,
                                    artists: nextStage1Artists ?? prev.artists,
                                    forgottenFavorites: stage1Forgotten,
                                    frequentSongs:
                                        !needsTasteRefresh &&
                                        prevData?.frequentSongs.length &&
                                        !shouldRefreshHomeShelf({
                                            hasItems: true,
                                            meta: prevMeta,
                                            now: visitNow,
                                            qualifyingPlays: visitQualifyingPlays,
                                            shelf: 'frequentSongs',
                                            timeOfDay: timeContext.timeOfDay,
                                        })
                                            ? prevData.frequentSongs
                                            : stage1Frequent,
                                    jumpBackIn:
                                        !needsTasteRefresh &&
                                        prevData?.jumpBackIn.length &&
                                        !shouldRefreshHomeShelf({
                                            hasItems: true,
                                            latestContainerPlayAt: visitLatestPlayAt,
                                            meta: prevMeta,
                                            now: visitNow,
                                            qualifyingPlays: visitQualifyingPlays,
                                            shelf: 'jumpBackIn',
                                            timeOfDay: timeContext.timeOfDay,
                                        })
                                            ? prevData.jumpBackIn
                                            : stage1JumpBackIn,
                                    madeForYou: prev.madeForYou,
                                    quickPicks:
                                        !needsTasteRefresh &&
                                        prevData?.quickPicks.length &&
                                        !shouldRefreshHomeShelf({
                                            hasItems: true,
                                            meta: prevMeta,
                                            now: visitNow,
                                            qualifyingPlays: visitQualifyingPlays,
                                            shelf: 'quickPicks',
                                            timeOfDay: timeContext.timeOfDay,
                                        })
                                            ? prevData.quickPicks
                                            : stage1QuickPicks.length > 0
                                              ? stage1QuickPicks
                                              : prev.quickPicks,
                                    stage: prev.stage,
                                }),
                            );
                            if (stage1Albums.length > 0 || stage1QuickPicks.length > 0) {
                                setIsLoading((prev) => (prev ? false : prev));
                            }
                        });
                    }

                    // Stage 2: Background discovery (Home, Explore, Charts) + final re-rank
                    const [exploreRes, chartsRes, homeRes] = await Promise.all([
                        explorePromise,
                        chartsPromise,
                        homePromise,
                    ]);
                    if (signal.aborted || generation !== loadGenerationRef.current) return;

                    let allHomeSections = homeRes?.sections || [];
                    if (allHomeSections.length < 4 && homeRes?.continuation) {
                        const cont = await fetchEchoHomePage({
                            continuation: homeRes.continuation,
                            signal,
                        }).catch(() => null);
                        if (signal.aborted || generation !== loadGenerationRef.current) return;
                        if (cont?.sections?.length) {
                            allHomeSections = [...allHomeSections, ...cont.sections];
                        }
                    }

                    const chartsData = extractChartsData(
                        chartsRes?.sections || [],
                        languagesToLoad,
                        true,
                    );
                    const extracted = extractSectionsFromHomeResponse(allHomeSections);
                    const editorialSongs = dedupeSongs(extracted.songs, hiddenIds);
                    const newReleaseAlbums = exploreRes?.newReleaseAlbums || [];

                    const fallbackAlbums = [
                        ...extracted.albums.map((alb) => mapEchoAlbumToFeishinAlbum(alb)),
                        ...newReleaseAlbums.map((alb) => mapEchoAlbumToFeishinAlbum(alb)),
                    ];
                    jumpBackInContextRef.current = {
                        allMode: true,
                        fallbackAlbums,
                        favorites,
                        languageAlbumIds: new Set(),
                        languageArtistNames: new Set(),
                        languageSongIds: new Set(),
                        playlistSongs,
                    };

                    const jumpBackIn = selectJumpBackInAlbums({
                        albumHistory,
                        fallbackAlbums,
                        favoriteSongs: favorites,
                        history,
                        limit: 8,
                        playlistSongs,
                    });

                    const frequentSongs = selectFrequentListeningSongs({
                        excludedIds: hiddenIds,
                        favorites,
                        history,
                        limit: 6,
                        playbackSnapshot,
                        skippedIds: tasteProfile.skippedIds,
                    });

                    const albumsForYou = selectPersonalizedAlbums({
                        artistDiscographyAlbums: artistAlbums,
                        excludeAlbumIds: buildExcludedAlbumSet(jumpBackIn),
                        favoriteAlbums,
                        favorites,
                        homeAlbums: extracted.albums,
                        limit: 8,
                        newReleaseAlbums,
                        relatedSongs: [...stage1NextSongs, ...stage1RelatedSongs],
                        tasteProfile,
                    });

                    const quickPicks = rankQuickPicksPersonalized({
                        artistSongs: artistTopSongs,
                        avoidIds: buildSongExcludeSet(frequentSongs),
                        editorialSongs,
                        excludedIds: hiddenIds,
                        favorites,
                        history,
                        limit: 12,
                        nextSongs: stage1NextSongs,
                        playbackSnapshot,
                        playlistSongs,
                        relatedArtistNames: stage1RelatedArtistNames,
                        relatedSongs: stage1RelatedSongs,
                        tasteProfile,
                    });

                    const forgottenFavorites = selectForgottenFavorites({
                        excludeIds: buildSongExcludeSet([...frequentSongs, ...quickPicks]),
                        favorites,
                        history,
                        limit: 6,
                    });

                    const madeForYou = rankMadeForYouCollections({
                        chartPlaylists: chartsData.playlists,
                        excludeAlbumIds: buildExcludedAlbumSet(jumpBackIn, albumsForYou),
                        homeAlbums: extracted.albums,
                        homePlaylists: extracted.playlists,
                        limit: 12,
                        tasteProfile,
                    });

                    const discoveryArtists = extractArtistsFromSongs(
                        [...stage1NextSongs, ...stage1RelatedSongs, ...quickPicks],
                        12,
                    );
                    const artists =
                        tasteProfile.stage === 'established' && tasteProfile.topArtists.length >= 6
                            ? dedupeArtists([...tasteProfile.topArtists, ...similarArtists], 12)
                            : dedupeArtists(
                                  [
                                      ...tasteProfile.topArtists,
                                      ...similarArtists,
                                      ...discoveryArtists,
                                      ...extracted.artists,
                                      ...chartsData.artists,
                                  ],
                                  12,
                              );

                    const rawHomeState: EchoHomeState = {
                        albumsForYou,
                        artists,
                        forgottenFavorites,
                        frequentSongs,
                        jumpBackIn,
                        madeForYou,
                        quickPicks,
                        stage: tasteProfile.stage,
                    };
                    const stabilized = applyShelfStabilityPolicy({
                        candidateState: rawHomeState,
                        forceTasteRefresh: needsTasteRefresh,
                        latestContainerPlayAt: visitLatestPlayAt,
                        now: Date.now(),
                        prevData,
                        prevMeta,
                        qualifyingPlays: visitQualifyingPlays,
                        timeOfDay: timeContext.timeOfDay,
                    });

                    echoHomeFeedCache.set(cacheKey, {
                        data: stabilized.state,
                        jumpBackInContext: jumpBackInContextRef.current,
                        meta: stabilized.meta,
                    });
                    scheduleWriteHomeSnapshot(cacheKey, stabilized.state, stabilized.meta);
                    startTransition(() => {
                        setHomeState((prev) => mergeChangedHomeSections(prev, stabilized.state));
                    });
                    return;
                }

                // Specific language(s) branch: fetch language mood & genre feeds + charts concurrently
                const [exploreRes, chartsRes] = await Promise.all([explorePromise, chartsPromise]);
                if (signal.aborted || generation !== loadGenerationRef.current) return;

                const chartsData = extractChartsData(
                    chartsRes?.sections || [],
                    languagesToLoad,
                    false,
                );
                const moodItems: EchoMoodGenreItem[] = (exploreRes?.moodAndGenres || []).flatMap(
                    (category) => category.items || [],
                );
                const targets = resolveExploreTargetsForLanguages(languagesToLoad, moodItems);

                const browseResponses = await Promise.all(
                    targets.map((target) =>
                        fetchEchoBrowsePage({
                            browseId: target.browseId,
                            params: target.params,
                            signal,
                        }).catch(() => null),
                    ),
                );
                if (signal.aborted || generation !== loadGenerationRef.current) return;

                const perLanguageSongs: Song[][] = [];
                const perLanguageAlbums: EchoAlbumItem[] = [];
                const perLanguagePlaylists: EchoPlaylistItem[] = [];

                for (const response of browseResponses) {
                    if (!response?.sections?.length) continue;
                    const parsed = extractSectionsFromHomeResponse(response.sections);
                    if (parsed.songs.length > 0) perLanguageSongs.push(parsed.songs);
                    if (parsed.albums.length > 0) perLanguageAlbums.push(...parsed.albums);
                    if (parsed.playlists.length > 0) perLanguagePlaylists.push(...parsed.playlists);
                }

                const languageSongs = dedupeSongs(interleaveLists(perLanguageSongs), hiddenIds);
                const seedLanguageSongIds = new Set(
                    languageSongs
                        .map((song) => resolveSongVideoId(song) || song.id)
                        .filter(Boolean),
                );
                const seedLanguageArtistIds = new Set(
                    languageSongs
                        .flatMap((song) => song.artists.map((artist) => artist.id))
                        .filter((id): id is string => Boolean(id)),
                );
                const seedLanguageArtistNames = new Set(
                    languageSongs
                        .flatMap((song) =>
                            song.artists.map((artist) => artist.name.trim().toLowerCase()),
                        )
                        .filter(Boolean),
                );
                const matchesLangPool = (song: Song) => {
                    const key = resolveSongVideoId(song) || song.id;
                    if (key && seedLanguageSongIds.has(key)) return true;
                    return song.artists.some(
                        (artist) =>
                            (artist.id && seedLanguageArtistIds.has(artist.id)) ||
                            seedLanguageArtistNames.has(artist.name.trim().toLowerCase()),
                    );
                };

                const personalLangSeedIds = [
                    ...tasteProfile.diverseSeeds.filter(matchesLangPool),
                    ...favorites.filter(matchesLangPool),
                    ...history.map((e) => e.song).filter(matchesLangPool),
                ]
                    .map((s) => resolveSongVideoId(s) || s.id)
                    .filter((id, idx, arr) => Boolean(id) && arr.indexOf(id) === idx)
                    .slice(0, 3);
                const topLangSeeds =
                    personalLangSeedIds.length > 0
                        ? personalLangSeedIds
                        : languageSongs
                              .slice(0, 2)
                              .map((s) => resolveSongVideoId(s) || s.id)
                              .filter(Boolean);
                const langArtistTargets = tasteProfile.topArtists
                    .filter(
                        (artist) =>
                            !isExcludedHomeArtist(artist) &&
                            (seedLanguageArtistIds.has(artist.id) ||
                                seedLanguageArtistNames.has(artist.title.trim().toLowerCase())),
                    )
                    .map((artist) => artist.id?.trim() || artist.title?.trim())
                    .filter((id): id is string => Boolean(id))
                    .slice(0, 2);

                const [nextLangSettled, relatedResults, langArtistSettled] = await Promise.all([
                    Promise.allSettled(
                        topLangSeeds
                            .slice(0, 2)
                            .map((id) => fetchEchoNextRadio({ signal, videoId: id })),
                    ),
                    Promise.allSettled(topLangSeeds.map((id) => fetchEchoRelatedPage(id, signal))),
                    Promise.allSettled(langArtistTargets.map((id) => fetchEchoArtistPage(id))),
                ]);
                if (signal.aborted || generation !== loadGenerationRef.current) return;

                const nextLangSongs: Song[] = [];
                for (const res of nextLangSettled) {
                    if (res.status === 'fulfilled' && res.value?.items?.length) {
                        nextLangSongs.push(...res.value.items);
                    }
                }

                const relatedLangSongsRaw: Song[] = [];
                const relatedLangArtistNames: string[] = [];
                for (const res of relatedResults) {
                    if (res.status === 'fulfilled' && res.value?.sections?.length) {
                        const extractedRel = extractSectionsFromHomeResponse(res.value.sections);
                        relatedLangSongsRaw.push(...extractedRel.songs);
                        for (const artist of extractedRel.artists) {
                            if (artist.title) relatedLangArtistNames.push(artist.title);
                        }
                    }
                }
                const relatedLangSongs = dedupeSongs(relatedLangSongsRaw, hiddenIds);

                const resolvedLangArtistPages = langArtistSettled
                    .filter(
                        (
                            r,
                        ): r is PromiseFulfilledResult<
                            Awaited<ReturnType<typeof fetchEchoArtistPage>>
                        > => r.status === 'fulfilled',
                    )
                    .map((r) => r.value);
                const {
                    albums: langArtistAlbums,
                    similarArtists: langSimilarArtists,
                    songs: langArtistTopSongs,
                } = extractAlbumsAndSimilarArtistsFromArtistPages(resolvedLangArtistPages);
                for (const artist of langSimilarArtists) {
                    if (artist.title) relatedLangArtistNames.push(artist.title);
                }

                const languagePool = [...languageSongs, ...nextLangSongs, ...relatedLangSongs];
                const languageSongIds = new Set(
                    languagePool.map((song) => resolveSongVideoId(song) || song.id).filter(Boolean),
                );
                const languageArtistIds = new Set(
                    languagePool
                        .flatMap((song) => song.artists.map((artist) => artist.id))
                        .filter((id): id is string => Boolean(id)),
                );
                const languageArtistNames = new Set(
                    languagePool
                        .flatMap((song) =>
                            song.artists.map((artist) => artist.name.trim().toLowerCase()),
                        )
                        .filter(Boolean),
                );
                const languageAlbumIds = new Set(
                    [...perLanguageAlbums, ...langArtistAlbums]
                        .map((alb) => alb.browseId || alb.id)
                        .filter(Boolean),
                );
                const matchesExpandedLang = (song: Song) => {
                    const key = resolveSongVideoId(song) || song.id;
                    if (key && languageSongIds.has(key)) return true;
                    if (song.albumId && languageAlbumIds.has(song.albumId)) return true;
                    return song.artists.some(
                        (artist) =>
                            (artist.id && languageArtistIds.has(artist.id)) ||
                            languageArtistNames.has(artist.name.trim().toLowerCase()),
                    );
                };
                const matchingHistoryEntries = history.filter((entry) =>
                    matchesExpandedLang(entry.song),
                );
                const matchingFavorites = favorites.filter(matchesExpandedLang);
                const matchingPlaylistSongs = playlistSongs.filter(matchesExpandedLang);

                jumpBackInContextRef.current = {
                    allMode: false,
                    fallbackAlbums: [...langArtistAlbums, ...perLanguageAlbums].map((alb) =>
                        mapEchoAlbumToFeishinAlbum(alb),
                    ),
                    favorites: matchingFavorites,
                    languageAlbumIds,
                    languageArtistNames,
                    languageSongIds,
                    playlistSongs: matchingPlaylistSongs,
                };

                const jumpBackIn = resolveJumpBackInAlbumsForContext(jumpBackInContextRef.current);

                const frequentSongs = selectFrequentListeningSongs({
                    excludedIds: hiddenIds,
                    favorites: matchingFavorites,
                    history: matchingHistoryEntries,
                    limit: 6,
                    playbackSnapshot,
                    skippedIds: tasteProfile.skippedIds,
                });

                const albumsForYou = selectPersonalizedAlbums({
                    artistDiscographyAlbums: langArtistAlbums,
                    excludeAlbumIds: buildExcludedAlbumSet(jumpBackIn),
                    favoriteAlbums,
                    favorites: matchingFavorites,
                    homeAlbums: perLanguageAlbums,
                    limit: 8,
                    relatedSongs: [...nextLangSongs, ...relatedLangSongs],
                    tasteProfile,
                });

                const quickPicks = rankQuickPicksPersonalized({
                    artistSongs: langArtistTopSongs,
                    avoidIds: buildSongExcludeSet(frequentSongs),
                    editorialSongs: languageSongs,
                    excludedIds: hiddenIds,
                    favorites: matchingFavorites,
                    history: matchingHistoryEntries,
                    limit: 12,
                    nextSongs: nextLangSongs,
                    playbackSnapshot,
                    playlistSongs: matchingPlaylistSongs,
                    relatedArtistNames: relatedLangArtistNames,
                    relatedSongs: relatedLangSongs,
                    tasteProfile,
                });

                const forgottenFavorites = selectForgottenFavorites({
                    excludeIds: buildSongExcludeSet([...frequentSongs, ...quickPicks]),
                    favorites: matchingFavorites,
                    history: matchingHistoryEntries,
                    limit: 6,
                });

                const madeForYou = rankMadeForYouCollections({
                    chartPlaylists: chartsData.playlists,
                    excludeAlbumIds: buildExcludedAlbumSet(jumpBackIn, albumsForYou),
                    homeAlbums: perLanguageAlbums,
                    homePlaylists: perLanguagePlaylists,
                    limit: 12,
                    tasteProfile,
                });

                const matchingPersonalArtists = tasteProfile.topArtists.filter(
                    (a) =>
                        languageArtistIds.has(a.id) ||
                        languageArtistNames.has(a.title.trim().toLowerCase()),
                );
                const artists = dedupeArtists(
                    [
                        ...matchingPersonalArtists,
                        ...langSimilarArtists,
                        ...extractArtistsFromSongs(
                            [...languageSongs, ...quickPicks, ...relatedLangSongs],
                            12,
                        ),
                    ],
                    12,
                );

                const rawHomeState: EchoHomeState = {
                    albumsForYou,
                    artists,
                    forgottenFavorites,
                    frequentSongs,
                    jumpBackIn,
                    madeForYou,
                    quickPicks,
                    stage: tasteProfile.stage,
                };
                const stabilized = applyShelfStabilityPolicy({
                    candidateState: rawHomeState,
                    forceTasteRefresh: needsTasteRefresh,
                    latestContainerPlayAt: visitLatestPlayAt,
                    now: Date.now(),
                    prevData,
                    prevMeta,
                    qualifyingPlays: visitQualifyingPlays,
                    timeOfDay: timeContext.timeOfDay,
                });
                echoHomeFeedCache.set(cacheKey, {
                    data: stabilized.state,
                    jumpBackInContext: jumpBackInContextRef.current,
                    meta: stabilized.meta,
                });
                scheduleWriteHomeSnapshot(cacheKey, stabilized.state, stabilized.meta);
                startTransition(() => {
                    setHomeState((prev) => mergeChangedHomeSections(prev, stabilized.state));
                });
            } finally {
                if (activeFeedAbortRef.current === controller) {
                    activeFeedAbortRef.current = null;
                }
                if (!signal.aborted && generation === loadGenerationRef.current) {
                    setIsLoading((prev) => (prev ? false : prev));
                }
            }
        },
        [resolveCachedLocalBaseline, timeContext.timeOfDay],
    );

    useEffect(() => {
        void loadHomeFeed(selectedLanguages);
        return () => {
            loadGenerationRef.current += 1;
            activeFeedAbortRef.current?.abort();
            activeFeedAbortRef.current = null;
        };
    }, [loadHomeFeed, selectedLanguages]);

    useEffect(() => {
        if (typeof window === 'undefined' || homeDirtyListenersAttached) {
            return;
        }
        // Attach once at app-module lifetime so likes, playlist edits, and plays
        // made on other pages also invalidate the next Home visit.
        homeDirtyListenersAttached = true;
        window.addEventListener('echo:history-updated', () => {
            latestHistoryDirtyAt = Date.now();
            localBaselineCache.clear();
        });
        const markTasteDirty = () => {
            latestTasteDirtyAt = Date.now();
            localBaselineCache.clear();
        };
        window.addEventListener('echo:favorites-updated', markTasteDirty);
        window.addEventListener('echo:playlists-updated', markTasteDirty);
    }, []);

    // Keep multi-column song rows balanced & track active vertical scroll with rAF throttling
    useEffect(() => {
        const el = mainRef.current;
        if (!el) return undefined;

        let resizeRafId = 0;
        let lastWidth = -1;
        const syncColumns = () => {
            resizeRafId = 0;
            const computed = getComputedStyle(el);
            const padX =
                (Number.parseFloat(computed.paddingLeft) || 0) +
                (Number.parseFloat(computed.paddingRight) || 0);
            const nextWidth = Math.max(0, Math.round(el.clientWidth - padX));
            if (nextWidth === lastWidth) return;
            lastWidth = nextWidth;
            const nextCols = resolveSongListColumns(nextWidth);
            setSongColumns((prev) => (prev === nextCols ? prev : nextCols));
        };
        const scheduleResizeSync = () => {
            if (!resizeRafId) {
                resizeRafId = requestAnimationFrame(syncColumns);
            }
        };
        syncColumns();

        const observer =
            typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleResizeSync) : null;
        observer?.observe(el);

        const viewport =
            (el.closest('[data-overlayscrollbars-viewport]') as HTMLElement | null) ||
            el.parentElement;
        let scrollRafId = 0;
        let scrollIdleTimer: null | ReturnType<typeof setTimeout> = null;
        const flushScrollTick = () => {
            scrollRafId = 0;
            isActivelyScrollingRef.current = true;
            if (scrollIdleTimer) {
                clearTimeout(scrollIdleTimer);
            }
            scrollIdleTimer = setTimeout(() => {
                isActivelyScrollingRef.current = false;
                scrollIdleTimer = null;
            }, 150);
        };
        const onViewportScroll = () => {
            isActivelyScrollingRef.current = true;
            if (!scrollRafId) {
                scrollRafId = requestAnimationFrame(flushScrollTick);
            }
        };
        viewport?.addEventListener('scroll', onViewportScroll, { passive: true });

        return () => {
            observer?.disconnect();
            if (resizeRafId) cancelAnimationFrame(resizeRafId);
            if (scrollRafId) cancelAnimationFrame(scrollRafId);
            viewport?.removeEventListener('scroll', onViewportScroll);
            if (scrollIdleTimer) {
                clearTimeout(scrollIdleTimer);
            }
            isActivelyScrollingRef.current = false;
        };
    }, []);

    const handleSongSectionNearViewport = useCallback((sectionKey: string, visible: boolean) => {
        setNearViewportSongSections((prev) =>
            Boolean(prev[sectionKey]) === visible ? prev : { ...prev, [sectionKey]: visible },
        );
    }, []);

    // Hydrate missing song durations only when near viewport, bounded to concurrency 2 during idle time
    useEffect(() => {
        const sectionCandidates: Array<{ songs: Song[]; visible: boolean }> = [
            {
                songs: homeState.frequentSongs,
                visible: Boolean(nearViewportSongSections.frequent),
            },
            {
                songs: homeState.quickPicks,
                visible: Boolean(nearViewportSongSections.quickPicks),
            },
            {
                songs: homeState.forgottenFavorites,
                visible: Boolean(nearViewportSongSections.forgotten),
            },
        ];

        const cachePatchMap = new Map<string, number>();
        const toFetchIds: string[] = [];
        const queuedSet = new Set<string>();

        for (const section of sectionCandidates) {
            for (const song of section.songs) {
                if (!song?.id || (song.duration && song.duration > 0)) continue;
                const videoId = resolveSongVideoId(song) || song.id;
                const cachedDuration =
                    hydratedDurationCache.get(song.id) ??
                    hydratedDurationCache.get(videoId) ??
                    getCachedEchoSong(song.id)?.duration;
                if (cachedDuration && cachedDuration > 0) {
                    cachePatchMap.set(song.id, cachedDuration);
                    continue;
                }
                if (!section.visible) continue;
                if (
                    videoId &&
                    !videoId.startsWith('local_') &&
                    !attemptedDurationVideoIds.has(videoId) &&
                    !queuedSet.has(videoId)
                ) {
                    queuedSet.add(videoId);
                    toFetchIds.push(videoId);
                }
            }
        }

        const applyDurationPatches = (durationById: Map<string, number>) => {
            if (durationById.size === 0) return;
            const patchList = (list: Song[]): Song[] => {
                let changed = false;
                const next = list.map((song) => {
                    if (song.duration && song.duration > 0) return song;
                    const key = resolveSongVideoId(song) || song.id;
                    const resolved = durationById.get(song.id) ?? durationById.get(key);
                    if (!resolved || resolved <= 0) return song;
                    changed = true;
                    return { ...song, duration: resolved };
                });
                return changed ? next : list;
            };
            startTransition(() => {
                setHomeState((prev) => {
                    const frequentSongs = patchList(prev.frequentSongs);
                    const quickPicks = patchList(prev.quickPicks);
                    const forgottenFavorites = patchList(prev.forgottenFavorites);
                    if (
                        frequentSongs === prev.frequentSongs &&
                        quickPicks === prev.quickPicks &&
                        forgottenFavorites === prev.forgottenFavorites
                    ) {
                        return prev;
                    }
                    const next = { ...prev, forgottenFavorites, frequentSongs, quickPicks };
                    const activeKey = buildHomeLanguageCacheKey(selectedLanguagesRef.current);
                    echoHomeFeedCache.patch(activeKey, (existing) => ({
                        ...existing,
                        data: next,
                    }));
                    return next;
                });
            });
        };

        if (cachePatchMap.size > 0) {
            applyDurationPatches(cachePatchMap);
        }

        const queue = toFetchIds.slice(0, 6);
        if (queue.length === 0) return undefined;

        let cancelled = false;
        const controller = new AbortController();
        const cancelIdle = scheduleIdleBaselineWork(() => {
            if (cancelled) return;
            for (const id of queue) {
                attemptedDurationVideoIds.add(id);
            }
            const fetchedMap = new Map<string, number>();
            let cursor = 0;

            const worker = async () => {
                while (!cancelled) {
                    const index = cursor;
                    cursor += 1;
                    if (index >= queue.length) return;
                    const targetVideoId = queue[index];
                    try {
                        const res = await fetchEchoNextRadio({
                            signal: controller.signal,
                            videoId: targetVideoId,
                        });
                        if (cancelled || !res?.items?.length) continue;
                        const match =
                            res.items.find(
                                (item) =>
                                    item.id === targetVideoId ||
                                    resolveSongVideoId(item) === targetVideoId,
                            ) || res.items[0];
                        if (match?.duration && match.duration > 0) {
                            hydratedDurationCache.set(targetVideoId, match.duration);
                            if (match.id) hydratedDurationCache.set(match.id, match.duration);
                            fetchedMap.set(targetVideoId, match.duration);
                        }
                    } catch {
                        // ignore network or abort failure on background duration hydration
                    }
                }
            };

            const workerCount = Math.min(DURATION_HYDRATION_CONCURRENCY, queue.length);
            void Promise.all(Array.from({ length: workerCount }, () => worker())).then(() => {
                if (!cancelled && fetchedMap.size > 0) {
                    applyDurationPatches(fetchedMap);
                }
            });
        });

        return () => {
            cancelled = true;
            cancelIdle();
            controller.abort();
        };
    }, [
        homeState.forgottenFavorites,
        homeState.frequentSongs,
        homeState.quickPicks,
        nearViewportSongSections,
    ]);

    // Stagger missing artist card prefetches via idle callbacks with concurrency 2 and module-level dedupe
    useEffect(() => {
        if (homeState.artists.length === 0 || isOfflineNow()) return undefined;

        const queue: Array<{ id: string; title: string }> = [];
        const queued = new Set<string>();
        for (const artist of homeState.artists) {
            if (!artist?.id || artist.id.startsWith('artist_')) continue;
            if (queued.has(artist.id) || prefetchedHomeArtistIds.has(artist.id)) continue;
            if (isEchoArtistCoverResolvedOrCached(artist)) {
                prefetchedHomeArtistIds.add(artist.id);
                continue;
            }
            queued.add(artist.id);
            queue.push({ id: artist.id, title: artist.title });
        }

        if (queue.length === 0) return undefined;

        let cancelled = false;
        const cancelCallbacks: Array<() => void> = [];
        let cursor = 0;

        const runWorker = () => {
            const scheduleNext = () => {
                if (cancelled || cursor >= queue.length) return;
                const cancelIdle = scheduleIdleBaselineWork(() => {
                    if (cancelled) return;
                    const idx = cursor;
                    cursor += 1;
                    if (idx >= queue.length) return;
                    const item = queue[idx];
                    if (prefetchedHomeArtistIds.has(item.id)) {
                        scheduleNext();
                        return;
                    }
                    prefetchedHomeArtistIds.add(item.id);
                    void prefetchEchoArtistPage(item.id, item.title)
                        .catch(() => {})
                        .finally(() => {
                            scheduleNext();
                        });
                });
                cancelCallbacks.push(cancelIdle);
            };
            scheduleNext();
        };

        const workers = Math.min(ARTIST_PREFETCH_CONCURRENCY, queue.length);
        for (let i = 0; i < workers; i += 1) {
            runWorker();
        }

        return () => {
            cancelled = true;
            for (const cancel of cancelCallbacks) {
                cancel();
            }
        };
    }, [homeState.artists]);

    const handlePlaySingleSong = useCallback(
        (song: Song, isActiveTrack: boolean) => {
            if (isActiveTrack) {
                player.mediaSeekToTimestamp(0);
                player.mediaPlay();
                return;
            }

            player.addToQueueByData([song], Play.NOW, song.id, undefined, undefined, {
                contextId: song.id,
                contextName: song.name,
                seedSongId: song.id,
                type: 'song',
            });
        },
        [player],
    );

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

    const handleOpenJumpBackInAlbum = useCallback(
        (item: JumpBackInAlbum) => {
            const albumObj = toFeishinAlbumFromJumpBackIn(item);
            prefetchEchoAlbumPage(item.id, item.imageUrl);
            navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: item.id }), {
                state: { item: albumObj },
            });
        },
        [navigate],
    );

    const handlePlayJumpBackInAlbum = useCallback(
        (event: MouseEvent, item: JumpBackInAlbum, isCurrentlyActive: boolean) => {
            event.stopPropagation();
            if (isCurrentlyActive) {
                player.mediaTogglePlayPause();
                return;
            }
            const albumObj = toFeishinAlbumFromJumpBackIn(item);
            const cachedDetail = getCachedEchoAlbumDetail(item.id);
            if (cachedDetail?.songs?.length) {
                recordEchoAlbumPlay(albumObj, {
                    song: cachedDetail.songs[0],
                    sourceContext: 'album',
                });
                player.addToQueueByData(
                    cachedDetail.songs,
                    Play.NOW,
                    cachedDetail.songs[0].id,
                    undefined,
                    undefined,
                    {
                        contextId: albumObj.id,
                        contextName: albumObj.name,
                        type: 'album',
                    },
                );
                return;
            }
            recordEchoAlbumPlay(albumObj, { sourceContext: 'album' });
            player.addToQueueByFetch(SERVER_ID_ECHO, [item.id], LibraryItem.ALBUM, Play.NOW);
        },
        [player],
    );

    const handleJumpBackInAlbumContextMenu = useCallback(
        (event: MouseEvent<HTMLElement>, item: JumpBackInAlbum) => {
            event.preventDefault();
            ContextMenuController.call({
                cmd: {
                    context: 'home',
                    items: [toFeishinAlbumFromJumpBackIn(item)],
                    type: LibraryItem.ALBUM,
                },
                event,
            });
        },
        [],
    );

    const handleOpenCollection = useCallback(
        (entry: EchoHomeCollectionEntry) => {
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

    const handleHoverJumpBackInAlbum = useCallback((album: JumpBackInAlbum) => {
        if (isActivelyScrollingRef.current) return;
        prefetchEchoAlbumPage(album.id, album.imageUrl);
    }, []);

    const handleHoverCollection = useCallback((entry: EchoHomeCollectionEntry) => {
        if (isActivelyScrollingRef.current) return;
        if (entry.kind === 'album') {
            prefetchEchoAlbumPage(entry.data.browseId || entry.data.id, entry.thumbnail);
            return;
        }
        prefetchEchoPlaylistPage(entry.data.id, entry.thumbnail);
    }, []);

    const handleCollectionContextMenu = useCallback(
        (
            event: MouseEvent<HTMLElement>,
            entry: EchoHomeCollectionEntry,
            albumContext: 'home' | 'madeForYou' = 'home',
        ) => {
            event.preventDefault();
            if (entry.kind === 'album') {
                ContextMenuController.call({
                    cmd: {
                        context: albumContext,
                        items: [mapEchoAlbumToFeishinAlbum(entry.data)],
                        type: LibraryItem.ALBUM,
                    },
                    event,
                });
                return;
            }
            ContextMenuController.call({
                cmd: {
                    context: 'home',
                    items: [mapEchoPlaylistToFeishinPlaylist(entry.data)],
                    type: LibraryItem.PLAYLIST,
                },
                event,
            });
        },
        [],
    );

    const handleMadeForYouContextMenu = useCallback(
        (event: MouseEvent<HTMLElement>, entry: EchoHomeCollectionEntry) => {
            handleCollectionContextMenu(event, entry, 'madeForYou');
        },
        [handleCollectionContextMenu],
    );

    const handleOpenSongArtist = useCallback(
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
        languageModalHandlers.close();
    }, [languageModalHandlers]);

    const fallbackCoverUrl =
        homeState.jumpBackIn[0]?.imageUrl ||
        homeState.albumsForYou[0]?.thumbnail ||
        homeState.quickPicks[0]?.imageUrl ||
        null;

    const albumsSectionTitle = homeState.stage === 'new' ? 'Albums to explore' : 'Albums for you';
    const artistsSectionTitle = homeState.stage === 'new' ? 'Popular artists' : 'Your artists';
    const hasNoSections =
        homeState.jumpBackIn.length === 0 &&
        homeState.albumsForYou.length === 0 &&
        homeState.frequentSongs.length === 0 &&
        homeState.quickPicks.length === 0 &&
        homeState.forgottenFavorites.length === 0 &&
        homeState.madeForYou.length === 0 &&
        homeState.artists.length === 0;

    // Refresh feed automatically when reconnecting while Home has no content yet
    useEffect(() => {
        const wasOnline = prevOnlineRef.current;
        prevOnlineRef.current = isOnline;
        if (!wasOnline && isOnline && hasNoSections) {
            void loadHomeFeed(selectedLanguages);
        }
    }, [hasNoSections, isOnline, loadHomeFeed, selectedLanguages]);

    return (
        <main className={styles.main} ref={mainRef}>
            <EchoHomeHeader
                displayName={displayName}
                fallbackCoverUrl={fallbackCoverUrl}
                greeting={timeContext.greeting}
            />

            <div className={styles.homeMiddleStack}>
                {showOfflineMiddle && (
                    <div
                        className={clsx(
                            styles.offlineMiddleState,
                            offlineMiddleVisible && styles.offlineMiddleStateVisible,
                        )}
                    >
                        <OfflineState
                            onRetry={() => {
                                void loadHomeFeed(selectedLanguages);
                            }}
                        />
                    </div>
                )}
                {showOnlineContent && (
                    <div
                        className={clsx(
                            styles.homeBodyFade,
                            !onlineContentVisible && styles.homeBodyFadeHidden,
                        )}
                    >
                        <PageLoadTransition
                            isLoading={isLoading && hasNoSections && isOnline}
                            loader={
                                <div className={styles.loadingState}>
                                    <Spinner size={42} />
                                </div>
                            }
                            variant="section"
                        >
                            <>
                                <JumpBackInSection
                                    albums={homeState.jumpBackIn}
                                    onContextMenu={handleJumpBackInAlbumContextMenu}
                                    onHoverAlbum={handleHoverJumpBackInAlbum}
                                    onOpenAlbum={handleOpenJumpBackInAlbum}
                                    onPlayOrPauseAlbum={handlePlayJumpBackInAlbum}
                                />

                                <HomeCollectionGridSection
                                    eagerCount={5}
                                    entries={homeState.albumsForYou}
                                    onContextMenu={handleCollectionContextMenu}
                                    onHoverEntry={handleHoverCollection}
                                    onOpen={handleOpenCollection}
                                    onOpenArtist={handleOpenSongArtist}
                                    title={albumsSectionTitle}
                                />

                                <HomeSongListSection
                                    columns={songColumns}
                                    onContextMenu={handleSongContextMenu}
                                    onNearViewportChange={handleSongSectionNearViewport}
                                    onOpenArtist={handleOpenSongArtist}
                                    onPlaySong={handlePlaySingleSong}
                                    sectionKey="frequent"
                                    songs={homeState.frequentSongs}
                                    title="Frequent listening"
                                />

                                <HomeSongListSection
                                    columns={songColumns}
                                    onContextMenu={handleSongContextMenu}
                                    onNearViewportChange={handleSongSectionNearViewport}
                                    onOpenArtist={handleOpenSongArtist}
                                    onPlaySong={handlePlaySingleSong}
                                    sectionKey="quickPicks"
                                    songs={homeState.quickPicks}
                                    title="Quick picks"
                                />

                                <HomeSongListSection
                                    columns={songColumns}
                                    onContextMenu={handleSongContextMenu}
                                    onNearViewportChange={handleSongSectionNearViewport}
                                    onOpenArtist={handleOpenSongArtist}
                                    onPlaySong={handlePlaySingleSong}
                                    sectionKey="forgotten"
                                    songs={homeState.forgottenFavorites}
                                    title="Forgotten favorites"
                                />

                                <HomeCollectionGridSection
                                    entries={homeState.madeForYou}
                                    onContextMenu={handleMadeForYouContextMenu}
                                    onHoverEntry={handleHoverCollection}
                                    onOpen={handleOpenCollection}
                                    onOpenArtist={handleOpenSongArtist}
                                    title="Made for you"
                                />

                                {homeState.artists.length > 0 && (
                                    <HomeShelfSection
                                        itemCount={homeState.artists.length}
                                        title={artistsSectionTitle}
                                    >
                                        {homeState.artists.map((artist, idx) => (
                                            <EchoHomeArtistCard
                                                artist={artist}
                                                index={idx}
                                                key={artist.id || artist.title}
                                                onContextMenu={handleArtistContextMenu}
                                                onOpen={handleOpenArtist}
                                            />
                                        ))}
                                    </HomeShelfSection>
                                )}
                            </>
                        </PageLoadTransition>
                    </div>
                )}
            </div>

            <Modal
                handlers={{
                    close: handleCloseLanguageModal,
                    open: languageModalHandlers.open,
                    toggle: languageModalHandlers.toggle,
                }}
                opened={languageModalOpened}
                size="lg"
                title="Choose your music languages"
            >
                <div className={styles.languageModalBody}>
                    <p className={styles.languageModalDesc}>
                        Pick the languages you want featured across Jump back in, Albums for you,
                        Frequent listening, Quick picks, Made for you, and Your artists.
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
