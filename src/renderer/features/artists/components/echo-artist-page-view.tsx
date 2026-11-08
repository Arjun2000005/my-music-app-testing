/* eslint-disable react/prop-types */
import { Modal as MantineModal } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import React, { FC, memo, useCallback, useMemo, useState } from 'react';
import { generatePath, useNavigate } from 'react-router';

import styles from './echo-artist-page-view.module.css';

import {
    artistPageDataCache,
    fetchEchoArtistItems,
    fetchEchoArtistPage,
} from '/@/renderer/api/echo/echo-controller';
import {
    EchoAlbumItem,
    EchoArtistItem,
    EchoArtistPageData,
    EchoSongItem,
    EchoYTItem,
    isSongFavorite,
    mapEchoSongToFeishinSong,
    upgradeThumbnailUrl,
} from '/@/renderer/api/echo/echo-data-adapter';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerSong } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Center } from '/@/shared/components/center/center';
import { Icon } from '/@/shared/components/icon/icon';
import { Image } from '/@/shared/components/image/image';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { AlbumArtist, ExplicitStatus } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

interface EchoArtistPageViewProps {
    artistId: string;
    headerRef?: React.Ref<HTMLDivElement>;
    initialArtist?: AlbumArtist | null;
}

export const EchoArtistPageView: FC<EchoArtistPageViewProps> = ({
    artistId,
    headerRef,
    initialArtist,
}) => {
    const navigate = useNavigate();
    const player = usePlayer();
    const currentSong = usePlayerSong();

    // Query the structured Echo Artist Page Data
    const { data: pageData, isLoading } = useQuery<EchoArtistPageData | null>({
        initialData: () => artistPageDataCache.get(artistId) || null,
        queryFn: () => fetchEchoArtistPage(artistId),
        queryKey: ['echo-artist-page', artistId],
    });

    const artistName = pageData?.artist?.title || initialArtist?.name || 'Artist';
    const artistThumb =
        upgradeThumbnailUrl(pageData?.artist?.thumbnail) ||
        upgradeThumbnailUrl(initialArtist?.imageUrl) ||
        '';

    const [isBioExpanded, setIsBioExpanded] = useState(false);
    const [showAllTopSongs, setShowAllTopSongs] = useState(false);

    // Persistent favorites state (same localStorage pattern as echo-search-view)
    const [favoritesState, setFavoritesState] = useState<Record<string, boolean>>({});
    const isArtistFavorite =
        favoritesState[`artist_${artistId}`] ?? isSongFavorite(`artist_${artistId}`);

    const toggleFavorite = useCallback((id: string, title: string, thumbnail?: null | string) => {
        try {
            const raw = localStorage.getItem('echo_user_favorites');
            let favs: any[] = raw ? JSON.parse(raw) : [];
            const isFav = favs.some((f) => f.id === id);
            if (isFav) {
                favs = favs.filter((f) => f.id !== id);
            } else {
                favs.push({ id, thumbnail: thumbnail || null, title });
            }
            localStorage.setItem('echo_user_favorites', JSON.stringify(favs));
            setFavoritesState((prev) => ({ ...prev, [id]: !isFav }));
        } catch (err) {
            console.error('Failed to toggle favorite', err);
        }
    }, []);

    // Show More Paginated Modal State
    const [activeMoreSection, setActiveMoreSection] = useState<null | {
        browseId?: null | string;
        params?: null | string;
        title: string;
    }>(null);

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

    // Top songs mapped to Feishin songs
    const topFeishinSongs = useMemo(() => {
        if (!topSongsSection?.items) return [];
        return topSongsSection.items
            .filter((item) => item.type === 'song' || item.id)
            .map((item, idx) => mapEchoSongToFeishinSong(item as EchoSongItem, idx));
    }, [topSongsSection]);

    // Action button handlers
    const handlePlayAll = useCallback(() => {
        if (topFeishinSongs.length > 0) {
            player.addToQueueByData(topFeishinSongs, Play.NOW, topFeishinSongs[0]?.id);
        }
    }, [player, topFeishinSongs]);

    const handleShuffle = useCallback(() => {
        if (topFeishinSongs.length > 0) {
            const shuffled = [...topFeishinSongs].sort(() => Math.random() - 0.5);
            player.addToQueueByData(shuffled, Play.NOW, shuffled[0]?.id);
        }
    }, [player, topFeishinSongs]);

    const handleRadio = useCallback(() => {
        if (topFeishinSongs.length > 0) {
            player.addToQueueByData(topFeishinSongs, Play.NOW, topFeishinSongs[0]?.id);
        }
    }, [player, topFeishinSongs]);

    const handlePlaySongAtIndex = useCallback(
        (index: number) => {
            if (topFeishinSongs.length > 0 && topFeishinSongs[index]) {
                player.addToQueueByData(topFeishinSongs, Play.NOW, topFeishinSongs[index].id);
            }
        },
        [player, topFeishinSongs],
    );

    const formatDuration = (durationMs?: null | number) => {
        if (!durationMs) return '-:--';
        const totalSec = Math.floor(durationMs / 1000);
        const min = Math.floor(totalSec / 60);
        const sec = totalSec % 60;
        return `${min}:${sec < 10 ? '0' : ''}${sec}`;
    };

    if (isLoading && !pageData) {
        return (
            <Center py="xl">
                <Spinner container />
            </Center>
        );
    }

    const displayedSongs = showAllTopSongs ? topFeishinSongs : topFeishinSongs.slice(0, 6);

    return (
        <div className={styles.container}>
            {/* 1. ARTIST HERO SECTION */}
            <div className={styles.hero} ref={headerRef}>
                {artistThumb && (
                    <Image
                        alt={artistName}
                        className={styles.heroBackdrop}
                        containerClassName={styles.heroBackdrop}
                        enableViewport={false}
                        fetchPriority="high"
                        includeLoader={false}
                        includeUnloader={false}
                        src={artistThumb}
                    />
                )}
                <div className={styles.heroGradient} />
                <div className={styles.heroContent}>
                    <div className={styles.artistTitleRow}>
                        <h1 className={styles.artistTitle}>{artistName}</h1>
                        <button
                            aria-label="Play all songs"
                            className={styles.circularPlayBtn}
                            onClick={handlePlayAll}
                            title="Play"
                            type="button"
                        >
                            <Icon icon="mediaPlay" size="sm" />
                        </button>
                    </div>

                    {/* Stats & Badges */}
                    <div className={styles.badgesRow}>
                        {pageData?.monthlyListenerCount && (
                            <div className={`${styles.statBadge} ${styles.statBadgeAccent}`}>
                                <Icon icon="user" size="sm" />
                                <span>{pageData.monthlyListenerCount} monthly listeners</span>
                            </div>
                        )}
                        {pageData?.subscriberCountText && (
                            <div className={styles.statBadge}>
                                <Icon icon="user" size="sm" />
                                <span>{pageData.subscriberCountText} subscribers</span>
                            </div>
                        )}
                        {albumsSection?.items && albumsSection.items.length > 0 && (
                            <div className={styles.statBadge}>
                                <Icon icon="itemAlbum" size="sm" />
                                <span>
                                    {albumsSection.items.length}{' '}
                                    {albumsSection.items.length === 1 ? 'Album' : 'Albums'}
                                </span>
                            </div>
                        )}
                        {topFeishinSongs.length > 0 && (
                            <div className={styles.statBadge}>
                                <Icon icon="track" size="sm" />
                                <span>{topFeishinSongs.length} Top Songs</span>
                            </div>
                        )}
                    </div>

                    {/* Expandable About / Biography */}
                    {pageData?.description && (
                        <div className={styles.biographyContainer}>
                            <div className={isBioExpanded ? '' : styles.biographyTextCollapsed}>
                                {pageData.description}
                            </div>
                            {pageData.description.length > 180 && (
                                <button
                                    className={styles.biographyToggleBtn}
                                    onClick={() => setIsBioExpanded(!isBioExpanded)}
                                    type="button"
                                >
                                    {isBioExpanded ? 'Show less' : 'More about artist'}
                                </button>
                            )}
                        </div>
                    )}

                    {/* Action Controls */}
                    <div className={styles.controlsRow}>
                        <Button
                            className={styles.playBtnPrimary}
                            leftSection={<Icon icon="mediaPlay" size="md" />}
                            onClick={handlePlayAll}
                            radius="xl"
                            size="md"
                            variant="filled"
                        >
                            Play
                        </Button>
                        <Button
                            className={styles.pillBtnSecondary}
                            leftSection={<Icon icon="mediaShuffle" size="md" />}
                            onClick={handleShuffle}
                            radius="xl"
                            size="md"
                            variant="default"
                        >
                            Shuffle
                        </Button>
                        <Button
                            className={styles.pillBtnSecondary}
                            leftSection={<Icon icon="radio" size="md" />}
                            onClick={handleRadio}
                            radius="xl"
                            size="md"
                            variant="default"
                        >
                            Radio
                        </Button>
                        <ActionIcon
                            aria-label={isArtistFavorite ? 'Remove from favorites' : 'Add to favorites'}
                            className={styles.pillBtnSecondary}
                            icon={isArtistFavorite ? 'favorite' : 'unfavorite'}
                            onClick={() =>
                                toggleFavorite(`artist_${artistId}`, artistName, artistThumb)
                            }
                            radius="xl"
                            size="lg"
                            style={
                                isArtistFavorite
                                    ? { color: 'var(--theme-colors-primary, #fa2d48)' }
                                    : undefined
                            }
                            variant="subtle"
                        />
                    </div>
                </div>
            </div>

            {/* 2. TOP SONGS SECTION */}
            {topFeishinSongs.length > 0 && (
                <section className={styles.sectionBlock}>
                    <div className={styles.sectionHeader}>
                        <div
                            className={styles.sectionTitleGroup}
                            onClick={() => setShowAllTopSongs(!showAllTopSongs)}
                        >
                            <h2 className={styles.sectionTitle}>
                                Top Songs <span className={styles.sectionChevron}>&gt;</span>
                            </h2>
                        </div>
                        <div className={styles.sectionHeaderActions}>
                            {topFeishinSongs.length > 6 && (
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
                                        setActiveMoreSection({
                                            browseId: topSongsSection.moreBrowseId,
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

                    <div className={styles.topSongsList}>
                        {displayedSongs.map((song, index) => {
                            const isPlaying = currentSong?.id === song.id;
                            const songThumb =
                                song.imageUrl || `https://i.ytimg.com/vi/${song.id}/hqdefault.jpg`;
                            const songIsFav = favoritesState[song.id] ?? isSongFavorite(song.id);
                            return (
                                <div
                                    className={`${styles.topSongRow} ${
                                        isPlaying ? styles.topSongActive : ''
                                    }`}
                                    key={song.id}
                                    onClick={() => handlePlaySongAtIndex(index)}
                                >
                                    <div className={styles.topSongIndex}>
                                        {isPlaying ? (
                                            <span className={styles.topSongActiveIcon}>
                                                <Icon icon="track" size="sm" />
                                            </span>
                                        ) : (
                                            <>
                                                <span className={styles.topSongIndexNumber}>
                                                    {index + 1}
                                                </span>
                                                <span className={styles.topSongIndexPlay}>
                                                    <Icon icon="mediaPlay" size="xs" />
                                                </span>
                                            </>
                                        )}
                                    </div>
                                    <Image
                                        alt={song.name}
                                        className={styles.topSongThumb}
                                        containerClassName={styles.topSongThumb}
                                        src={songThumb}
                                        unloaderIcon="emptySongImage"
                                    />
                                    <div className={styles.topSongInfo}>
                                        <div className={styles.topSongTitle}>
                                            <span>{song.name}</span>
                                            {song.explicitStatus === ExplicitStatus.EXPLICIT && (
                                                <span className={styles.explicitBadge}>E</span>
                                            )}
                                        </div>
                                        <div className={styles.topSongArtist}>
                                            {song.artistName}
                                        </div>
                                    </div>
                                    <div className={styles.topSongDuration}>
                                        {formatDuration(song.duration)}
                                    </div>
                                    <button
                                        aria-label={
                                            songIsFav ? 'Remove from favorites' : 'Add to favorites'
                                        }
                                        className={`${styles.topSongFavBtn} ${
                                            songIsFav ? styles.topSongFavBtnActive : ''
                                        }`}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            toggleFavorite(song.id, song.name, song.imageUrl);
                                        }}
                                        type="button"
                                    >
                                        <Icon
                                            icon={songIsFav ? 'favorite' : 'unfavorite'}
                                            size="sm"
                                        />
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}

            {/* 3. ALBUMS SECTION */}
            {albumsSection && albumsSection.items.length > 0 && (
                <SectionCarousel
                    items={albumsSection.items}
                    onOpenMore={() =>
                        setActiveMoreSection({
                            browseId: albumsSection.moreBrowseId,
                            params: albumsSection.moreParams,
                            title: 'Essential Albums',
                        })
                    }
                    onSelectAlbum={(albumId) =>
                        navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId }))
                    }
                    title="Essential Albums"
                />
            )}

            {/* 4. SINGLES & EPS SECTION */}
            {singlesSection && singlesSection.items.length > 0 && (
                <SectionCarousel
                    items={singlesSection.items}
                    onOpenMore={() =>
                        setActiveMoreSection({
                            browseId: singlesSection.moreBrowseId,
                            params: singlesSection.moreParams,
                            title: 'Singles & EPs',
                        })
                    }
                    onSelectAlbum={(albumId) =>
                        navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId }))
                    }
                    title="Singles & EPs"
                />
            )}

            {/* 5. VIDEOS SECTION */}
            {videosSection && videosSection.items.length > 0 && (
                <VideoCarousel
                    items={videosSection.items}
                    onOpenMore={() =>
                        setActiveMoreSection({
                            browseId: videosSection.moreBrowseId,
                            params: videosSection.moreParams,
                            title: 'Videos',
                        })
                    }
                    onSelectVideo={(videoItem) => {
                        const song = mapEchoSongToFeishinSong(videoItem as EchoSongItem);
                        player.addToQueueByData([song], Play.NOW, song.id);
                    }}
                    title="Videos"
                />
            )}

            {/* 6. LIVE PERFORMANCES SECTION */}
            {liveSection && liveSection.items.length > 0 && (
                <VideoCarousel
                    items={liveSection.items}
                    onOpenMore={() =>
                        setActiveMoreSection({
                            browseId: liveSection.moreBrowseId,
                            params: liveSection.moreParams,
                            title: 'Live Performances',
                        })
                    }
                    onSelectVideo={(liveItem) => {
                        const song = mapEchoSongToFeishinSong(liveItem as EchoSongItem);
                        player.addToQueueByData([song], Play.NOW, song.id);
                    }}
                    title="Live Performances"
                />
            )}

            {/* 7. FEATURED ON SECTION */}
            {featuredSection && featuredSection.items.length > 0 && (
                <SectionCarousel
                    items={featuredSection.items}
                    onOpenMore={() =>
                        setActiveMoreSection({
                            browseId: featuredSection.moreBrowseId,
                            params: featuredSection.moreParams,
                            title: 'Featured On',
                        })
                    }
                    onSelectAlbum={(id) =>
                        navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: id }))
                    }
                    title="Featured On"
                />
            )}

            {/* 8. PLAYLIST BY [ARTIST NAME] SECTION */}
            {playlistsSection && playlistsSection.items.length > 0 && (
                <SectionCarousel
                    items={playlistsSection.items}
                    onOpenMore={() =>
                        setActiveMoreSection({
                            browseId: playlistsSection.moreBrowseId,
                            params: playlistsSection.moreParams,
                            title: `Playlists by ${artistName}`,
                        })
                    }
                    onSelectAlbum={(id) =>
                        navigate(generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, { playlistId: id }))
                    }
                    title={`Playlists by ${artistName}`}
                />
            )}

            {/* 9. FANS MIGHT ALSO LIKE SECTION */}
            {similarSection && similarSection.items.length > 0 && (
                <SimilarArtistsCarousel
                    items={similarSection.items as EchoArtistItem[]}
                    onSelectArtist={(targetId) =>
                        navigate(
                            generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                                albumArtistId: targetId,
                            }),
                        )
                    }
                    title="Fans Might Also Like"
                />
            )}

            {/* SHOW MORE PAGINATED ITEMS MODAL */}
            {activeMoreSection && (
                <SectionItemsModal
                    browseId={activeMoreSection.browseId}
                    onClose={() => setActiveMoreSection(null)}
                    params={activeMoreSection.params}
                    title={activeMoreSection.title}
                />
            )}
        </div>
    );
};

/* --- SUBCOMPONENTS --- */

// Albums / Singles Carousel
interface SectionCarouselProps {
    items: EchoYTItem[];
    onOpenMore?: () => void;
    onSelectAlbum: (id: string) => void;
    title: string;
}

const SectionCarousel: FC<SectionCarouselProps> = memo(
    ({ items, onOpenMore, onSelectAlbum, title }) => {
        return (
            <section className={styles.sectionBlock}>
                <div className={styles.sectionHeader}>
                    <div className={styles.sectionTitleGroup} onClick={onOpenMore}>
                        <h2 className={styles.sectionTitle}>
                            {title} <span className={styles.sectionChevron}>&gt;</span>
                        </h2>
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
                        const subtitle = alb.year
                            ? String(alb.year)
                            : alb.type === 'album'
                              ? 'Album'
                              : 'Release';

                        return (
                            <div
                                className={styles.mediaCard}
                                key={id}
                                onClick={() => onSelectAlbum(id)}
                            >
                                <div className={styles.mediaCardImageWrap}>
                                    <Image
                                        alt={alb.title}
                                        className={styles.mediaCardImage}
                                        containerClassName={styles.mediaCardImage}
                                        src={thumb}
                                        unloaderIcon="emptyAlbumImage"
                                    />
                                    <div className={styles.mediaCardPlayOverlay}>
                                        <div className={styles.mediaCardPlayBtn}>
                                            <Icon icon="mediaPlay" size="sm" />
                                        </div>
                                    </div>
                                </div>
                                <div className={styles.mediaCardInfo}>
                                    <div className={styles.mediaCardTitle} title={alb.title}>
                                        {alb.title}
                                    </div>
                                    <div className={styles.mediaCardSubtitle}>{subtitle}</div>
                                    {alb.description && (
                                        <div className={styles.editorialQuote} title={alb.description}>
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
interface VideoCarouselProps {
    items: EchoYTItem[];
    onOpenMore?: () => void;
    onSelectVideo: (item: EchoYTItem) => void;
    title: string;
}

const VideoCarousel: FC<VideoCarouselProps> = memo(
    ({ items, onOpenMore, onSelectVideo, title }) => {
        return (
            <section className={styles.sectionBlock}>
                <div className={styles.sectionHeader}>
                    <div className={styles.sectionTitleGroup} onClick={onOpenMore}>
                        <h2 className={styles.sectionTitle}>
                            {title} <span className={styles.sectionChevron}>&gt;</span>
                        </h2>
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
                        return (
                            <div
                                className={styles.videoCard}
                                key={song.id}
                                onClick={() => onSelectVideo(song)}
                            >
                                <div className={styles.videoCardThumbWrap}>
                                    <Image
                                        alt={song.title}
                                        className={styles.videoCardThumb}
                                        containerClassName={styles.videoCardThumb}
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
                                        {song.artists?.map((a) => a.name).join(', ') || 'Video'}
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
interface SimilarArtistsCarouselProps {
    items: EchoArtistItem[];
    onSelectArtist: (id: string) => void;
    title: string;
}

const SimilarArtistsCarousel: FC<SimilarArtistsCarouselProps> = memo(
    ({ items, onSelectArtist, title }) => {
        return (
            <section className={styles.sectionBlock}>
                <div className={styles.sectionHeader}>
                    <div className={styles.sectionTitleGroup}>
                        <h2 className={styles.sectionTitle}>
                            {title} <span className={styles.sectionChevron}>&gt;</span>
                        </h2>
                    </div>
                </div>

                <div className={styles.carouselContainer}>
                    {items.map((art) => {
                        const thumb = upgradeThumbnailUrl(art.thumbnail) || '';
                        return (
                            <div
                                className={styles.artistCard}
                                key={art.id}
                                onClick={() => onSelectArtist(art.id)}
                            >
                                <div className={styles.artistCardAvatarWrap}>
                                    <Image
                                        alt={art.title}
                                        className={styles.artistCardAvatar}
                                        containerClassName={styles.artistCardAvatar}
                                        src={thumb}
                                        unloaderIcon="emptyArtistImage"
                                    />
                                </div>
                                <div className={styles.mediaCardInfo}>
                                    <div className={styles.artistCardName} title={art.title}>
                                        {art.title}
                                    </div>
                                    <div className={styles.artistCardSub}>Artist</div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </section>
        );
    },
);

SimilarArtistsCarousel.displayName = 'SimilarArtistsCarousel';

// Section Items Modal for "Show More" with continuation pagination
interface SectionItemsModalProps {
    browseId?: null | string;
    onClose: () => void;
    params?: null | string;
    title: string;
}

const SectionItemsModal: FC<SectionItemsModalProps> = ({ browseId, onClose, params, title }) => {
    const navigate = useNavigate();
    const player = usePlayer();
    const [items, setItems] = useState<EchoYTItem[]>([]);
    const [continuation, setContinuation] = useState<null | string | undefined>(undefined);
    const [isLoading, setIsLoading] = useState(true);
    const [isLoadingMore, setIsLoadingMore] = useState(false);

    // Initial load
    React.useEffect(() => {
        let isMounted = true;
        setIsLoading(true);
        fetchEchoArtistItems(browseId || undefined, params || undefined)
            .then((res) => {
                if (!isMounted) return;
                setItems(res.items || []);
                setContinuation(res.continuation);
                setIsLoading(false);
            })
            .catch((err) => {
                console.error('Failed to load artist items', err);
                if (isMounted) setIsLoading(false);
            });

        return () => {
            isMounted = false;
        };
    }, [browseId, params]);

    const handleLoadMore = async () => {
        if (!continuation || isLoadingMore) return;
        setIsLoadingMore(true);
        try {
            const res = await fetchEchoArtistItems(undefined, undefined, continuation);
            setItems((prev) => [...prev, ...(res.items || [])]);
            setContinuation(res.continuation);
        } catch (e) {
            console.error('Failed to load more artist items', e);
        } finally {
            setIsLoadingMore(false);
        }
    };

    return (
        <MantineModal
            centered
            onClose={onClose}
            opened
            size="xl"
            title={<h2 style={{ fontSize: '1.4rem', fontWeight: 700 }}>{title}</h2>}
        >
            {isLoading ? (
                <Center py="xl">
                    <Spinner container />
                </Center>
            ) : items.length === 0 ? (
                <Center py="xl">
                    <p style={{ color: 'rgba(255,255,255,0.6)' }}>No items found.</p>
                </Center>
            ) : (
                <>
                    <div className={styles.modalGrid}>
                        {items.map((item, idx) => {
                            const id =
                                ('browseId' in item && item.browseId) || item.id || `item_${idx}`;
                            const thumb =
                                upgradeThumbnailUrl((item as any).thumbnail) ||
                                (item.id ? `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg` : '');

                            const handleClick = () => {
                                if (item.type === 'artist') {
                                    navigate(
                                        generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                                            albumArtistId: item.id,
                                        }),
                                    );
                                    onClose();
                                } else if (item.type === 'playlist') {
                                    navigate(
                                        generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, {
                                            playlistId: item.id,
                                        }),
                                    );
                                    onClose();
                                } else if (item.type === 'song') {
                                    const feishinSong = mapEchoSongToFeishinSong(
                                        item as EchoSongItem,
                                    );
                                    player.addToQueueByData(
                                        [feishinSong],
                                        Play.NOW,
                                        feishinSong.id,
                                    );
                                } else {
                                    // album or other browseable item
                                    navigate(
                                        generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                                            albumId: id,
                                        }),
                                    );
                                    onClose();
                                }
                            };

                            const isArtistCard = item.type === 'artist';

                            return (
                                <div
                                    className={isArtistCard ? styles.artistCard : styles.mediaCard}
                                    key={`${id}_${idx}`}
                                    onClick={handleClick}
                                    style={{ flex: 'none', width: '100%' }}
                                >
                                    <div
                                        className={
                                            isArtistCard
                                                ? styles.artistCardAvatarWrap
                                                : styles.mediaCardImageWrap
                                        }
                                    >
                                        <Image
                                            alt={(item as any).title}
                                            className={
                                                isArtistCard
                                                    ? styles.artistCardAvatar
                                                    : styles.mediaCardImage
                                            }
                                            containerClassName={
                                                isArtistCard
                                                    ? styles.artistCardAvatar
                                                    : styles.mediaCardImage
                                            }
                                            src={thumb}
                                            unloaderIcon={isArtistCard ? 'emptyArtistImage' : 'emptyAlbumImage'}
                                        />
                                        {!isArtistCard && (
                                            <div className={styles.mediaCardPlayOverlay}>
                                                <div className={styles.mediaCardPlayBtn}>
                                                    <Icon icon="mediaPlay" size="sm" />
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                    <div className={styles.mediaCardInfo}>
                                        <div
                                            className={
                                                isArtistCard
                                                    ? styles.artistCardName
                                                    : styles.mediaCardTitle
                                            }
                                        >
                                            {(item as any).title}
                                        </div>
                                        <div
                                            className={
                                                isArtistCard
                                                    ? styles.artistCardSub
                                                    : styles.mediaCardSubtitle
                                            }
                                        >
                                            {item.type === 'artist'
                                                ? 'Artist'
                                                : item.type === 'playlist'
                                                  ? (item as any).songCountText || 'Playlist'
                                                  : (item as any).year
                                                    ? String((item as any).year)
                                                    : (item as any).artists
                                                          ?.map((a: any) => a.name)
                                                          .join(', ') || 'Release'}
                                        </div>
                                    </div>
                                </div>
                            );
                        })}
                    </div>

                    {continuation && (
                        <div className={styles.modalLoadMoreWrap}>
                            <Button
                                disabled={isLoadingMore}
                                onClick={handleLoadMore}
                                radius="xl"
                                variant="outline"
                            >
                                {isLoadingMore ? 'Loading more...' : 'Load more'}
                            </Button>
                        </div>
                    )}
                </>
            )}
        </MantineModal>
    );
};
