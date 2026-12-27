/* eslint-disable react/prop-types */
import { useQuery } from '@tanstack/react-query';
import React, {
    FC,
    Fragment,
    memo,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { generatePath, useLocation, useNavigate } from 'react-router';

import styles from './echo-artist-page-view.module.css';

import {
    applyEchoArtistPortrait,
    artistPageDataCache,
    fetchEchoArtistItems,
    fetchEchoArtistPage,
    fetchEchoArtistPortrait,
    getEchoFavoriteSongIds,
    isEchoArtistFavorite,
    isWeekndArtist,
    prefetchEchoAlbumPage,
    prefetchEchoArtistPage,
    prefetchEchoPlaylistPage,
    prefetchEchoVideoInfo,
    toggleEchoFavoriteArtist,
    toggleEchoFavoriteSong,
    useEchoArtistCover,
} from '/@/renderer/api/echo/echo-controller';
import {
    EchoAlbumItem,
    EchoArtistItem,
    EchoArtistPageData,
    EchoSongItem,
    EchoYTItem,
    mapEchoSongToFeishinSong,
    SERVER_ID_ECHO,
    upgradeThumbnailUrl,
} from '/@/renderer/api/echo/echo-data-adapter';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { FramedCoverArt } from '/@/renderer/features/player/components/full-screen-player-image';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { OfflineState } from '/@/renderer/features/shared/components/offline-state';
import {
    DetailLoadFallback,
    PageLoadTransition,
} from '/@/renderer/features/shared/components/page-skeletons';
import { StaticHeroBackdrop } from '/@/renderer/features/shared/components/static-hero-backdrop';
import { AppRoute } from '/@/renderer/router/routes';
import { useIsOnline, usePlayerSong, usePlayerStatus } from '/@/renderer/store';
import { ExplicitIndicator } from '/@/shared/components/explicit-indicator/explicit-indicator';
import { Icon } from '/@/shared/components/icon/icon';
import { Image } from '/@/shared/components/image/image';
import { AlbumArtist, ExplicitStatus, LibraryItem, Song } from '/@/shared/types/domain-types';
import { Play, PlayerStatus, ServerType } from '/@/shared/types/types';

interface EchoArtistPageViewProps {
    artistId: string;
    headerRef?: React.Ref<HTMLDivElement>;
    initialArtist?: AlbumArtist | null;
}

function formatSongDuration(durationMs?: null | number): string {
    if (!durationMs || durationMs <= 0) return '';
    const totalSec = Math.floor(durationMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec < 10 ? '0' : ''}${sec}`;
}

function formatTopSongAlbumLabel(
    song: Song,
    albumIds?: Set<string>,
    singleIds?: Set<string>,
): string {
    const albumName = song.album?.trim() || '';
    if (!albumName) return '';
    if (/\bSingle\b/i.test(albumName)) return albumName;

    const albumId = song.albumId || '';
    const isListedSingle = Boolean(albumId && singleIds?.has(albumId) && !albumIds?.has(albumId));
    const stripParen = (text: string) =>
        text
            .replace(/\s*[([][^\])]*[\])]\s*/g, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .toLowerCase();
    const isSelfTitledRelease =
        Boolean(song.name) &&
        !albumIds?.has(albumId) &&
        stripParen(albumName) === stripParen(song.name);

    return isListedSingle || isSelfTitledRelease ? `${albumName} - Single` : albumName;
}

export const EchoArtistPageView: FC<EchoArtistPageViewProps> = ({
    artistId,
    headerRef,
    initialArtist,
}) => {
    const location = useLocation();
    const navigate = useNavigate();
    const locationArtist = (location.state as null | { item?: AlbumArtist })?.item || null;
    const seedArtist = initialArtist || locationArtist;
    const player = usePlayer();
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const isOnline = useIsOnline();
    const isPlaybackPaused = playerStatus !== PlayerStatus.PLAYING;

    const cleanArtistId = artistId.startsWith('artist_')
        ? artistId.replace(/^artist_/, '')
        : artistId;

    // Query the structured Echo Artist Page Data
    const {
        data: pageData,
        isLoading,
        refetch,
    } = useQuery<EchoArtistPageData | null>({
        initialData: () =>
            artistPageDataCache.get(artistId) || artistPageDataCache.get(cleanArtistId),
        queryFn: () => fetchEchoArtistPage(artistId),
        queryKey: ['echo-artist-page', artistId],
        staleTime: 1000 * 60 * 5,
    });

    const portraitChannelId = pageData?.artist?.id || artistId;
    const needsAsyncPortrait = Boolean(
        pageData?.artist?.title &&
        pageData.artist.portraitThumbnail === undefined &&
        isWeekndArtist(pageData.artist.title, portraitChannelId),
    );
    const { data: resolvedPortrait } = useQuery({
        enabled: needsAsyncPortrait,
        queryFn: async () => {
            const portrait = await fetchEchoArtistPortrait(
                pageData!.artist.title,
                portraitChannelId,
            );
            applyEchoArtistPortrait([artistId, cleanArtistId, portraitChannelId], portrait);
            return portrait;
        },
        queryKey: ['echo-artist-portrait', portraitChannelId, pageData?.artist?.title || ''],
        staleTime: Infinity,
    });

    const artistName = pageData?.artist?.title || seedArtist?.name || 'Artist';
    const liveCover = useEchoArtistCover(
        pageData?.artist ||
            (seedArtist
                ? {
                      id: artistId,
                      imageUrl: seedArtist.imageUrl,
                      name: seedArtist.name,
                  }
                : null),
    );
    const artistPortraitSrc =
        liveCover ||
        pageData?.artist?.portraitThumbnail ||
        resolvedPortrait?.portraitThumbnail ||
        '';
    const artistBackdropSrc =
        pageData?.artist?.kawarpThumbnail || resolvedPortrait?.kawarpThumbnail || artistPortraitSrc;
    const artistFallbackSrcs = useMemo(() => {
        const allowYouTubeFallback = !isWeekndArtist(artistName, portraitChannelId);
        const candidates = [
            pageData?.artist?.kawarpThumbnail || '',
            resolvedPortrait?.kawarpThumbnail || '',
            liveCover,
            ...(allowYouTubeFallback
                ? [
                      upgradeThumbnailUrl(pageData?.artist?.thumbnail, 'artist') || '',
                      pageData?.artist?.thumbnail || '',
                      seedArtist?.imageUrl || '',
                  ]
                : []),
        ];
        return candidates.filter(
            (url, idx, arr) =>
                Boolean(url) && url !== artistPortraitSrc && arr.indexOf(url) === idx,
        );
    }, [
        artistName,
        artistPortraitSrc,
        seedArtist?.imageUrl,
        liveCover,
        pageData?.artist?.kawarpThumbnail,
        pageData?.artist?.thumbnail,
        portraitChannelId,
        resolvedPortrait?.kawarpThumbnail,
    ]);

    const [showAllTopSongs, setShowAllTopSongs] = useState(false);
    const [isArtistFavorite, setIsArtistFavorite] = useState(() => isEchoArtistFavorite(artistId));
    const [favSongIds, setFavSongIds] = useState<Set<string>>(() => getEchoFavoriteSongIds());

    useEffect(() => {
        const targetId = pageData?.artist?.id || artistId;
        setIsArtistFavorite(isEchoArtistFavorite(artistId) || isEchoArtistFavorite(targetId));
    }, [artistId, pageData?.artist?.id]);

    useEffect(() => {
        const syncFavorites = () => {
            const targetId = pageData?.artist?.id || artistId;
            setIsArtistFavorite(isEchoArtistFavorite(artistId) || isEchoArtistFavorite(targetId));
            setFavSongIds(getEchoFavoriteSongIds());
        };
        window.addEventListener('echo:favorites-updated', syncFavorites);
        return () => window.removeEventListener('echo:favorites-updated', syncFavorites);
    }, [artistId, pageData?.artist?.id]);

    const handleToggleArtistFavorite = useCallback(() => {
        const targetId = pageData?.artist?.id || artistId;
        const artistRecord: AlbumArtist = {
            _itemType: LibraryItem.ALBUM_ARTIST,
            _serverId: SERVER_ID_ECHO,
            _serverType: ServerType.SUBSONIC,
            albumCount: seedArtist?.albumCount ?? null,
            biography: pageData?.description || seedArtist?.biography || null,
            blurHash: null,
            dominantColor: null,
            duration: null,
            genres: [],
            id: targetId,
            imageId: null,
            imageUrl: artistPortraitSrc || seedArtist?.imageUrl || null,
            lastPlayedAt: null,
            mbz: null,
            missing: false,
            name: artistName,
            playCount: null,
            ratedAt: null,
            similarArtists: null,
            songCount: seedArtist?.songCount ?? null,
            starredAt: null,
            thumbHash: null,
            userFavorite: isArtistFavorite,
            userRating: null,
        };
        const nextFav = toggleEchoFavoriteArtist(artistRecord);
        setIsArtistFavorite(nextFav);
    }, [
        artistId,
        artistName,
        artistPortraitSrc,
        isArtistFavorite,
        pageData?.artist?.id,
        pageData?.description,
        seedArtist,
    ]);

    const handleToggleSongFavorite = useCallback((song: Song) => {
        toggleEchoFavoriteSong(song);
        setFavSongIds(getEchoFavoriteSongIds());
    }, []);

    // Deterministic 9 Section Categorization
    const {
        albumsSection,
        featuredSection,
        liveSection,
        playlistsSection,
        similarSection,
        singlesSection,
        topSongsSection,
        videosSection,
    } = useMemo(() => {
        const sections = pageData?.sections || [];

        const findSec = (type: string, regex: RegExp) => {
            return sections.find(
                (s) => s.type === type || (s.title && regex.test(s.title.toLowerCase())),
            );
        };

        const topSongs = findSec('top_songs', /songs|tracks|top/i);
        const albums = sections.find(
            (s) =>
                s.type === 'albums' ||
                (s.title &&
                    /album/i.test(s.title.toLowerCase()) &&
                    !/single|ep/i.test(s.title.toLowerCase())),
        );
        const singles = findSec('singles', /single|ep/i);
        const videos = findSec('videos', /video/i);
        const live = findSec('live', /live|performance|concert/i);
        const featured = findSec('featured', /featured|appears on|collaborat/i);
        const playlists = findSec('playlists', /playlist|by |from /i);
        const similar = findSec('similar', /fans|similar|like|related/i);

        return {
            albumsSection: albums,
            featuredSection: featured,
            liveSection: live,
            playlistsSection: playlists,
            similarSection: similar,
            singlesSection: singles,
            topSongsSection: topSongs,
            videosSection: videos,
        };
    }, [pageData?.sections]);

    const { albumIds, singleIds } = useMemo(() => {
        const albums = new Set<string>();
        const singles = new Set<string>();
        for (const item of albumsSection?.items || []) {
            const itemId = ('browseId' in item && item.browseId) || item.id;
            if (itemId) albums.add(itemId);
        }
        for (const item of singlesSection?.items || []) {
            const itemId = ('browseId' in item && item.browseId) || item.id;
            if (itemId) singles.add(itemId);
        }
        return { albumIds: albums, singleIds: singles };
    }, [albumsSection?.items, singlesSection?.items]);

    // Hydrate full Top Songs playlist (provides real durations, albums, and 20+ songs beyond the inline 5)
    const { data: fullTopSongsData } = useQuery({
        enabled: Boolean(topSongsSection?.moreBrowseId),
        queryFn: () =>
            fetchEchoArtistItems(
                topSongsSection!.moreBrowseId!,
                topSongsSection?.moreParams || undefined,
            ),
        queryKey: [
            'echo-artist-top-songs',
            topSongsSection?.moreBrowseId || '',
            topSongsSection?.moreParams || '',
        ],
        staleTime: 1000 * 60 * 10,
    });

    // Top songs mapped to Feishin songs (preserving inline rank order while enriching metadata & extending)
    const topFeishinSongs = useMemo(() => {
        const inlineItems = (topSongsSection?.items || []).filter(
            (item): item is EchoSongItem => item.type === 'song' || Boolean(item.id),
        );
        const playlistItems = (fullTopSongsData?.items || []).filter(
            (item): item is EchoSongItem => item.type === 'song' || Boolean(item.id),
        );

        const playlistById = new Map<string, EchoSongItem>();
        for (const item of playlistItems) {
            if (item.id && !playlistById.has(item.id)) {
                playlistById.set(item.id, item);
            }
        }

        const seenIds = new Set<string>();
        const merged: EchoSongItem[] = [];

        for (const item of inlineItems) {
            if (!item.id || seenIds.has(item.id)) continue;
            seenIds.add(item.id);
            const enriched = playlistById.get(item.id);
            merged.push(
                enriched
                    ? {
                          ...item,
                          album: item.album || enriched.album,
                          artists: item.artists?.length ? item.artists : enriched.artists,
                          duration: item.duration ?? enriched.duration,
                          explicit: item.explicit ?? enriched.explicit,
                      }
                    : item,
            );
        }

        for (const item of playlistItems) {
            if (!item.id || seenIds.has(item.id)) continue;
            seenIds.add(item.id);
            merged.push(item);
            if (merged.length >= 20) break;
        }

        return merged.map((item, idx) => mapEchoSongToFeishinSong(item, idx));
    }, [fullTopSongsData?.items, topSongsSection?.items]);

    const handlePlaySongAtIndex = useCallback(
        (index: number) => {
            const target = topFeishinSongs[index];
            if (!target) return;
            if (currentSong?.id === target.id) {
                player.mediaSeekToTimestamp(0);
                player.mediaPlay();
                return;
            }
            player.addToQueueByData(topFeishinSongs, Play.NOW, target.id, undefined, undefined, {
                type: 'artist',
            });
        },
        [currentSong?.id, player, topFeishinSongs],
    );

    const handleOpenAlbum = useCallback(
        (albumId: string, albumName?: string, imageUrl?: null | string) => {
            navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId }), {
                state: albumName
                    ? {
                          item: {
                              albumArtistName: artistName,
                              id: albumId,
                              imageUrl: imageUrl || null,
                              name: albumName,
                          },
                      }
                    : undefined,
            });
        },
        [artistName, navigate],
    );

    const handleOpenCollection = useCallback(
        (item: EchoYTItem) => {
            if (item.type === 'playlist') {
                navigate(
                    generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, {
                        playlistId: item.id,
                    }),
                );
                return;
            }
            const alb = item as EchoAlbumItem;
            const targetId = alb.browseId || alb.id;
            const thumb = upgradeThumbnailUrl(alb.thumbnail) || alb.thumbnail || null;
            navigate(
                generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                    albumId: targetId,
                }),
                {
                    state: {
                        item: {
                            albumArtistName:
                                alb.artists?.map((a) => a.name).join(', ') || artistName,
                            id: targetId,
                            imageUrl: thumb,
                            name: alb.title,
                            releaseYear: alb.year ? Number(alb.year) || null : null,
                        },
                    },
                },
            );
        },
        [artistName, navigate],
    );

    const handleSongContextMenu = useCallback(
        (event: React.MouseEvent<HTMLElement>, song: Song) => {
            event.preventDefault();
            ContextMenuController.call({
                cmd: { items: [song], type: LibraryItem.SONG },
                event,
            });
        },
        [],
    );

    const handleOpenArtistRef = useCallback(
        (targetArtistId?: null | string, targetArtistName?: string) => {
            if (!targetArtistId && !targetArtistName) return;
            const resolvedId = targetArtistId || `artist_${targetArtistName}`;
            if (
                !resolvedId.startsWith('UC') &&
                (!targetArtistName?.trim() ||
                    PLACEHOLDER_ARTIST_NAME_RE.test(targetArtistName.trim()))
            ) {
                return;
            }
            navigate(
                location.pathname.startsWith('/library/artists/')
                    ? generatePath(AppRoute.LIBRARY_ARTISTS_DETAIL, { artistId: resolvedId })
                    : generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                          albumArtistId: resolvedId,
                      }),
                targetArtistName
                    ? { state: { item: { id: resolvedId, name: targetArtistName } } }
                    : undefined,
            );
        },
        [location.pathname, navigate],
    );

    const openMorePage = useCallback(
        (section: {
            browseId?: null | string;
            initialItems?: EchoYTItem[];
            params?: null | string;
            title: string;
        }) => {
            const search = new URLSearchParams();
            search.set('title', section.title);
            if (section.browseId) search.set('browseId', section.browseId);
            if (section.params) search.set('params', section.params);
            const morePath = location.pathname.startsWith('/library/artists/')
                ? generatePath(AppRoute.LIBRARY_ARTISTS_DETAIL_MORE, { artistId })
                : generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL_MORE, {
                      albumArtistId: artistId,
                  });
            navigate(`${morePath}?${search.toString()}`, {
                state: {
                    albumIds: Array.from(albumIds),
                    initialItems: section.initialItems,
                    singleIds: Array.from(singleIds),
                } satisfies EchoArtistSectionLocationState,
            });
        },
        [albumIds, artistId, location.pathname, navigate, singleIds],
    );

    const isPageLoading = !pageData && isLoading;

    if (!isPageLoading && !pageData) {
        if (!isOnline) {
            return <OfflineState onBack={() => navigate(-1)} onRetry={() => void refetch()} />;
        }
        return (
            <DetailLoadFallback
                message="Unable to load artist details."
                onBack={() => navigate(-1)}
                onRetry={() => void refetch()}
            />
        );
    }

    const displayedSongs = showAllTopSongs
        ? topFeishinSongs.slice(0, 20)
        : topFeishinSongs.slice(0, 8);
    const useSingleColumnTopSongs = displayedSongs.length <= 4;
    const topSongsSplitIndex = useSingleColumnTopSongs
        ? displayedSongs.length
        : Math.ceil(displayedSongs.length / 2);
    const topSongsLeftCol = displayedSongs.slice(0, topSongsSplitIndex);
    const topSongsRightCol = displayedSongs.slice(topSongsSplitIndex);
    const heroNameLengthClass =
        artistName.length > 24
            ? styles.heroArtistNameLong
            : artistName.length > 13
              ? styles.heroArtistNameMedium
              : '';

    return (
        <PageLoadTransition isLoading={isPageLoading} variant="page">
            {isPageLoading ? null : (
                <div className={styles.container}>
                    {artistBackdropSrc && (
                        <div aria-hidden="true" className={styles.heroBackdrop}>
                            <StaticHeroBackdrop
                                className={styles.heroStaticFill}
                                imageUrl={artistBackdropSrc}
                                variant="ambient"
                            />
                        </div>
                    )}

                    {/* 1. ARTIST HERO SECTION */}
                    <div className={styles.hero} ref={headerRef}>
                        <button
                            aria-label={
                                isArtistFavorite ? 'Remove artist from favorites' : 'Like artist'
                            }
                            className={`${styles.heroFavoriteBtn} ${
                                isArtistFavorite ? styles.heroFavoriteBtnActive : ''
                            }`}
                            onClick={handleToggleArtistFavorite}
                            type="button"
                        >
                            <Icon
                                fill={isArtistFavorite ? 'primary' : undefined}
                                icon="favorite"
                                size={15}
                            />
                            <span>{isArtistFavorite ? 'Liked' : 'Like'}</span>
                        </button>
                        <div className={styles.heroForeground}>
                            <div className={styles.heroAvatarSlot}>
                                <FramedCoverArt
                                    alt={artistName}
                                    coverKey={`${artistId}:${artistPortraitSrc}`}
                                    enableBlurTransition={false}
                                    fallbackSrcs={artistFallbackSrcs}
                                    keepPreviousWhileLoading
                                    placeholderIcon="emptyArtistImage"
                                    shape="circle"
                                    src={artistPortraitSrc}
                                />
                            </div>
                            <h1 className={`${styles.heroArtistName} ${heroNameLengthClass}`}>
                                {artistName}
                            </h1>
                        </div>
                    </div>

                    {/* 2. TOP SONGS SECTION */}
                    {topFeishinSongs.length > 0 && (
                        <section className={styles.sectionBlock}>
                            <div className={styles.sectionHeader}>
                                <div
                                    className={styles.sectionTitleGroup}
                                    onClick={() => {
                                        if (topSongsSection?.moreBrowseId) {
                                            openMorePage({
                                                browseId: topSongsSection.moreBrowseId,
                                                initialItems: topSongsSection.items,
                                                params: topSongsSection.moreParams,
                                                title: 'Top Songs',
                                            });
                                        } else if (topFeishinSongs.length > 8) {
                                            setShowAllTopSongs(!showAllTopSongs);
                                        }
                                    }}
                                >
                                    <h2
                                        className={`${styles.sectionTitle} ${styles.topSongsTitle}`}
                                    >
                                        Top Songs
                                    </h2>
                                </div>
                                <div className={styles.sectionHeaderActions}>
                                    {topFeishinSongs.length > 8 && (
                                        <button
                                            className={styles.showMoreBtn}
                                            onClick={() => setShowAllTopSongs(!showAllTopSongs)}
                                            type="button"
                                        >
                                            {showAllTopSongs ? 'Show less' : 'Show more'}
                                        </button>
                                    )}
                                    {topSongsSection?.moreBrowseId && (
                                        <button
                                            className={styles.showMoreBtn}
                                            onClick={() =>
                                                openMorePage({
                                                    browseId: topSongsSection.moreBrowseId,
                                                    initialItems: topSongsSection.items,
                                                    params: topSongsSection.moreParams,
                                                    title: 'Top Songs',
                                                })
                                            }
                                            type="button"
                                        >
                                            View all
                                        </button>
                                    )}
                                </div>
                            </div>

                            <div
                                className={`${styles.topSongsList} ${
                                    useSingleColumnTopSongs ? styles.topSongsListSingle : ''
                                }`}
                            >
                                <div className={styles.topSongsCol}>
                                    {topSongsLeftCol.map((song, idx) => (
                                        <TopSongRow
                                            albumIds={albumIds}
                                            index={idx}
                                            isFavorite={favSongIds.has(song.id)}
                                            isPlaybackPaused={isPlaybackPaused}
                                            isPlaying={currentSong?.id === song.id}
                                            key={song.id}
                                            onContextMenu={(e) => handleSongContextMenu(e, song)}
                                            onOpenAlbum={handleOpenAlbum}
                                            onPlay={() => handlePlaySongAtIndex(idx)}
                                            onToggleFavorite={() => handleToggleSongFavorite(song)}
                                            singleIds={singleIds}
                                            song={song}
                                        />
                                    ))}
                                </div>
                                {topSongsRightCol.length > 0 && (
                                    <div className={styles.topSongsCol}>
                                        {topSongsRightCol.map((song, idx) => {
                                            const songIndex = topSongsSplitIndex + idx;
                                            return (
                                                <TopSongRow
                                                    albumIds={albumIds}
                                                    index={songIndex}
                                                    isFavorite={favSongIds.has(song.id)}
                                                    isPlaybackPaused={isPlaybackPaused}
                                                    isPlaying={currentSong?.id === song.id}
                                                    key={song.id}
                                                    onContextMenu={(e) =>
                                                        handleSongContextMenu(e, song)
                                                    }
                                                    onOpenAlbum={handleOpenAlbum}
                                                    onPlay={() => handlePlaySongAtIndex(songIndex)}
                                                    onToggleFavorite={() =>
                                                        handleToggleSongFavorite(song)
                                                    }
                                                    singleIds={singleIds}
                                                    song={song}
                                                />
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </section>
                    )}

                    {/* 3. ALBUMS SECTION */}
                    {albumsSection && albumsSection.items.length > 0 && (
                        <SectionCarousel
                            items={albumsSection.items}
                            onOpenMore={() =>
                                openMorePage({
                                    browseId: albumsSection.moreBrowseId,
                                    initialItems: albumsSection.items,
                                    params: albumsSection.moreParams,
                                    title: 'Albums',
                                })
                            }
                            onSelectAlbum={handleOpenCollection}
                            title="Albums"
                        />
                    )}

                    {/* 4. SINGLES & EPS SECTION */}
                    {singlesSection && singlesSection.items.length > 0 && (
                        <SectionCarousel
                            items={singlesSection.items}
                            onOpenMore={() =>
                                openMorePage({
                                    browseId: singlesSection.moreBrowseId,
                                    initialItems: singlesSection.items,
                                    params: singlesSection.moreParams,
                                    title: 'Singles & EPs',
                                })
                            }
                            onSelectAlbum={handleOpenCollection}
                            title="Singles & EPs"
                        />
                    )}

                    {/* 5. VIDEOS SECTION */}
                    {videosSection && videosSection.items.length > 0 && (
                        <VideoCarousel
                            items={videosSection.items}
                            onOpenArtist={handleOpenArtistRef}
                            onOpenMore={() =>
                                openMorePage({
                                    browseId: videosSection.moreBrowseId,
                                    initialItems: videosSection.items,
                                    params: videosSection.moreParams,
                                    title: 'Videos',
                                })
                            }
                            onSelectVideo={(videoItem) => {
                                prefetchEchoVideoInfo(videoItem.id);
                                const videoQueue = videosSection.items
                                    .filter((it): it is EchoSongItem => it.type === 'song')
                                    .map((it, idx) => ({
                                        ...mapEchoSongToFeishinSong(it, idx),
                                        _isVideo: true,
                                        _videoCategory: 'video' as const,
                                    }));
                                const queueToPlay =
                                    videoQueue.length > 0
                                        ? videoQueue
                                        : [
                                              {
                                                  ...mapEchoSongToFeishinSong(
                                                      videoItem as EchoSongItem,
                                                  ),
                                                  _isVideo: true,
                                                  _videoCategory: 'video' as const,
                                              },
                                          ];
                                player.addToQueueByData(queueToPlay, Play.NOW, videoItem.id);
                            }}
                            title="Videos"
                        />
                    )}

                    {/* 6. LIVE PERFORMANCES SECTION */}
                    {liveSection && liveSection.items.length > 0 && (
                        <VideoCarousel
                            items={liveSection.items}
                            onOpenArtist={handleOpenArtistRef}
                            onOpenMore={() =>
                                openMorePage({
                                    browseId: liveSection.moreBrowseId,
                                    initialItems: liveSection.items,
                                    params: liveSection.moreParams,
                                    title: 'Live Performances',
                                })
                            }
                            onSelectVideo={(liveItem) => {
                                prefetchEchoVideoInfo(liveItem.id);
                                const liveQueue = liveSection.items
                                    .filter((it): it is EchoSongItem => it.type === 'song')
                                    .map((it, idx) => ({
                                        ...mapEchoSongToFeishinSong(it, idx),
                                        _isVideo: true,
                                        _videoCategory: 'live' as const,
                                    }));
                                const queueToPlay =
                                    liveQueue.length > 0
                                        ? liveQueue
                                        : [
                                              {
                                                  ...mapEchoSongToFeishinSong(
                                                      liveItem as EchoSongItem,
                                                  ),
                                                  _isVideo: true,
                                                  _videoCategory: 'live' as const,
                                              },
                                          ];
                                player.addToQueueByData(queueToPlay, Play.NOW, liveItem.id);
                            }}
                            title="Live Performances"
                        />
                    )}

                    {/* 7. FEATURED ON SECTION */}
                    {featuredSection && featuredSection.items.length > 0 && (
                        <SectionCarousel
                            items={featuredSection.items}
                            onOpenMore={() =>
                                openMorePage({
                                    browseId: featuredSection.moreBrowseId,
                                    initialItems: featuredSection.items,
                                    params: featuredSection.moreParams,
                                    title: 'Featured On',
                                })
                            }
                            onSelectAlbum={handleOpenCollection}
                            title="Featured On"
                        />
                    )}

                    {/* 8. PLAYLIST BY [ARTIST NAME] SECTION */}
                    {playlistsSection && playlistsSection.items.length > 0 && (
                        <SectionCarousel
                            items={playlistsSection.items}
                            onOpenMore={() =>
                                openMorePage({
                                    browseId: playlistsSection.moreBrowseId,
                                    initialItems: playlistsSection.items,
                                    params: playlistsSection.moreParams,
                                    title: `Playlists by ${artistName}`,
                                })
                            }
                            onSelectAlbum={handleOpenCollection}
                            title={`Playlists by ${artistName}`}
                        />
                    )}

                    {/* 9. FANS MIGHT ALSO LIKE SECTION */}
                    {similarSection && similarSection.items.length > 0 && (
                        <SimilarArtistsCarousel
                            items={similarSection.items as EchoArtistItem[]}
                            onOpenMore={
                                similarSection.moreBrowseId
                                    ? () =>
                                          openMorePage({
                                              browseId: similarSection.moreBrowseId,
                                              initialItems: similarSection.items,
                                              params: similarSection.moreParams,
                                              title: 'Fans Might Also Like',
                                          })
                                    : undefined
                            }
                            onSelectArtist={(targetArtist) =>
                                navigate(
                                    generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                                        albumArtistId: targetArtist.id,
                                    }),
                                    {
                                        state: {
                                            item: {
                                                id: targetArtist.id,
                                                imageUrl: targetArtist.thumbnail || null,
                                                name: targetArtist.title,
                                            },
                                        },
                                    },
                                )
                            }
                            title="Fans Might Also Like"
                        />
                    )}
                </div>
            )}
        </PageLoadTransition>
    );
};

/* --- SUBCOMPONENTS --- */

interface TopSongRowProps {
    albumIds?: Set<string>;
    index: number;
    isFavorite?: boolean;
    isPlaybackPaused?: boolean;
    isPlaying: boolean;
    onContextMenu: (e: React.MouseEvent<HTMLElement>) => void;
    onOpenAlbum: (albumId: string, albumName?: string, imageUrl?: null | string) => void;
    onPlay: () => void;
    onToggleFavorite?: () => void;
    singleIds?: Set<string>;
    song: Song;
}

const TopSongRow: FC<TopSongRowProps> = memo(
    ({
        albumIds,
        index,
        isFavorite = false,
        isPlaybackPaused = false,
        isPlaying,
        onContextMenu,
        onOpenAlbum,
        onPlay,
        onToggleFavorite,
        singleIds,
        song,
    }) => {
        const songThumb = song.imageUrl || `https://i.ytimg.com/vi/${song.id}/hqdefault.jpg`;
        const durationText = formatSongDuration(song.duration);
        const albumDisplayName = formatTopSongAlbumLabel(song, albumIds, singleIds);
        const hasAlbumLink = Boolean(
            albumDisplayName && song.albumId && !song.albumId.startsWith('album_'),
        );

        return (
            <div
                className={`${styles.topSongRow} ${isPlaying ? styles.topSongActive : ''}`}
                onClick={onPlay}
                onContextMenu={onContextMenu}
            >
                <div className={styles.topSongIndex}>
                    <span className={styles.topSongIndexNumber}>{index + 1}</span>
                    <span className={styles.topSongIndexPlay}>
                        <Icon icon="mediaPlay" size="xs" />
                    </span>
                </div>
                <div className={styles.topSongThumbWrap}>
                    <Image
                        alt={song.name}
                        className={styles.topSongThumb}
                        containerClassName={styles.topSongThumb}
                        src={songThumb}
                        unloaderIcon="emptySongImage"
                    />
                    {isPlaying && (
                        <div
                            aria-hidden="true"
                            className={`${styles.topSongPlayingOverlay} ${
                                isPlaybackPaused ? styles.topSongPlayingOverlayPaused : ''
                            }`}
                        >
                            <span className={styles.playingEq}>
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                            </span>
                        </div>
                    )}
                </div>
                <div className={styles.topSongInfo}>
                    <div className={styles.topSongTitle}>
                        <span className={styles.topSongTitleText}>{song.name}</span>
                        {song.explicitStatus === ExplicitStatus.EXPLICIT && (
                            <ExplicitIndicator
                                className={styles.explicitBadge}
                                explicitStatus={ExplicitStatus.EXPLICIT}
                                withSpace={false}
                            />
                        )}
                    </div>
                    {albumDisplayName && (
                        <div className={styles.topSongArtist}>
                            {hasAlbumLink ? (
                                <button
                                    className={styles.topSongAlbumLink}
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        onOpenAlbum(
                                            song.albumId!,
                                            song.album || albumDisplayName,
                                            song.imageUrl,
                                        );
                                    }}
                                    onMouseEnter={() =>
                                        prefetchEchoAlbumPage(song.albumId!, song.imageUrl)
                                    }
                                    title={albumDisplayName}
                                    type="button"
                                >
                                    {albumDisplayName}
                                </button>
                            ) : (
                                <span
                                    className={styles.topSongArtistNames}
                                    title={albumDisplayName}
                                >
                                    {albumDisplayName}
                                </span>
                            )}
                        </div>
                    )}
                </div>
                <div className={styles.topSongMetaControls}>
                    {onToggleFavorite && (
                        <button
                            aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                            className={`${styles.topSongActionBtn} ${styles.topSongActionBtnFavorite} ${
                                isFavorite ? styles.topSongActionBtnActive : ''
                            }`}
                            onClick={(e) => {
                                e.stopPropagation();
                                onToggleFavorite();
                            }}
                            type="button"
                        >
                            <Icon
                                fill={isFavorite ? 'primary' : undefined}
                                icon="favorite"
                                size={16}
                            />
                        </button>
                    )}
                    {durationText && <span className={styles.topSongDuration}>{durationText}</span>}
                    <button
                        aria-label="More options"
                        className={styles.topSongActionBtn}
                        onClick={(e) => {
                            e.stopPropagation();
                            onContextMenu(e);
                        }}
                        type="button"
                    >
                        <Icon icon="ellipsisHorizontal" size={20} />
                    </button>
                </div>
            </div>
        );
    },
);

TopSongRow.displayName = 'TopSongRow';

// Albums / Singles Carousel
interface SectionCarouselProps {
    items: EchoYTItem[];
    onOpenMore?: () => void;
    onSelectAlbum: (item: EchoYTItem) => void;
    title: string;
}

const SectionCarousel: FC<SectionCarouselProps> = memo(
    ({ items, onOpenMore, onSelectAlbum, title }) => {
        return (
            <section className={styles.sectionBlock}>
                <div className={styles.sectionHeader}>
                    <div className={styles.sectionTitleGroup} onClick={onOpenMore}>
                        <h2 className={styles.sectionTitle}>{title}</h2>
                    </div>
                    {onOpenMore && (
                        <div className={styles.sectionHeaderActions}>
                            <button
                                className={styles.showMoreBtn}
                                onClick={onOpenMore}
                                type="button"
                            >
                                Show more
                            </button>
                        </div>
                    )}
                </div>

                <div className={styles.carouselContainer}>
                    {items.map((item) => {
                        const alb = item as EchoAlbumItem;
                        const id = alb.browseId || alb.id;
                        const thumb = upgradeThumbnailUrl(alb.thumbnail) || '';
                        const subtitle =
                            item.type === 'playlist'
                                ? (item as any).songCountText || 'Playlist'
                                : alb.year
                                  ? String(alb.year)
                                  : alb.type === 'album'
                                    ? 'Album'
                                    : 'Release';

                        return (
                            <div
                                className={styles.mediaCard}
                                key={id}
                                onClick={() => onSelectAlbum(item)}
                                onMouseEnter={() => {
                                    if (item.type === 'playlist') {
                                        prefetchEchoPlaylistPage(id, thumb);
                                    } else {
                                        prefetchEchoAlbumPage(id, thumb);
                                    }
                                }}
                            >
                                <div className={styles.mediaCardImageWrap}>
                                    <Image
                                        alt={alb.title}
                                        className={styles.mediaCardImage}
                                        containerClassName={styles.mediaCardImage}
                                        loading="lazy"
                                        src={thumb}
                                        unloaderIcon="emptyAlbumImage"
                                    />
                                </div>
                                <div className={styles.mediaCardInfo}>
                                    <div className={styles.mediaCardTitle} title={alb.title}>
                                        {alb.title}
                                    </div>
                                    <div className={styles.mediaCardSubtitle}>{subtitle}</div>
                                    {alb.description && (
                                        <div
                                            className={styles.editorialQuote}
                                            title={alb.description}
                                        >
                                            {alb.description}
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    })}
                </div>
            </section>
        );
    },
);

SectionCarousel.displayName = 'SectionCarousel';

// 16:9 Video Carousel
const PLACEHOLDER_ARTIST_NAME_RE = /^(?:album|artist|unknown artist|various artists)$/i;

interface VideoCarouselProps {
    items: EchoYTItem[];
    onOpenArtist: (artistId?: null | string, artistName?: string) => void;
    onOpenMore?: () => void;
    onSelectVideo: (item: EchoYTItem) => void;
    title: string;
}

const VideoCarousel: FC<VideoCarouselProps> = memo(
    ({ items, onOpenArtist, onOpenMore, onSelectVideo, title }) => {
        return (
            <section className={styles.sectionBlock}>
                <div className={styles.sectionHeader}>
                    <div className={styles.sectionTitleGroup} onClick={onOpenMore}>
                        <h2 className={styles.sectionTitle}>{title}</h2>
                    </div>
                    {onOpenMore && (
                        <div className={styles.sectionHeaderActions}>
                            <button
                                className={styles.showMoreBtn}
                                onClick={onOpenMore}
                                type="button"
                            >
                                Show more
                            </button>
                        </div>
                    )}
                </div>

                <div className={styles.carouselContainer}>
                    {items.map((item) => {
                        const song = item as EchoSongItem;
                        const thumb =
                            upgradeThumbnailUrl(song.thumbnail) ||
                            (song.id ? `https://i.ytimg.com/vi/${song.id}/hqdefault.jpg` : '');
                        const clickableArtists = (song.artists || []).filter(
                            (a) =>
                                Boolean(a?.name?.trim()) &&
                                !PLACEHOLDER_ARTIST_NAME_RE.test(a.name.trim()),
                        );
                        return (
                            <div
                                className={styles.videoCard}
                                key={song.id}
                                onClick={() => onSelectVideo(song)}
                                onMouseEnter={() => song.id && prefetchEchoVideoInfo(song.id)}
                            >
                                <div className={styles.videoCardThumbWrap}>
                                    <Image
                                        alt={song.title}
                                        className={styles.videoCardThumb}
                                        containerClassName={styles.videoCardThumb}
                                        loading="lazy"
                                        src={thumb}
                                        unloaderIcon="emptyImage"
                                    />
                                    {song.durationText && (
                                        <div className={styles.videoDurationBadge}>
                                            {song.durationText}
                                        </div>
                                    )}
                                </div>
                                <div className={styles.mediaCardInfo}>
                                    <div className={styles.mediaCardTitle} title={song.title}>
                                        {song.title}
                                    </div>
                                    <div className={styles.mediaCardSubtitle}>
                                        {clickableArtists.length > 0
                                            ? clickableArtists.map((artist, idx) => {
                                                  const targetId =
                                                      artist.id || `artist_${artist.name}`;
                                                  return (
                                                      <Fragment key={`${targetId}_${idx}`}>
                                                          {idx > 0 && ', '}
                                                          <button
                                                              className={styles.mediaCardArtistLink}
                                                              onClick={(e) => {
                                                                  e.stopPropagation();
                                                                  onOpenArtist(
                                                                      artist.id,
                                                                      artist.name,
                                                                  );
                                                              }}
                                                              onMouseEnter={() =>
                                                                  prefetchEchoArtistPage(
                                                                      targetId,
                                                                      artist.name,
                                                                  )
                                                              }
                                                              type="button"
                                                          >
                                                              {artist.name}
                                                          </button>
                                                      </Fragment>
                                                  );
                                              })
                                            : song.artists?.map((a) => a.name).join(', ') ||
                                              'Video'}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </section>
        );
    },
);

VideoCarousel.displayName = 'VideoCarousel';

// Similar Artists Carousel (Circular Avatars)
const SimilarArtistCard: FC<{
    artist: EchoArtistItem;
    onSelect: (artist: EchoArtistItem) => void;
}> = memo(({ artist, onSelect }) => {
    const thumb = useEchoArtistCover(artist);
    return (
        <div
            className={styles.artistCard}
            onClick={() => onSelect({ ...artist, thumbnail: thumb || artist.thumbnail })}
            onMouseEnter={() => prefetchEchoArtistPage(artist.id, artist.title)}
        >
            <div className={styles.artistCardAvatarWrap}>
                <Image
                    alt={artist.title}
                    className={styles.artistCardAvatar}
                    containerClassName={styles.artistCardAvatar}
                    loading="lazy"
                    src={thumb}
                    unloaderIcon="emptyArtistImage"
                />
            </div>
            <div className={styles.mediaCardInfo}>
                <div className={styles.artistCardName} title={artist.title}>
                    {artist.title}
                </div>
                <div className={styles.artistCardSub}>Artist</div>
            </div>
        </div>
    );
});

SimilarArtistCard.displayName = 'SimilarArtistCard';

interface SimilarArtistsCarouselProps {
    items: EchoArtistItem[];
    onOpenMore?: () => void;
    onSelectArtist: (artist: EchoArtistItem) => void;
    title: string;
}

const SimilarArtistsCarousel: FC<SimilarArtistsCarouselProps> = memo(
    ({ items, onOpenMore, onSelectArtist, title }) => {
        const carouselRef = useRef<HTMLDivElement | null>(null);
        const [scrollState, setScrollState] = useState({
            canScrollLeft: false,
            canScrollRight: false,
        });

        useEffect(() => {
            const el = carouselRef.current;
            if (!el) return undefined;

            const update = () => {
                const maxScroll = el.scrollWidth - el.clientWidth;
                const canScrollLeft = el.scrollLeft > 2;
                const canScrollRight = maxScroll > 2 && el.scrollLeft < maxScroll - 2;
                setScrollState((prev) =>
                    prev.canScrollLeft === canScrollLeft && prev.canScrollRight === canScrollRight
                        ? prev
                        : { canScrollLeft, canScrollRight },
                );
            };

            let rafId = 0;
            const scheduleUpdate = () => {
                if (!rafId) {
                    rafId = requestAnimationFrame(() => {
                        rafId = 0;
                        update();
                    });
                }
            };

            update();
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
        }, [items.length]);

        const handleScrollBy = useCallback((direction: -1 | 1) => {
            const el = carouselRef.current;
            if (!el) return;
            const step = Math.max(240, Math.round(el.clientWidth * 0.78));
            el.scrollBy({
                behavior: 'smooth',
                left: direction * step,
            });
        }, []);

        const showControls = scrollState.canScrollLeft || scrollState.canScrollRight;

        return (
            <section className={styles.sectionBlock}>
                <div className={styles.sectionHeader}>
                    <div className={styles.sectionTitleGroup} onClick={onOpenMore}>
                        <h2 className={styles.sectionTitle}>{title}</h2>
                    </div>
                    {(onOpenMore || showControls) && (
                        <div className={styles.sectionHeaderActions}>
                            {showControls && (
                                <div className={styles.carouselControls}>
                                    <button
                                        aria-label={`Scroll ${title} left`}
                                        className={styles.carouselControlButton}
                                        disabled={!scrollState.canScrollLeft}
                                        onClick={() => handleScrollBy(-1)}
                                        type="button"
                                    >
                                        <Icon icon="arrowLeftS" size="sm" />
                                    </button>
                                    <button
                                        aria-label={`Scroll ${title} right`}
                                        className={styles.carouselControlButton}
                                        disabled={!scrollState.canScrollRight}
                                        onClick={() => handleScrollBy(1)}
                                        type="button"
                                    >
                                        <Icon icon="arrowRightS" size="sm" />
                                    </button>
                                </div>
                            )}
                            {onOpenMore && (
                                <button
                                    className={styles.showMoreBtn}
                                    onClick={onOpenMore}
                                    type="button"
                                >
                                    Show more
                                </button>
                            )}
                        </div>
                    )}
                </div>

                <div className={styles.carouselContainer} ref={carouselRef}>
                    {items.map((art) => (
                        <SimilarArtistCard artist={art} key={art.id} onSelect={onSelectArtist} />
                    ))}
                </div>
            </section>
        );
    },
);

SimilarArtistsCarousel.displayName = 'SimilarArtistsCarousel';

export interface EchoArtistSectionLocationState {
    albumIds?: string[];
    initialItems?: EchoYTItem[];
    singleIds?: string[];
}

export interface EchoArtistSectionPageProps {
    albumIds?: string[];
    artistId: string;
    browseId?: string;
    headerRef?: React.Ref<HTMLDivElement>;
    initialItems?: EchoYTItem[];
    onSongsChange?: (songs: Song[]) => void;
    params?: string;
    singleIds?: string[];
    title: string;
}

// Full-page "Show more" destination for any Echo artist section with continuation pagination
export const EchoArtistSectionPage: FC<EchoArtistSectionPageProps> = ({
    albumIds: initialAlbumIds,
    artistId,
    browseId,
    headerRef,
    initialItems,
    onSongsChange,
    params,
    singleIds: initialSingleIds,
    title,
}) => {
    const location = useLocation();
    const navigate = useNavigate();
    const player = usePlayer();
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const isPlaybackPaused = playerStatus !== PlayerStatus.PLAYING;

    const cleanArtistId = artistId.startsWith('artist_')
        ? artistId.replace(/^artist_/, '')
        : artistId;

    const { data: artistPageData } = useQuery<EchoArtistPageData | null>({
        initialData: () =>
            artistPageDataCache.get(artistId) || artistPageDataCache.get(cleanArtistId),
        queryFn: () => fetchEchoArtistPage(artistId),
        queryKey: ['echo-artist-page', artistId],
        staleTime: 1000 * 60 * 5,
    });

    const matchingSection = useMemo(
        () =>
            artistPageData?.sections?.find(
                (section) => section.title?.toLowerCase() === title.toLowerCase(),
            ),
        [artistPageData?.sections, title],
    );

    const fallbackItems = useMemo(
        () => (initialItems?.length ? initialItems : matchingSection?.items || []),
        [initialItems, matchingSection?.items],
    );

    const resolvedBrowseId = browseId || matchingSection?.moreBrowseId || undefined;
    const resolvedParams = params || matchingSection?.moreParams || undefined;

    const [items, setItems] = useState<EchoYTItem[]>(fallbackItems);
    const [continuation, setContinuation] = useState<null | string | undefined>(undefined);
    const [isLoading, setIsLoading] = useState(
        Boolean(resolvedBrowseId) && fallbackItems.length === 0,
    );
    const [isLoadingMore, setIsLoadingMore] = useState(false);

    useEffect(() => {
        if (!resolvedBrowseId) {
            setItems(fallbackItems);
            setContinuation(undefined);
            setIsLoading(false);
            return;
        }

        let isMounted = true;
        if (fallbackItems.length === 0) {
            setIsLoading(true);
        }

        fetchEchoArtistItems(resolvedBrowseId, resolvedParams)
            .then((res) => {
                if (!isMounted) return;
                setItems(res.items?.length ? res.items : fallbackItems);
                setContinuation(res.continuation);
                setIsLoading(false);
            })
            .catch((err) => {
                console.error('Failed to load artist section items', err);
                if (isMounted) {
                    setItems((prev) => (prev.length > 0 ? prev : fallbackItems));
                    setIsLoading(false);
                }
            });

        return () => {
            isMounted = false;
        };
    }, [fallbackItems, resolvedBrowseId, resolvedParams]);

    const { albumIds, singleIds } = useMemo(() => {
        const albums = new Set<string>(initialAlbumIds || []);
        const singles = new Set<string>(initialSingleIds || []);
        for (const section of artistPageData?.sections || []) {
            const lower = section.title?.toLowerCase() || '';
            const isAlbums =
                section.type === 'albums' || (/album/i.test(lower) && !/single|ep/i.test(lower));
            const isSingles = section.type === 'singles' || /single|ep/i.test(lower);
            if (!isAlbums && !isSingles) continue;
            for (const item of section.items || []) {
                const itemId = ('browseId' in item && item.browseId) || item.id;
                if (itemId) {
                    if (isAlbums) albums.add(itemId);
                    else singles.add(itemId);
                }
            }
        }
        return { albumIds: albums, singleIds: singles };
    }, [artistPageData?.sections, initialAlbumIds, initialSingleIds]);

    const [favSongIds, setFavSongIds] = useState<Set<string>>(() => getEchoFavoriteSongIds());

    useEffect(() => {
        const syncFavorites = () => setFavSongIds(getEchoFavoriteSongIds());
        window.addEventListener('echo:favorites-updated', syncFavorites);
        return () => window.removeEventListener('echo:favorites-updated', syncFavorites);
    }, []);

    const isExplicitVideoSection = title === 'Videos' || title === 'Live Performances';
    const isVideoSection =
        isExplicitVideoSection ||
        (items.length > 0 && items.every((item) => (item as EchoSongItem).isVideoSong));
    const useSongListLayout = useMemo(
        () => items.length > 0 && items.every((item) => item.type === 'song') && !isVideoSection,
        [isVideoSection, items],
    );
    const sectionSongs = useMemo(
        () =>
            useSongListLayout
                ? items.map((item, idx) => mapEchoSongToFeishinSong(item as EchoSongItem, idx))
                : [],
        [items, useSongListLayout],
    );

    useEffect(() => {
        onSongsChange?.(sectionSongs);
    }, [onSongsChange, sectionSongs]);

    const handleLoadMore = async () => {
        if (!continuation || isLoadingMore) return;
        setIsLoadingMore(true);
        try {
            const res = await fetchEchoArtistItems(undefined, undefined, continuation);
            setItems((prev) => [...prev, ...(res.items || [])]);
            setContinuation(res.continuation);
        } catch (e) {
            console.error('Failed to load more artist section items', e);
        } finally {
            setIsLoadingMore(false);
        }
    };

    const isArtistRoute = location.pathname.startsWith('/library/artists/');

    const handleOpenArtist = useCallback(
        (targetArtist: EchoArtistItem) => {
            navigate(
                isArtistRoute
                    ? generatePath(AppRoute.LIBRARY_ARTISTS_DETAIL, { artistId: targetArtist.id })
                    : generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                          albumArtistId: targetArtist.id,
                      }),
                {
                    state: {
                        item: {
                            id: targetArtist.id,
                            imageUrl: targetArtist.thumbnail || null,
                            name: targetArtist.title,
                        },
                    },
                },
            );
        },
        [isArtistRoute, navigate],
    );

    const handleOpenAlbum = useCallback(
        (albumId: string, albumName?: string, imageUrl?: null | string) => {
            navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId }), {
                state: albumName
                    ? {
                          item: {
                              id: albumId,
                              imageUrl: imageUrl || null,
                              name: albumName,
                          },
                      }
                    : undefined,
            });
        },
        [navigate],
    );

    const itemCountLabel =
        !isLoading && items.length > 0
            ? useSongListLayout
                ? `${items.length} tracks`
                : `${items.length} items`
            : '';

    return (
        <div className={styles.sectionPage}>
            <header className={styles.sectionPageHeader} ref={headerRef}>
                <div className={styles.sectionPageTitleRow}>
                    <div className={styles.sectionPageTitleGroup}>
                        <h1 className={styles.sectionPageTitle}>{title}</h1>
                        {itemCountLabel && (
                            <span className={styles.sectionPageCount}>{itemCountLabel}</span>
                        )}
                    </div>
                </div>
            </header>

            <div className={styles.sectionPageContent}>
                <PageLoadTransition isLoading={isLoading && items.length === 0} variant="page">
                    {items.length === 0 ? (
                        <div className={styles.sectionPageState}>No items found.</div>
                    ) : useSongListLayout ? (
                        <div className={styles.sectionPageSongList}>
                            {sectionSongs.map((song, idx) => (
                                <TopSongRow
                                    albumIds={albumIds}
                                    index={idx}
                                    isFavorite={favSongIds.has(song.id)}
                                    isPlaybackPaused={isPlaybackPaused}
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
                                    onPlay={() =>
                                        player.addToQueueByData(
                                            sectionSongs,
                                            Play.NOW,
                                            song.id,
                                            undefined,
                                            undefined,
                                            { type: 'artist' },
                                        )
                                    }
                                    onToggleFavorite={() => {
                                        toggleEchoFavoriteSong(song);
                                        setFavSongIds(getEchoFavoriteSongIds());
                                    }}
                                    singleIds={singleIds}
                                    song={song}
                                />
                            ))}
                        </div>
                    ) : (
                        <div
                            className={
                                isVideoSection
                                    ? styles.sectionPageVideoGrid
                                    : styles.sectionPageGrid
                            }
                        >
                            {items.map((item, idx) => {
                                if (item.type === 'artist') {
                                    const artistItem = item as EchoArtistItem;
                                    return (
                                        <SimilarArtistCard
                                            artist={artistItem}
                                            key={`${artistItem.id}_${idx}`}
                                            onSelect={handleOpenArtist}
                                        />
                                    );
                                }

                                const id =
                                    ('browseId' in item && item.browseId) ||
                                    item.id ||
                                    `item_${idx}`;
                                const thumb =
                                    upgradeThumbnailUrl((item as any).thumbnail) ||
                                    (item.id && !id.startsWith('UC')
                                        ? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`
                                        : '');
                                const videoDuration = (item as EchoSongItem).durationText;
                                const editorialDesc = (item as EchoAlbumItem).description;

                                const handleClick = () => {
                                    if (item.type === 'playlist') {
                                        navigate(
                                            generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, {
                                                playlistId: item.id,
                                            }),
                                        );
                                    } else if (item.type === 'song') {
                                        const feishinSong = mapEchoSongToFeishinSong(
                                            item as EchoSongItem,
                                        );
                                        if (isExplicitVideoSection) {
                                            const videoCategory: 'live' | 'video' =
                                                title === 'Live Performances' ? 'live' : 'video';
                                            prefetchEchoVideoInfo(feishinSong.id);
                                            const videoQueue = items
                                                .filter(
                                                    (it): it is EchoSongItem => it.type === 'song',
                                                )
                                                .map((it, songIdx) => ({
                                                    ...mapEchoSongToFeishinSong(it, songIdx),
                                                    _isVideo: true,
                                                    _videoCategory: videoCategory,
                                                }));
                                            player.addToQueueByData(
                                                videoQueue.length > 0
                                                    ? videoQueue
                                                    : [
                                                          {
                                                              ...feishinSong,
                                                              _isVideo: true,
                                                              _videoCategory: videoCategory,
                                                          },
                                                      ],
                                                Play.NOW,
                                                feishinSong.id,
                                            );
                                        } else {
                                            player.addToQueueByData(
                                                [feishinSong],
                                                Play.NOW,
                                                feishinSong.id,
                                                undefined,
                                                undefined,
                                                {
                                                    contextId: feishinSong.id,
                                                    contextName: feishinSong.name,
                                                    seedSongId: feishinSong.id,
                                                    type: 'song',
                                                },
                                            );
                                        }
                                    } else {
                                        handleOpenAlbum(id, (item as EchoAlbumItem).title, thumb);
                                    }
                                };

                                return (
                                    <div
                                        className={
                                            isVideoSection ? styles.videoCard : styles.mediaCard
                                        }
                                        key={`${id}_${idx}`}
                                        onClick={handleClick}
                                        onMouseEnter={() => {
                                            if (
                                                isExplicitVideoSection &&
                                                item.type === 'song' &&
                                                item.id
                                            ) {
                                                prefetchEchoVideoInfo(item.id);
                                            } else if (item.type === 'playlist') {
                                                prefetchEchoPlaylistPage(item.id, thumb);
                                            } else if (item.type !== 'song') {
                                                prefetchEchoAlbumPage(id, thumb);
                                            }
                                        }}
                                    >
                                        <div
                                            className={
                                                isVideoSection
                                                    ? styles.videoCardThumbWrap
                                                    : styles.mediaCardImageWrap
                                            }
                                        >
                                            <Image
                                                alt={(item as any).title}
                                                className={
                                                    isVideoSection
                                                        ? styles.videoCardThumb
                                                        : styles.mediaCardImage
                                                }
                                                containerClassName={
                                                    isVideoSection
                                                        ? styles.videoCardThumb
                                                        : styles.mediaCardImage
                                                }
                                                loading="lazy"
                                                src={thumb}
                                                unloaderIcon={
                                                    isVideoSection
                                                        ? 'emptyImage'
                                                        : 'emptyAlbumImage'
                                                }
                                            />
                                            {isVideoSection && videoDuration && (
                                                <div className={styles.videoDurationBadge}>
                                                    {videoDuration}
                                                </div>
                                            )}
                                        </div>
                                        <div className={styles.mediaCardInfo}>
                                            <div
                                                className={styles.mediaCardTitle}
                                                title={(item as any).title}
                                            >
                                                {(item as any).title}
                                            </div>
                                            <div className={styles.mediaCardSubtitle}>
                                                {item.type === 'playlist'
                                                    ? (item as any).songCountText || 'Playlist'
                                                    : (item as any).year
                                                      ? String((item as any).year)
                                                      : (() => {
                                                            const rawArtists = Array.isArray(
                                                                (item as any).artists,
                                                            )
                                                                ? ((item as any).artists as Array<{
                                                                      id?: null | string;
                                                                      name: string;
                                                                  }>)
                                                                : [];
                                                            const clickable = rawArtists.filter(
                                                                (a) =>
                                                                    Boolean(a?.name?.trim()) &&
                                                                    !PLACEHOLDER_ARTIST_NAME_RE.test(
                                                                        a.name.trim(),
                                                                    ),
                                                            );
                                                            if (clickable.length === 0) {
                                                                return (
                                                                    rawArtists
                                                                        .map((a) => a.name)
                                                                        .join(', ') || 'Release'
                                                                );
                                                            }
                                                            return clickable.map((artist, aIdx) => {
                                                                const targetId =
                                                                    artist.id ||
                                                                    `artist_${artist.name}`;
                                                                return (
                                                                    <Fragment
                                                                        key={`${targetId}_${aIdx}`}
                                                                    >
                                                                        {aIdx > 0 && ', '}
                                                                        <button
                                                                            className={
                                                                                styles.mediaCardArtistLink
                                                                            }
                                                                            onClick={(e) => {
                                                                                e.stopPropagation();
                                                                                handleOpenArtist({
                                                                                    id: targetId,
                                                                                    title: artist.name,
                                                                                    type: 'artist',
                                                                                } as EchoArtistItem);
                                                                            }}
                                                                            onMouseEnter={() =>
                                                                                prefetchEchoArtistPage(
                                                                                    targetId,
                                                                                    artist.name,
                                                                                )
                                                                            }
                                                                            type="button"
                                                                        >
                                                                            {artist.name}
                                                                        </button>
                                                                    </Fragment>
                                                                );
                                                            });
                                                        })()}
                                            </div>
                                            {!isVideoSection && editorialDesc && (
                                                <div
                                                    className={styles.editorialQuote}
                                                    title={editorialDesc}
                                                >
                                                    {editorialDesc}
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })}
                        </div>
                    )}

                    {continuation && (
                        <div className={styles.sectionPageLoadMoreWrap}>
                            <button
                                className={styles.sectionPageLoadMoreBtn}
                                disabled={isLoadingMore}
                                onClick={handleLoadMore}
                                type="button"
                            >
                                {isLoadingMore ? 'Loading more...' : 'Load more'}
                            </button>
                        </div>
                    )}
                </PageLoadTransition>
            </div>
        </div>
    );
};
