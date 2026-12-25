import { Modal as MantineModal } from '@mantine/core';
import { useQuery } from '@tanstack/react-query';
import { AnimatePresence, motion } from 'motion/react';
import React, { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate } from 'react-router';

import styles from './echo-album-page-view.module.css';

import {
    fetchEchoAlbumMeta,
    getEchoFavoriteSongIds,
    prefetchEchoAlbumPage,
    prefetchEchoArtistPage,
    recordEchoAlbumPlay,
    toggleEchoFavoriteSong,
} from '/@/renderer/api/echo/echo-controller';
import { upgradeThumbnailUrl } from '/@/renderer/api/echo/echo-data-adapter';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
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
import { TiltedCard } from '/@/shared/components/tilted-card/tilted-card';
import { useDisclosure } from '/@/shared/hooks/use-disclosure';
import {
    Album,
    ExplicitStatus,
    LibraryItem,
    RelatedArtist,
    Song,
} from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';

interface EchoAlbumPageViewProps {
    album?: Album;
    albumId: string;
    headerRef?: React.Ref<HTMLDivElement>;
    isLoading?: boolean;
    isLoadingTracks?: boolean;
    onRetry?: () => void;
}

export const EchoAlbumPageView = ({
    album,
    albumId,
    headerRef,
    isLoading,
    isLoadingTracks,
    onRetry,
}: EchoAlbumPageViewProps) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const player = usePlayer();
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const isOnline = useIsOnline();
    const isPlaybackPaused = playerStatus !== PlayerStatus.PLAYING;

    const descriptionRef = useRef<HTMLParagraphElement>(null);
    const [isDescriptionOverflowing, setIsDescriptionOverflowing] = useState(false);
    const [descriptionModalOpen, descriptionModalHandlers] = useDisclosure(false);
    const [coverModalOpen, coverModalHandlers] = useDisclosure(false);
    const [favSongIds, setFavSongIds] = useState<Set<string>>(() => getEchoFavoriteSongIds());

    useEffect(() => {
        const syncFavorites = () => {
            setFavSongIds(getEchoFavoriteSongIds());
        };
        window.addEventListener('echo:favorites-updated', syncFavorites);
        return () => window.removeEventListener('echo:favorites-updated', syncFavorites);
    }, []);

    const { data: albumMeta } = useQuery({
        enabled: Boolean(album?.name && album.name !== 'Album'),
        queryFn: () =>
            fetchEchoAlbumMeta(
                album?.name,
                album?.albumArtistName,
                album?.releaseYear || album?.originalYear,
            ),
        queryKey: ['echo-album-meta', albumId, album?.name || '', album?.albumArtistName || ''],
        staleTime: Infinity,
    });

    const coverUrl = album?.imageUrl || '';

    const songs = useMemo(() => album?.songs || [], [album?.songs]);
    const otherVersions = useMemo(
        () => (album?.otherVersions || []).filter((item) => item.id !== album?.id),
        [album?.id, album?.otherVersions],
    );
    const releasesForYou = useMemo(
        () => (album?.releasesForYou || []).filter((item) => item.id !== album?.id),
        [album?.id, album?.releasesForYou],
    );

    const discNumbers = useMemo(() => {
        const discs = new Set<number>();
        for (const s of songs) {
            discs.add(s.discNumber || 1);
        }
        return discs;
    }, [songs]);
    const hasMultipleDiscs = discNumbers.size > 1;

    const descriptionText = album?.comment?.trim() || '';

    useEffect(() => {
        const el = descriptionRef.current;
        if (!el) {
            setIsDescriptionOverflowing(false);
            return;
        }
        const checkOverflow = () => {
            setIsDescriptionOverflowing(el.scrollHeight > el.clientHeight + 2);
        };
        checkOverflow();
        const observer = new ResizeObserver(checkOverflow);
        observer.observe(el);
        return () => observer.disconnect();
    }, [descriptionText]);

    const closeCoverModal = coverModalHandlers.close;

    useEffect(() => {
        if (!coverModalOpen) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                closeCoverModal();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [closeCoverModal, coverModalOpen]);

    const handlePlayAlbum = useCallback(() => {
        if (!songs.length) return;
        if (album?.id && album.name && album.name !== 'Album') {
            recordEchoAlbumPlay(album, { song: songs[0], sourceContext: 'album' });
        }
        player.addToQueueByData(songs, Play.NOW, songs[0].id, undefined, undefined, {
            contextId: album?.id || albumId,
            contextName: album?.name ?? null,
            type: 'album',
        });
    }, [album, albumId, player, songs]);

    const handlePlayTrack = useCallback(
        (song: Song) => {
            if (!songs.length) return;
            if (currentSong?.id === song.id) {
                player.mediaSeekToTimestamp(0);
                player.mediaPlay();
                return;
            }
            if (album?.id && album.name && album.name !== 'Album') {
                recordEchoAlbumPlay(album, { song, sourceContext: 'album' });
            }
            player.addToQueueByData(songs, Play.NOW, song.id, undefined, undefined, {
                contextId: album?.id || albumId,
                contextName: album?.name ?? null,
                type: 'album',
            });
        },
        [album, albumId, currentSong?.id, player, songs],
    );

    const handleOpenArtist = useCallback(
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

    const handleOpenAlbum = useCallback(
        (targetAlbum: Album) => {
            navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId: targetAlbum.id }), {
                state: { item: targetAlbum },
            });
        },
        [navigate],
    );

    const handleToggleSongFavorite = useCallback((song: Song) => {
        toggleEchoFavoriteSong(song);
        setFavSongIds(getEchoFavoriteSongIds());
    }, []);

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

    const isPageLoading =
        (!album && Boolean(isLoading)) || (Boolean(isLoadingTracks) && songs.length === 0);

    if (!isPageLoading && !album) {
        if (!isOnline) {
            return <OfflineState onBack={() => navigate(-1)} onRetry={onRetry} />;
        }
        return (
            <DetailLoadFallback
                backLabel={t('common.back', { defaultValue: 'Back' })}
                message={t('common.error', { defaultValue: 'Unable to load album details.' })}
                onBack={() => navigate(-1)}
                onRetry={onRetry}
                retryLabel={t('common.retry', { defaultValue: 'Retry' })}
            />
        );
    }

    const albumTitle = album?.name || 'Album';
    const heroTitleSizeClass =
        albumTitle.length > 70
            ? styles.heroTitleXLong
            : albumTitle.length > 36
              ? styles.heroTitleLong
              : '';

    const coverHdUrl = (coverUrl && upgradeThumbnailUrl(coverUrl, 'artist')) || coverUrl;
    const releaseYear = album?.releaseYear || album?.originalYear || null;
    const genreName = album?.genres?.[0]?.name || albumMeta?.genre || null;
    const releaseTypeLabel = album?.releaseType || t('entity.album', { count: 1 });
    const totalDurationMs =
        album?.duration && album.duration > 0
            ? album.duration
            : songs.reduce((sum, s) => sum + (s.duration || 0), 0);
    const totalDurationText = formatAlbumTotalDuration(totalDurationMs);
    const releaseDateLong = formatReleaseDateLong(albumMeta?.releaseDate || album?.releaseDate);
    const trackCountText =
        songs.length > 0 ? t('entity.trackWithCount', { count: songs.length }) : null;
    const submetaParts = [
        genreName || releaseTypeLabel,
        releaseDateLong || (releaseYear ? String(releaseYear) : null),
        trackCountText && totalDurationText
            ? `${trackCountText}, ${totalDurationText}`
            : trackCountText || totalDurationText || null,
    ]
        .filter(Boolean)
        .join(' · ');

    const albumExplicitStatus =
        album?.explicitStatus === ExplicitStatus.EXPLICIT ? ExplicitStatus.EXPLICIT : null;

    const heroArtists: RelatedArtist[] = album?.albumArtists?.length
        ? album.albumArtists
        : album?.albumArtistName
          ? [
                {
                    id: /^(?:album|artist|unknown artist|various artists)$/i.test(
                        album.albumArtistName.trim(),
                    )
                        ? ''
                        : `artist_${album.albumArtistName}`,
                    imageId: null,
                    imageUrl: null,
                    name: album.albumArtistName,
                    userFavorite: false,
                    userRating: null,
                },
            ]
          : [];

    const copyrightText =
        albumMeta?.copyright ||
        (album?.recordLabels?.length
            ? album.recordLabels
                  .map((label) => `℗${releaseYear ? ` ${releaseYear}` : ''} ${label}`)
                  .join(' · ')
            : null);

    return (
        <PageLoadTransition isLoading={isPageLoading} variant="page">
            {isPageLoading ? null : (
                <div className={styles.container}>
                    {coverUrl && <StaticHeroBackdrop imageUrl={coverUrl} />}

                    <section className={styles.hero} ref={headerRef}>
                        <div className={styles.heroForeground}>
                            <button
                                aria-label={album?.name || 'Album artwork'}
                                className={styles.heroCoverWrap}
                                onClick={() => coverUrl && coverModalHandlers.open()}
                                type="button"
                            >
                                <Image
                                    alt={album?.name || 'Album'}
                                    className={styles.heroCoverImg}
                                    containerClassName={styles.heroCoverImg}
                                    src={coverUrl}
                                    unloaderIcon="emptyAlbumImage"
                                />
                            </button>

                            <div className={styles.heroInfo}>
                                <div className={styles.heroTitleRow}>
                                    <h1
                                        className={`${styles.heroTitle} ${heroTitleSizeClass}`}
                                        title={albumTitle}
                                    >
                                        {albumTitle}
                                    </h1>
                                    {albumExplicitStatus && (
                                        <ExplicitIndicator
                                            className={styles.heroExplicit}
                                            explicitStatus={albumExplicitStatus}
                                            size="md"
                                            withSpace={false}
                                        />
                                    )}
                                </div>

                                {heroArtists.length > 0 && (
                                    <div className={styles.heroArtists}>
                                        {heroArtists.map((artist, idx) => (
                                            <Fragment key={`${artist.id}_${idx}`}>
                                                {idx > 0 && <span>,&nbsp;</span>}
                                                {artist.id ? (
                                                    <button
                                                        className={styles.heroArtistLink}
                                                        onClick={() =>
                                                            handleOpenArtist(artist.id, artist.name)
                                                        }
                                                        onMouseEnter={() =>
                                                            prefetchEchoArtistPage(
                                                                artist.id,
                                                                artist.name,
                                                            )
                                                        }
                                                        type="button"
                                                    >
                                                        {artist.name}
                                                    </button>
                                                ) : (
                                                    <span>{artist.name}</span>
                                                )}
                                            </Fragment>
                                        ))}
                                    </div>
                                )}

                                {submetaParts && (
                                    <div className={styles.heroSubmeta}>{submetaParts}</div>
                                )}

                                {descriptionText && (
                                    <div className={styles.heroDescriptionWrap}>
                                        <p
                                            className={`${styles.heroDescription} ${
                                                isDescriptionOverflowing
                                                    ? styles.heroDescriptionClickable
                                                    : ''
                                            }`}
                                            onClick={() => {
                                                if (isDescriptionOverflowing) {
                                                    descriptionModalHandlers.open();
                                                }
                                            }}
                                            ref={descriptionRef}
                                        >
                                            {descriptionText}
                                        </p>
                                        {isDescriptionOverflowing && (
                                            <div className={styles.heroDescriptionMoreRow}>
                                                <button
                                                    className={styles.heroDescriptionMore}
                                                    onClick={descriptionModalHandlers.open}
                                                    type="button"
                                                >
                                                    MORE
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                )}

                                <div className={styles.heroActions}>
                                    <button
                                        className={styles.playPillBtn}
                                        disabled={songs.length === 0}
                                        onClick={handlePlayAlbum}
                                        type="button"
                                    >
                                        <Icon icon="mediaPlay" size={14} />
                                        <span>{t('player.play', 'Play')}</span>
                                    </button>
                                </div>
                            </div>
                        </div>
                    </section>

                    {songs.length > 0 ? (
                        <section className={styles.tracksSection}>
                            <div className={styles.trackList}>
                                {songs.map((song, idx) => {
                                    const discNum = song.discNumber || 1;
                                    const prevDisc = idx > 0 ? songs[idx - 1].discNumber || 1 : -1;
                                    const showDiscHeader = hasMultipleDiscs && discNum !== prevDisc;
                                    const subtitleArtists = getTrackSubtitleArtists(song, album);

                                    return (
                                        <Fragment key={`${song.id}_${idx}`}>
                                            {showDiscHeader && (
                                                <div className={styles.discHeader}>
                                                    {t('common.disc', 'Disc')} {discNum}
                                                    {song.discSubtitle
                                                        ? ` - ${song.discSubtitle}`
                                                        : ''}
                                                </div>
                                            )}
                                            <AlbumTrackRow
                                                displayNumber={song.trackNumber || idx + 1}
                                                isFavorite={favSongIds.has(song.id)}
                                                isPlaybackPaused={isPlaybackPaused}
                                                isPlaying={currentSong?.id === song.id}
                                                onContextMenu={handleSongContextMenu}
                                                onOpenArtist={handleOpenArtist}
                                                onPlay={handlePlayTrack}
                                                onToggleFavorite={handleToggleSongFavorite}
                                                song={song}
                                                subtitleArtists={subtitleArtists}
                                            />
                                        </Fragment>
                                    );
                                })}
                            </div>
                        </section>
                    ) : null}

                    {copyrightText && (
                        <footer className={styles.footerMeta}>
                            <div>{copyrightText}</div>
                        </footer>
                    )}

                    {otherVersions.length > 0 && (
                        <EchoAlbumCarousel
                            items={otherVersions}
                            onOpenArtist={handleOpenArtist}
                            onSelectAlbum={handleOpenAlbum}
                            title={t('page.albumDetail.otherVersions', 'Other Versions')}
                        />
                    )}

                    {releasesForYou.length > 0 && (
                        <EchoAlbumCarousel
                            items={releasesForYou}
                            onOpenArtist={handleOpenArtist}
                            onSelectAlbum={handleOpenAlbum}
                            title={t('page.albumDetail.releasesForYou', 'More Releases')}
                        />
                    )}

                    <MantineModal
                        centered
                        classNames={{
                            body: styles.descriptionModalBodyWrap,
                            content: styles.descriptionModalContent,
                            overlay: styles.descriptionModalOverlay,
                        }}
                        onClose={descriptionModalHandlers.close}
                        opened={descriptionModalOpen}
                        overlayProps={{ backgroundOpacity: 0.72, blur: 14 }}
                        padding={0}
                        size="min(90vw, 620px)"
                        withCloseButton={false}
                    >
                        <div className={styles.descriptionModalHeader}>
                            <div className={styles.descriptionModalIdentity}>
                                {coverUrl && (
                                    <img
                                        alt={album?.name || 'Album'}
                                        className={styles.descriptionModalCover}
                                        src={coverUrl}
                                    />
                                )}
                                <div className={styles.descriptionModalMeta}>
                                    <h2 className={styles.descriptionModalTitle} title={albumTitle}>
                                        {album?.name || 'About'}
                                    </h2>
                                    {album?.albumArtistName && (
                                        <div className={styles.descriptionModalArtist}>
                                            {album.albumArtistName}
                                        </div>
                                    )}
                                    {submetaParts && (
                                        <div className={styles.descriptionModalSubmeta}>
                                            {submetaParts}
                                        </div>
                                    )}
                                </div>
                            </div>
                            <button
                                aria-label="Close"
                                className={styles.descriptionModalClose}
                                onClick={descriptionModalHandlers.close}
                                type="button"
                            >
                                <Icon icon="x" size={16} />
                            </button>
                        </div>
                        <div className={styles.descriptionModalScroll}>
                            <p className={styles.descriptionModalText}>{descriptionText}</p>
                        </div>
                    </MantineModal>

                    {typeof document !== 'undefined' &&
                        createPortal(
                            <AnimatePresence>
                                {coverModalOpen && coverHdUrl && (
                                    <motion.div
                                        animate={{ opacity: 1 }}
                                        className={styles.coverLightboxBackdrop}
                                        exit={{ opacity: 0 }}
                                        initial={{ opacity: 0 }}
                                        onClick={coverModalHandlers.close}
                                        transition={{ duration: 0.2 }}
                                    >
                                        <motion.div
                                            animate={{ opacity: 1, scale: 1 }}
                                            exit={{ opacity: 0, scale: 0.94 }}
                                            initial={{ opacity: 0, scale: 0.92 }}
                                            transition={{
                                                damping: 26,
                                                stiffness: 260,
                                                type: 'spring',
                                            }}
                                        >
                                            <TiltedCard
                                                altText={album?.name || 'Album'}
                                                imageSrc={coverHdUrl}
                                                onClick={(e) => e.stopPropagation()}
                                            />
                                        </motion.div>
                                    </motion.div>
                                )}
                            </AnimatePresence>,
                            document.body,
                        )}
                </div>
            )}
        </PageLoadTransition>
    );
};

interface AlbumTrackRowProps {
    displayNumber: number;
    isFavorite: boolean;
    isPlaybackPaused: boolean;
    isPlaying: boolean;
    onContextMenu: (event: React.MouseEvent<HTMLElement>, song: Song) => void;
    onOpenArtist: (artistId?: null | string, artistName?: string) => void;
    onPlay: (song: Song) => void;
    onToggleFavorite: (song: Song) => void;
    song: Song;
    subtitleArtists: null | RelatedArtist[];
}

const AlbumTrackRow = memo(
    ({
        displayNumber,
        isFavorite,
        isPlaybackPaused,
        isPlaying,
        onContextMenu,
        onOpenArtist,
        onPlay,
        onToggleFavorite,
        song,
        subtitleArtists,
    }: AlbumTrackRowProps) => {
        const durationText = formatSongDuration(song.duration);
        const explicitStatus =
            song.explicitStatus === ExplicitStatus.EXPLICIT ? ExplicitStatus.EXPLICIT : null;

        return (
            <div
                className={`${styles.trackRow} ${isPlaying ? styles.trackRowActive : ''}`}
                onClick={() => onPlay(song)}
                onContextMenu={(e) => onContextMenu(e, song)}
            >
                <div className={styles.trackIndex}>
                    <span className={styles.trackIndexNumber}>
                        {isPlaying ? (
                            <span
                                aria-hidden="true"
                                className={`${styles.playingEq} ${
                                    isPlaybackPaused ? styles.playingEqPaused : ''
                                }`}
                            >
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                            </span>
                        ) : (
                            displayNumber
                        )}
                    </span>
                    <span className={styles.trackIndexPlay}>
                        <Icon
                            icon={isPlaying && !isPlaybackPaused ? 'mediaPause' : 'mediaPlay'}
                            size={13}
                        />
                    </span>
                </div>
                <div className={styles.trackInfo}>
                    <div className={styles.trackTitleRow}>
                        <span className={styles.trackTitleText} title={song.name}>
                            {song.name}
                        </span>
                        {explicitStatus && (
                            <ExplicitIndicator
                                className={styles.trackExplicit}
                                explicitStatus={explicitStatus}
                                size="sm"
                                withSpace={false}
                            />
                        )}
                    </div>
                    {subtitleArtists && subtitleArtists.length > 0 && (
                        <div className={styles.trackArtists}>
                            {subtitleArtists.map((artist, idx) => (
                                <Fragment key={`${artist.id}_${idx}`}>
                                    {idx > 0 && <span>,&nbsp;</span>}
                                    <button
                                        className={styles.trackArtistLink}
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            onOpenArtist(artist.id, artist.name);
                                        }}
                                        onMouseEnter={() =>
                                            prefetchEchoArtistPage(artist.id, artist.name)
                                        }
                                        type="button"
                                    >
                                        {artist.name}
                                    </button>
                                </Fragment>
                            ))}
                        </div>
                    )}
                </div>
                <div className={styles.trackMetaControls}>
                    <button
                        aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                        className={`${styles.trackActionBtn} ${styles.trackActionBtnFavorite} ${
                            isFavorite ? styles.trackActionBtnActive : ''
                        }`}
                        onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavorite(song);
                        }}
                        type="button"
                    >
                        <Icon fill={isFavorite ? 'primary' : undefined} icon="favorite" size={16} />
                    </button>
                    {durationText && <span className={styles.trackDuration}>{durationText}</span>}
                    <button
                        aria-label="More options"
                        className={styles.trackActionBtn}
                        onClick={(e) => {
                            e.stopPropagation();
                            onContextMenu(e, song);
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

AlbumTrackRow.displayName = 'AlbumTrackRow';

interface EchoAlbumCarouselProps {
    items: Album[];
    onOpenArtist: (artistId?: null | string, artistName?: string) => void;
    onSelectAlbum: (album: Album) => void;
    title: string;
}

const EchoAlbumCarousel = memo(
    ({ items, onOpenArtist, onSelectAlbum, title }: EchoAlbumCarouselProps) => {
        return (
            <section className={styles.carouselSection}>
                <h2 className={styles.sectionTitle}>{title}</h2>
                <div className={styles.carouselRow}>
                    {items.map((item) => {
                        const clickableArtists = (item.albumArtists || []).filter(
                            (a) =>
                                Boolean(a?.name?.trim()) &&
                                !/^(?:album|artist|unknown artist|various artists)$/i.test(
                                    a.name.trim(),
                                ),
                        );
                        return (
                            <div
                                className={styles.mediaCard}
                                key={item.id}
                                onClick={() => onSelectAlbum(item)}
                                onMouseEnter={() => prefetchEchoAlbumPage(item.id, item.imageUrl)}
                            >
                                <div className={styles.mediaCardImageWrap}>
                                    <Image
                                        alt={item.name}
                                        className={styles.mediaCardImage}
                                        containerClassName={styles.mediaCardImage}
                                        loading="lazy"
                                        src={item.imageUrl || ''}
                                        unloaderIcon="emptyAlbumImage"
                                    />
                                </div>
                                <div className={styles.mediaCardInfo}>
                                    <div className={styles.mediaCardTitle} title={item.name}>
                                        {item.name}
                                    </div>
                                    <div className={styles.mediaCardSubtitle}>
                                        {item.releaseYear
                                            ? String(item.releaseYear)
                                            : clickableArtists.length > 0
                                              ? clickableArtists.map((artist, idx) => {
                                                    const targetId =
                                                        artist.id || `artist_${artist.name}`;
                                                    return (
                                                        <Fragment key={`${targetId}_${idx}`}>
                                                            {idx > 0 && ', '}
                                                            <button
                                                                className={styles.trackArtistLink}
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
                                              : item.albumArtistName || ''}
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

EchoAlbumCarousel.displayName = 'EchoAlbumCarousel';

function formatAlbumTotalDuration(durationMs: number): string {
    if (!durationMs || durationMs <= 0) return '';
    const totalMinutes = Math.max(1, Math.round(durationMs / 60000));
    const hours = Math.floor(totalMinutes / 60);
    const minutes = totalMinutes % 60;
    if (hours > 0) {
        const hourLabel = `${hours} ${hours === 1 ? 'hour' : 'hours'}`;
        return minutes > 0
            ? `${hourLabel}, ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
            : hourLabel;
    }
    return `${totalMinutes} ${totalMinutes === 1 ? 'minute' : 'minutes'}`;
}

function formatReleaseDateLong(isoDate?: null | string): null | string {
    if (!isoDate) return null;
    const parsed = new Date(isoDate);
    if (Number.isNaN(parsed.getTime())) return null;
    return new Intl.DateTimeFormat('en-US', {
        day: 'numeric',
        month: 'long',
        timeZone: 'UTC',
        year: 'numeric',
    }).format(parsed);
}

function formatSongDuration(durationMs?: null | number): string {
    if (!durationMs || durationMs <= 0) return '';
    const totalSec = Math.floor(durationMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec < 10 ? '0' : ''}${sec}`;
}

function getTrackSubtitleArtists(song: Song, album?: Album): null | RelatedArtist[] {
    if (!song.artists || song.artists.length === 0) return null;

    const albumArtists = album?.albumArtists || [];
    if (albumArtists.length === 1 && song.artists.length === 1) {
        const soleAlbumArtist = albumArtists[0].name?.trim().toLowerCase();
        const soleSongArtist = song.artists[0].name?.trim().toLowerCase();
        if (soleAlbumArtist && soleAlbumArtist === soleSongArtist) {
            return null;
        }
    }

    const songNames = song.artists
        .map((a) => a.name?.trim().toLowerCase())
        .filter(Boolean)
        .join(', ');
    const albumNames = (album?.albumArtistName || '').trim().toLowerCase();
    if (albumArtists.length <= 1 && song.artists.length === 1 && songNames === albumNames) {
        return null;
    }

    return song.artists;
}
