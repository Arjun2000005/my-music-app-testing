import clsx from 'clsx';
import formatDuration from 'format-duration';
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
    type WheelEvent,
} from 'react';
import { useTranslation } from 'react-i18next';

import styles from './full-screen-player-image.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import {
    MotionCover,
    useMotionCoverEnabled,
} from '/@/renderer/components/motion-cover/motion-cover';
import { JoinedArtists } from '/@/renderer/features/albums/components/joined-artists';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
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
    usePlayerMuted,
    usePlayerRepeat,
    usePlayerShuffle,
    usePlayerSong,
    usePlayerStatus,
    usePlayerVolume,
    useShowFavorites,
    useVolumeWheelStep,
} from '/@/renderer/store';
import { subscribePlayerSpeed, usePlayerStoreBase } from '/@/renderer/store/player.store';
import { subscribePlayerProgress, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { Icon } from '/@/shared/components/icon/icon';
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

const PLAY_PAUSE_SPRING = {
    damping: 26,
    stiffness: 420,
    type: 'spring',
} as const;

const SEEK_RESOLVE_MS = 900;

const PAUSE_LEFT_PATH =
    'M 5.3 2.5 L 7.2 2.5 Q 10 2.5 10 5.3 L 10 18.7 Q 10 21.5 7.2 21.5 L 5.3 21.5 Q 2.5 21.5 2.5 18.7 L 2.5 5.3 Q 2.5 2.5 5.3 2.5 Z';
const PAUSE_RIGHT_PATH =
    'M 16.8 2.5 L 18.7 2.5 Q 21.5 2.5 21.5 5.3 L 21.5 18.7 Q 21.5 21.5 18.7 21.5 L 16.8 21.5 Q 14 21.5 14 18.7 L 14 5.3 Q 14 2.5 16.8 2.5 Z';

const PLAY_LEFT_PATH =
    'M 6.8 3.51 L 13.5 7.14 Q 13.5 7.14 13.5 7.14 L 13.5 16.86 Q 13.5 16.86 13.5 16.86 L 6.8 20.49 Q 4 22 4 18.8 L 4 5.2 Q 4 2 6.8 3.51 Z';
const PLAY_RIGHT_PATH =
    'M 12.7 6.7 L 19.8 10.54 Q 21.7 11.57 21.7 12 L 21.7 12 Q 21.7 12.43 19.8 13.46 L 12.7 17.3 Q 12.7 17.3 12.7 17.3 L 12.7 6.7 Q 12.7 6.7 12.7 6.7 Z';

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

const PlayPauseMorphIcon = ({ playing }: { playing: boolean }) => (
    <motion.svg
        animate={{ x: playing ? 0 : 1 }}
        aria-hidden="true"
        fill="currentColor"
        height={42}
        initial={false}
        stroke="none"
        transition={PLAY_PAUSE_SPRING}
        viewBox="0 0 24 24"
        width={42}
    >
        <motion.path
            animate={{ d: playing ? PAUSE_LEFT_PATH : PLAY_LEFT_PATH }}
            initial={false}
            transition={PLAY_PAUSE_SPRING}
        />
        <motion.path
            animate={{ d: playing ? PAUSE_RIGHT_PATH : PLAY_RIGHT_PATH }}
            initial={false}
            transition={PLAY_PAUSE_SPRING}
        />
    </motion.svg>
);

const VolumeMorphIcon = ({ level }: { level: 'high' | 'low' | 'mute' }) => (
    <span className={styles.volumeIconStack}>
        <svg aria-hidden="true" fill="currentColor" height={22} viewBox="0 0 24 24" width={22}>
            <motion.path
                animate={{ opacity: level === 'mute' ? 0.65 : 1 }}
                d="M2.00299 11.7155C2.04033 9.87326 2.059 8.95215 2.67093 8.16363C2.78262 8.0197 2.9465 7.8487 3.08385 7.73274C3.83639 7.09741 4.82995 7.09741 6.81706 7.09741C7.527 7.09741 7.88198 7.09741 8.22035 7.00452C8.29067 6.98522 8.36024 6.96296 8.4289 6.93781C8.75936 6.81674 9.05574 6.60837 9.64851 6.19161C11.9872 4.54738 13.1565 3.72527 14.138 4.08241C14.3261 4.15088 14.5083 4.24972 14.671 4.37162C15.5194 5.00744 15.5839 6.48675 15.7128 9.44537C15.7606 10.5409 15.7931 11.4785 15.7931 12C15.7931 12.5215 15.7606 13.4591 15.7128 14.5546C15.5839 17.5132 15.5194 18.9926 14.671 19.6284C14.5083 19.7503 14.3261 19.8491 14.138 19.9176C13.1565 20.2747 11.9872 19.4526 9.64851 17.8084C9.05574 17.3916 8.75936 17.1833 8.4289 17.0622C8.36024 17.037 8.29067 17.0148 8.22035 16.9955C7.88198 16.9026 7.527 16.9026 6.81706 16.9026C4.82995 16.9026 3.83639 16.9026 3.08385 16.2673C2.9465 16.1513 2.78262 15.9803 2.67093 15.8364C2.059 15.0478 2.04033 14.1267 2.00299 12.2845C2.00103 12.1878 2 12.0928 2 12C2 11.9072 2.00103 11.8122 2.00299 11.7155Z"
                initial={false}
                transition={{ duration: 0.14, ease: 'easeOut' }}
            />
            <motion.path
                animate={{
                    opacity: level === 'mute' ? 0 : 1,
                    scale: level === 'mute' ? 0.65 : 1,
                }}
                clipRule="evenodd"
                d="M17.7571 8.41595C18.0901 8.21871 18.51 8.34663 18.6949 8.70166L18.0921 9.0588C18.6949 8.70166 18.6948 8.70134 18.6949 8.70166L18.6956 8.70295L18.6963 8.70432L18.6978 8.7073L18.7014 8.71428L18.7102 8.73227C18.7169 8.74607 18.7251 8.76348 18.7345 8.78457C18.7533 8.82676 18.7772 8.88363 18.8042 8.95574C18.8584 9.10004 18.9251 9.3049 18.99 9.57476C19.1199 10.115 19.2415 10.9119 19.2415 12.0003C19.2415 13.0888 19.1199 13.8857 18.99 14.4259C18.9251 14.6958 18.8584 14.9007 18.8042 15.045C18.7772 15.1171 18.7533 15.1739 18.7345 15.2161C18.7251 15.2372 18.7169 15.2546 18.7102 15.2684L18.7014 15.2864L18.6978 15.2934L18.6963 15.2964L18.6956 15.2978C18.6954 15.2981 18.6949 15.299 18.0921 14.9419L18.6949 15.299C18.51 15.6541 18.0901 15.782 17.7571 15.5847C17.427 15.3892 17.3063 14.9474 17.4846 14.5938L17.4892 14.5838C17.4955 14.5697 17.5075 14.5415 17.5236 14.4987C17.5557 14.4132 17.6039 14.2688 17.6539 14.0606C17.7539 13.6448 17.8622 12.9709 17.8622 12.0003C17.8622 11.0298 17.7539 10.3559 17.6539 9.94007C17.6039 9.73193 17.5557 9.58748 17.5236 9.50197C17.5075 9.45918 17.4955 9.43102 17.4892 9.41691L17.4846 9.40687C17.3063 9.05332 17.427 8.61152 17.7571 8.41595Z"
                fillRule="evenodd"
                initial={false}
                style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                transition={{ duration: 0.14, ease: 'easeOut' }}
            />
            <motion.path
                animate={{
                    opacity: level === 'high' ? 1 : 0,
                    scale: level === 'high' ? 1 : 0.65,
                }}
                clipRule="evenodd"
                d="M19.4895 5.55219C19.7821 5.29218 20.217 5.33434 20.4608 5.64635L19.931 6.11713C20.4608 5.64635 20.4606 5.64602 20.4608 5.64635L20.4619 5.6477L20.4631 5.64921L20.4658 5.65275L20.4727 5.66184C20.4779 5.6688 20.4844 5.67756 20.4921 5.68814C20.5075 5.70929 20.5275 5.73772 20.5515 5.77358C20.5995 5.84529 20.6635 5.94667 20.7379 6.07889C20.8868 6.34345 21.077 6.73092 21.2644 7.25038C21.6397 8.29107 22 9.85136 22 12.0002C22 14.1491 21.6397 15.7094 21.2644 16.7501C21.077 17.2695 20.8868 17.657 20.7379 17.9216C20.6635 18.0538 20.5995 18.1552 20.5515 18.2269C20.5275 18.2627 20.5075 18.2912 20.4921 18.3123C20.4844 18.3229 20.4779 18.3317 20.4727 18.3386L20.4658 18.3477L20.4631 18.3513L20.4619 18.3528C20.4616 18.3531 20.4608 18.3541 19.931 17.8833L20.4608 18.3541C20.217 18.6661 19.7821 18.7083 19.4895 18.4483C19.1983 18.1895 19.1578 17.729 19.3977 17.417C19.3983 17.4163 19.3994 17.4148 19.4009 17.4127C19.4058 17.406 19.4154 17.3925 19.4291 17.372C19.4565 17.3311 19.5003 17.2625 19.5552 17.1649C19.6649 16.9698 19.8195 16.6587 19.977 16.2221C20.2913 15.3508 20.6207 13.9695 20.6207 12.0002C20.6207 10.0309 20.2913 8.64968 19.977 7.77836C19.8195 7.34181 19.6649 7.03066 19.5552 6.8356C19.5003 6.73802 19.4565 6.66934 19.4291 6.62845C19.4154 6.608 19.4058 6.59449 19.4009 6.58778C19.3994 6.58561 19.3983 6.58416 19.3977 6.5834C19.3977 6.5834 19.3977 6.58341 19.3977 6.5834"
                fillRule="evenodd"
                initial={false}
                style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                transition={{ duration: 0.14, ease: 'easeOut' }}
            />
            <motion.g
                animate={{
                    opacity: level === 'mute' ? 1 : 0,
                    scale: level === 'mute' ? 1 : 0.6,
                }}
                fill="none"
                initial={false}
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth={2}
                style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
                transition={{ duration: 0.14, ease: 'easeOut' }}
            >
                <line x1="17.6" x2="21.4" y1="10.1" y2="13.9" />
                <line x1="21.4" x2="17.6" y1="10.1" y2="13.9" />
            </motion.g>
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
            className={clsx(styles.coverImage, imageClassName, {
                [styles.censored]: explicitBlurred,
            })}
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
            onLoad={() => onLoadingStateChange?.(true)}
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
                    isCoverLoading && styles.coverFrameLoading,
                    className,
                )}
                onContextMenu={onContextMenu}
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
                            onLoadingStateChange={(loaded) => {
                                setLoadedKey(loaded ? activeKey : null);
                            }}
                            placeholderIcon={placeholderIcon}
                            src={activeSrc}
                            useContainFit={useContainFit}
                        />
                        {motionCover?.enabled && (
                            <MotionCover
                                album={motionCover.album}
                                artist={motionCover.artist}
                                enabled={motionCover.enabled}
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
}

const FullscreenCoverArt = memo(({ onContextMenu }: FullscreenCoverArtProps) => {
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
});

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

const FullscreenVolume = memo(() => {
    const { t } = useTranslation();
    const volume = usePlayerVolume();
    const muted = usePlayerMuted();
    const volumeWheelStep = useVolumeWheelStep();
    const { mediaToggleMute, setVolume } = usePlayer();

    const [isHovered, setIsHovered] = useState(false);
    const [isDragging, setIsDragging] = useState(false);
    const [dragVolume, setDragVolume] = useState<null | number>(null);
    const trackRef = useRef<HTMLDivElement | null>(null);
    const fillRef = useRef<HTMLDivElement | null>(null);
    const lastSentRef = useRef(0);
    const commitTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);
    const dragVolRef = useRef<null | number>(null);
    const lastUiVolRef = useRef(-1);
    const dragCleanupRef = useRef<(() => void) | null>(null);

    useEffect(() => {
        return () => {
            dragCleanupRef.current?.();
            if (commitTimerRef.current !== null) {
                clearTimeout(commitTimerRef.current);
            }
        };
    }, []);

    const effectiveVolume = isDragging && dragVolume !== null ? dragVolume : muted ? 0 : volume;
    const roundedVolume = Math.round(effectiveVolume);
    const latestVolRef = useRef(effectiveVolume);
    latestVolRef.current = effectiveVolume;

    useLayoutEffect(() => {
        if (isDragging && fillRef.current && dragVolRef.current !== null) {
            fillRef.current.style.transform = `translate3d(${dragVolRef.current - 100}%, 0, 0)`;
        }
    }, [isDragging]);

    const commitVolume = useCallback(
        (nextPct: number, force = false) => {
            const clamped = Math.round(Math.min(100, Math.max(0, nextPct)));
            if (usePlayerStoreBase.getState().player.muted && clamped > 0) {
                mediaToggleMute();
            }

            const now = performance.now();
            const elapsed = now - lastSentRef.current;
            if (force || elapsed >= 40) {
                if (commitTimerRef.current !== null) {
                    clearTimeout(commitTimerRef.current);
                    commitTimerRef.current = null;
                }
                lastSentRef.current = now;
                setVolume(clamped);
            } else {
                if (commitTimerRef.current !== null) {
                    clearTimeout(commitTimerRef.current);
                }
                commitTimerRef.current = setTimeout(() => {
                    commitTimerRef.current = null;
                    lastSentRef.current = performance.now();
                    setVolume(clamped);
                }, 40 - elapsed);
            }
        },
        [mediaToggleMute, setVolume],
    );

    const handlePointerDown = useCallback(
        (e: ReactPointerEvent<HTMLDivElement>) => {
            e.stopPropagation();
            e.preventDefault();

            const target = e.currentTarget;
            const pointerId = e.pointerId;
            target.setPointerCapture?.(pointerId);

            // Cache track bounds on pointerdown to avoid layout reflows on every pointermove
            const rect = trackRef.current?.getBoundingClientRect();
            const pctFromPointer = (clientX: number): number => {
                if (!rect || rect.width === 0) return latestVolRef.current;
                return Math.min(1, Math.max(0, (clientX - rect.left) / rect.width)) * 100;
            };

            const initialVol = pctFromPointer(e.clientX);
            dragVolRef.current = initialVol;
            lastUiVolRef.current = Math.round(initialVol);
            setIsDragging(true);
            setDragVolume(initialVol);
            if (fillRef.current) {
                fillRef.current.style.transform = `translate3d(${initialVol - 100}%, 0, 0)`;
            }
            commitVolume(initialVol, true);

            const onPointerMove = (ev: PointerEvent) => {
                const nextVol = pctFromPointer(ev.clientX);
                dragVolRef.current = nextVol;
                if (fillRef.current) {
                    fillRef.current.style.transform = `translate3d(${nextVol - 100}%, 0, 0)`;
                }
                const nextRounded = Math.round(nextVol);
                if (nextRounded !== lastUiVolRef.current) {
                    lastUiVolRef.current = nextRounded;
                    setDragVolume(nextVol);
                }
                commitVolume(nextVol);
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
                const finalVol = pctFromPointer(ev.clientX);
                dragVolRef.current = null;
                lastUiVolRef.current = -1;
                setIsDragging(false);
                setDragVolume(null);
                cleanup();
                commitVolume(finalVol, true);
            };

            dragCleanupRef.current = cleanup;
            window.addEventListener('pointermove', onPointerMove);
            window.addEventListener('pointerup', onPointerUp);
            window.addEventListener('pointercancel', onPointerUp);
        },
        [commitVolume],
    );

    const handleKeyDown = useCallback(
        (e: KeyboardEvent<HTMLDivElement>) => {
            const step = 5;
            if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                e.preventDefault();
                e.stopPropagation();
                commitVolume(effectiveVolume + step, true);
            } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                e.preventDefault();
                e.stopPropagation();
                commitVolume(effectiveVolume - step, true);
            } else if (e.key === 'Home') {
                e.preventDefault();
                e.stopPropagation();
                commitVolume(0, true);
            } else if (e.key === 'End') {
                e.preventDefault();
                e.stopPropagation();
                commitVolume(100, true);
            }
        },
        [commitVolume, effectiveVolume],
    );

    const handleWheel = useCallback(
        (e: WheelEvent<HTMLDivElement>) => {
            e.stopPropagation();
            const delta = e.deltaY < 0 || e.deltaX < 0 ? volumeWheelStep : -volumeWheelStep;
            commitVolume((muted ? 0 : volume) + delta, true);
        },
        [commitVolume, muted, volume, volumeWheelStep],
    );

    const isActive = isHovered || isDragging;
    const volumeLevel: 'high' | 'low' | 'mute' =
        muted || roundedVolume === 0 ? 'mute' : roundedVolume < 40 ? 'low' : 'high';

    return (
        <div className={styles.volumeSection}>
            <div
                className={styles.volumePicker}
                onMouseEnter={() => setIsHovered(true)}
                onMouseLeave={() => setIsHovered(false)}
                onWheel={handleWheel}
            >
                <Tooltip label={muted ? t('player.muted') : `${roundedVolume}%`} openDelay={300}>
                    <button
                        aria-label={
                            muted
                                ? t('common.unmute', { defaultValue: 'Unmute' })
                                : t('player.mute')
                        }
                        className={styles.volumeIconButton}
                        onClick={(e) => {
                            e.stopPropagation();
                            mediaToggleMute();
                        }}
                        type="button"
                    >
                        <VolumeMorphIcon level={volumeLevel} />
                    </button>
                </Tooltip>

                <div
                    aria-label="Volume"
                    aria-valuemax={100}
                    aria-valuemin={0}
                    aria-valuenow={roundedVolume}
                    className={styles.sliderHitbox}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={handleKeyDown}
                    onPointerDown={handlePointerDown}
                    role="slider"
                    tabIndex={0}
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
                                styles.sliderFillVolume,
                                isActive && styles.sliderFillActive,
                                isDragging && styles.sliderFillDragging,
                            )}
                            ref={fillRef}
                            style={
                                isDragging
                                    ? undefined
                                    : { transform: `translate3d(${effectiveVolume - 100}%, 0, 0)` }
                            }
                        />
                    </motion.div>
                </div>
            </div>
        </div>
    );
});

FullscreenVolume.displayName = 'FullscreenVolume';

export const FullScreenPlayerImage = ({ layout = 'vertical' }: FullScreenPlayerImageProps) => {
    const currentSong = usePlayerSong();
    const horizontal = layout === 'horizontal';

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
                    <FullscreenCoverArt onContextMenu={handleContextMenu} />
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
                    <FullscreenTransportControls />
                    <FullscreenVolume />
                </motion.div>
            </motion.div>
        </div>
    );
};
