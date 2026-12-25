import type { CSSProperties, KeyboardEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';

import clsx from 'clsx';
import { Fragment, memo, useEffect, useId, useState } from 'react';

import styles from './echo-library-items.module.css';

import {
    getEchoFavoriteSongIds,
    prefetchEchoAlbumPage,
    prefetchEchoArtistPage,
    useEchoArtistCover,
} from '/@/renderer/api/echo/echo-controller';
import { KawarpBackground } from '/@/renderer/features/player/components/apple-music-background';
import {
    useAccent,
    useFullScreenPlayerStore,
    useThemeSettings,
    useVisualEffects,
} from '/@/renderer/store';
import { isLocalSongId, useIsOnline } from '/@/renderer/store/network.store';
import { ExplicitIndicator } from '/@/shared/components/explicit-indicator/explicit-indicator';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { AlbumArtist, ExplicitStatus, Song } from '/@/shared/types/domain-types';

export function formatEchoDuration(durationMs?: null | number): string {
    if (!durationMs || durationMs <= 0) return '';
    const totalSec = Math.floor(durationMs / 1000);
    const min = Math.floor(totalSec / 60);
    const sec = totalSec % 60;
    return `${min}:${sec < 10 ? '0' : ''}${sec}`;
}

export function formatEchoTotalDuration(durationMs?: null | number): string {
    if (!durationMs || durationMs <= 0) return '';
    const totalMin = Math.max(1, Math.round(durationMs / 60000));
    const hours = Math.floor(totalMin / 60);
    const mins = totalMin % 60;
    if (hours > 0) {
        return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    }
    return `${totalMin} min`;
}

export function handleEchoCardKeyDown(e: KeyboardEvent, onActivate: () => void): void {
    if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onActivate();
    }
}

export function useEchoFavoriteSongIds(): Set<string> {
    const [ids, setIds] = useState<Set<string>>(() => getEchoFavoriteSongIds());

    useEffect(() => {
        const sync = () => setIds(getEchoFavoriteSongIds());
        window.addEventListener('echo:favorites-updated', sync);
        return () => window.removeEventListener('echo:favorites-updated', sync);
    }, []);

    return ids;
}

export const EchoCutoutPlayIcon = () => {
    const maskId = `echo-lib-cutout-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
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

interface EchoSongRowProps {
    isFavorite: boolean;
    isPaused: boolean;
    isPlaying: boolean;
    onContextMenu: (e: ReactMouseEvent<HTMLElement>) => void;
    onOpenAlbum?: (albumId: string, albumName?: string, imageUrl?: null | string) => void;
    onOpenArtist?: (artistId?: null | string, artistName?: string) => void;
    onPlay: () => void;
    onToggleFavorite: () => void;
    secondaryColumnText?: null | string;
    song: Song;
}

export const EchoSongRow = memo(
    ({
        isFavorite,
        isPaused,
        isPlaying,
        onContextMenu,
        onOpenAlbum,
        onOpenArtist,
        onPlay,
        onToggleFavorite,
        secondaryColumnText,
        song,
    }: EchoSongRowProps) => {
        const artists =
            song.artists && song.artists.length > 0
                ? song.artists
                : song.artistName
                  ? [{ id: null, imageId: null, imageUrl: null, name: song.artistName }]
                  : [];

        const albumName = song.album?.trim() || '';
        const albumId = song.albumId || '';
        const canOpenAlbum = Boolean(
            onOpenAlbum && albumName && albumId && !albumId.startsWith('local_'),
        );
        const isOnline = useIsOnline();
        const isOfflineUnavailable = !isOnline && !isLocalSongId(song.id);
        const durationText = formatEchoDuration(song.duration);

        return (
            <div
                className={`${styles.songRow} ${isPlaying ? styles.songRowActive : ''} ${
                    isOfflineUnavailable ? styles.songRowOffline : ''
                }`}
                onClick={onPlay}
                onContextMenu={onContextMenu}
                onKeyDown={(e) => handleEchoCardKeyDown(e, onPlay)}
                role="button"
                tabIndex={0}
            >
                <div className={styles.songThumbContainer}>
                    {song.imageUrl ? (
                        <img
                            alt={song.name}
                            className={styles.songThumb}
                            loading="lazy"
                            src={song.imageUrl}
                        />
                    ) : (
                        <div className={styles.songThumbFallback}>
                            <Icon icon="emptySongImage" size="sm" />
                        </div>
                    )}
                    {isPlaying && (
                        <span
                            aria-hidden="true"
                            className={`${styles.songPlayingOverlay} ${
                                isPaused ? styles.playingEqPaused : ''
                            }`}
                        >
                            <span className={styles.playingEq}>
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                                <span className={styles.playingEqBar} />
                            </span>
                        </span>
                    )}
                    <span aria-hidden="true" className={styles.songPlayOverlay}>
                        <Icon
                            icon={isPlaying && !isPaused ? 'mediaPause' : 'mediaPlay'}
                            size="sm"
                        />
                    </span>
                </div>

                <div className={styles.songMainCol}>
                    <div className={styles.songTitleRow}>
                        <span className={styles.songTitle} title={song.name}>
                            {song.name}
                        </span>
                        {song.explicitStatus === ExplicitStatus.EXPLICIT && (
                            <ExplicitIndicator
                                explicitStatus={ExplicitStatus.EXPLICIT}
                                size="sm"
                                withSpace={false}
                            />
                        )}
                    </div>
                    {artists.length > 0 && (
                        <div className={styles.songArtists}>
                            {artists.map((artist, idx) => {
                                const canOpen = Boolean(onOpenArtist && artist.name);
                                return (
                                    <Fragment key={`${artist.id || artist.name}_${idx}`}>
                                        {idx > 0 && <span>,&nbsp;</span>}
                                        {canOpen ? (
                                            <button
                                                className={styles.artistLinkBtn}
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    onOpenArtist?.(artist.id, artist.name);
                                                }}
                                                onMouseEnter={() => {
                                                    if (
                                                        artist.id &&
                                                        !artist.id.startsWith('local_')
                                                    ) {
                                                        prefetchEchoArtistPage(
                                                            artist.id,
                                                            artist.name,
                                                        );
                                                    }
                                                }}
                                                type="button"
                                            >
                                                {artist.name}
                                            </button>
                                        ) : (
                                            <span>{artist.name}</span>
                                        )}
                                    </Fragment>
                                );
                            })}
                        </div>
                    )}
                </div>

                <div className={styles.songAlbumCol}>
                    {canOpenAlbum ? (
                        <button
                            className={styles.songAlbumLink}
                            onClick={(e) => {
                                e.stopPropagation();
                                onOpenAlbum?.(albumId, albumName, song.imageUrl);
                            }}
                            onMouseEnter={() => prefetchEchoAlbumPage(albumId, song.imageUrl)}
                            title={albumName}
                            type="button"
                        >
                            {albumName}
                        </button>
                    ) : onOpenAlbum && albumName ? (
                        <button
                            className={styles.songAlbumLink}
                            onClick={(e) => {
                                e.stopPropagation();
                                onOpenAlbum(albumId || albumName, albumName, song.imageUrl);
                            }}
                            title={albumName}
                            type="button"
                        >
                            {albumName}
                        </button>
                    ) : (
                        <span
                            className={styles.songAlbumPlain}
                            title={secondaryColumnText || albumName || undefined}
                        >
                            {secondaryColumnText || albumName}
                        </span>
                    )}
                </div>

                <div className={styles.songRightCol}>
                    <button
                        aria-label={isFavorite ? 'Remove from favorites' : 'Add to favorites'}
                        className={`${styles.songRowBtn} ${styles.songRowFavBtn} ${
                            isFavorite ? styles.songRowFavActive : ''
                        }`}
                        onClick={(e) => {
                            e.stopPropagation();
                            onToggleFavorite();
                        }}
                        type="button"
                    >
                        <Icon fill={isFavorite ? 'primary' : undefined} icon="favorite" size="md" />
                    </button>
                    {isOfflineUnavailable && (
                        <Icon
                            aria-label="Needs internet"
                            className={styles.songOfflineIcon}
                            icon="wifiOff"
                            size={13}
                        />
                    )}
                    {durationText && <span className={styles.songDuration}>{durationText}</span>}
                    <button
                        aria-label="More options"
                        className={`${styles.songRowBtn} ${styles.songRowMoreBtn}`}
                        onClick={(e) => {
                            e.stopPropagation();
                            onContextMenu(e);
                        }}
                        type="button"
                    >
                        <Icon icon="ellipsisHorizontal" size="md" />
                    </button>
                </div>
            </div>
        );
    },
);

EchoSongRow.displayName = 'EchoSongRow';

interface EchoPlaylistCollageProps {
    alt?: string;
    className?: string;
    urls: string[];
}

export const EchoPlaylistCollage = memo(
    ({ alt = '', className, urls }: EchoPlaylistCollageProps) => {
        const tiles = urls.slice(0, 4);
        return (
            <div className={clsx(styles.playlistCollageGrid, className)}>
                {tiles.map((url, idx) => (
                    <img
                        alt={alt ? `${alt} ${idx + 1}` : ''}
                        className={styles.playlistCollageTile}
                        draggable={false}
                        key={`${idx}_${url}`}
                        loading="lazy"
                        src={url}
                    />
                ))}
            </div>
        );
    },
);

EchoPlaylistCollage.displayName = 'EchoPlaylistCollage';

interface EchoMediaCardProps {
    actionsOverlay?: ReactNode;
    collageUrls?: string[];
    fallbackIcon: keyof typeof AppIcon;
    imageUrl?: null | string;
    isExplicit?: boolean;
    onClick: () => void;
    onContextMenu?: (e: ReactMouseEvent<HTMLElement>) => void;
    onHover?: () => void;
    onPlay: (e: ReactMouseEvent<HTMLElement>) => void;
    subtitle?: ReactNode;
    title: string;
}

export const EchoMediaCard = memo(
    ({
        actionsOverlay,
        collageUrls,
        fallbackIcon,
        imageUrl,
        isExplicit,
        onClick,
        onContextMenu,
        onHover,
        onPlay,
        subtitle,
        title,
    }: EchoMediaCardProps) => {
        const showCollage = Boolean(collageUrls && collageUrls.length >= 4);

        return (
            <div
                className={styles.mediaCard}
                onClick={onClick}
                onContextMenu={onContextMenu}
                onKeyDown={(e) => handleEchoCardKeyDown(e, onClick)}
                onMouseEnter={onHover}
                role="button"
                tabIndex={0}
            >
                <div className={styles.mediaCardArtworkWrapper}>
                    {showCollage ? (
                        <EchoPlaylistCollage alt={title} urls={collageUrls!} />
                    ) : imageUrl ? (
                        <img
                            alt={title}
                            className={styles.mediaCardArtwork}
                            loading="lazy"
                            src={imageUrl}
                        />
                    ) : (
                        <div className={styles.artworkFallbackBox}>
                            <Icon icon={fallbackIcon} size="lg" />
                        </div>
                    )}
                    <span aria-hidden="true" className={styles.cardArtDim} />
                    {actionsOverlay && (
                        <div className={styles.cardTopActions}>{actionsOverlay}</div>
                    )}
                    <button
                        aria-label={`Play ${title}`}
                        className={styles.cardPlayOverlay}
                        onClick={(e) => {
                            e.stopPropagation();
                            onPlay(e);
                        }}
                        type="button"
                    >
                        <EchoCutoutPlayIcon />
                    </button>
                </div>

                <div className={styles.mediaCardTitleRow}>
                    <span className={styles.mediaCardTitle} title={title}>
                        {title}
                    </span>
                    {isExplicit && (
                        <ExplicitIndicator
                            explicitStatus={ExplicitStatus.EXPLICIT}
                            size="sm"
                            withSpace={false}
                        />
                    )}
                </div>

                {subtitle && <div className={styles.mediaCardSubtitle}>{subtitle}</div>}
            </div>
        );
    },
);

EchoMediaCard.displayName = 'EchoMediaCard';

interface EchoArtistCardProps {
    actionsOverlay?: ReactNode;
    artist: Pick<AlbumArtist, 'id' | 'imageUrl' | 'name'>;
    onClick: () => void;
    onContextMenu?: (e: ReactMouseEvent<HTMLElement>) => void;
    onHover?: () => void;
    subtitle?: string;
}

export const EchoArtistCard = memo(
    ({
        actionsOverlay,
        artist,
        onClick,
        onContextMenu,
        onHover,
        subtitle = 'Artist',
    }: EchoArtistCardProps) => {
        const isLocal = artist.id.startsWith('local_');
        const resolvedCover = useEchoArtistCover(isLocal ? null : artist);
        const imageUrl = artist.imageUrl || resolvedCover || null;

        return (
            <div
                className={`${styles.mediaCard} ${styles.mediaCardArtist}`}
                onClick={onClick}
                onContextMenu={onContextMenu}
                onKeyDown={(e) => handleEchoCardKeyDown(e, onClick)}
                onMouseEnter={onHover}
                role="button"
                tabIndex={0}
            >
                <div className={styles.mediaCardArtworkWrapper}>
                    {imageUrl ? (
                        <img
                            alt={artist.name}
                            className={styles.mediaCardArtwork}
                            loading="lazy"
                            src={imageUrl}
                        />
                    ) : (
                        <div className={styles.artworkFallbackBox}>
                            <Icon icon="emptyArtistImage" size="lg" />
                        </div>
                    )}
                    <span aria-hidden="true" className={styles.cardArtDim} />
                    {actionsOverlay && (
                        <div className={styles.cardTopActions}>{actionsOverlay}</div>
                    )}
                </div>

                <div className={styles.mediaCardTitleRow}>
                    <span className={styles.mediaCardTitle} title={artist.name}>
                        {artist.name}
                    </span>
                </div>
                <div className={styles.mediaCardSubtitle}>{subtitle}</div>
            </div>
        );
    },
);

EchoArtistCard.displayName = 'EchoArtistCard';

interface EchoEmptyStateProps {
    actions?: ReactNode;
    description: string;
    icon: keyof typeof AppIcon;
    title: string;
}

export const EchoEmptyState = ({ actions, description, icon, title }: EchoEmptyStateProps) => {
    return (
        <div className={styles.emptyState}>
            <div className={styles.emptyIconWrap}>
                <Icon icon={icon} size="lg" />
            </div>
            <h2 className={styles.emptyTitle}>{title}</h2>
            <p className={styles.emptyDescription}>{description}</p>
            {actions && <div className={styles.emptyActions}>{actions}</div>}
        </div>
    );
};

interface EchoCollectionHeroProps {
    actions: ReactNode;
    children: ReactNode;
    coverColor?: string;
    coverIcon: keyof typeof AppIcon;
    kicker: string;
    subtitle: string;
    title: string;
}

const MAX_BACKDROP_DATA_URL_CACHE = 32;
const primaryBackdropDataUrlCache = new Map<string, string>();

function createPrimaryBackdropDataUrl(primaryColor: string): string {
    if (typeof document === 'undefined') return '';
    const resolved = primaryColor.trim() || '#fa2d48';
    const cached = primaryBackdropDataUrlCache.get(resolved);
    if (cached) {
        return cached;
    }
    try {
        const canvas = document.createElement('canvas');
        canvas.width = 48;
        canvas.height = 48;
        const ctx = canvas.getContext('2d');
        if (!ctx) return '';

        ctx.fillStyle = resolved;
        ctx.fillRect(0, 0, 48, 48);

        const highlight = ctx.createRadialGradient(12, 10, 2, 12, 10, 34);
        highlight.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
        highlight.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = highlight;
        ctx.fillRect(0, 0, 48, 48);

        const shade = ctx.createLinearGradient(0, 0, 48, 48);
        shade.addColorStop(0, 'rgba(0, 0, 0, 0)');
        shade.addColorStop(1, 'rgba(0, 0, 0, 0.38)');
        ctx.fillStyle = shade;
        ctx.fillRect(0, 0, 48, 48);

        const dataUrl = canvas.toDataURL('image/png');
        if (primaryBackdropDataUrlCache.size >= MAX_BACKDROP_DATA_URL_CACHE) {
            const oldestKey = primaryBackdropDataUrlCache.keys().next().value;
            if (oldestKey !== undefined) {
                primaryBackdropDataUrlCache.delete(oldestKey);
            }
        }
        primaryBackdropDataUrlCache.set(resolved, dataUrl);
        return dataUrl;
    } catch {
        return '';
    }
}

export const EchoCollectionHero = ({
    actions,
    children,
    coverColor,
    coverIcon,
    kicker,
    subtitle,
    title,
}: EchoCollectionHeroProps) => {
    const isFullScreenActive = useFullScreenPlayerStore(
        (state) =>
            state.expanded ||
            state.fullScreenMounted ||
            state.visualizerExpanded ||
            state.videoExpanded,
    );
    const accent = useAccent();
    const theme = useThemeSettings();
    const visualEffects = useVisualEffects();
    const [backdropImageUrl, setBackdropImageUrl] = useState<string>(() =>
        coverColor ? createPrimaryBackdropDataUrl(coverColor) : '',
    );

    useEffect(() => {
        if (typeof window === 'undefined') return;
        if (coverColor) {
            setBackdropImageUrl(createPrimaryBackdropDataUrl(coverColor));
            return;
        }
        const readPrimary = () => {
            const computed = getComputedStyle(document.documentElement);
            const rawPrimary =
                computed.getPropertyValue('--theme-colors-primary').trim() ||
                computed.getPropertyValue('--theme-colors-primary-filled').trim() ||
                '#fa2d48';
            setBackdropImageUrl(createPrimaryBackdropDataUrl(rawPrimary));
        };
        const rafId = requestAnimationFrame(readPrimary);
        return () => cancelAnimationFrame(rafId);
    }, [accent, coverColor, theme]);

    const containerStyle = coverColor
        ? ({ '--collection-hero-accent': coverColor } as CSSProperties)
        : undefined;

    return (
        <div className={styles.collectionContainer} style={containerStyle}>
            <div aria-hidden="true" className={styles.collectionHeroBackdrop}>
                {backdropImageUrl && (
                    <KawarpBackground
                        animationSpeed={0.45}
                        bottomFade
                        className={styles.collectionHeroKawarp}
                        dynamicBackground={visualEffects}
                        imageUrl={backdropImageUrl}
                        maxDimension={360}
                        maxFps={16}
                        opacity={0.72}
                        paused={isFullScreenActive}
                        pauseWhenOffscreen
                        renderScale={0.35}
                        showFallback={false}
                    />
                )}
            </div>

            <section className={styles.collectionHero}>
                <div className={styles.collectionHeroForeground}>
                    <div aria-hidden="true" className={styles.collectionHeroCoverBox}>
                        <Icon
                            className={styles.collectionHeroCoverIcon}
                            icon={coverIcon}
                            size={88}
                        />
                    </div>

                    <div className={styles.collectionHeroInfo}>
                        <span className={styles.collectionHeroKicker}>{kicker}</span>
                        <h1 className={styles.collectionHeroTitle}>{title}</h1>
                        <div className={styles.collectionHeroSubmeta}>{subtitle}</div>
                        <div className={styles.collectionHeroActions}>{actions}</div>
                    </div>
                </div>
            </section>

            <section className={styles.collectionTracksSection}>{children}</section>
        </div>
    );
};
