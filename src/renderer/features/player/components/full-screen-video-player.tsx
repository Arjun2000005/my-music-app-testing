import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import formatDuration from 'format-duration';
import { motion } from 'motion/react';
import {
    MouseEvent as ReactMouseEvent,
    PointerEvent as ReactPointerEvent,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router';

import styles from './full-screen-video-player.module.css';

import { EchoVideoFormat, getEchoVideoStreamUrl } from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { JoinedArtists } from '/@/renderer/features/albums/components/joined-artists';
import { FullscreenVolumeControl } from '/@/renderer/features/player/components/fullscreen-volume-control';
import { PlayPauseMorphIcon } from '/@/renderer/features/player/components/play-pause-morph-icon';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import {
    useCurrentServerId,
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
    usePlayerProperties,
    usePlayerSong,
    usePlayerStatus,
    useShowFavorites,
} from '/@/renderer/store';
import { setTimestamp, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import { Icon } from '/@/shared/components/icon/icon';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { LibraryItem } from '/@/shared/types/domain-types';
import { PlayerStatus } from '/@/shared/types/types';
import { resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

const HUD_IDLE_MS = 1000;
const STALL_DOWNGRADE_MS = 3800;

function formatQualityDetails(format: EchoVideoFormat): string {
    const parts: string[] = [];
    if (format.fps && format.fps >= 48) {
        parts.push(`${format.fps}fps`);
    }
    if (format.bitrate > 0) {
        parts.push(`${(format.bitrate / 1_000_000).toFixed(1)} Mbps`);
    }
    parts.push(format.container.toUpperCase());
    return parts.join(' · ');
}

function formatResolutionBadge(height: number): null | string {
    if (height >= 2160) return '4K';
    if (height >= 1440) return 'QHD';
    if (height >= 720) return 'HD';
    return null;
}

function getPreferredAutoMaxHeight(autoCapHeight: null | number): number {
    if (autoCapHeight) return autoCapHeight;
    if (typeof navigator !== 'undefined') {
        const downlink = (navigator as unknown as { connection?: { downlink?: number } }).connection
            ?.downlink;
        if (typeof downlink === 'number' && downlink > 0) {
            if (downlink < 2.2) return 480;
            if (downlink < 5.5) return 720;
        }
    }
    return 1080;
}

function selectVideoFormat(
    formats: EchoVideoFormat[],
    qualityPreference: string,
    autoCapHeight: null | number,
): EchoVideoFormat | null {
    if (!formats.length) return null;

    if (qualityPreference !== 'auto') {
        const exact = formats.find((f) => f.qualityLabel === qualityPreference);
        if (exact) return exact;

        const targetHeight = parseInt(qualityPreference, 10);
        if (Number.isFinite(targetHeight) && targetHeight > 0) {
            const atOrBelow = formats.find((f) => f.height <= targetHeight);
            if (atOrBelow) return atOrBelow;
        }
        return formats[formats.length - 1] || formats[0];
    }

    const capHeight = getPreferredAutoMaxHeight(autoCapHeight);
    const adaptiveCandidate = formats.find((f) => f.height <= capHeight);
    return adaptiveCandidate || formats[formats.length - 1] || formats[0];
}

export const FullScreenVideoPlayer = () => {
    const { t } = useTranslation();
    const location = useLocation();
    const currentSong = usePlayerSong();
    const currentServerId = useCurrentServerId();
    const playerStatus = usePlayerStatus();
    const { speed } = usePlayerProperties();
    const showFavorites = useShowFavorites();
    const setFavorite = useSetFavorite();
    const { mediaNext, mediaPrevious, mediaSeekToTimestamp, mediaTogglePlayPause } = usePlayer();

    const videoQuality = useFullScreenPlayerStore((state) => state.videoQuality);
    const { setStore } = useFullScreenPlayerStoreActions();

    const videoRef = useRef<HTMLVideoElement | null>(null);
    const progressRowRef = useRef<HTMLDivElement | null>(null);
    const progressFillRef = useRef<HTMLDivElement | null>(null);
    const progressThumbRef = useRef<HTMLDivElement | null>(null);
    const progressBufferedRef = useRef<HTMLDivElement | null>(null);
    const qualityMenuRef = useRef<HTMLDivElement | null>(null);
    const hudTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);
    const bufferTimerRef = useRef<null | ReturnType<typeof setTimeout>>(null);
    const initialPathRef = useRef<null | string>(null);
    const mountedAtRef = useRef<number>(0);
    const lastPointerPosRef = useRef<null | { x: number; y: number }>(null);

    const playerStatusRef = useRef(playerStatus);
    const speedRef = useRef(speed || 1);
    const clockRef = useRef({
        perfNow: 0,
        storeSec: 0,
    });

    const [hudVisible, setHudVisible] = useState(false);
    const hudVisibleRef = useRef(false);
    const [isVolumeDragging, setIsVolumeDragging] = useState(false);
    const isVolumeDraggingRef = useRef(false);
    const [qualityMenuOpen, setQualityMenuOpen] = useState(false);
    const [fitCover, setFitCover] = useState(false);
    const [hasFirstFrame, setHasFirstFrame] = useState(false);
    const [isBuffering, setIsBuffering] = useState(false);
    const [isSwitchingQuality, setIsSwitchingQuality] = useState(false);
    const [autoCapHeight, setAutoCapHeight] = useState<null | number>(null);
    const [displaySec, setDisplaySec] = useState(() =>
        Math.floor(useTimestampStoreBase.getState().timestamp),
    );
    const [scrubState, setScrubState] = useState<{
        active: boolean;
        hoverLeftPct: null | number;
        hoverSec: number;
        scrubSec: number;
    }>({
        active: false,
        hoverLeftPct: null,
        hoverSec: 0,
        scrubSec: 0,
    });
    const isScrubbingRef = useRef(false);
    const scrubSecRef = useRef(0);

    const songId = currentSong?.id || '';
    const youtubeVideoId =
        currentSong?._serverId === SERVER_ID_ECHO ? resolveSongVideoId(currentSong) : undefined;
    const streamTargetId = youtubeVideoId || songId;

    const streamInfoQuery = useQuery(
        songsQueries.streamInfo({
            enabled: Boolean(currentSong?._isVideo && streamTargetId),
            id: streamTargetId,
            serverId: currentSong?._serverId || SERVER_ID_ECHO,
            video: true,
        }),
    );

    const videoFormats = useMemo(
        () => streamInfoQuery.data?.videoFormats || [],
        [streamInfoQuery.data?.videoFormats],
    );

    const selectedFormat = useMemo(
        () => selectVideoFormat(videoFormats, videoQuality, autoCapHeight),
        [autoCapHeight, videoFormats, videoQuality],
    );

    const videoSrc = useMemo(() => {
        if (!streamTargetId || !selectedFormat) return '';
        return getEchoVideoStreamUrl(streamTargetId, selectedFormat.itag);
    }, [selectedFormat, streamTargetId]);

    const songDurationSec = useMemo(() => {
        const raw = currentSong?.duration || streamInfoQuery.data?.duration || 0;
        if (!raw || raw <= 0) return 0;
        return raw > 1000 ? raw / 1000 : raw;
    }, [currentSong?.duration, streamInfoQuery.data?.duration]);

    const songDurationSecRef = useRef(songDurationSec);
    useEffect(() => {
        songDurationSecRef.current = songDurationSec;
    }, [songDurationSec]);

    useEffect(() => {
        playerStatusRef.current = playerStatus;
    }, [playerStatus]);

    useEffect(() => {
        speedRef.current = speed || 1;
    }, [speed]);

    const getLiveAudioTime = useCallback(() => {
        const { perfNow, storeSec } = clockRef.current;
        if (playerStatusRef.current !== PlayerStatus.PLAYING || perfNow <= 0) {
            return storeSec;
        }
        const elapsed = Math.max(0, (performance.now() - perfNow) / 1000) * speedRef.current;
        const maxDur = songDurationSecRef.current;
        const estimated = storeSec + elapsed;
        return maxDur > 0 ? Math.min(maxDur, estimated) : estimated;
    }, []);

    // Close overlay cleanly on route change (e.g. clicking an artist link in top metadata)
    useEffect(() => {
        if (initialPathRef.current !== null && initialPathRef.current !== location.pathname) {
            setStore({ videoExpanded: false });
        }
        initialPathRef.current = location.pathname;
    }, [location.pathname, setStore]);

    // Reset transient video load states when track switches
    useEffect(() => {
        setHasFirstFrame(false);
        setIsBuffering(false);
        setIsSwitchingQuality(false);
        setAutoCapHeight(null);
        setQualityMenuOpen(false);
        clockRef.current = {
            perfNow: performance.now(),
            storeSec: useTimestampStoreBase.getState().timestamp,
        };
        setDisplaySec(Math.floor(useTimestampStoreBase.getState().timestamp));
    }, [currentSong?._uniqueId, streamTargetId]);

    // Track live timestamp store updates without re-rendering full component
    useEffect(() => {
        const unsubscribe = useTimestampStoreBase.subscribe(
            (state) => state.timestamp,
            (ts) => {
                clockRef.current = {
                    perfNow: performance.now(),
                    storeSec: ts,
                };
                if (!isScrubbingRef.current) {
                    const floored = Math.floor(ts);
                    setDisplaySec((prev) => (prev !== floored ? floored : prev));
                }
            },
        );
        return unsubscribe;
    }, []);

    // Auto-step down from 1080p -> 720p -> 480p if 'auto' mode stalls before first frame
    useEffect(() => {
        if (
            videoQuality !== 'auto' ||
            hasFirstFrame ||
            !selectedFormat ||
            selectedFormat.height <= 480
        ) {
            return undefined;
        }

        const fallbackTimer = setTimeout(() => {
            if (selectedFormat.height > 720 && videoFormats.some((f) => f.height <= 720)) {
                setAutoCapHeight(720);
            } else if (selectedFormat.height > 480 && videoFormats.some((f) => f.height <= 480)) {
                setAutoCapHeight(480);
            }
        }, STALL_DOWNGRADE_MS);

        return () => clearTimeout(fallbackTimer);
    }, [hasFirstFrame, selectedFormat, videoFormats, videoQuality]);

    const scheduleHudHide = useCallback(() => {
        if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
        if (!qualityMenuOpen && !isScrubbingRef.current && !isVolumeDraggingRef.current) {
            hudTimerRef.current = setTimeout(() => {
                hudVisibleRef.current = false;
                setHudVisible(false);
            }, HUD_IDLE_MS);
        }
    }, [qualityMenuOpen]);

    const wakeHud = useCallback(() => {
        hudVisibleRef.current = true;
        setHudVisible(true);
        scheduleHudHide();
    }, [scheduleHudHide]);

    const handleVolumeDraggingChange = useCallback((dragging: boolean) => {
        isVolumeDraggingRef.current = dragging;
        setIsVolumeDragging(dragging);
    }, []);

    useEffect(() => {
        mountedAtRef.current = performance.now();

        const onWindowMouseMove = (e: MouseEvent) => {
            const last = lastPointerPosRef.current;
            const moved =
                !last ||
                last.x !== e.clientX ||
                last.y !== e.clientY ||
                e.movementX !== 0 ||
                e.movementY !== 0;
            lastPointerPosRef.current = { x: e.clientX, y: e.clientY };

            if (
                !last &&
                performance.now() - mountedAtRef.current < 80 &&
                !e.movementX &&
                !e.movementY
            ) {
                return;
            }
            if (!moved) {
                return;
            }
            wakeHud();
        };

        window.addEventListener('mousemove', onWindowMouseMove, { passive: true });
        return () => window.removeEventListener('mousemove', onWindowMouseMove);
    }, [wakeHud]);

    useEffect(() => {
        if (qualityMenuOpen || scrubState.active || isVolumeDragging) {
            if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
            return undefined;
        }
        if (hudVisibleRef.current) {
            scheduleHudHide();
        }
        return () => {
            if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
        };
    }, [isVolumeDragging, qualityMenuOpen, scrubState.active, scheduleHudHide]);

    // Close quality popover when clicking outside it
    useEffect(() => {
        if (!qualityMenuOpen) return undefined;
        const onDocMouseDown = (event: MouseEvent) => {
            if (qualityMenuRef.current && !qualityMenuRef.current.contains(event.target as Node)) {
                setQualityMenuOpen(false);
            }
        };
        document.addEventListener('mousedown', onDocMouseDown);
        return () => document.removeEventListener('mousedown', onDocMouseDown);
    }, [qualityMenuOpen]);

    const handleCloseVideo = useCallback(() => {
        if (qualityMenuOpen) {
            setQualityMenuOpen(false);
            return;
        }
        setStore({ videoExpanded: false });
    }, [qualityMenuOpen, setStore]);

    useHotkeys([['Escape', handleCloseVideo]]);

    // Sync muted HTMLVideoElement strictly to active Feishin audio position & playback status
    useEffect(() => {
        const video = videoRef.current;
        if (!video || !videoSrc) return undefined;

        const clearBufferTimer = () => {
            if (bufferTimerRef.current) {
                clearTimeout(bufferTimerRef.current);
                bufferTimerRef.current = null;
            }
        };

        const syncToLiveAudio = (forceSnap: boolean) => {
            if (!video || video.readyState < 1) return;
            const liveAudio = getLiveAudioTime();
            const safeMax =
                Number.isFinite(video.duration) && video.duration > 0.2
                    ? video.duration - 0.1
                    : undefined;
            const targetTime = safeMax !== undefined ? Math.min(safeMax, liveAudio) : liveAudio;
            const drift = targetTime - video.currentTime;

            if ((forceSnap || Math.abs(drift) > 0.4) && !video.seeking) {
                video.currentTime = Math.max(
                    0,
                    targetTime + (playerStatusRef.current === PlayerStatus.PLAYING ? 0.04 : 0),
                );
                video.playbackRate = speedRef.current;
            } else if (
                playerStatusRef.current === PlayerStatus.PLAYING &&
                Math.abs(drift) > 0.06 &&
                !video.seeking
            ) {
                const factor = Math.max(0.92, Math.min(1.08, 1 + drift * 0.45));
                video.playbackRate = speedRef.current * factor;
            } else if (video.playbackRate !== speedRef.current) {
                video.playbackRate = speedRef.current;
            }
        };

        const handleLoadedMetadata = () => {
            syncToLiveAudio(true);
        };

        const handleReadyToRender = () => {
            clearBufferTimer();
            setIsBuffering(false);
            setIsSwitchingQuality(false);
            syncToLiveAudio(false);
            setHasFirstFrame(true);
            if (playerStatusRef.current === PlayerStatus.PLAYING) {
                void video.play().catch(() => {});
            } else {
                video.pause();
            }
        };

        const handleSeeked = () => {
            clearBufferTimer();
            setIsBuffering(false);
            setIsSwitchingQuality(false);
            setHasFirstFrame(true);
            if (playerStatusRef.current === PlayerStatus.PLAYING && video.paused) {
                void video.play().catch(() => {});
            }
        };

        const handleWaiting = () => {
            clearBufferTimer();
            bufferTimerRef.current = setTimeout(() => {
                setIsBuffering(true);
            }, 350);
        };

        const handlePlaying = () => {
            clearBufferTimer();
            setIsBuffering(false);
            setIsSwitchingQuality(false);
            setHasFirstFrame(true);
        };

        video.addEventListener('loadedmetadata', handleLoadedMetadata);
        video.addEventListener('canplay', handleReadyToRender);
        video.addEventListener('loadeddata', handleReadyToRender);
        video.addEventListener('seeked', handleSeeked);
        video.addEventListener('waiting', handleWaiting);
        video.addEventListener('playing', handlePlaying);

        if (video.readyState >= 2) {
            handleReadyToRender();
        }

        const driftInterval = setInterval(() => {
            if (isScrubbingRef.current) return;
            syncToLiveAudio(false);
            if (
                playerStatusRef.current === PlayerStatus.PLAYING &&
                video.paused &&
                video.readyState >= 2
            ) {
                void video.play().catch(() => {});
            } else if (playerStatusRef.current !== PlayerStatus.PLAYING && !video.paused) {
                video.pause();
            }

            // Update buffered indicator bar only when HUD is visible
            if (
                hudVisibleRef.current &&
                !document.hidden &&
                progressBufferedRef.current &&
                video.buffered.length > 0 &&
                songDurationSecRef.current > 0
            ) {
                const live = getLiveAudioTime();
                let bufferedEnd = 0;
                for (let i = 0; i < video.buffered.length; i += 1) {
                    const start = video.buffered.start(i);
                    const end = video.buffered.end(i);
                    if (live >= start - 1 && live <= end + 1) {
                        bufferedEnd = Math.max(bufferedEnd, end);
                    }
                }
                const pct = Math.max(0, Math.min(1, bufferedEnd / songDurationSecRef.current));
                progressBufferedRef.current.style.transform = `scaleX(${pct})`;
            }
        }, 250);

        return () => {
            clearInterval(driftInterval);
            clearBufferTimer();
            video.removeEventListener('loadedmetadata', handleLoadedMetadata);
            video.removeEventListener('canplay', handleReadyToRender);
            video.removeEventListener('loadeddata', handleReadyToRender);
            video.removeEventListener('seeked', handleSeeked);
            video.removeEventListener('waiting', handleWaiting);
            video.removeEventListener('playing', handlePlaying);
        };
    }, [getLiveAudioTime, videoSrc]);

    // React immediately to Play / Pause toggles
    useEffect(() => {
        const video = videoRef.current;
        if (!video || !videoSrc) return;
        if (playerStatus === PlayerStatus.PLAYING) {
            if (video.readyState >= 2) {
                const drift = getLiveAudioTime() - video.currentTime;
                if (Math.abs(drift) > 0.35 && !video.seeking) {
                    video.currentTime = Math.max(0, getLiveAudioTime() + 0.04);
                }
                void video.play().catch(() => {});
            }
        } else {
            video.pause();
            const pausedAt = useTimestampStoreBase.getState().timestamp;
            if (
                video.readyState >= 2 &&
                Math.abs(pausedAt - video.currentTime) > 0.25 &&
                !video.seeking
            ) {
                video.currentTime = Math.max(0, pausedAt);
            }
        }
    }, [getLiveAudioTime, playerStatus, videoSrc]);

    // 60fps progress bar sweep using GPU transform without causing React re-renders
    useEffect(() => {
        let rafId: null | number = null;

        const stopRaf = () => {
            if (rafId !== null) {
                cancelAnimationFrame(rafId);
                rafId = null;
            }
        };

        const updateProgressVisual = () => {
            rafId = null;
            const total = songDurationSecRef.current;
            const current = isScrubbingRef.current ? scrubSecRef.current : getLiveAudioTime();
            const ratio = total > 0 ? Math.max(0, Math.min(1, current / total)) : 0;

            if (progressFillRef.current) {
                progressFillRef.current.style.transform = `scaleX(${ratio})`;
            }
            if (progressThumbRef.current) {
                progressThumbRef.current.style.transform = `translate3d(${ratio * 100}%, 0, 0)`;
            }

            if (
                hudVisibleRef.current &&
                !document.hidden &&
                (playerStatus === PlayerStatus.PLAYING || isScrubbingRef.current)
            ) {
                rafId = requestAnimationFrame(updateProgressVisual);
            }
        };

        const syncVisibility = () => {
            if (document.hidden || !hudVisibleRef.current) {
                stopRaf();
                return;
            }
            if (rafId === null) {
                updateProgressVisual();
            }
        };

        document.addEventListener('visibilitychange', syncVisibility);
        if (!document.hidden && hudVisible) {
            updateProgressVisual();
        } else {
            stopRaf();
        }

        return () => {
            document.removeEventListener('visibilitychange', syncVisibility);
            stopRaf();
        };
    }, [getLiveAudioTime, hudVisible, playerStatus, scrubState.active, songDurationSec]);

    // Cleanup timers on unmount
    useEffect(() => {
        return () => {
            if (hudTimerRef.current) clearTimeout(hudTimerRef.current);
            if (bufferTimerRef.current) clearTimeout(bufferTimerRef.current);
        };
    }, []);

    const getSeekMetrics = useCallback((clientX: number) => {
        const el = progressRowRef.current;
        const dur = songDurationSecRef.current;
        if (!el || dur <= 0) return { pct: 0, sec: 0 };
        const rect = el.getBoundingClientRect();
        const pct = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
        return { pct, sec: pct * dur };
    }, []);

    const commitSeek = useCallback(
        (targetSec: number) => {
            clockRef.current = {
                perfNow: performance.now(),
                storeSec: targetSec,
            };
            setTimestamp(targetSec);
            mediaSeekToTimestamp(targetSec);
            setDisplaySec(Math.floor(targetSec));
            const video = videoRef.current;
            if (video && video.readyState >= 1) {
                video.currentTime = Math.max(0, targetSec);
            }
        },
        [mediaSeekToTimestamp],
    );

    const handleProgressPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        isScrubbingRef.current = true;
        const { pct, sec } = getSeekMetrics(e.clientX);
        scrubSecRef.current = sec;
        setScrubState({
            active: true,
            hoverLeftPct: pct * 100,
            hoverSec: sec,
            scrubSec: sec,
        });
    };

    const handleProgressPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
        const { pct, sec } = getSeekMetrics(e.clientX);
        if (isScrubbingRef.current) {
            scrubSecRef.current = sec;
            setScrubState({
                active: true,
                hoverLeftPct: pct * 100,
                hoverSec: sec,
                scrubSec: sec,
            });
        } else {
            setScrubState((prev) => ({
                ...prev,
                hoverLeftPct: pct * 100,
                hoverSec: sec,
            }));
        }
    };

    const handleProgressPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
        if (!isScrubbingRef.current) return;
        const { sec } = getSeekMetrics(e.clientX);
        isScrubbingRef.current = false;
        setScrubState((prev) => ({ ...prev, active: false }));
        commitSeek(sec);
    };

    const handleStageClick = (e: ReactMouseEvent<HTMLDivElement>) => {
        if ((e.target as HTMLElement).closest('[data-video-hud]')) return;
        if (qualityMenuOpen) {
            setQualityMenuOpen(false);
        }
    };

    const handleSelectQuality = (nextQuality: string) => {
        if (nextQuality !== videoQuality) {
            setIsSwitchingQuality(true);
            setAutoCapHeight(null);
            setStore({ videoQuality: nextQuality });
        }
        setQualityMenuOpen(false);
        wakeHud();
    };

    const handleToggleFavorite = () => {
        if (!currentSong?.id || !showFavorites) return;
        setFavorite(
            currentSong._serverId || currentServerId || '',
            [currentSong.id],
            LibraryItem.SONG,
            !currentSong.userFavorite,
        );
    };

    const posterSrc =
        currentSong?.imageUrl ||
        (streamTargetId ? `https://i.ytimg.com/vi/${streamTargetId}/maxresdefault.jpg` : '');

    const activeQualityText = useMemo(() => {
        if (!selectedFormat) return 'Auto';
        if (videoQuality === 'auto') {
            return `Auto · ${selectedFormat.qualityLabel}`;
        }
        return selectedFormat.qualityLabel;
    }, [selectedFormat, videoQuality]);

    const activeResolutionBadge = selectedFormat
        ? formatResolutionBadge(selectedFormat.height)
        : null;

    const activeTimeFormatted = formatDuration(
        (scrubState.active ? scrubState.scrubSec : displaySec) * 1000,
    );
    const totalTimeFormatted = formatDuration(songDurationSec * 1000);

    return (
        <motion.div
            animate={{ opacity: 1 }}
            className={clsx(styles.backdrop, !hudVisible && styles.cursorHidden)}
            exit={{ opacity: 0 }}
            initial={{ opacity: 0 }}
            onClick={handleStageClick}
            onDoubleClick={() => setFitCover((prev) => !prev)}
            onMouseLeave={() => {
                lastPointerPosRef.current = null;
            }}
            transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
        >
            {/* Soft poster artwork while video decodes frame 1 */}
            {posterSrc && (
                <div
                    className={clsx(styles.posterLayer, hasFirstFrame && styles.posterLayerHidden)}
                >
                    <img alt="" className={styles.posterBlur} src={posterSrc} />
                    <img
                        alt=""
                        className={clsx(styles.posterSharp, fitCover && styles.posterSharpCover)}
                        src={posterSrc}
                    />
                </div>
            )}

            {/* Video viewport */}
            <div className={styles.videoStage}>
                {videoSrc && (
                    <video
                        className={clsx(
                            styles.videoElement,
                            hasFirstFrame && styles.videoElementVisible,
                            fitCover && styles.videoElementCover,
                        )}
                        key={streamTargetId}
                        muted
                        onError={() => {
                            if (selectedFormat && selectedFormat.height > 480) {
                                const lower = videoFormats.find(
                                    (f) => f.height < selectedFormat.height,
                                );
                                if (lower) {
                                    setAutoCapHeight(lower.height);
                                    if (videoQuality !== 'auto') {
                                        setStore({ videoQuality: lower.qualityLabel });
                                    }
                                    return;
                                }
                            }
                            setIsBuffering(false);
                            setIsSwitchingQuality(false);
                        }}
                        playsInline
                        preload="auto"
                        ref={videoRef}
                        src={videoSrc}
                    />
                )}
            </div>

            {/* Buffering status pill */}
            {(isBuffering || (!hasFirstFrame && streamInfoQuery.isLoading)) && (
                <div className={styles.centerBuffer}>
                    <div className={styles.bufferPill}>
                        <Spinner />
                        <span>
                            {isSwitchingQuality
                                ? t('player.switchingQuality', 'Switching quality...')
                                : t('common.loading', 'Loading...')}
                        </span>
                    </div>
                </div>
            )}

            {/* Cinema HUD - visible only while moving mouse, hides after 1s idle */}
            <div className={clsx(styles.hudOverlay, !hudVisible && styles.hudOverlayHidden)}>
                {/* Top bar */}
                <div className={styles.topBar} data-video-hud="true">
                    <div className={styles.topBarLeft}>
                        {currentSong && (
                            <div className={styles.metaStack}>
                                <h2 className={styles.videoTitle} title={currentSong.name}>
                                    {currentSong.name}
                                </h2>
                                <div className={styles.videoSubtitle}>
                                    <JoinedArtists
                                        artistName={currentSong.artistName || ''}
                                        artists={currentSong.artists || []}
                                        linkProps={{ fw: 500, isMuted: false, size: 'sm' }}
                                        rootTextProps={{ fw: 500, isMuted: true, size: 'sm' }}
                                    />
                                </div>
                            </div>
                        )}
                    </div>

                    <div className={styles.topBarRight}>
                        {showFavorites && currentSong?.id && (
                            <button
                                aria-label={t('action.toggleFavorite', 'Favorite')}
                                className={clsx(
                                    styles.iconCircleBtn,
                                    currentSong.userFavorite && styles.iconCircleBtnActive,
                                )}
                                onClick={handleToggleFavorite}
                                type="button"
                            >
                                <Icon
                                    color={currentSong.userFavorite ? 'favorite' : undefined}
                                    icon="favorite"
                                    size={18}
                                />
                            </button>
                        )}
                        <button
                            aria-label={t('player.toggleVideoFit', 'Toggle Fit / Fill')}
                            className={clsx(
                                styles.iconCircleBtn,
                                fitCover && styles.iconCircleBtnActive,
                            )}
                            onClick={() => setFitCover((prev) => !prev)}
                            title={
                                fitCover
                                    ? t('player.videoFitContain', 'Fit to screen')
                                    : t('player.videoFitCover', 'Fill screen')
                            }
                            type="button"
                        >
                            <Icon icon={fitCover ? 'shrink' : 'expand'} size={17} />
                        </button>
                        <button
                            aria-label={t('common.close', 'Close')}
                            className={styles.iconCircleBtn}
                            onClick={() => setStore({ videoExpanded: false })}
                            title={t('common.close', 'Close')}
                            type="button"
                        >
                            <Icon icon="x" size={18} />
                        </button>
                    </div>
                </div>

                {/* Bottom cinema bar */}
                <div className={styles.bottomBar} data-video-hud="true">
                    {/* Interactive Seek Bar */}
                    <div
                        className={clsx(
                            styles.progressRow,
                            scrubState.active && styles.progressRowDragging,
                        )}
                        onPointerCancel={handleProgressPointerUp}
                        onPointerDown={handleProgressPointerDown}
                        onPointerLeave={() =>
                            !isScrubbingRef.current &&
                            setScrubState((prev) => ({ ...prev, hoverLeftPct: null }))
                        }
                        onPointerMove={handleProgressPointerMove}
                        onPointerUp={handleProgressPointerUp}
                        ref={progressRowRef}
                    >
                        <div className={styles.progressTrack}>
                            <div className={styles.progressBuffered} ref={progressBufferedRef} />
                            <div className={styles.progressFill} ref={progressFillRef} />
                            <div className={styles.progressThumbPositioner} ref={progressThumbRef}>
                                <div className={styles.progressThumb} />
                            </div>
                        </div>

                        {scrubState.hoverLeftPct !== null && songDurationSec > 0 && (
                            <div
                                className={styles.hoverTooltip}
                                style={{ left: `${scrubState.hoverLeftPct}%` }}
                            >
                                {formatDuration(scrubState.hoverSec * 1000)}
                            </div>
                        )}
                    </div>

                    <div className={styles.controlsRow}>
                        <div className={styles.controlsLeft}>
                            <FullscreenVolumeControl
                                compact
                                onDraggingChange={handleVolumeDraggingChange}
                                onInteract={wakeHud}
                            />

                            <div className={styles.timeReadout}>
                                <span>{activeTimeFormatted}</span>
                                <span className={styles.timeReadoutMuted}>
                                    {' / '}
                                    {totalTimeFormatted}
                                </span>
                            </div>
                        </div>

                        <div className={styles.controlsCenter}>
                            <button
                                aria-label={t('player.previous')}
                                className={styles.transportControlBtn}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    mediaPrevious(e.altKey);
                                    scheduleHudHide();
                                }}
                                type="button"
                            >
                                <Icon icon="linerPrevious" size={23} />
                            </button>

                            <button
                                aria-label={
                                    playerStatus === PlayerStatus.PLAYING
                                        ? t('player.pause')
                                        : t('player.play')
                                }
                                className={clsx(
                                    styles.transportControlBtn,
                                    styles.transportControlPlay,
                                )}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    mediaTogglePlayPause();
                                    scheduleHudHide();
                                }}
                                type="button"
                            >
                                <span className={styles.playPauseFrame}>
                                    <PlayPauseMorphIcon
                                        playing={playerStatus === PlayerStatus.PLAYING}
                                        size={28}
                                    />
                                </span>
                            </button>

                            <button
                                aria-label={t('player.next')}
                                className={styles.transportControlBtn}
                                onClick={(e) => {
                                    e.stopPropagation();
                                    mediaNext(e.altKey);
                                    scheduleHudHide();
                                }}
                                type="button"
                            >
                                <Icon icon="linerNext" size={23} />
                            </button>
                        </div>

                        <div className={styles.controlsRight}>
                            {/* Quality Selector */}
                            <div className={styles.qualityAnchor} ref={qualityMenuRef}>
                                <button
                                    aria-expanded={qualityMenuOpen}
                                    aria-label={t('player.videoQuality', 'Video Quality')}
                                    className={styles.qualityBtn}
                                    onClick={() => setQualityMenuOpen((prev) => !prev)}
                                    type="button"
                                >
                                    {isSwitchingQuality ? (
                                        <Spinner />
                                    ) : (
                                        <Icon icon="settings2" size={15} />
                                    )}
                                    <span>{activeQualityText}</span>
                                    {activeResolutionBadge && (
                                        <span className={styles.qualityPillBadge}>
                                            {activeResolutionBadge}
                                        </span>
                                    )}
                                </button>

                                {qualityMenuOpen && (
                                    <div className={styles.qualityMenu} role="menu">
                                        <div className={styles.qualityMenuHeader}>
                                            {t('player.quality', 'Quality')}
                                        </div>

                                        <button
                                            className={clsx(
                                                styles.qualityOption,
                                                videoQuality === 'auto' &&
                                                    styles.qualityOptionActive,
                                            )}
                                            onClick={() => handleSelectQuality('auto')}
                                            role="menuitemradio"
                                            type="button"
                                        >
                                            <div className={styles.qualityOptionMain}>
                                                <span>{t('common.auto', 'Auto')}</span>
                                                <span className={styles.qualityOptionMeta}>
                                                    {selectedFormat && videoQuality === 'auto'
                                                        ? selectedFormat.qualityLabel
                                                        : t('player.recommended', 'Recommended')}
                                                </span>
                                            </div>
                                            {videoQuality === 'auto' && (
                                                <Icon
                                                    className={styles.qualityOptionCheck}
                                                    icon="check"
                                                    size={16}
                                                />
                                            )}
                                        </button>

                                        {videoFormats.map((format) => {
                                            const isSelected = videoQuality === format.qualityLabel;
                                            const resBadge = formatResolutionBadge(format.height);
                                            return (
                                                <button
                                                    className={clsx(
                                                        styles.qualityOption,
                                                        isSelected && styles.qualityOptionActive,
                                                    )}
                                                    key={format.itag}
                                                    onClick={() =>
                                                        handleSelectQuality(format.qualityLabel)
                                                    }
                                                    role="menuitemradio"
                                                    type="button"
                                                >
                                                    <div className={styles.qualityOptionMain}>
                                                        <span>{format.qualityLabel}</span>
                                                        {resBadge && (
                                                            <span
                                                                className={styles.qualityPillBadge}
                                                            >
                                                                {resBadge}
                                                            </span>
                                                        )}
                                                        <span className={styles.qualityOptionMeta}>
                                                            {formatQualityDetails(format)}
                                                        </span>
                                                    </div>
                                                    {isSelected && (
                                                        <Icon
                                                            className={styles.qualityOptionCheck}
                                                            icon="check"
                                                            size={16}
                                                        />
                                                    )}
                                                </button>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </motion.div>
    );
};
