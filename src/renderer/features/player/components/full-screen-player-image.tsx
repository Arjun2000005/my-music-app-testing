import clsx from 'clsx';
import formatDuration from 'format-duration';
import isElectron from 'is-electron';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
    type CSSProperties,
    memo,
    type MouseEvent,
    useCallback,
    useEffect,
    useLayoutEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import styles from './full-screen-player-image.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import {
    MotionCover,
    MotionCoverToggle,
    useMotionCoverEnabled,
} from '/@/renderer/components/motion-cover/motion-cover';
import { JoinedArtists } from '/@/renderer/features/albums/components/joined-artists';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { FullscreenVolumeControl } from '/@/renderer/features/player/components/fullscreen-volume-control';
import { PillSeekSlider } from '/@/renderer/features/player/components/pill-seek-slider';
import { PlayPauseMorphIcon } from '/@/renderer/features/player/components/play-pause-morph-icon';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    useIsPlayingRadio,
    useIsRadioActive,
    useRadioControls,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { useCreateFavorite } from '/@/renderer/features/shared/mutations/create-favorite-mutation';
import { useDeleteFavorite } from '/@/renderer/features/shared/mutations/delete-favorite-mutation';
import {
    useAppStore,
    useAppStoreActions,
    useCurrentServerId,
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
    useGeneralSettings,
    useNativeAspectRatio,
    usePlayerRepeat,
    usePlayerShuffle,
    usePlayerSong,
    usePlayerStatus,
    useShowFavorites,
    useVisualEffects,
} from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { ExplicitStatus, LibraryItem } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerShuffle, PlayerStatus } from '/@/shared/types/types';

export interface FullScreenPlayerImageProps {
    isActive?: boolean;
    isCoverFocused?: boolean;
    isSettled?: boolean;
    layout?: 'horizontal' | 'vertical';
    onToggleCoverFocus?: () => void;
}

const LAYOUT_TRANSITION = {
    duration: 0.34,
    ease: [0.22, 1, 0.36, 1],
} as const;

const COVER_PAUSE_TRANSITION = {
    damping: 30,
    mass: 0.9,
    stiffness: 240,
    type: 'spring',
} as const;

const COVER_PLAY_TRANSITION = {
    damping: 19,
    mass: 0.85,
    stiffness: 310,
    type: 'spring',
} as const;

const REDUCED_MOTION_TRANSITION = {
    duration: 0.01,
} as const;

const LIKE_SPRING = {
    damping: 28,
    stiffness: 420,
    type: 'spring',
} as const;

const SCROLL_EDGE_FADE_MASK =
    'linear-gradient(to right, black 0px, black calc(100% - 14px), transparent 100%)';
const SCROLL_HOVER_MASK =
    'linear-gradient(to right, transparent 0px, black 14px, black calc(100% - 14px), transparent 100%)';

const ExplicitBadge = () => (
    <span aria-label="Explicit" className={styles.explicitBadge}>
        <svg aria-hidden="true" height="10" viewBox="0 0 10 10" width="10">
            <path d="M2.2 1H7.8V2.4H3.8V4.3H7.2V5.7H3.8V7.6H7.8V9H2.2Z" fill="currentColor" />
        </svg>
    </span>
);

const LikeMorphIcon = ({ liked }: { liked: boolean }) => (
    <motion.svg
        aria-hidden="true"
        fill="none"
        height={20}
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={2.5}
        viewBox="0 0 24 24"
        width={20}
    >
        <motion.path
            animate={{ d: liked ? 'M 4.5 12.5 L 9.5 17.5' : 'M 5 12 L 19 12' }}
            initial={false}
            transition={LIKE_SPRING}
        />
        <motion.path
            animate={{ d: liked ? 'M 9.5 17.5 L 19.5 6.5' : 'M 12 5 L 12 19' }}
            initial={false}
            transition={LIKE_SPRING}
        />
    </motion.svg>
);

export const ScrollableText = memo(({ className, text }: { className?: string; text: string }) => {
    const outerRef = useRef<HTMLSpanElement | null>(null);
    const innerRef = useRef<HTMLSpanElement | null>(null);
    const [delta, setDelta] = useState(0);
    const [isHovered, setIsHovered] = useState(false);

    const measure = useCallback(() => {
        const outer = outerRef.current;
        const inner = innerRef.current;
        if (!outer || !inner) return;
        setDelta(Math.max(0, inner.scrollWidth - outer.clientWidth));
    }, []);

    useLayoutEffect(() => {
        measure();
    }, [measure, text]);

    useEffect(() => {
        const outer = outerRef.current;
        window.addEventListener('resize', measure, { passive: true });
        if (!outer || typeof ResizeObserver === 'undefined') {
            return () => window.removeEventListener('resize', measure);
        }
        const observer = new ResizeObserver(measure);
        observer.observe(outer);
        return () => {
            observer.disconnect();
            window.removeEventListener('resize', measure);
        };
    }, [measure]);

    const maskStyle = useMemo<CSSProperties>(() => {
        if (delta <= 0) return {};
        const maskImage = isHovered ? SCROLL_HOVER_MASK : SCROLL_EDGE_FADE_MASK;
        return {
            maskImage,
            transition: 'mask-image 200ms ease, -webkit-mask-image 200ms ease',
            WebkitMaskImage: maskImage,
        };
    }, [delta, isHovered]);

    return (
        <span
            className={clsx(styles.scrollableOuter, className)}
            onMouseEnter={() => {
                measure();
                setIsHovered(true);
            }}
            onMouseLeave={() => setIsHovered(false)}
            ref={outerRef}
            style={maskStyle}
        >
            <span
                className={styles.scrollableInner}
                ref={innerRef}
                style={{
                    transform:
                        isHovered && delta > 0 ? `translateX(-${delta + 4}px)` : 'translateX(0)',
                    transition: isHovered
                        ? `transform ${Math.max(1000, delta * 18)}ms linear`
                        : 'transform 300ms ease',
                }}
            >
                {text}
            </span>
        </span>
    );
});

ScrollableText.displayName = 'ScrollableText';

interface CoverImageLayerProps {
    alt: string;
    explicitBlurred: boolean;
    fallbackSrcs?: string[];
    imageClassName?: string;
    placeholderIcon: 'emptyArtistImage' | 'itemAlbum' | 'radio';
    src: string;
    useContainFit: boolean;
}

const CoverImageLayer = ({
    alt,
    explicitBlurred,
    fallbackSrcs,
    imageClassName,
    placeholderIcon,
    src,
    useContainFit,
}: CoverImageLayerProps) => {
    const [resolvedSrc, setResolvedSrc] = useState(src);
    const [fallbackIndex, setFallbackIndex] = useState(0);
    const [hasError, setHasError] = useState(!src);
    const [isLoaded, setIsLoaded] = useState(false);
    const imgRef = useRef<HTMLImageElement | null>(null);

    useLayoutEffect(() => {
        setIsLoaded(false);
        const imgEl = imgRef.current;
        if (resolvedSrc && imgEl?.complete && imgEl.naturalWidth > 0) {
            setIsLoaded(true);
        }
    }, [resolvedSrc]);

    if (!resolvedSrc || hasError) {
        return (
            <div className={styles.coverPlaceholder}>
                <Icon color="muted" icon={placeholderIcon} size="28%" />
            </div>
        );
    }

    return (
        <img
            alt={alt}
            className={clsx(
                styles.coverImage,
                isLoaded ? styles.coverImageVisible : styles.coverImagePending,
                imageClassName,
                {
                    [styles.censored]: explicitBlurred,
                },
            )}
            decoding="async"
            draggable={false}
            onError={() => {
                if (
                    resolvedSrc.includes('maxresdefault.jpg') ||
                    resolvedSrc.includes('sddefault.jpg')
                ) {
                    setResolvedSrc(
                        resolvedSrc.replace(/maxresdefault\.jpg|sddefault\.jpg/, 'hqdefault.jpg'),
                    );
                    return;
                }

                const candidates = fallbackSrcs || [];
                let nextIdx = fallbackIndex;
                while (
                    nextIdx < candidates.length &&
                    (!candidates[nextIdx] || candidates[nextIdx] === resolvedSrc)
                ) {
                    nextIdx += 1;
                }
                if (nextIdx < candidates.length) {
                    setFallbackIndex(nextIdx + 1);
                    setResolvedSrc(candidates[nextIdx]);
                    return;
                }

                setHasError(true);
            }}
            onLoad={() => {
                setIsLoaded(true);
            }}
            ref={imgRef}
            referrerPolicy="no-referrer"
            src={resolvedSrc}
            style={{
                objectFit: useContainFit ? 'contain' : 'cover',
            }}
        />
    );
};

export interface FramedCoverArtProps {
    alt: string;
    className?: string;
    coverKey: string;
    enableBlurTransition?: boolean;
    explicitBlurred?: boolean;
    fallbackSrcs?: string[];
    imageClassName?: string;
    isPaused?: boolean;
    keepPreviousWhileLoading?: boolean;
    motionCover?: {
        album?: null | string;
        albumId?: null | string;
        artist?: null | string;
        enabled: boolean;
        onAvailableChange?: (available: boolean) => void;
        paused?: boolean;
        title?: null | string;
    };
    onClick?: (e: MouseEvent<HTMLDivElement>) => void;
    onContextMenu?: (e: MouseEvent<HTMLDivElement>) => void;
    placeholderIcon?: 'emptyArtistImage' | 'itemAlbum' | 'radio';
    shape?: 'circle' | 'rounded';
    src: string;
    useContainFit?: boolean;
}

const getCoverEntityId = (coverKey: string): string => {
    const sepIndex = coverKey.indexOf(':');
    return sepIndex === -1 ? coverKey : coverKey.slice(0, sepIndex);
};

export const FramedCoverArt = memo(
    ({
        alt,
        className,
        coverKey,
        enableBlurTransition = true,
        explicitBlurred = false,
        fallbackSrcs,
        imageClassName,
        isPaused = false,
        keepPreviousWhileLoading = false,
        motionCover,
        onClick,
        onContextMenu,
        placeholderIcon = 'itemAlbum',
        shape = 'rounded',
        src,
        useContainFit = false,
    }: FramedCoverArtProps) => {
        const [displayState, setDisplayState] = useState({ alt, coverKey, src });

        useEffect(() => {
            if (!keepPreviousWhileLoading) {
                setDisplayState({ alt, coverKey, src });
                return;
            }

            if (!src) {
                setDisplayState({ alt, coverKey, src: '' });
                return;
            }

            const sameEntity =
                getCoverEntityId(coverKey) === getCoverEntityId(displayState.coverKey);
            if (!displayState.src || !sameEntity) {
                setDisplayState({ alt, coverKey, src });
                return;
            }

            if (src === displayState.src && coverKey === displayState.coverKey) {
                return;
            }

            // Preload upgraded cover (e.g. YouTube -> Spotify portrait) in memory so the visible
            // portrait stays rendered instead of flashing empty while the higher-res image downloads.
            let cancelled = false;
            const preload = new Image();
            preload.decoding = 'async';
            preload.referrerPolicy = 'no-referrer';
            preload.onload = () => {
                if (!cancelled) {
                    setDisplayState({ alt, coverKey, src });
                }
            };
            preload.onerror = () => {
                // Keep the currently visible fallback portrait if the upgraded CDN URL fails
            };
            preload.src = src;

            return () => {
                cancelled = true;
            };
        }, [alt, coverKey, displayState.coverKey, displayState.src, keepPreviousWhileLoading, src]);

        const shouldReduceMotion = useReducedMotion();
        const activeAlt = keepPreviousWhileLoading ? displayState.alt : alt;
        const activeKey = keepPreviousWhileLoading ? displayState.coverKey : coverKey;
        const activeSrc = keepPreviousWhileLoading ? displayState.src : src;

        return (
            <motion.div
                animate={{ scale: isPaused ? 0.82 : 1 }}
                className={clsx(
                    styles.coverFrame,
                    shape === 'circle' && styles.coverFrameCircle,
                    isPaused && styles.coverFramePaused,
                    className,
                )}
                initial={false}
                onClick={onClick}
                onContextMenu={onContextMenu}
                transition={
                    shouldReduceMotion
                        ? REDUCED_MOTION_TRANSITION
                        : isPaused
                          ? COVER_PAUSE_TRANSITION
                          : COVER_PLAY_TRANSITION
                }
            >
                <AnimatePresence initial={false}>
                    <motion.div
                        animate={
                            enableBlurTransition
                                ? { filter: 'blur(0px)', opacity: 1 }
                                : { opacity: 1 }
                        }
                        className={styles.coverMotionLayer}
                        exit={
                            enableBlurTransition
                                ? { filter: 'blur(8px)', opacity: 0 }
                                : { opacity: 0 }
                        }
                        initial={
                            enableBlurTransition
                                ? { filter: 'blur(8px)', opacity: 0 }
                                : { opacity: 0 }
                        }
                        key={activeKey}
                        transition={{ duration: 0.2, ease: 'easeOut' }}
                    >
                        <CoverImageLayer
                            alt={activeAlt}
                            explicitBlurred={explicitBlurred}
                            fallbackSrcs={fallbackSrcs}
                            imageClassName={imageClassName}
                            key={activeSrc || 'empty'}
                            placeholderIcon={placeholderIcon}
                            src={activeSrc}
                            useContainFit={useContainFit}
                        />
                        {motionCover && (
                            <MotionCover
                                album={motionCover.album}
                                albumId={motionCover.albumId}
                                artist={motionCover.artist}
                                enabled={motionCover.enabled}
                                onAvailableChange={motionCover.onAvailableChange}
                                paused={motionCover.paused}
                                title={motionCover.title}
                            />
                        )}
                    </motion.div>
                </AnimatePresence>
            </motion.div>
        );
    },
);

FramedCoverArt.displayName = 'FramedCoverArt';

interface FullscreenCoverArtProps {
    isActive?: boolean;
    isSettled?: boolean;
    onClick?: (e: MouseEvent<HTMLDivElement>) => void;
    onContextMenu?: (e: MouseEvent<HTMLDivElement>) => void;
    onMotionAvailableChange?: (available: boolean) => void;
}

const FullscreenCoverArt = memo(
    ({
        isActive = true,
        isSettled = true,
        onClick,
        onContextMenu,
        onMotionAvailableChange,
    }: FullscreenCoverArtProps) => {
        const isRadioActive = useIsRadioActive();
        const isPlayingRadio = useIsPlayingRadio();
        const { currentStationArt, stationName } = useRadioPlayer();
        const currentSong = usePlayerSong();
        const status = usePlayerStatus();
        const { blurExplicitImages } = useGeneralSettings();
        const visualEffects = useVisualEffects();
        const nativeAspectRatio = useNativeAspectRatio();
        const useImageAspectRatio = useFullScreenPlayerStore((state) => state.useImageAspectRatio);
        const [motionCoversEnabled] = useMotionCoverEnabled();
        const isPaused = isRadioActive ? !isPlayingRadio : status !== PlayerStatus.PLAYING;

        const songImageUrl = useItemImageUrl({
            id: currentSong?.imageId || undefined,
            imageUrl: currentSong?.imageUrl,
            itemType: LibraryItem.SONG,
            serverId: currentSong?._serverId,
            type: 'fullScreenPlayer',
        });

        const radioImageUrl = useItemImageUrl({
            id: currentStationArt?.imageId || undefined,
            imageUrl: currentStationArt?.imageUrl,
            itemType: LibraryItem.RADIO_STATION,
            serverId: currentStationArt?.serverId,
            type: 'fullScreenPlayer',
        });

        const activeUrl = (isRadioActive ? radioImageUrl : songImageUrl) || '';
        const coverKey = isRadioActive
            ? `radio-${currentStationArt?.imageId || activeUrl || 'empty'}`
            : currentSong?._uniqueId || activeUrl || 'empty';

        const explicitBlurred =
            !isRadioActive &&
            Boolean(blurExplicitImages && currentSong?.explicitStatus === ExplicitStatus.EXPLICIT);

        return (
            <FramedCoverArt
                alt={isRadioActive ? stationName || 'Radio' : currentSong?.name || 'Cover art'}
                coverKey={coverKey}
                explicitBlurred={explicitBlurred}
                imageClassName="full-screen-player-image"
                isPaused={isPaused}
                motionCover={
                    visualEffects && !isRadioActive && !explicitBlurred && currentSong
                        ? {
                              album: currentSong.album,
                              albumId: currentSong.albumId,
                              artist: currentSong.artistName,
                              enabled: motionCoversEnabled,
                              onAvailableChange: onMotionAvailableChange,
                              paused: !isActive || !isSettled,
                              title: currentSong.name,
                          }
                        : undefined
                }
                onClick={onClick}
                onContextMenu={onContextMenu}
                placeholderIcon={isRadioActive ? 'radio' : 'itemAlbum'}
                src={activeUrl}
                useContainFit={Boolean(nativeAspectRatio || useImageAspectRatio)}
            />
        );
    },
);

FullscreenCoverArt.displayName = 'FullscreenCoverArt';

interface FullscreenTrackInfoProps {
    hasAnimatedCover?: boolean;
    onContextMenu?: (e: MouseEvent<HTMLDivElement>) => void;
}

const FullscreenTrackInfo = memo(
    ({ hasAnimatedCover = false, onContextMenu }: FullscreenTrackInfoProps) => {
        const { t } = useTranslation();
        const currentSong = usePlayerSong();
        const currentServerId = useCurrentServerId();
        const isRadioActive = useIsRadioActive();
        const { metadata: radioMetadata, stationName } = useRadioPlayer();
        const showFavorites = useShowFavorites();
        const { setStore } = useFullScreenPlayerStoreActions();

        const addToFavoritesMutation = useCreateFavorite({});
        const removeFromFavoritesMutation = useDeleteFavorite({});

        const isFavorite = Boolean(currentSong?.userFavorite);
        const showLikeButton = !isRadioActive && showFavorites && Boolean(currentSong?.id);

        const displayTitle = useMemo(() => {
            if (isRadioActive) {
                return radioMetadata?.title || stationName || 'Radio';
            }
            if (!currentSong?.name) return '';
            return currentSong.trackSubtitle
                ? `${currentSong.name} (${currentSong.trackSubtitle})`
                : currentSong.name;
        }, [
            currentSong?.name,
            currentSong?.trackSubtitle,
            isRadioActive,
            radioMetadata?.title,
            stationName,
        ]);

        const handleLikeToggle = useCallback(
            (e: MouseEvent<HTMLButtonElement>) => {
                e.stopPropagation();
                if (!currentSong?.id) return;
                const args = {
                    apiClientProps: { serverId: currentSong._serverId || currentServerId || '' },
                    query: { id: [currentSong.id], type: LibraryItem.SONG },
                };
                if (currentSong.userFavorite) {
                    removeFromFavoritesMutation.mutate(args);
                } else {
                    addToFavoritesMutation.mutate(args);
                }
            },
            [addToFavoritesMutation, currentServerId, currentSong, removeFromFavoritesMutation],
        );

        const handleArtistNavigate = useCallback(
            (e: MouseEvent<HTMLSpanElement>) => {
                if ((e.target as HTMLElement).closest('a')) {
                    setStore({
                        expanded: false,
                        visualizerExpanded: false,
                        visualizerReturnToPlayer: false,
                    });
                }
            },
            [setStore],
        );

        const isExplicit =
            !isRadioActive && currentSong?.explicitStatus === ExplicitStatus.EXPLICIT;

        return (
            <div className={styles.infoSection} onContextMenu={onContextMenu}>
                <div className={styles.infoText}>
                    <ScrollableText className={styles.trackTitle} text={displayTitle} />
                    <div className={styles.artistRow}>
                        {isExplicit && <ExplicitBadge />}
                        {isRadioActive ? (
                            <span className={styles.artistText}>
                                {radioMetadata?.artist || stationName || 'Radio'}
                            </span>
                        ) : (
                            <span className={styles.artistText} onClick={handleArtistNavigate}>
                                <JoinedArtists
                                    artistName={currentSong?.artistName || ''}
                                    artists={currentSong?.artists || []}
                                    linkProps={{
                                        fw: 500,
                                        isMuted: false,
                                        size: 'sm',
                                    }}
                                    rootTextProps={{
                                        fw: 500,
                                        isMuted: false,
                                        size: 'sm',
                                    }}
                                />
                            </span>
                        )}
                    </div>
                </div>

                {(showLikeButton || (hasAnimatedCover && isElectron())) && (
                    <div className={styles.infoActions}>
                        {hasAnimatedCover && isElectron() && (
                            <MotionCoverToggle stopPropagation variant="fullscreen" />
                        )}
                        {showLikeButton && (
                            <Tooltip
                                label={isFavorite ? t('player.unfavorite') : t('player.favorite')}
                                openDelay={300}
                            >
                                <button
                                    aria-label={
                                        isFavorite ? t('player.unfavorite') : t('player.favorite')
                                    }
                                    aria-pressed={isFavorite}
                                    className={styles.likeButton}
                                    onClick={handleLikeToggle}
                                    type="button"
                                >
                                    <LikeMorphIcon liked={isFavorite} />
                                </button>
                            </Tooltip>
                        )}
                    </div>
                )}
            </div>
        );
    },
);

FullscreenTrackInfo.displayName = 'FullscreenTrackInfo';

const FullscreenTimeline = memo(({ suspended = false }: { suspended?: boolean }) => {
    const currentSong = usePlayerSong();
    const isRadioActive = useIsRadioActive();
    const showTimeRemaining = useAppStore((state) => state.showTimeRemaining);
    const { setShowTimeRemaining } = useAppStoreActions();

    const elapsedTextRef = useRef<HTMLSpanElement | null>(null);
    const remainingTextRef = useRef<HTMLButtonElement | null>(null);
    const showTimeRemainingRef = useRef(showTimeRemaining);
    const isRadioActiveRef = useRef(isRadioActive);
    const latestPosRef = useRef({ durationSec: 0, posSec: 0 });
    const lastLabelsRef = useRef({ elapsed: '', remaining: '' });

    showTimeRemainingRef.current = showTimeRemaining;
    isRadioActiveRef.current = isRadioActive;

    const durationSec = currentSong?.duration
        ? currentSong.duration > 1000
            ? currentSong.duration / 1000
            : currentSong.duration
        : 0;

    const handleDisplayPositionChange = useCallback((posSec: number, durSec: number) => {
        latestPosRef.current = { durationSec: durSec, posSec };

        if (elapsedTextRef.current) {
            const wholeSec = Math.floor(Math.max(0, posSec));
            const nextElapsed = formatDuration(wholeSec * 1000 || 0);
            if (nextElapsed !== lastLabelsRef.current.elapsed) {
                lastLabelsRef.current.elapsed = nextElapsed;
                elapsedTextRef.current.textContent = nextElapsed;
            }
        }

        if (remainingTextRef.current) {
            const disabled = isRadioActiveRef.current || durSec <= 0;
            let nextRemaining = '0:00';
            if (!disabled) {
                if (showTimeRemainingRef.current) {
                    const remWholeSec = Math.floor(Math.max(0, durSec - posSec));
                    nextRemaining = `-${formatDuration(remWholeSec * 1000 || 0)}`;
                } else {
                    nextRemaining = formatDuration(durSec * 1000 || 0);
                }
            }
            if (nextRemaining !== lastLabelsRef.current.remaining) {
                lastLabelsRef.current.remaining = nextRemaining;
                remainingTextRef.current.textContent = nextRemaining;
            }
        }
    }, []);

    useLayoutEffect(() => {
        const { durationSec: durSec, posSec } = latestPosRef.current;
        handleDisplayPositionChange(posSec, durSec);
    }, [handleDisplayPositionChange, isRadioActive, showTimeRemaining]);

    return (
        <div className={styles.timelineSection}>
            <PillSeekSlider
                appearance="fullscreen"
                maxDurationSec={durationSec}
                onDisplayPositionChange={handleDisplayPositionChange}
                size="fullscreen"
                suspended={suspended}
            />

            <div className={styles.timeRow}>
                <span ref={elapsedTextRef}>0:00</span>
                <button
                    className={styles.timeToggle}
                    onClick={(e) => {
                        e.stopPropagation();
                        setShowTimeRemaining(!showTimeRemaining);
                    }}
                    ref={remainingTextRef}
                    type="button"
                >
                    0:00
                </button>
            </div>
        </div>
    );
});

FullscreenTimeline.displayName = 'FullscreenTimeline';

const FullscreenTransportControls = memo(() => {
    const { t } = useTranslation();
    const currentSong = usePlayerSong();
    const status = usePlayerStatus();
    const shuffle = usePlayerShuffle();
    const repeat = usePlayerRepeat();
    const isRadioActive = useIsRadioActive();
    const isPlayingRadio = useIsPlayingRadio();
    const { currentStreamUrl } = useRadioPlayer();
    const { pause: pauseRadio, play: playRadio } = useRadioControls();
    const { mediaNext, mediaPrevious, mediaTogglePlayPause, toggleRepeat, toggleShuffle } =
        usePlayer();

    const isShuffleActive = shuffle !== PlayerShuffle.NONE;
    const isRepeatActive = repeat !== PlayerRepeat.NONE;
    const isPlaying = isRadioActive ? isPlayingRadio : status === PlayerStatus.PLAYING;
    const isPlayDisabled = isRadioActive ? !currentStreamUrl : currentSong?.id === undefined;

    const handlePlayPause = useCallback(
        (e: MouseEvent<HTMLButtonElement>) => {
            e.stopPropagation();
            if (isRadioActive) {
                if (isPlayingRadio) {
                    pauseRadio();
                } else if (currentStreamUrl) {
                    playRadio();
                }
                return;
            }
            mediaTogglePlayPause();
        },
        [
            currentStreamUrl,
            isPlayingRadio,
            isRadioActive,
            mediaTogglePlayPause,
            pauseRadio,
            playRadio,
        ],
    );

    const shuffleLabel = isShuffleActive
        ? t('player.shuffle')
        : t('player.shuffle', { context: 'off' });

    const repeatLabel =
        repeat === PlayerRepeat.NONE
            ? t('player.repeat', { context: 'off' })
            : repeat === PlayerRepeat.ALL
              ? t('player.repeat', { context: 'all' })
              : t('player.repeat', { context: 'one' });

    return (
        <div className={styles.transportSection}>
            <Tooltip label={shuffleLabel} openDelay={300}>
                <button
                    aria-label={shuffleLabel}
                    aria-pressed={isShuffleActive}
                    className={clsx(
                        styles.controlButton,
                        styles.controlButtonSecondary,
                        isShuffleActive && styles.controlButtonActive,
                    )}
                    disabled={isRadioActive}
                    onClick={(e) => {
                        e.stopPropagation();
                        toggleShuffle();
                    }}
                    type="button"
                >
                    <Icon icon="mediaShuffle" size={30} />
                </button>
            </Tooltip>

            <Tooltip label={t('player.previous')} openDelay={300}>
                <button
                    aria-label={t('player.previous')}
                    className={styles.controlButton}
                    disabled={isRadioActive}
                    onClick={(e) => {
                        e.stopPropagation();
                        mediaPrevious(e.altKey);
                    }}
                    type="button"
                >
                    <Icon icon="linerPrevious" size={30} />
                </button>
            </Tooltip>

            <Tooltip label={isPlaying ? t('player.pause') : t('player.play')} openDelay={300}>
                <button
                    aria-label={isPlaying ? t('player.pause') : t('player.play')}
                    className={clsx(styles.controlButton, styles.controlButtonPlay)}
                    disabled={isPlayDisabled}
                    onClick={handlePlayPause}
                    type="button"
                >
                    <span className={styles.playPauseFrame}>
                        <PlayPauseMorphIcon playing={isPlaying} />
                    </span>
                </button>
            </Tooltip>

            <Tooltip label={t('player.next')} openDelay={300}>
                <button
                    aria-label={t('player.next')}
                    className={styles.controlButton}
                    disabled={isRadioActive}
                    onClick={(e) => {
                        e.stopPropagation();
                        mediaNext(e.altKey);
                    }}
                    type="button"
                >
                    <Icon icon="linerNext" size={30} />
                </button>
            </Tooltip>

            <Tooltip label={repeatLabel} openDelay={300}>
                <button
                    aria-label={repeatLabel}
                    aria-pressed={isRepeatActive}
                    className={clsx(
                        styles.controlButton,
                        styles.controlButtonSecondary,
                        isRepeatActive && styles.controlButtonActive,
                    )}
                    disabled={isRadioActive}
                    onClick={(e) => {
                        e.stopPropagation();
                        toggleRepeat();
                    }}
                    type="button"
                >
                    <Icon
                        icon={repeat === PlayerRepeat.ONE ? 'mediaRepeatOne' : 'mediaRepeat'}
                        size={31}
                    />
                </button>
            </Tooltip>
        </div>
    );
});

FullscreenTransportControls.displayName = 'FullscreenTransportControls';

export const FullScreenPlayerImage = memo(
    ({
        isActive = true,
        isCoverFocused = false,
        isSettled = true,
        layout = 'vertical',
        onToggleCoverFocus,
    }: FullScreenPlayerImageProps) => {
        const currentSong = usePlayerSong();
        const isRadioActive = useIsRadioActive();
        const { blurExplicitImages } = useGeneralSettings();
        const visualEffects = useVisualEffects();
        const shouldReduceMotion = useReducedMotion();
        const horizontal = layout === 'horizontal' && !isCoverFocused;
        const [availableMotionKey, setAvailableMotionKey] = useState('');

        const explicitBlurred =
            !isRadioActive &&
            Boolean(blurExplicitImages && currentSong?.explicitStatus === ExplicitStatus.EXPLICIT);
        const motionTrackKey =
            visualEffects &&
            !isRadioActive &&
            !explicitBlurred &&
            currentSong?.name &&
            currentSong?.artistName
                ? `${currentSong.name}|${currentSong.artistName}|${currentSong.album || ''}`
                : '';
        const hasAnimatedCover = Boolean(motionTrackKey && availableMotionKey === motionTrackKey);

        const handleMotionAvailableChange = useCallback(
            (available: boolean) => {
                setAvailableMotionKey(available && motionTrackKey ? motionTrackKey : '');
            },
            [motionTrackKey],
        );

        const handleCoverClick = useCallback(
            (e: MouseEvent<HTMLDivElement>) => {
                if (!onToggleCoverFocus) return;
                e.stopPropagation();
                onToggleCoverFocus();
            },
            [onToggleCoverFocus],
        );

        const handleContextMenu = useCallback(
            (e: MouseEvent<HTMLDivElement>) => {
                if (!currentSong) return;
                e.preventDefault();
                e.stopPropagation();
                ContextMenuController.call({
                    cmd: { items: [currentSong], type: LibraryItem.SONG },
                    event: e,
                });
            },
            [currentSong],
        );

        return (
            <div className={clsx(styles.playerContainer, 'full-screen-player-image-container')}>
                <div
                    className={clsx(
                        styles.linerColumn,
                        horizontal && styles.linerColumnHorizontal,
                        isCoverFocused && styles.linerColumnCoverFocused,
                    )}
                >
                    <div
                        className={clsx(
                            styles.coverSlot,
                            horizontal && styles.coverSlotHorizontal,
                            onToggleCoverFocus && styles.coverSlotInteractive,
                        )}
                    >
                        <FullscreenCoverArt
                            isActive={isActive}
                            isSettled={isSettled}
                            onClick={onToggleCoverFocus ? handleCoverClick : undefined}
                            onContextMenu={handleContextMenu}
                            onMotionAvailableChange={handleMotionAvailableChange}
                        />
                    </div>

                    <motion.div
                        animate={
                            isCoverFocused
                                ? { height: 0, opacity: 0, overflow: 'hidden' }
                                : {
                                      height: 'auto',
                                      opacity: 1,
                                      overflow: 'hidden',
                                      transitionEnd: { overflow: 'visible' },
                                  }
                        }
                        aria-hidden={isCoverFocused}
                        className={clsx(
                            styles.controlsCollapse,
                            isCoverFocused && styles.controlsCollapseHidden,
                        )}
                        initial={false}
                        transition={
                            shouldReduceMotion ? REDUCED_MOTION_TRANSITION : LAYOUT_TRANSITION
                        }
                    >
                        <div
                            className={clsx(
                                styles.controlsSlot,
                                horizontal && styles.controlsSlotHorizontal,
                            )}
                        >
                            <FullscreenTrackInfo
                                hasAnimatedCover={hasAnimatedCover}
                                onContextMenu={handleContextMenu}
                            />
                            <FullscreenTimeline
                                key={currentSong?._uniqueId || 'no-song'}
                                suspended={!isActive}
                            />
                            <FullscreenTransportControls />
                            <FullscreenVolumeControl />
                        </div>
                    </motion.div>
                </div>
            </div>
        );
    },
);

FullScreenPlayerImage.displayName = 'FullScreenPlayerImage';
