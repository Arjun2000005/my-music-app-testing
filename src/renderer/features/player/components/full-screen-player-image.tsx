import clsx from 'clsx';
import formatDuration from 'format-duration';
import isElectron from 'is-electron';
import { AnimatePresence, motion } from 'motion/react';
import {
    type CSSProperties,
    type KeyboardEvent,
    memo,
    type MouseEvent,
    type PointerEvent as ReactPointerEvent,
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
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
    useGeneralSettings,
    useNativeAspectRatio,
    usePlayerRepeat,
    usePlayerShuffle,
    usePlayerSong,
    usePlayerStatus,
    useShowFavorites,
} from '/@/renderer/store';
import { subscribePlayerSpeed, usePlayerStoreBase } from '/@/renderer/store/player.store';
import { subscribePlayerProgress, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { Icon } from '/@/shared/components/icon/icon';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { ExplicitStatus, LibraryItem } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerShuffle, PlayerStatus } from '/@/shared/types/types';

export interface FullScreenPlayerImageProps {
    layout?: 'horizontal' | 'vertical';
}

const LAYOUT_TRANSITION = {
    duration: 0.5,
    ease: [0.22, 1, 0.36, 1],
} as const;

const TRACK_SPRING = {
    damping: 30,
    mass: 0.8,
    stiffness: 400,
    type: 'spring',
} as const;

const LIKE_SPRING = {
    damping: 28,
    stiffness: 420,
    type: 'spring',
} as const;

const SEEK_RESOLVE_MS = 900;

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
    onLoadingStateChange?: (loaded: boolean) => void;
    placeholderIcon: 'emptyArtistImage' | 'itemAlbum' | 'radio';
    src: string;
    useContainFit: boolean;
}

const CoverImageLayer = ({
    alt,
    explicitBlurred,
    fallbackSrcs,
    imageClassName,
    onLoadingStateChange,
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
            onLoadingStateChange?.(true);
        }
    }, [onLoadingStateChange, resolvedSrc]);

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
                onLoadingStateChange?.(false);
            }}
            onLoad={() => {
                setIsLoaded(true);
                onLoadingStateChange?.(true);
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
    keepPreviousWhileLoading?: boolean;
    motionCover?: {
        album?: null | string;
        artist?: null | string;
        enabled: boolean;
        onAvailableChange?: (available: boolean) => void;
        title?: null | string;
    };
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
        keepPreviousWhileLoading = false,
        motionCover,
        onContextMenu,
        placeholderIcon = 'itemAlbum',
        shape = 'rounded',
        src,
        useContainFit = false,
    }: FramedCoverArtProps) => {
        const [loadedKey, setLoadedKey] = useState<null | string>(null);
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

        const activeAlt = keepPreviousWhileLoading ? displayState.alt : alt;
        const activeKey = keepPreviousWhileLoading ? displayState.coverKey : coverKey;
        const activeSrc = keepPreviousWhileLoading ? displayState.src : src;
        const isCoverLoading = Boolean(activeSrc) && loadedKey !== activeKey;

        return (
            <div
                className={clsx(
                    styles.coverFrame,
                    shape === 'circle' && styles.coverFrameCircle,
                    className,
                )}
                onContextMenu={onContextMenu}
            >
                {activeSrc && (
                    <div
                        className={clsx(styles.coverSkeletonOverlay, {
                            [styles.coverSkeletonOverlayHidden]: !isCoverLoading,
                        })}
                    >
                        <Skeleton
                            borderRadius={shape === 'circle' ? '9999px' : '12px'}
                            circle={shape === 'circle'}
                        />
                    </div>
                )}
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
                            onLoadingStateChange={(loaded) => {
                                setLoadedKey(loaded ? activeKey : null);
                            }}
                            placeholderIcon={placeholderIcon}
                            src={activeSrc}
                            useContainFit={useContainFit}
                        />
                        {motionCover && (
                            <MotionCover
                                album={motionCover.album}
                                artist={motionCover.artist}
                                enabled={motionCover.enabled}
                                onAvailableChange={motionCover.onAvailableChange}
                                title={motionCover.title}
                            />
                        )}
                    </motion.div>
                </AnimatePresence>
            </div>
        );
    },
);

FramedCoverArt.displayName = 'FramedCoverArt';

interface FullscreenCoverArtProps {
    onContextMenu?: (e: MouseEvent<HTMLDivElement>) => void;
    onMotionAvailableChange?: (available: boolean) => void;
}

const FullscreenCoverArt = memo(
    ({ onContextMenu, onMotionAvailableChange }: FullscreenCoverArtProps) => {
        const isRadioActive = useIsRadioActive();
        const { currentStationArt, stationName } = useRadioPlayer();
        const currentSong = usePlayerSong();
        const { blurExplicitImages } = useGeneralSettings();
        const nativeAspectRatio = useNativeAspectRatio();
        const useImageAspectRatio = useFullScreenPlayerStore((state) => state.useImageAspectRatio);
        const [motionCoversEnabled] = useMotionCoverEnabled();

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
                motionCover={
                    !isRadioActive && !explicitBlurred && currentSong
                        ? {
                              album: currentSong.album,
                              artist: currentSong.artistName,
                              enabled: motionCoversEnabled,
                              onAvailableChange: onMotionAvailableChange,
                              title: currentSong.name,
                          }
                        : undefined
                }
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
    onContextMenu?: (e: MouseEvent<HTMLDivElement>) => void;
}

const FullscreenTrackInfo = memo(({ onContextMenu }: FullscreenTrackInfoProps) => {
    const { t } = useTranslation();
    const currentSong = usePlayerSong();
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
                apiClientProps: { serverId: currentSong._serverId || '' },
                query: { id: [currentSong.id], type: LibraryItem.SONG },
            };
            if (currentSong.userFavorite) {
                removeFromFavoritesMutation.mutate(args);
            } else {
                addToFavoritesMutation.mutate(args);
            }
        },
        [addToFavoritesMutation, currentSong, removeFromFavoritesMutation],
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

    const isExplicit = !isRadioActive && currentSong?.explicitStatus === ExplicitStatus.EXPLICIT;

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

            {showLikeButton && (
                <Tooltip
                    label={isFavorite ? t('player.unfavorite') : t('player.favorite')}
                    openDelay={300}
                >
                    <button
                        aria-label={isFavorite ? t('player.unfavorite') : t('player.favorite')}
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
    );
});

FullscreenTrackInfo.displayName = 'FullscreenTrackInfo';

const MAX_FLOW_CARRY_SEC = 1.1;

const FullscreenTimeline = memo(() => {
    const currentSong = usePlayerSong();
    const isRadioActive = useIsRadioActive();
    const status = usePlayerStatus();
    const { mediaSeekToTimestamp } = usePlayer();
    const showTimeRemaining = useAppStore((state) => state.showTimeRemaining);
    const { setShowTimeRemaining } = useAppStoreActions();

    const [staticTimeSec, setStaticTimeSec] = useState(
        () => useTimestampStoreBase.getState().timestamp,
    );
    const [isHovered, setIsHovered] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    const [scrubSec, setScrubSec] = useState<null | number>(null);
    const [pendingSeek, setPendingSeek] = useState<null | number>(null);
    const hitboxRef = useRef<HTMLDivElement | null>(null);
    const trackRef = useRef<HTMLDivElement | null>(null);
    const fillRef = useRef<HTMLDivElement | null>(null);
    const elapsedTextRef = useRef<HTMLSpanElement | null>(null);
    const remainingTextRef = useRef<HTMLButtonElement | null>(null);
    const dragCleanupRef = useRef<(() => void) | null>(null);
    const seekTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);
    const pendingSeekRef = useRef<null | number>(null);
    const flowSeekRef = useRef<((targetSec: number) => void) | null>(null);
    const showTimeRemainingRef = useRef(showTimeRemaining);
    const latestPosSecRef = useRef(staticTimeSec);

    pendingSeekRef.current = pendingSeek;
    showTimeRemainingRef.current = showTimeRemaining;

    useEffect(() => {
        return () => {
            dragCleanupRef.current?.();
            if (seekTimerRef.current !== null) {
                clearTimeout(seekTimerRef.current);
            }
        };
    }, []);

    useEffect(() => {
        setPendingSeek(null);
        pendingSeekRef.current = null;
        if (seekTimerRef.current !== null) {
            clearTimeout(seekTimerRef.current);
            seekTimerRef.current = null;
        }
    }, [currentSong?.id]);

    const durationSec = currentSong?.duration
        ? currentSong.duration > 1000
            ? currentSong.duration / 1000
            : currentSong.duration
        : 0;

    const disabled = isRadioActive || durationSec <= 0;
    const clampedLiveSec = durationSec > 0 ? Math.min(Math.max(0, staticTimeSec), durationSec) : 0;
    const holdingSeek = pendingSeek !== null && Math.abs(clampedLiveSec - pendingSeek) >= 1.5;
    const currentPosSec =
        isDragging && scrubSec !== null ? scrubSec : holdingSeek ? pendingSeek : clampedLiveSec;
    const percentage =
        durationSec > 0 ? Math.min(100, Math.max(0, (currentPosSec / durationSec) * 100)) : 0;

    const remainingSec = Math.max(0, durationSec - currentPosSec);
    const isFlowing = !disabled && !isDragging && !holdingSeek && status === PlayerStatus.PLAYING;

    if (!isFlowing) {
        latestPosSecRef.current = currentPosSec;
    }

    // Keep paused/seeking UI synced without triggering React re-renders during smooth RAF playback
    useLayoutEffect(() => {
        if (!isFlowing) {
            setStaticTimeSec(useTimestampStoreBase.getState().timestamp);
        }

        const unsubscribe = subscribePlayerProgress(({ timestamp }) => {
            const target = pendingSeekRef.current;
            if (target !== null && Math.abs(timestamp - target) < 1.5) {
                if (seekTimerRef.current !== null) {
                    clearTimeout(seekTimerRef.current);
                    seekTimerRef.current = null;
                }
                pendingSeekRef.current = null;
                setPendingSeek(null);
            }
            if (!isFlowing) {
                setStaticTimeSec(timestamp);
            }
        });

        return () => unsubscribe();
    }, [currentSong?.id, isFlowing]);

    // Sync remaining/duration label immediately when toggled mid-playback
    useLayoutEffect(() => {
        if (!remainingTextRef.current || disabled) return;
        if (showTimeRemaining) {
            const rem = Math.max(0, durationSec - latestPosSecRef.current);
            remainingTextRef.current.textContent = `-${formatDuration(rem * 1000 || 0)}`;
        } else {
            remainingTextRef.current.textContent = formatDuration(durationSec * 1000 || 0);
        }
    }, [disabled, durationSec, showTimeRemaining]);

    // Phase-locked monotonic RAF loop driving GPU transform directly for jitter-free subpixel slide
    useLayoutEffect(() => {
        if (!isFlowing || durationSec <= 0) {
            flowSeekRef.current = null;
            return undefined;
        }

        const clampSec = (s: number) => Math.min(Math.max(0, s), durationSec);
        let speed = usePlayerStoreBase.getState().player.speed || 1;
        let targetSec = clampSec(useTimestampStoreBase.getState().timestamp);
        let targetPerf = performance.now();
        let smoothSec = targetSec;
        let lastFramePerf = targetPerf;
        let rafId = 0;
        let lastFormattedElapsedSec = -1;
        let lastFormattedRemSec = -1;
        let lastElapsedStr = '';
        let lastRemStr = '';
        let lastAriaSec = -1;

        const renderFrame = (posSec: number) => {
            latestPosSecRef.current = posSec;

            if (fillRef.current) {
                const pct = Math.min(100, Math.max(0, (posSec / durationSec) * 100));
                fillRef.current.style.transform = `translate3d(${pct - 100}%, 0, 0)`;
            }

            const wholeSec = Math.floor(posSec);
            if (elapsedTextRef.current && wholeSec !== lastFormattedElapsedSec) {
                lastFormattedElapsedSec = wholeSec;
                const nextElapsed = formatDuration(wholeSec * 1000 || 0);
                if (nextElapsed !== lastElapsedStr) {
                    lastElapsedStr = nextElapsed;
                    elapsedTextRef.current.textContent = nextElapsed;
                }
            }

            if (showTimeRemainingRef.current && remainingTextRef.current) {
                const remWholeSec = Math.floor(Math.max(0, durationSec - posSec));
                if (remWholeSec !== lastFormattedRemSec) {
                    lastFormattedRemSec = remWholeSec;
                    const nextRem = `-${formatDuration(remWholeSec * 1000 || 0)}`;
                    if (nextRem !== lastRemStr) {
                        lastRemStr = nextRem;
                        remainingTextRef.current.textContent = nextRem;
                    }
                }
            }

            const roundedSec = Math.round(posSec);
            if (hitboxRef.current && roundedSec !== lastAriaSec) {
                lastAriaSec = roundedSec;
                hitboxRef.current.setAttribute('aria-valuenow', String(roundedSec));
            }
        };

        flowSeekRef.current = (seekSec: number) => {
            const clamped = clampSec(seekSec);
            targetSec = clamped;
            smoothSec = clamped;
            targetPerf = performance.now();
            lastFramePerf = targetPerf;
            renderFrame(clamped);
        };

        const unsubProgress = subscribePlayerProgress(({ timestamp }) => {
            targetSec = clampSec(timestamp);
            targetPerf = performance.now();
        });

        const unsubSpeed = subscribePlayerSpeed(({ speed: nextSpeed }) => {
            speed = nextSpeed || 1;
        });

        const tick = (now: number) => {
            const dtSec = Math.min(0.1, Math.max(0, (now - lastFramePerf) / 1000));
            lastFramePerf = now;

            const rawSinceTargetSec = Math.max(0, (now - targetPerf) / 1000);
            const stalled = rawSinceTargetSec > MAX_FLOW_CARRY_SEC;
            const sinceTargetSec = Math.min(MAX_FLOW_CARRY_SEC, rawSinceTargetSec);
            const projectedTargetSec = clampSec(targetSec + sinceTargetSec * speed);
            const drift = projectedTargetSec - smoothSec;

            if (Math.abs(drift) > 1.2) {
                smoothSec = projectedTargetSec;
            } else if (!stalled || drift > 0.01) {
                const correction = Math.max(-0.25, Math.min(0.25, drift * 1.2));
                const effectiveRate = Math.max(0.2, speed + correction);
                smoothSec = clampSec(smoothSec + dtSec * effectiveRate);
            }

            renderFrame(smoothSec);
            rafId = requestAnimationFrame(tick);
        };

        renderFrame(smoothSec);
        rafId = requestAnimationFrame(tick);

        return () => {
            cancelAnimationFrame(rafId);
            unsubProgress();
            unsubSpeed();
            flowSeekRef.current = null;
        };
    }, [currentSong?.id, durationSec, isFlowing]);

    const commitSeek = useCallback(
        (targetSec: number) => {
            const clampedTarget = Math.min(Math.max(0, targetSec), durationSec);
            if (seekTimerRef.current !== null) {
                clearTimeout(seekTimerRef.current);
            }
            pendingSeekRef.current = clampedTarget;
            setPendingSeek(clampedTarget);
            seekTimerRef.current = setTimeout(() => {
                pendingSeekRef.current = null;
                setPendingSeek(null);
                seekTimerRef.current = null;
            }, SEEK_RESOLVE_MS);
            flowSeekRef.current?.(clampedTarget);
            mediaSeekToTimestamp(clampedTarget);
        },
        [durationSec, mediaSeekToTimestamp],
    );

    const calcPositionSec = useCallback(
        (clientX: number): number => {
            const rect = trackRef.current?.getBoundingClientRect();
            if (!rect || rect.width === 0 || durationSec <= 0) return latestPosSecRef.current;
            const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
            return ratio * durationSec;
        },
        [durationSec],
    );

    const handlePointerDown = useCallback(
        (e: ReactPointerEvent<HTMLDivElement>) => {
            if (disabled) return;
            e.stopPropagation();
            e.preventDefault();

            const target = e.currentTarget;
            const pointerId = e.pointerId;
            target.setPointerCapture?.(pointerId);

            setIsDragging(true);
            pendingSeekRef.current = null;
            setPendingSeek(null);
            setScrubSec(calcPositionSec(e.clientX));

            const onPointerMove = (ev: PointerEvent) => {
                setScrubSec(calcPositionSec(ev.clientX));
            };

            const cleanup = () => {
                window.removeEventListener('pointermove', onPointerMove);
                window.removeEventListener('pointerup', onPointerUp);
                window.removeEventListener('pointercancel', onPointerUp);
                try {
                    target.releasePointerCapture?.(pointerId);
                } catch {
                    // Pointer capture may already be released on unmount
                }
                dragCleanupRef.current = null;
            };

            const onPointerUp = (ev: PointerEvent) => {
                const finalSec = calcPositionSec(ev.clientX);
                setIsDragging(false);
                setScrubSec(null);
                cleanup();
                commitSeek(finalSec);
            };

            dragCleanupRef.current = cleanup;
            window.addEventListener('pointermove', onPointerMove);
            window.addEventListener('pointerup', onPointerUp);
            window.addEventListener('pointercancel', onPointerUp);
        },
        [calcPositionSec, commitSeek, disabled],
    );

    const handleKeyDown = useCallback(
        (e: KeyboardEvent<HTMLDivElement>) => {
            if (disabled) return;
            const stepSec = 5;
            const baseSec = latestPosSecRef.current;
            if (e.key === 'ArrowRight') {
                e.preventDefault();
                e.stopPropagation();
                commitSeek(baseSec + stepSec);
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                e.stopPropagation();
                commitSeek(baseSec - stepSec);
            } else if (e.key === 'Home') {
                e.preventDefault();
                e.stopPropagation();
                commitSeek(0);
            } else if (e.key === 'End') {
                e.preventDefault();
                e.stopPropagation();
                commitSeek(durationSec);
            }
        },
        [commitSeek, disabled, durationSec],
    );

    const isActive = !disabled && (isHovered || isDragging);

    return (
        <div className={styles.timelineSection}>
            <div
                className={styles.sliderContainer}
                onMouseEnter={() => setIsHovered(true)}
                onMouseLeave={() => setIsHovered(false)}
            >
                <div
                    aria-disabled={disabled}
                    aria-label="Seek"
                    aria-valuemax={Math.round(durationSec)}
                    aria-valuemin={0}
                    aria-valuenow={Math.round(currentPosSec)}
                    className={clsx(styles.sliderHitbox, disabled && styles.sliderHitboxDisabled)}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={handleKeyDown}
                    onPointerDown={handlePointerDown}
                    ref={hitboxRef}
                    role="slider"
                    tabIndex={disabled ? -1 : 0}
                >
                    <motion.div
                        animate={{ scaleY: isActive ? 1.25 : 1 }}
                        className={clsx(styles.sliderTrack, isActive && styles.sliderTrackActive)}
                        initial={false}
                        ref={trackRef}
                        transition={TRACK_SPRING}
                    >
                        <div
                            className={clsx(
                                styles.sliderFill,
                                isFlowing && styles.sliderFillFlowing,
                                isActive && styles.sliderFillActive,
                                isDragging && styles.sliderFillDragging,
                            )}
                            ref={fillRef}
                            style={
                                isFlowing
                                    ? undefined
                                    : { transform: `translate3d(${percentage - 100}%, 0, 0)` }
                            }
                        />
                    </motion.div>
                </div>
            </div>

            <div className={styles.timeRow}>
                <span ref={elapsedTextRef}>{formatDuration(currentPosSec * 1000 || 0)}</span>
                <button
                    className={styles.timeToggle}
                    onClick={(e) => {
                        e.stopPropagation();
                        setShowTimeRemaining(!showTimeRemaining);
                    }}
                    ref={remainingTextRef}
                    type="button"
                >
                    {disabled
                        ? '0:00'
                        : showTimeRemaining
                          ? `-${formatDuration(remainingSec * 1000 || 0)}`
                          : formatDuration(durationSec * 1000 || 0)}
                </button>
            </div>
        </div>
    );
});

FullscreenTimeline.displayName = 'FullscreenTimeline';

interface FullscreenTransportControlsProps {
    hasAnimatedCover?: boolean;
}

const FullscreenTransportControls = memo(
    ({ hasAnimatedCover = false }: FullscreenTransportControlsProps) => {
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

        const showMotionToggle = Boolean(hasAnimatedCover && isElectron());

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

                {showMotionToggle && (
                    <div className={styles.motionToggleSlot}>
                        <MotionCoverToggle stopPropagation variant="fullscreen" />
                    </div>
                )}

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
    },
);

FullscreenTransportControls.displayName = 'FullscreenTransportControls';

export const FullScreenPlayerImage = ({ layout = 'vertical' }: FullScreenPlayerImageProps) => {
    const currentSong = usePlayerSong();
    const isRadioActive = useIsRadioActive();
    const { blurExplicitImages } = useGeneralSettings();
    const horizontal = layout === 'horizontal';
    const [availableMotionKey, setAvailableMotionKey] = useState('');

    const explicitBlurred =
        !isRadioActive &&
        Boolean(blurExplicitImages && currentSong?.explicitStatus === ExplicitStatus.EXPLICIT);
    const motionTrackKey =
        !isRadioActive && !explicitBlurred && currentSong?.name && currentSong?.artistName
            ? `${currentSong.name}|${currentSong.artistName}|${currentSong.album || ''}`
            : '';
    const hasAnimatedCover = Boolean(motionTrackKey && availableMotionKey === motionTrackKey);

    const handleMotionAvailableChange = useCallback(
        (available: boolean) => {
            setAvailableMotionKey(available && motionTrackKey ? motionTrackKey : '');
        },
        [motionTrackKey],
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
            <motion.div
                className={clsx(styles.linerColumn, horizontal && styles.linerColumnHorizontal)}
                layout
                transition={LAYOUT_TRANSITION}
            >
                <motion.div
                    className={clsx(styles.coverSlot, horizontal && styles.coverSlotHorizontal)}
                    layout
                    transition={LAYOUT_TRANSITION}
                >
                    <FullscreenCoverArt
                        onContextMenu={handleContextMenu}
                        onMotionAvailableChange={handleMotionAvailableChange}
                    />
                </motion.div>

                <motion.div
                    className={clsx(
                        styles.controlsSlot,
                        horizontal && styles.controlsSlotHorizontal,
                    )}
                    layout="position"
                    transition={LAYOUT_TRANSITION}
                >
                    <FullscreenTrackInfo onContextMenu={handleContextMenu} />
                    <FullscreenTimeline key={currentSong?._uniqueId || 'no-song'} />
                    <FullscreenTransportControls hasAnimatedCover={hasAnimatedCover} />
                    <FullscreenVolumeControl />
                </motion.div>
            </motion.div>
        </div>
    );
};
