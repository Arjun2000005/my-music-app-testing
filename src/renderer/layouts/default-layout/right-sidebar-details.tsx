import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import isElectron from 'is-electron';
import { AnimatePresence, motion } from 'motion/react';
import {
    memo,
    MouseEvent,
    ReactNode,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate } from 'react-router';

import styles from './right-sidebar.module.css';

import { prefetchEchoArtistPage, useEchoArtistCover } from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import {
    MotionCover,
    MotionCoverToggle,
    useMotionCoverEnabled,
} from '/@/renderer/components/motion-cover/motion-cover';
import { JoinedArtists } from '/@/renderer/features/albums/components/joined-artists';
import { artistsQueries } from '/@/renderer/features/artists/api/artists-api';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { Lyrics, type LyricsAvailabilityStatus } from '/@/renderer/features/lyrics/lyrics';
import { ScrollableText } from '/@/renderer/features/player/components/full-screen-player-image';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import {
    ArtworkBackdrop,
    artworkCandidates,
} from '/@/renderer/layouts/default-layout/artwork-backdrop';
import { AppRoute } from '/@/renderer/router/routes';
import {
    useCurrentServer,
    useCurrentServerId,
    usePlayerSong,
    useShowFavorites,
    useVisualEffects,
} from '/@/renderer/store';
import { sanitize } from '/@/renderer/utils/sanitize';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { ExplicitIndicator } from '/@/shared/components/explicit-indicator/explicit-indicator';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import {
    ExplicitStatus,
    LibraryItem,
    QueueSong,
    RelatedArtist,
} from '/@/shared/types/domain-types';
import { resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

interface InfoRowProps {
    label: string;
    onClick?: () => void;
    title?: string;
    value?: null | number | string;
}

interface RightSidebarDetailsProps {
    isActive: boolean;
    onExpandLyrics?: () => void;
    renderLyrics?: boolean;
}

const CREDIT_LINK_PROPS = {
    linkProps: { fw: 600, isMuted: false, size: 'sm' as const },
    rootTextProps: { fw: 600, isMuted: false, size: 'sm' as const },
} as const;

const CREDIT_ROLE_PRIORITY: Record<string, number> = {
    arranger: 10,
    'co-producer': 7,
    composer: 2,
    'composer & lyricist': 1,
    'executive producer': 8,
    lyricist: 4,
    'mastering engineer': 13,
    'mixing engineer': 12,
    'music director': 5,
    'music publisher': 15,
    performer: 9,
    producer: 6,
    programmer: 11,
    'recording engineer': 14,
    songwriter: 3,
    vocals: 16,
    writer: 2,
};

function formatCreditRole(rawRole: string): string {
    const cleaned = rawRole
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .trim();
    if (!cleaned) return '';
    if (cleaned.toLowerCase() === 'djmixer') return 'DJ Mixer';
    return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function getCreditRoleSortWeight(roleLabel: string): number {
    return CREDIT_ROLE_PRIORITY[roleLabel.toLowerCase()] ?? 20;
}

const CreditsCard = memo(
    ({
        enabled,
        isRadioActive,
        radioArtist,
        song,
        stationName,
    }: {
        enabled: boolean;
        isRadioActive: boolean;
        radioArtist?: null | string;
        song: QueueSong;
        stationName?: null | string;
    }) => {
        const { t } = useTranslation();
        const [expandedSongId, setExpandedSongId] = useState<null | string>(null);

        const hasServerParticipants = Boolean(
            song.participants &&
            Object.values(song.participants).some((people) => Boolean(people?.length)),
        );
        const youtubeVideoId =
            song._serverId === SERVER_ID_ECHO ? resolveSongVideoId(song) : undefined;
        const primaryArtistLabel = song.artistName || song.artists?.[0]?.name || '';

        const creditsQuery = useQuery(
            songsQueries.credits({
                artist: primaryArtistLabel,
                enabled: Boolean(enabled && !isRadioActive && !hasServerParticipants && song.name),
                id: youtubeVideoId,
                serverId: song._serverId || SERVER_ID_ECHO,
                title: song.name || '',
            }),
        );

        const remoteCredits = !isRadioActive ? creditsQuery.data : null;

        const creditRows = useMemo(() => {
            const rows: Array<{ key: string; name: ReactNode; role: string }> = [];

            if (isRadioActive) {
                if (stationName) {
                    rows.push({
                        key: 'station',
                        name: stationName,
                        role: t('entity.station', 'Station'),
                    });
                }
                if (radioArtist) {
                    rows.push({
                        key: 'radio-artist',
                        name: radioArtist,
                        role: t('page.fullscreenPlayer.performedBy', 'Performed by'),
                    });
                }
                return rows;
            }

            if (song.artists?.length || song.artistName) {
                rows.push({
                    key: 'performed-by',
                    name: (
                        <JoinedArtists
                            artistName={song.artistName || ''}
                            artists={song.artists || []}
                            {...CREDIT_LINK_PROPS}
                        />
                    ),
                    role: t('page.fullscreenPlayer.performedBy', 'Performed by'),
                });
            }

            const knownByName = new Map<string, RelatedArtist>();
            for (const artist of [...(song.artists || []), ...(song.albumArtists || [])]) {
                if (artist.name && artist.id && !knownByName.has(artist.name.toLowerCase())) {
                    knownByName.set(artist.name.toLowerCase(), artist);
                }
            }

            const mergedParticipants = new Map<
                string,
                { people: RelatedArtist[]; roleLabel: string }
            >();

            const addRolePeople = (rawRole: string, people: RelatedArtist[]) => {
                const roleLabel =
                    formatCreditRole(rawRole) ||
                    t('page.fullscreenPlayer.contributor', 'Contributor');
                const key = roleLabel.toLowerCase();
                if (!mergedParticipants.has(key)) {
                    mergedParticipants.set(key, { people: [], roleLabel });
                }
                const entry = mergedParticipants.get(key)!;
                for (const person of people) {
                    if (!person.name) continue;
                    const exists = entry.people.some(
                        (p) => p.name.toLowerCase() === person.name.toLowerCase(),
                    );
                    if (!exists) {
                        entry.people.push(person);
                    }
                }
            };

            if (song.participants) {
                for (const [rawRole, people] of Object.entries(song.participants)) {
                    if (people?.length) {
                        addRolePeople(rawRole, people);
                    }
                }
            }

            if (remoteCredits?.participants) {
                const primaryArtistsLower = new Set(
                    [song.artistName, ...(song.artists || []).map((a) => a.name)]
                        .filter(Boolean)
                        .map((n) => n.toLowerCase()),
                );

                for (const [rawRole, names] of Object.entries(remoteCredits.participants)) {
                    if (!names?.length) continue;
                    const lowerRole = rawRole.toLowerCase();
                    if (
                        (lowerRole === 'vocals' || lowerRole === 'performer') &&
                        names.every((n) => primaryArtistsLower.has(n.toLowerCase()))
                    ) {
                        continue;
                    }

                    const mappedPeople: RelatedArtist[] = names.map((personName) => {
                        const known = knownByName.get(personName.toLowerCase());
                        return (
                            known || {
                                id: '',
                                imageId: null,
                                imageUrl: null,
                                name: personName,
                                userFavorite: false,
                                userRating: null,
                            }
                        );
                    });
                    addRolePeople(rawRole, mappedPeople);
                }
            }

            let hasAlbumArtistParticipant = false;
            const sortedRoles = [...mergedParticipants.entries()].sort(
                ([, a], [, b]) =>
                    getCreditRoleSortWeight(a.roleLabel) - getCreditRoleSortWeight(b.roleLabel),
            );

            for (const [roleKey, entry] of sortedRoles) {
                if (!entry.people.length) continue;
                if (roleKey === 'album artist') {
                    hasAlbumArtistParticipant = true;
                }
                const clickableArtists = entry.people.filter((p) => Boolean(p.id));
                rows.push({
                    key: `participant-${roleKey}`,
                    name: (
                        <JoinedArtists
                            artistName={entry.people.map((p) => p.name).join(', ')}
                            artists={clickableArtists}
                            {...CREDIT_LINK_PROPS}
                        />
                    ),
                    role: entry.roleLabel,
                });
            }

            const albumArtistDisplay =
                song.albumArtistName || song.albumArtists?.map((a) => a.name).join(', ') || '';
            if (
                !hasAlbumArtistParticipant &&
                albumArtistDisplay &&
                albumArtistDisplay !== song.artistName
            ) {
                rows.push({
                    key: 'album-artist',
                    name: (
                        <JoinedArtists
                            artistName={albumArtistDisplay}
                            artists={song.albumArtists || []}
                            {...CREDIT_LINK_PROPS}
                        />
                    ),
                    role: t('entity.albumArtist_one', 'Album Artist'),
                });
            }

            if (song.bpm && song.bpm > 0) {
                rows.push({
                    key: 'bpm',
                    name: `${Math.round(song.bpm)} BPM`,
                    role: t('common.tempo', 'Tempo'),
                });
            }

            if (remoteCredits?.label) {
                rows.push({
                    key: 'source-label',
                    name: remoteCredits.label,
                    role: t('common.source', 'Source'),
                });
            }

            return rows;
        }, [isRadioActive, radioArtist, remoteCredits, song, stationName, t]);

        if (creditRows.length === 0 && !remoteCredits?.copyright) {
            return null;
        }

        const isExpanded = expandedSongId === song.id;
        const canCollapse = creditRows.length > 4;
        const visibleRows = canCollapse && !isExpanded ? creditRows.slice(0, 4) : creditRows;

        return (
            <div className={styles.detailsCreditsCard}>
                <div className={styles.detailsCardHeader}>
                    <h3 className={styles.detailsCardTitle}>
                        {t('page.fullscreenPlayer.credits', 'Credits')}
                    </h3>
                    {canCollapse && (
                        <button
                            className={styles.detailsCardAction}
                            onClick={() => setExpandedSongId(isExpanded ? null : song.id)}
                            type="button"
                        >
                            {isExpanded
                                ? t('common.showLess', 'Show less')
                                : t('common.showAll', 'Show all')}
                        </button>
                    )}
                </div>

                <div className={styles.detailsCreditList}>
                    {visibleRows.map((row) => (
                        <div className={styles.detailsCreditRow} key={row.key}>
                            <div className={styles.detailsCreditName}>{row.name}</div>
                            <div className={styles.detailsCreditRole}>{row.role}</div>
                        </div>
                    ))}
                    {creditsQuery.isLoading && !remoteCredits && (
                        <div className={styles.detailsCreditRow}>
                            <Spinner size={16} />
                        </div>
                    )}
                </div>

                {remoteCredits?.copyright && (isExpanded || !canCollapse) && (
                    <div className={styles.detailsCreditFooter}>{remoteCredits.copyright}</div>
                )}
            </div>
        );
    },
);

CreditsCard.displayName = 'CreditsCard';

const AboutArtistCard = memo(
    ({
        enabled,
        isRadioActive,
        song,
    }: {
        enabled: boolean;
        isRadioActive: boolean;
        song: QueueSong;
    }) => {
        const { t } = useTranslation();
        const navigate = useNavigate();
        const server = useCurrentServer();
        const isEchoServer = !server || server.id === SERVER_ID_ECHO;

        const primaryArtist = !isRadioActive
            ? song.artists?.[0] || song.albumArtists?.[0] || null
            : null;
        const primaryArtistId = primaryArtist?.id || '';
        const fallbackArtistName = primaryArtist?.name || song.artistName || '';
        const canFetch = Boolean(enabled && !isRadioActive && song._serverId && primaryArtistId);

        const detailQuery = useQuery({
            ...artistsQueries.albumArtistDetail({
                query: { id: primaryArtistId },
                serverId: song._serverId,
            }),
            enabled: canFetch,
            staleTime: 1000 * 60 * 10,
        });

        const infoQuery = useQuery({
            ...artistsQueries.albumArtistInfo({
                query: { id: primaryArtistId, limit: 5 },
                serverId: song._serverId,
            }),
            enabled: canFetch && !detailQuery.isLoading && !detailQuery.data?.biography,
            staleTime: 1000 * 60 * 10,
        });

        const echoBanner = useEchoArtistCover(
            isEchoServer ? detailQuery.data || primaryArtist : null,
        );
        const serverBanner = useItemImageUrl({
            id: isEchoServer
                ? undefined
                : detailQuery.data?.imageId || primaryArtist?.imageId || primaryArtistId,
            imageUrl: detailQuery.data?.imageUrl || primaryArtist?.imageUrl || undefined,
            itemType: LibraryItem.ALBUM_ARTIST,
            serverId: song._serverId,
            type: 'fullScreenPlayer',
        });

        const bannerUrl = echoBanner || serverBanner || undefined;
        const [failedBannerUrl, setFailedBannerUrl] = useState('');
        const [expandedBioKey, setExpandedBioKey] = useState('');

        const artistDetail = detailQuery.data;
        const displayName =
            (artistDetail?.name && artistDetail.name !== 'Artist' ? artistDetail.name : '') ||
            fallbackArtistName;
        const rawBio = infoQuery.data?.biography || artistDetail?.biography || '';
        const cleanBio = useMemo(() => (rawBio ? sanitize(rawBio) : ''), [rawBio]);
        const plainBioLength = useMemo(
            () => rawBio.replace(/<[^>]+>/g, '').trim().length,
            [rawBio],
        );

        if (isRadioActive || !fallbackArtistName) {
            return null;
        }

        const statsParts: string[] = [];
        if (artistDetail?.albumCount && artistDetail.albumCount > 0) {
            statsParts.push(t('entity.albumWithCount', { count: artistDetail.albumCount }));
        }
        const genreSummary = artistDetail?.genres
            ?.map((g) => g.name)
            .filter((name) => Boolean(name) && name.trim().toLowerCase() !== 'music')
            .slice(0, 2)
            .join(', ');
        if (genreSummary) {
            statsParts.push(genreSummary);
        }

        const hasBanner = Boolean(bannerUrl && failedBannerUrl !== bannerUrl);
        const canNavigate = Boolean(primaryArtistId);
        const artistKey = primaryArtistId || fallbackArtistName;
        const isBioExpanded = expandedBioKey === artistKey;

        const handleOpenArtist = () => {
            if (!canNavigate) return;
            navigate(
                generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                    albumArtistId: primaryArtistId,
                }),
            );
        };

        const handlePrefetchArtist = () => {
            if (isEchoServer && primaryArtistId) {
                prefetchEchoArtistPage(primaryArtistId, displayName);
            }
        };

        return (
            <div className={styles.aboutArtistCard}>
                {hasBanner && (
                    <div
                        className={clsx(styles.aboutArtistHero, {
                            [styles.aboutArtistHeroClickable]: canNavigate,
                        })}
                        onClick={canNavigate ? handleOpenArtist : undefined}
                        onMouseEnter={handlePrefetchArtist}
                    >
                        <img
                            alt={displayName}
                            className={styles.aboutArtistImg}
                            decoding="async"
                            loading="lazy"
                            onError={() => setFailedBannerUrl(bannerUrl!)}
                            src={bannerUrl}
                        />
                        <div className={styles.aboutArtistHeroScrim} />
                        <span className={styles.aboutArtistHeroBadge}>
                            {t('page.fullscreenPlayer.aboutTheArtist', 'About the artist')}
                        </span>
                    </div>
                )}

                <div className={styles.aboutArtistBody}>
                    {!hasBanner && (
                        <div className={styles.aboutArtistHeaderPlain}>
                            <span className={styles.aboutArtistBadgePlain}>
                                {t('page.fullscreenPlayer.aboutTheArtist', 'About the artist')}
                            </span>
                        </div>
                    )}

                    {canNavigate ? (
                        <button
                            className={styles.aboutArtistNameBtn}
                            onClick={handleOpenArtist}
                            onMouseEnter={handlePrefetchArtist}
                            type="button"
                        >
                            <span className={styles.aboutArtistNameText}>{displayName}</span>
                            <Icon
                                className={styles.aboutArtistChevron}
                                icon="arrowRightS"
                                size={16}
                            />
                        </button>
                    ) : (
                        <h4 className={styles.aboutArtistNameHeading}>{displayName}</h4>
                    )}

                    {statsParts.length > 0 ? (
                        <div className={styles.aboutArtistStats}>{statsParts.join(' · ')}</div>
                    ) : (
                        detailQuery.isLoading && <Spinner size={14} />
                    )}

                    {cleanBio ? (
                        <>
                            <div
                                className={clsx(styles.aboutArtistBio, {
                                    [styles.aboutArtistBioClamped]: !isBioExpanded,
                                })}
                                dangerouslySetInnerHTML={{ __html: cleanBio }}
                            />
                            {plainBioLength > 150 && (
                                <button
                                    className={styles.aboutArtistBioToggle}
                                    onClick={() =>
                                        setExpandedBioKey(isBioExpanded ? '' : artistKey)
                                    }
                                    type="button"
                                >
                                    {isBioExpanded
                                        ? t('common.showLess', 'Show less')
                                        : t('common.showMore', 'Show more')}
                                </button>
                            )}
                        </>
                    ) : (
                        (detailQuery.isLoading || infoQuery.isLoading) && (
                            <Spinner container size={18} />
                        )
                    )}
                </div>
            </div>
        );
    },
);

AboutArtistCard.displayName = 'AboutArtistCard';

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
    const [loadedUrl, setLoadedUrl] = useState<null | string>(null);
    const imgRef = useRef<HTMLImageElement | null>(null);

    useLayoutEffect(() => {
        const el = imgRef.current;
        if (el?.complete && el.naturalWidth > 0) {
            setLoadedUrl(coverUrl);
        } else {
            setLoadedUrl(null);
        }
    }, [coverUrl]);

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
    const isCoverReady = loadedUrl === coverUrl;

    return (
        <>
            <div
                className={clsx(styles.detailsHeroSkeleton, {
                    [styles.detailsHeroSkeletonHidden]: isCoverReady,
                })}
            >
                <Spinner size={28} />
            </div>
            <img
                alt={alt}
                className={clsx(
                    styles.detailsHeroImg,
                    isCoverReady ? styles.detailsHeroImgVisible : styles.detailsHeroImgPending,
                )}
                decoding="async"
                key={coverUrl}
                onLoad={() => setLoadedUrl(coverUrl)}
                ref={imgRef}
                src={coverUrl}
            />
            {upgraded && upgraded !== coverUrl && (
                <img
                    alt=""
                    className={clsx(styles.detailsHeroImg, styles.detailsHeroImgVisible)}
                    decoding="async"
                    key={upgraded}
                    src={upgraded}
                />
            )}
        </>
    );
});

SidebarStillArtwork.displayName = 'SidebarStillArtwork';

export const RightSidebarDetails = memo(
    ({ isActive, onExpandLyrics, renderLyrics = true }: RightSidebarDetailsProps) => {
        const { t } = useTranslation();
        const navigate = useNavigate();
        const currentSong = usePlayerSong();
        const currentServerId = useCurrentServerId();
        const isRadioActive = useIsRadioActive();
        const { metadata: radioMetadata, stationName } = useRadioPlayer();
        const showFavorites = useShowFavorites();
        const visualEffects = useVisualEffects();
        const setFavorite = useSetFavorite();
        const [motionCoversEnabled] = useMotionCoverEnabled();

        const [burst, setBurst] = useState<null | { id: number; kind: 'like' | 'unlike' }>(null);
        const [heroHeight, setHeroHeight] = useState(420);
        const [availableMotionKey, setAvailableMotionKey] = useState('');
        const [hasLyrics, setHasLyrics] = useState(false);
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
            let rafId = 0;
            let lastHeight = 0;
            const measure = () => {
                rafId = 0;
                const h = Math.round(el.clientHeight);
                if (h > 0 && h !== lastHeight) {
                    lastHeight = h;
                    setHeroHeight(h);
                }
            };
            const scheduleMeasure = () => {
                if (!rafId) {
                    rafId = requestAnimationFrame(measure);
                }
            };
            measure();
            const observer = new ResizeObserver(scheduleMeasure);
            observer.observe(el);
            return () => {
                if (rafId) cancelAnimationFrame(rafId);
                observer.disconnect();
            };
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

        const handleLyricsAvailabilityChange = useCallback((status: LyricsAvailabilityStatus) => {
            setHasLyrics(status === 'available');
        }, []);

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
            setFavorite(
                currentSong._serverId || currentServerId || '',
                [currentSong.id],
                LibraryItem.SONG,
                nextFavorite,
            );
            setBurst({ id: Date.now(), kind: nextFavorite ? 'like' : 'unlike' });
            if (burstTimerRef.current) clearTimeout(burstTimerRef.current);
            burstTimerRef.current = setTimeout(() => setBurst(null), 900);
        }, [currentServerId, currentSong, isRadioActive, setFavorite, showFavorites]);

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
                                {!isRadioActive && visualEffects && currentSong && (
                                    <MotionCover
                                        album={currentSong.album}
                                        albumId={currentSong.albumId}
                                        artist={currentSong.artistName}
                                        enabled={motionCoversEnabled}
                                        onAvailableChange={handleMotionAvailableChange}
                                        paused={!isActive}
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
                                    {visualEffects && hasAnimatedCover && isElectron() && (
                                        <MotionCoverToggle />
                                    )}
                                </div>
                            )}
                        </div>

                        {currentSong && (
                            <>
                                <div className={styles.detailsLyricsCard}>
                                    {renderLyrics && !isRadioActive && (
                                        <>
                                            {onExpandLyrics && hasLyrics && (
                                                <ActionIcon
                                                    aria-label={t('common.expand', 'Expand')}
                                                    className={styles.detailsLyricsExpandBtn}
                                                    icon="expand"
                                                    iconProps={{ size: 15 }}
                                                    onClick={onExpandLyrics}
                                                    size="sm"
                                                    stopsPropagation
                                                    tooltip={{
                                                        label: t('common.expand', 'Expand'),
                                                    }}
                                                    variant="transparent"
                                                />
                                            )}
                                            <Lyrics
                                                compact
                                                fadeOutNoLyricsMessage={false}
                                                onAvailabilityChange={
                                                    handleLyricsAvailabilityChange
                                                }
                                                paused={!isActive}
                                                settingsKey="compact"
                                                suspended={!isActive}
                                            />
                                        </>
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

                                <CreditsCard
                                    enabled={renderLyrics}
                                    isRadioActive={isRadioActive}
                                    radioArtist={radioMetadata?.artist}
                                    song={currentSong}
                                    stationName={stationName}
                                />

                                <AboutArtistCard
                                    enabled={renderLyrics}
                                    isRadioActive={isRadioActive}
                                    song={currentSong}
                                />
                            </>
                        )}
                    </div>
                </div>
            </div>
        );
    },
);

RightSidebarDetails.displayName = 'RightSidebarDetails';
