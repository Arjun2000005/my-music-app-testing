import clsx from 'clsx';
import isElectron from 'is-electron';
import { memo, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './motion-cover.module.css';

import {
    getMotionCoversEnabled,
    isSingleReleaseAlbum,
    setMotionCoversEnabledState,
    shouldKeepMotionCoverOnTrackChange,
} from '/@/renderer/components/motion-cover/motion-cover-state';
import { useRadioStore } from '/@/renderer/features/radio/hooks/use-radio-player';
import { subscribeCurrentTrack } from '/@/renderer/store/player.store';
import { useMotionCoverQuality, useVisualEffects } from '/@/renderer/store/settings.store';
import { logger } from '/@/renderer/utils/logger';
import { Icon } from '/@/shared/components/icon/icon';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';

interface MotionCoverProps {
    album?: null | string;
    albumId?: null | string;
    artist?: null | string;
    className?: string;
    enabled?: boolean;
    onAvailableChange?: (available: boolean) => void;
    paused?: boolean;
    title?: null | string;
}

type MotionCoverQuality = 'high' | 'low' | 'medium';

interface MotionCoverQuery {
    album?: null | string;
    albumId?: null | string;
    artist?: null | string;
    quality?: MotionCoverQuality;
    title?: null | string;
}

interface MotionCoverResult {
    source: string;
    tall: boolean;
    url: string;
}

interface MotionCoverToggleProps {
    className?: string;
    stopPropagation?: boolean;
    variant?: 'default' | 'fullscreen';
}

let trackSyncInitialized = false;
const COVER_FADE_SECONDS = 0.8;
const LOOP_LEAD_SECONDS = 0.075;

const lookupCache = new Map<string, Promise<MotionCoverResult | null>>();
const prefListeners = new Set<() => void>();

export function setMotionCoversEnabled(next: boolean): void {
    if (!setMotionCoversEnabledState(next)) {
        return;
    }
    for (const listener of prefListeners) {
        listener();
    }
}

export function useMotionCoverEnabled(): [boolean, () => void] {
    const enabled = useSyncExternalStore(subscribeMotionPref, readMotionEnabledPref, () => false);
    return [enabled, () => setMotionCoversEnabled(!enabled)];
}

function buildLookupKey(query: MotionCoverQuery): string {
    const albumId = query.albumId?.trim() || '';
    const quality = query.quality ?? 'medium';
    const isSingleScope =
        !query.album?.trim() || albumId.startsWith('album_') || isSingleReleaseAlbum(query.album);
    return isSingleScope
        ? `single|${quality}|${albumId}|${query.title || ''}|${query.artist || ''}|${query.album || ''}`
        : `release|${quality}|${albumId}|${query.title || ''}|${query.artist || ''}|${query.album || ''}`;
}

function ensureTrackChangeSync(): void {
    if (trackSyncInitialized) return;
    trackSyncInitialized = true;

    subscribeCurrentTrack(({ song }, { song: prevSong }) => {
        if (
            useRadioStore.getState().currentStreamUrl ||
            !shouldKeepMotionCoverOnTrackChange(prevSong, song)
        ) {
            setMotionCoversEnabled(false);
        }
    });

    useRadioStore.subscribe((state, prevState) => {
        if (state.currentStreamUrl && !prevState.currentStreamUrl) {
            setMotionCoversEnabled(false);
        }
    });
}

function fetchMotionCover(query: MotionCoverQuery): Promise<MotionCoverResult | null> {
    if (!isElectron() || !window.api?.artwork?.getMotionCover || !query.title || !query.artist) {
        return Promise.resolve(null);
    }
    const key = buildLookupKey(query);
    const cached = lookupCache.get(key);
    if (cached) return cached;

    if (lookupCache.size >= 200) {
        const oldest = lookupCache.keys().next().value;
        if (oldest) lookupCache.delete(oldest);
    }

    const request = window.api.artwork
        .getMotionCover({
            album: query.album || undefined,
            albumId: query.albumId || undefined,
            artist: query.artist,
            quality: query.quality,
            title: query.title,
        })
        .catch(() => null);
    lookupCache.set(key, request);
    return request;
}

function readMotionEnabledPref(): boolean {
    return getMotionCoversEnabled();
}

function startSeamlessLoop(
    first: HTMLVideoElement,
    second: HTMLVideoElement,
    fadeSeconds: number,
    onSwap: (active: HTMLVideoElement) => void,
): () => void {
    if (typeof first.requestVideoFrameCallback !== 'function') {
        first.loop = true;
        return () => {};
    }

    let active = first;
    let stopped = false;
    let switching = false;
    let fadeTimer: null | ReturnType<typeof setTimeout> = null;
    let fadeRafId: null | number = null;

    const restart = (video: HTMLVideoElement) => {
        video.currentTime = 0;
        video.play().catch(() => {});
    };

    const leadFor = (video: HTMLVideoElement) =>
        fadeSeconds > 0 && video.duration > fadeSeconds * 3 ? fadeSeconds + 0.2 : LOOP_LEAD_SECONDS;

    const watch = (video: HTMLVideoElement) => {
        const onFrame = (_now: number, meta: VideoFrameCallbackMetadata) => {
            if (stopped || active !== video) return;
            if (video.duration && meta.mediaTime >= video.duration - leadFor(video)) {
                handoff(video);
            } else {
                video.requestVideoFrameCallback(onFrame);
            }
        };
        video.requestVideoFrameCallback(onFrame);
    };

    const finish = (from: HTMLVideoElement, to: HTMLVideoElement) => {
        from.style.visibility = 'hidden';
        from.pause();
        from.currentTime = 0;
        to.style.transition = '';
        active = to;
        switching = false;
        onSwap(to);
        watch(to);
    };

    const handoff = (from: HTMLVideoElement) => {
        if (stopped || switching || active !== from) return;
        const to = from === first ? second : first;
        if (to.readyState < 2) {
            restart(from);
            return;
        }
        switching = true;
        const crossfade = leadFor(from) > LOOP_LEAD_SECONDS;
        to.style.zIndex = '1';
        from.style.zIndex = '0';
        if (crossfade) {
            to.style.transition = '';
            to.style.opacity = '0';
        }
        to.requestVideoFrameCallback(() => {
            if (stopped) return;
            to.style.visibility = 'visible';
            if (!crossfade) {
                finish(from, to);
                return;
            }
            fadeRafId = requestAnimationFrame(() => {
                fadeRafId = null;
                if (stopped) return;
                to.style.transition = `opacity ${fadeSeconds}s linear`;
                to.style.opacity = '1';
                fadeTimer = setTimeout(() => {
                    if (!stopped) finish(from, to);
                }, fadeSeconds * 1000);
            });
        });
        to.play().catch(() => {
            switching = false;
            to.style.opacity = '1';
            restart(from);
        });
    };

    const onEnded = (event: Event) => {
        handoff(event.currentTarget as HTMLVideoElement);
    };
    first.addEventListener('ended', onEnded);
    second.addEventListener('ended', onEnded);
    watch(first);

    return () => {
        stopped = true;
        if (fadeRafId !== null) cancelAnimationFrame(fadeRafId);
        if (fadeTimer) clearTimeout(fadeTimer);
        first.removeEventListener('ended', onEnded);
        second.removeEventListener('ended', onEnded);
    };
}

function subscribeMotionPref(listener: () => void): () => void {
    ensureTrackChangeSync();
    prefListeners.add(listener);
    return () => {
        prefListeners.delete(listener);
    };
}

function usePrefersReducedMotion(): boolean {
    const [reduced, setReduced] = useState(
        () =>
            typeof window !== 'undefined' &&
            Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches),
    );

    useEffect(() => {
        const query = window.matchMedia?.('(prefers-reduced-motion: reduce)');
        if (!query) return undefined;
        const onChange = (event: MediaQueryListEvent) => setReduced(event.matches);
        query.addEventListener('change', onChange);
        return () => query.removeEventListener('change', onChange);
    }, []);

    return reduced;
}

export const MotionCover = memo(
    ({
        album,
        albumId,
        artist,
        className,
        enabled = true,
        onAvailableChange,
        paused = false,
        title,
    }: MotionCoverProps) => {
        const prefersReducedMotion = usePrefersReducedMotion();
        const visualEffects = useVisualEffects();
        const quality = useMotionCoverQuality();
        const pausedRef = useRef(paused);
        pausedRef.current = paused;
        const lookupKey =
            visualEffects && title && artist && isElectron()
                ? buildLookupKey({ album, albumId, artist, quality, title })
                : '';

        const [lookup, setLookup] = useState<{ key: string; result: MotionCoverResult | null }>({
            key: '',
            result: null,
        });
        const [readyUrl, setReadyUrl] = useState<null | string>(null);

        const firstRef = useRef<HTMLVideoElement | null>(null);
        const secondRef = useRef<HTMLVideoElement | null>(null);
        const activeVideoRef = useRef<HTMLVideoElement | null>(null);

        useEffect(() => {
            if (!lookupKey) return undefined;
            let cancelled = false;
            fetchMotionCover({ album, albumId, artist, quality, title }).then((result) => {
                if (!cancelled) {
                    setLookup({ key: lookupKey, result });
                }
            });
            return () => {
                cancelled = true;
            };
        }, [album, albumId, artist, lookupKey, quality, title]);

        const availableClip =
            visualEffects && lookupKey && lookup.key === lookupKey ? lookup.result : null;
        const clip = visualEffects && enabled && !prefersReducedMotion ? availableClip : null;
        const ready = Boolean(clip && readyUrl === clip.url);

        useEffect(() => {
            onAvailableChange?.(Boolean(availableClip));
        }, [availableClip, onAvailableChange]);

        useEffect(() => {
            const first = firstRef.current;
            const second = secondRef.current;
            activeVideoRef.current = first;
            if (!clip || clip.tall || !first || !second) return undefined;
            return startSeamlessLoop(first, second, COVER_FADE_SECONDS, (nextActive) => {
                activeVideoRef.current = nextActive;
            });
        }, [clip]);

        useEffect(() => {
            if (!clip) return undefined;
            const syncPlayback = () => {
                const video = activeVideoRef.current;
                if (!video) return;
                if (document.hidden || pausedRef.current) {
                    video.pause();
                } else {
                    video.play().catch(() => {});
                }
            };
            syncPlayback();
            document.addEventListener('visibilitychange', syncPlayback);
            return () => document.removeEventListener('visibilitychange', syncPlayback);
        }, [clip, paused]);

        if (!clip) return null;

        if (clip.tall) {
            return (
                <video
                    autoPlay={!document.hidden && !paused}
                    className={clsx(styles.motionLayer, styles.motionVideo, className)}
                    disablePictureInPicture
                    key={clip.url}
                    loop
                    muted
                    onError={() => {
                        logger.warn('Motion cover video playback failed', {
                            source: clip.source,
                            url: clip.url,
                        });
                        setLookup({ key: lookupKey, result: null });
                    }}
                    onPlaying={() => setReadyUrl(clip.url)}
                    playsInline
                    preload="auto"
                    ref={firstRef}
                    src={clip.url}
                    style={{ opacity: ready ? 1 : 0 }}
                />
            );
        }

        const baseProps = {
            className: styles.motionVideo,
            disablePictureInPicture: true,
            muted: true,
            onError: () => {
                logger.warn('Motion cover video playback failed', {
                    source: clip.source,
                    url: clip.url,
                });
                setLookup({ key: lookupKey, result: null });
            },
            playsInline: true,
            preload: 'auto' as const,
            src: clip.url,
        };

        return (
            <div
                aria-hidden="true"
                className={clsx(styles.motionLayer, className)}
                key={clip.url}
                style={{ opacity: ready ? 1 : 0 }}
            >
                <video
                    {...baseProps}
                    autoPlay={!document.hidden && !paused}
                    onPlaying={() => setReadyUrl(clip.url)}
                    ref={firstRef}
                />
                <video
                    {...baseProps}
                    aria-hidden="true"
                    ref={secondRef}
                    style={{ visibility: 'hidden' }}
                />
            </div>
        );
    },
);

MotionCover.displayName = 'MotionCover';

export const MotionCoverToggle = memo(
    ({ className, stopPropagation = false, variant = 'default' }: MotionCoverToggleProps) => {
        const { t } = useTranslation();
        const visualEffects = useVisualEffects();
        const [motionCoversEnabled, toggleMotionCovers] = useMotionCoverEnabled();

        if (!visualEffects) {
            return null;
        }

        const label = motionCoversEnabled
            ? t('player.animatedCoversOn', 'Animated covers: On')
            : t('player.animatedCoversOff', 'Animated covers: Off');

        return (
            <Tooltip label={label} openDelay={300}>
                <button
                    aria-label={t('player.animatedCovers', 'Animated covers')}
                    aria-pressed={motionCoversEnabled}
                    className={clsx(
                        styles.motionToggle,
                        variant === 'fullscreen'
                            ? styles.motionToggleFullscreen
                            : styles.motionToggleThemed,
                        motionCoversEnabled && styles.motionToggleActive,
                        className,
                    )}
                    onClick={(e) => {
                        if (stopPropagation) {
                            e.stopPropagation();
                        }
                        toggleMotionCovers();
                    }}
                    type="button"
                >
                    <Icon icon="related" size={variant === 'fullscreen' ? 18 : 14} />
                </button>
            </Tooltip>
        );
    },
);

MotionCoverToggle.displayName = 'MotionCoverToggle';
