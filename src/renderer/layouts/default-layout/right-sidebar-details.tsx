import clsx from 'clsx';
import isElectron from 'is-electron';
import { AnimatePresence, motion } from 'motion/react';
import { memo, MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate } from 'react-router';

import styles from './right-sidebar.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import {
    MotionCover,
    useMotionCoverEnabled,
} from '/@/renderer/components/motion-cover/motion-cover';
import { JoinedArtists } from '/@/renderer/features/albums/components/joined-artists';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { Lyrics } from '/@/renderer/features/lyrics/lyrics';
import { ScrollableText } from '/@/renderer/features/player/components/full-screen-player-image';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
import {
    ArtworkBackdrop,
    artworkCandidates,
} from '/@/renderer/layouts/default-layout/artwork-backdrop';
import { AppRoute } from '/@/renderer/router/routes';
import { usePlayerSong, useShowFavorites } from '/@/renderer/store';
import { ExplicitIndicator } from '/@/shared/components/explicit-indicator/explicit-indicator';
import { Icon } from '/@/shared/components/icon/icon';
import { ExplicitStatus, LibraryItem, QueueSong } from '/@/shared/types/domain-types';

interface InfoRowProps {
    label: string;
    onClick?: () => void;
    title?: string;
    value?: null | number | string;
}

interface RightSidebarDetailsProps {
    isActive: boolean;
}

function formatDuration(durationMs?: null | number): null | string {
    if (!durationMs || durationMs <= 0) return null;
    const totalSeconds = Math.floor(durationMs / 1000);
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = totalSeconds % 60;
    return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
}

function formatStreamQuality(song: QueueSong): null | string {
    const codec = song.codec || song.container;
    if (!codec && !song.bitDepth && !song.sampleRate) return null;
    const parts: string[] = [];
    if (codec) {
        parts.push(String(codec).toUpperCase());
    }
    if (song.bitDepth && song.sampleRate) {
        const khz = Number((song.sampleRate / 1000).toFixed(1));
        parts.push(`${song.bitDepth}-bit / ${khz} kHz`);
    } else if (song.sampleRate) {
        const khz = Number((song.sampleRate / 1000).toFixed(1));
        parts.push(`${khz} kHz`);
    }
    return parts.join(' - ');
}

const InfoRow = ({ label, onClick, title, value }: InfoRowProps) => {
    if (value === null || value === undefined || value === '') return null;
    return (
        <div className={styles.detailsInfoRow}>
            <span className={styles.detailsInfoLabel}>{label}</span>
            {onClick ? (
                <button
                    className={styles.detailsInfoLink}
                    onClick={onClick}
                    title={title}
                    type="button"
                >
                    {value}
                </button>
            ) : (
                <span className={styles.detailsInfoValue}>{value}</span>
            )}
        </div>
    );
};

// Mirrors Lokal's SidebarStillArtwork: renders the known thumbnail immediately while probing
// high-resolution CDN variants (choosing the largest valid image >= 640px).
const SidebarStillArtwork = memo(({ alt, coverUrl }: { alt: string; coverUrl: string }) => {
    const sources = useMemo(() => artworkCandidates(coverUrl), [coverUrl]);
    const sourceKey = sources.join('\n');
    const [resolved, setResolved] = useState<{ key: string; src: null | string }>({
        key: '',
        src: null,
    });

    useEffect(() => {
        if (!sourceKey) return undefined;
        let active = true;

        const probeBestSource = async () => {
            let best: null | string = null;
            let bestSize = 0;

            for (const src of sources) {
                const img = new Image();
                img.decoding = 'async';
                try {
                    img.src = src;
                    if (img.decode) {
                        await img.decode();
                    } else {
                        await new Promise<void>((resolve, reject) => {
                            img.onload = () => resolve();
                            img.onerror = () => reject();
                        });
                    }
                    const minSide = Math.min(img.naturalWidth, img.naturalHeight);
                    if (minSide >= 100 && minSide > bestSize) {
                        best = src;
                        bestSize = minSide;
                    }
                    if (minSide >= 640) break;
                } catch {
                    // Continue down candidate list; thumbnail remains displayed
                }
            }

            if (active) {
                setResolved({ key: sourceKey, src: best });
            }
        };

        void probeBestSource();

        return () => {
            active = false;
        };
    }, [sourceKey, sources]);

    const upgraded = resolved.key === sourceKey ? resolved.src : null;

    return (
        <>
            <img
                alt={alt}
                className={styles.detailsHeroImg}
                decoding="async"
                key={coverUrl}
                src={coverUrl}
            />
            {upgraded && upgraded !== coverUrl && (
                <img
                    alt=""
                    className={styles.detailsHeroImg}
                    decoding="async"
                    key={upgraded}
                    src={upgraded}
                />
            )}
        </>
    );
});

SidebarStillArtwork.displayName = 'SidebarStillArtwork';

export const RightSidebarDetails = memo(({ isActive }: RightSidebarDetailsProps) => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const currentSong = usePlayerSong();
    const isRadioActive = useIsRadioActive();
    const { metadata: radioMetadata, stationName } = useRadioPlayer();
    const showFavorites = useShowFavorites();
    const setFavorite = useSetFavorite();
    const [motionCoversEnabled, toggleMotionCovers] = useMotionCoverEnabled();

    const [burst, setBurst] = useState<null | { id: number; kind: 'like' | 'unlike' }>(null);
    const [heroHeight, setHeroHeight] = useState(420);
    const [availableMotionKey, setAvailableMotionKey] = useState('');
    const heroRef = useRef<HTMLDivElement | null>(null);
    const burstTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);

    useEffect(() => {
        return () => {
            if (burstTimerRef.current) {
                clearTimeout(burstTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        const el = heroRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const measure = () => {
            const h = Math.round(el.clientHeight);
            if (h > 0) setHeroHeight(h);
        };
        measure();
        const observer = new ResizeObserver(measure);
        observer.observe(el);
        return () => observer.disconnect();
    }, []);

    const songImageUrl = useItemImageUrl({
        id: currentSong?.imageId || undefined,
        imageUrl: currentSong?.imageUrl,
        itemType: LibraryItem.SONG,
        serverId: currentSong?._serverId,
        type: 'fullScreenPlayer',
    });

    const radioImageUrl = useItemImageUrl({
        id: currentSong?.imageId || undefined,
        imageUrl: currentSong?.imageUrl,
        itemType: LibraryItem.RADIO_STATION,
        serverId: currentSong?._serverId,
        type: 'fullScreenPlayer',
    });

    const coverUrl = (isRadioActive ? radioImageUrl : songImageUrl) || undefined;

    const hasNavigableAlbum = Boolean(
        !isRadioActive &&
        currentSong?.albumId &&
        !currentSong.albumId.startsWith('album_') &&
        currentSong.album,
    );

    const handleOpenAlbum = useCallback(() => {
        if (!currentSong?.albumId || !hasNavigableAlbum) return;
        navigate(
            generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                albumId: currentSong.albumId,
            }),
        );
    }, [currentSong, hasNavigableAlbum, navigate]);

    const handleSongContextMenu = useCallback(
        (event: MouseEvent<HTMLElement>) => {
            if (!currentSong || isRadioActive) return;
            event.preventDefault();
            ContextMenuController.call({
                cmd: { items: [currentSong], type: LibraryItem.SONG },
                event,
            });
        },
        [currentSong, isRadioActive],
    );

    const handleToggleFavorite = useCallback(() => {
        if (!currentSong?.id || isRadioActive || !showFavorites) return;
        const nextFavorite = !currentSong.userFavorite;
        setFavorite(currentSong._serverId, [currentSong.id], LibraryItem.SONG, nextFavorite);
        setBurst({ id: Date.now(), kind: nextFavorite ? 'like' : 'unlike' });
        if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
        burstTimerRef.current = setTimeout(() => setBurst(null), 900);
    }, [currentSong, isRadioActive, setFavorite, showFavorites]);

    const handleDoubleClickHero = useCallback(
        (event: MouseEvent<HTMLDivElement>) => {
            if ((event.target as HTMLElement).closest('button, a')) return;
            handleToggleFavorite();
        },
        [handleToggleFavorite],
    );

    const displayTitle = isRadioActive
        ? radioMetadata?.title || stationName || 'Radio'
        : currentSong?.name
          ? currentSong.trackSubtitle
              ? `${currentSong.name} (${currentSong.trackSubtitle})`
              : currentSong.name
          : t('player.noTrackPlaying', 'Nothing playing');

    const genresLabel = currentSong?.genres
        ?.map((g) => g.name)
        .filter((name) => Boolean(name) && name.trim().toLowerCase() !== 'music')
        .join(', ');

    const trackNumberLabel =
        currentSong && currentSong.trackNumber > 0
            ? currentSong.discNumber > 1
                ? `${t('common.disc', 'Disc')} ${currentSong.discNumber} - ${currentSong.trackNumber}`
                : String(currentSong.trackNumber)
            : null;

    const qualityLabel = currentSong ? formatStreamQuality(currentSong) : null;
    const durationLabel = formatDuration(currentSong?.duration);
    const yearValue = currentSong?.releaseYear || currentSong?.year || null;
    const canShowFavorite = !isRadioActive && showFavorites && Boolean(currentSong?.id);
    const TitleTag = hasNavigableAlbum ? 'button' : 'h2';
    const motionTrackKey =
        !isRadioActive && currentSong?.name && currentSong?.artistName
            ? `${currentSong.name}|${currentSong.artistName}|${currentSong.album || ''}`
            : '';
    const hasAnimatedCover = Boolean(motionTrackKey && availableMotionKey === motionTrackKey);
    const handleMotionAvailableChange = useCallback(
        (available: boolean) => {
            setAvailableMotionKey(available && motionTrackKey ? motionTrackKey : '');
        },
        [motionTrackKey],
    );

    return (
        <div className={styles.detailsPane}>
            <ArtworkBackdrop
                imageUrl={coverUrl}
                seam={coverUrl ? heroHeight : 0}
                seed={currentSong?.id || coverUrl || ''}
            />

            <div className={styles.detailsScroll}>
                <div
                    className={styles.detailsHero}
                    onContextMenu={handleSongContextMenu}
                    onDoubleClick={handleDoubleClickHero}
                    ref={heroRef}
                    title={
                        canShowFavorite
                            ? t('player.doubleClickFavorite', 'Double-click to favorite')
                            : undefined
                    }
                >
                    {coverUrl ? (
                        <>
                            <SidebarStillArtwork alt={displayTitle} coverUrl={coverUrl} />
                            {!isRadioActive && currentSong && (
                                <MotionCover
                                    album={currentSong.album}
                                    artist={currentSong.artistName}
                                    enabled={isActive && motionCoversEnabled}
                                    onAvailableChange={handleMotionAvailableChange}
                                    title={currentSong.name}
                                />
                            )}
                        </>
                    ) : (
                        <div className={styles.detailsHeroFallback}>
                            <Icon icon={isRadioActive ? 'radio' : 'emptySongImage'} size={52} />
                        </div>
                    )}

                    <AnimatePresence>
                        {burst && (
                            <motion.div
                                animate={{ opacity: 0, scale: 1.35 }}
                                className={clsx(styles.detailsHeartBurst, {
                                    [styles.detailsHeartBurstUnlike]: burst.kind === 'unlike',
                                })}
                                exit={{ opacity: 0 }}
                                initial={{ opacity: 0.95, scale: 0.7 }}
                                key={burst.id}
                                transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
                            >
                                <Icon icon="favorite" size={44} />
                            </motion.div>
                        )}
                    </AnimatePresence>
                </div>

                <div className={styles.detailsContent}>
                    <div
                        className={styles.detailsHeadingBlock}
                        onContextMenu={handleSongContextMenu}
                    >
                        <div className={styles.detailsTitleRow}>
                            <TitleTag
                                className={clsx(
                                    styles.detailsTitle,
                                    hasNavigableAlbum
                                        ? styles.detailsTitleBtn
                                        : styles.detailsTitleText,
                                )}
                                onClick={hasNavigableAlbum ? handleOpenAlbum : undefined}
                                title={displayTitle}
                                type={hasNavigableAlbum ? 'button' : undefined}
                            >
                                <ScrollableText text={displayTitle} />
                            </TitleTag>
                            {!isRadioActive &&
                                currentSong?.explicitStatus === ExplicitStatus.EXPLICIT && (
                                    <ExplicitIndicator
                                        className={styles.detailsExplicitBadge}
                                        explicitStatus={ExplicitStatus.EXPLICIT}
                                        size="sm"
                                        withSpace={false}
                                    />
                                )}
                        </div>

                        {currentSong && (
                            <div className={styles.detailsMetaRow}>
                                <div className={styles.detailsArtists}>
                                    {isRadioActive ? (
                                        <span>
                                            {radioMetadata?.artist || stationName || 'Radio'}
                                        </span>
                                    ) : (
                                        <JoinedArtists
                                            artistName={currentSong.artistName || ''}
                                            artists={currentSong.artists || []}
                                            linkProps={{
                                                fw: 500,
                                                isMuted: false,
                                                size: 'md',
                                            }}
                                            rootTextProps={{
                                                fw: 500,
                                                isMuted: true,
                                                size: 'md',
                                            }}
                                        />
                                    )}
                                </div>
                                {hasAnimatedCover && isElectron() && (
                                    <button
                                        aria-checked={motionCoversEnabled}
                                        aria-label={t('player.animatedCovers', 'Animated covers')}
                                        className={clsx(styles.motionToggle, {
                                            [styles.motionToggleActive]: motionCoversEnabled,
                                        })}
                                        onClick={toggleMotionCovers}
                                        role="switch"
                                        title={
                                            motionCoversEnabled
                                                ? t(
                                                      'player.animatedCoversOn',
                                                      'Animated covers: On',
                                                  )
                                                : t(
                                                      'player.animatedCoversOff',
                                                      'Animated covers: Off',
                                                  )
                                        }
                                        type="button"
                                    >
                                        <Icon
                                            className={styles.motionToggleIcon}
                                            icon="related"
                                            size={11}
                                        />
                                        <span className={styles.motionToggleTrack}>
                                            <span className={styles.motionToggleThumb} />
                                        </span>
                                    </button>
                                )}
                            </div>
                        )}
                    </div>

                    {currentSong && (
                        <>
                            <div className={styles.detailsLyricsCard}>
                                {isActive && (
                                    <Lyrics
                                        compact
                                        fadeOutNoLyricsMessage={false}
                                        settingsKey="sidebar"
                                    />
                                )}
                            </div>

                            <div className={styles.detailsInfoCard}>
                                <InfoRow
                                    label={t('entity.album_one', 'Album')}
                                    onClick={hasNavigableAlbum ? handleOpenAlbum : undefined}
                                    title={
                                        hasNavigableAlbum && currentSong.album
                                            ? currentSong.album
                                            : undefined
                                    }
                                    value={currentSong.album}
                                />
                                {currentSong.albumArtistName &&
                                    currentSong.albumArtistName !== currentSong.artistName && (
                                        <InfoRow
                                            label={t('entity.albumArtist_one', 'Alb. Artist')}
                                            value={currentSong.albumArtistName}
                                        />
                                    )}
                                <InfoRow label={t('common.year', 'Year')} value={yearValue} />
                                <InfoRow
                                    label={t('entity.genre_one', 'Genre')}
                                    value={genresLabel}
                                />
                                <InfoRow
                                    label={t('common.trackNumber', 'Track #')}
                                    value={trackNumberLabel}
                                />
                                <InfoRow
                                    label={t('common.duration', 'Duration')}
                                    value={durationLabel}
                                />
                                <InfoRow
                                    label={t('common.bitrate', 'Bitrate')}
                                    value={
                                        currentSong.bitRate > 0
                                            ? `${currentSong.bitRate} kbps`
                                            : null
                                    }
                                />
                                {!currentSong.bitRate && (
                                    <InfoRow
                                        label={t('common.quality', 'Quality')}
                                        value={qualityLabel}
                                    />
                                )}
                                {currentSong.bitRate > 0 && qualityLabel && (
                                    <InfoRow
                                        label={t('common.format', 'Format')}
                                        value={qualityLabel}
                                    />
                                )}
                                <InfoRow
                                    label={t('common.playCount', 'Plays')}
                                    value={
                                        currentSong.playCount > 0
                                            ? currentSong.playCount.toLocaleString()
                                            : null
                                    }
                                />
                            </div>
                        </>
                    )}
                </div>
            </div>
        </div>
    );
});

RightSidebarDetails.displayName = 'RightSidebarDetails';
