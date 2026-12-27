import type { SyncedRomajiLyrics } from '/@/renderer/features/lyrics/hooks/use-furigana-lyrics';

import clsx from 'clsx';
import isElectron from 'is-electron';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import styles from './canvas-lyrics-view.module.css';

import { normalizeLyrics } from '/@/renderer/features/lyrics/api/lyrics-utils';
import { LyricsCanvasRenderer } from '/@/renderer/features/lyrics/canvas/draw-scene';
import { createFeishinLyricsClock } from '/@/renderer/features/lyrics/canvas/feishin-clock';
import {
    createLyricsTypography,
    resolveCanvasLyricsFontSize,
} from '/@/renderer/features/lyrics/canvas/math-and-timing';
import { usePlayerActions } from '/@/renderer/store/player.store';
import {
    useLyricsDisplaySettings,
    useLyricsSettings,
    usePlaybackType,
} from '/@/renderer/store/settings.store';
import { subscribePlayerProgress, useTimestampStoreBase } from '/@/renderer/store/timestamp.store';
import {
    FullLyricsMetadata,
    LyricAgent,
    SynchronizedLyricLine,
    SynchronizedLyrics as SynchronizedLyricsData,
} from '/@/shared/types/domain-types';
import { PlayerType } from '/@/shared/types/types';

const mpvPlayer = isElectron() ? window.api.mpvPlayer : null;
const utils = isElectron() ? window.api.utils : null;
const mpris = isElectron() && utils?.isLinux() ? window.api.mpris : null;

const FREE_SCROLL_MS = 2000;
const LINE_DELTA_PX = 40;
const FRESH_TRACK_MS = 2000;
const TOP_PIN_MAX_MS = 8000;

export interface CanvasLyricsViewProps extends Partial<Omit<FullLyricsMetadata, 'lyrics'>> {
    agents?: LyricAgent[];
    compact?: boolean;
    extraOverlayLyrics?: SynchronizedLyricsData[];
    isRealWordSynced?: boolean;
    lyrics: (SynchronizedLyricLine & { isGap?: boolean })[];
    offsetMs?: number;
    paused?: boolean;
    preview?: boolean;
    pronunciationLyrics?: null | SynchronizedLyricsData;
    romajiLyrics?: null | SynchronizedLyricsData;
    settingsKey?: string;
    style?: React.CSSProperties;
    suspended?: boolean;
    syncedRomajiLyrics?: null | SyncedRomajiLyrics;
    translatedLyrics?: null | string;
    translationLyrics?: null | SynchronizedLyricsData;
}

function snapStage(
    host: HTMLElement,
    stage: HTMLElement,
): { dpr: number; height: number; width: number } {
    const dpr = window.devicePixelRatio || 1;
    const rect = host.getBoundingClientRect();
    const left = Math.round(rect.left * dpr);
    const top = Math.round(rect.top * dpr);
    const width = Math.max(0, (Math.round(rect.right * dpr) - left) / dpr);
    const height = Math.max(0, (Math.round(rect.bottom * dpr) - top) / dpr);
    const shiftX = left / dpr - rect.left;
    const shiftY = top / dpr - rect.top;

    stage.style.width = `${width}px`;
    stage.style.height = `${height}px`;
    stage.style.transform = `translate(${shiftX}px, ${shiftY}px)`;

    return { dpr, height, width };
}

export const CanvasLyricsView = ({
    agents,
    artist,
    compact = false,
    extraOverlayLyrics,
    isRealWordSynced = false,
    lyrics,
    name,
    offsetMs,
    paused = false,
    preview = false,
    pronunciationLyrics,
    romajiLyrics,
    settingsKey = 'default',
    source,
    style,
    suspended = false,
    syncedRomajiLyrics,
    translatedLyrics,
    translationLyrics,
}: CanvasLyricsViewProps) => {
    const playbackType = usePlaybackType();
    const lyricsSettings = useLyricsSettings();
    const displaySettings = useLyricsDisplaySettings(settingsKey);
    const { mediaSeekToTimestamp } = usePlayerActions();

    const hostRef = useRef<HTMLDivElement | null>(null);
    const stageRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const liveRef = useRef<HTMLCanvasElement | null>(null);
    const rendererRef = useRef<LyricsCanvasRenderer | null>(null);
    const clockRef = useRef<null | ReturnType<typeof createFeishinLyricsClock>>(null);
    const freeTimerRef = useRef<null | number>(null);
    const pinTimerRef = useRef<null | number>(null);
    const delayMsRef = useRef<number>(offsetMs ?? 0);
    const pausedRef = useRef<boolean>(paused);
    pausedRef.current = paused;
    const suspendedRef = useRef<boolean>(suspended);
    suspendedRef.current = suspended;
    const followEnabled = !preview && lyricsSettings.follow;
    const followEnabledRef = useRef<boolean>(followEnabled);
    followEnabledRef.current = followEnabled;
    const wasSuspendedRef = useRef<boolean>(suspended);
    const syncSizeRef = useRef<
        ((skipSnap?: boolean, allowWhenSuspended?: boolean) => boolean) | null
    >(null);
    const appliedLyricsInputRef = useRef<null | Parameters<LyricsCanvasRenderer['setLyrics']>[0]>(
        null,
    );
    const appliedTypographyRef = useRef<null | {
        paddingLeft: number;
        paddingRight: number;
        typography: ReturnType<typeof createLyricsTypography>;
    }>(null);

    const [edges, setEdges] = useState({ atBottom: true, atTop: true });
    const [containerSize, setContainerSize] = useState({ height: 0, width: 0 });
    const isFullPageLyrics =
        !preview && !compact && settingsKey !== 'compact' && settingsKey !== 'sidebar';
    const isFullPageLyricsRef = useRef(isFullPageLyrics);
    isFullPageLyricsRef.current = isFullPageLyrics;

    const effectiveFontSize = useMemo(
        () =>
            resolveCanvasLyricsFontSize({
                compact,
                configuredFontSize: displaySettings.fontSize,
                containerHeight: isFullPageLyrics ? containerSize.height : undefined,
                containerWidth: isFullPageLyrics ? containerSize.width : undefined,
                isLinux: Boolean(utils?.isLinux()),
                isWindows: Boolean(utils?.isWindows()),
                preview,
                settingsKey,
            }),
        [
            compact,
            containerSize.height,
            containerSize.width,
            displaySettings.fontSize,
            isFullPageLyrics,
            preview,
            settingsKey,
        ],
    );

    const typography = useMemo(
        () => createLyricsTypography(effectiveFontSize, compact ? 4 : 8),
        [compact, effectiveFontSize],
    );

    const paddingLeft = preview ? 0 : (displaySettings.paddingLeft ?? 0);
    const paddingRight = preview ? 0 : (displaySettings.paddingRight ?? 0);

    const normalizedLyrics = useMemo(() => normalizeLyrics(lyrics), [lyrics]);
    const forceLeftAlignment = !preview;

    const lyricsInput = useMemo(
        () => ({
            agents,
            alignment: forceLeftAlignment ? ('left' as const) : lyricsSettings.alignment,
            disableAgentAlignment: forceLeftAlignment,
            disableBackground: compact,
            extraOverlayLyrics,
            isRealWordSynced,
            lyrics: normalizedLyrics,
            pronunciationLyrics,
            romajiLyrics,
            syncedRomajiLyrics,
            translatedLyrics,
            translationLyrics,
        }),
        [
            agents,
            compact,
            extraOverlayLyrics,
            forceLeftAlignment,
            isRealWordSynced,
            lyricsSettings.alignment,
            normalizedLyrics,
            pronunciationLyrics,
            romajiLyrics,
            syncedRomajiLyrics,
            translatedLyrics,
            translationLyrics,
        ],
    );

    const clearFreeTimer = useCallback(() => {
        if (freeTimerRef.current !== null) {
            window.clearTimeout(freeTimerRef.current);
            freeTimerRef.current = null;
        }
    }, []);

    const clearPinTimer = useCallback(() => {
        if (pinTimerRef.current !== null) {
            window.clearTimeout(pinTimerRef.current);
            pinTimerRef.current = null;
        }
    }, []);

    const releasePin = useCallback(() => {
        clearPinTimer();
        rendererRef.current?.setPinnedTop(false);
    }, [clearPinTimer]);

    const followAgain = useCallback(() => {
        clearFreeTimer();
        if (followEnabled) {
            rendererRef.current?.follow();
        }
    }, [clearFreeTimer, followEnabled]);

    const handleSeek = useCallback(
        (timeSeconds: number) => {
            if (preview) return;
            if (playbackType === PlayerType.LOCAL && mpvPlayer) {
                mpvPlayer.seekTo(timeSeconds);
            } else {
                mpris?.updateSeek(timeSeconds);
                mediaSeekToTimestamp(timeSeconds);
            }
        },
        [mediaSeekToTimestamp, playbackType, preview],
    );

    // Mount renderer and playback clock once per view lifecycle
    useLayoutEffect(() => {
        const host = hostRef.current;
        const stage = stageRef.current;
        const canvas = canvasRef.current;
        const live = liveRef.current;
        if (!host || !stage || !canvas || !live) return;

        const clockController = createFeishinLyricsClock({
            delayMsRef,
            onSeekOrStatusChange: () => {
                if (!suspendedRef.current) {
                    rendererRef.current?.invalidate();
                }
            },
        });
        clockRef.current = clockController;

        const renderer = new LyricsCanvasRenderer(
            canvas,
            live,
            clockController.clock,
            (atTop, atBottom) => setEdges({ atBottom, atTop }),
        );
        renderer.setPaused(pausedRef.current);
        rendererRef.current = renderer;

        const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
        renderer.setReducedMotion(Boolean(reducedMotionQuery?.matches));
        const onMotionChange = (event: MediaQueryListEvent) => {
            renderer.setReducedMotion(event.matches);
        };
        reducedMotionQuery?.addEventListener?.('change', onMotionChange);

        let currentSize = '';
        let resizeFrameId: null | number = null;
        const updateSize = (skipSnap = false, allowWhenSuspended = false): boolean => {
            if (suspendedRef.current && !allowWhenSuspended) return false;
            const { dpr, height, width } = snapStage(host, stage);
            if (width <= 0 || height <= 0) return false;
            const next = `${width}x${height}@${dpr}`;
            if (next !== currentSize) {
                currentSize = next;
                renderer.resize(width, height, dpr, skipSnap);
                if (isFullPageLyricsRef.current) {
                    setContainerSize((prev) =>
                        Math.abs(width - prev.width) >= 12 || Math.abs(height - prev.height) >= 12
                            ? { height, width }
                            : prev,
                    );
                }
            }
            return true;
        };
        const scheduleSizeUpdate = () => {
            if (suspendedRef.current || resizeFrameId !== null) return;
            resizeFrameId = window.requestAnimationFrame(() => {
                resizeFrameId = null;
                updateSize();
            });
        };

        syncSizeRef.current = updateSize;
        if (!suspendedRef.current) {
            updateSize();
        }
        const resizeObserver = new ResizeObserver(scheduleSizeUpdate);
        resizeObserver.observe(host);
        window.addEventListener('resize', scheduleSizeUpdate, { passive: true });

        return () => {
            syncSizeRef.current = null;
            if (resizeFrameId !== null) {
                window.cancelAnimationFrame(resizeFrameId);
                resizeFrameId = null;
            }
            clearFreeTimer();
            clearPinTimer();
            window.removeEventListener('resize', scheduleSizeUpdate);
            resizeObserver.disconnect();
            reducedMotionQuery?.removeEventListener?.('change', onMotionChange);
            renderer.dispose();
            clockController.dispose();
            appliedLyricsInputRef.current = null;
            appliedTypographyRef.current = null;
            rendererRef.current = null;
            clockRef.current = null;
        };
    }, [clearFreeTimer, clearPinTimer]);

    // Sync typography & padding changes
    useLayoutEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer || suspended) return;
        syncSizeRef.current?.(true);
        const prev = appliedTypographyRef.current;
        if (
            prev &&
            prev.typography === typography &&
            prev.paddingLeft === paddingLeft &&
            prev.paddingRight === paddingRight
        ) {
            return;
        }
        appliedTypographyRef.current = { paddingLeft, paddingRight, typography };
        renderer.setTypography(typography);
        renderer.setPadding(paddingLeft, paddingRight);
    }, [paddingLeft, paddingRight, suspended, typography]);

    // Sync auto-follow toggle
    useEffect(() => {
        rendererRef.current?.setAutoFollow(followEnabled);
    }, [followEnabled]);

    // Pause animation loop when offscreen
    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;
        if (!paused && !suspendedRef.current) {
            clockRef.current?.syncFromStore();
        }
        renderer.setPaused(paused);
    }, [paused]);

    // Sync edge fog enabled state (disable edge fog in compact search preview)
    useEffect(() => {
        rendererRef.current?.setFogEnabled(!preview);
    }, [preview]);

    // Sync per-song / global offset
    useEffect(() => {
        delayMsRef.current = offsetMs ?? 0;
        if (!suspendedRef.current) {
            rendererRef.current?.invalidate();
        }
    }, [offsetMs]);

    // Sync lyrics dataset + fresh-track top pinning
    useLayoutEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;

        const wasSuspended = wasSuspendedRef.current;
        wasSuspendedRef.current = suspended;

        clearFreeTimer();
        clearPinTimer();

        if (suspended) {
            // Closing before FREE_SCROLL_MS fires cancels the timer above; restore auto-follow so reopening refocuses the playing line.
            if (!wasSuspended) {
                renderer.setAutoFollow(followEnabledRef.current);
            }
            if (appliedLyricsInputRef.current === lyricsInput) {
                return undefined;
            }
            if (appliedLyricsInputRef.current !== null) {
                renderer.clear();
            }
            // Pre-layout and blur visible lyric lines while closed and idle so opening does ~0ms Canvas2D work.
            let idleId: null | number = null;
            const timerId = window.setTimeout(() => {
                const runPrewarm = () => {
                    idleId = null;
                    if (!suspendedRef.current || appliedLyricsInputRef.current === lyricsInput) {
                        return;
                    }
                    if (!syncSizeRef.current?.(true, true)) {
                        return;
                    }
                    const prevTypography = appliedTypographyRef.current;
                    if (
                        !prevTypography ||
                        prevTypography.typography !== typography ||
                        prevTypography.paddingLeft !== paddingLeft ||
                        prevTypography.paddingRight !== paddingRight
                    ) {
                        appliedTypographyRef.current = { paddingLeft, paddingRight, typography };
                        renderer.setTypography(typography, true);
                        renderer.setPadding(paddingLeft, paddingRight, true);
                    }
                    clockRef.current?.syncFromStore();
                    appliedLyricsInputRef.current = lyricsInput;
                    renderer.prewarmLyrics(lyricsInput);
                };
                if (typeof window.requestIdleCallback === 'function') {
                    idleId = window.requestIdleCallback(runPrewarm, { timeout: 1500 });
                } else {
                    runPrewarm();
                }
            }, 400);
            return () => {
                window.clearTimeout(timerId);
                if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
                    window.cancelIdleCallback(idleId);
                }
            };
        }

        syncSizeRef.current?.(true);
        clockRef.current?.syncFromStore();
        if (wasSuspended && followEnabledRef.current) {
            renderer.setAutoFollow(true);
        }

        let unsubscribePinProgress: (() => void) | undefined;
        const initialTimeMs = useTimestampStoreBase.getState().timestamp * 1000;
        const shouldPinTop = !preview && initialTimeMs < FRESH_TRACK_MS;

        // Set pin state before painting so followScroll uses it and poke() cannot cancel a queued frame.
        if (shouldPinTop) {
            renderer.setPinnedTop(true);
            pinTimerRef.current = window.setTimeout(() => {
                releasePin();
            }, TOP_PIN_MAX_MS);
            unsubscribePinProgress = subscribePlayerProgress(({ timestamp }) => {
                if (timestamp * 1000 >= FRESH_TRACK_MS) {
                    releasePin();
                    unsubscribePinProgress?.();
                    unsubscribePinProgress = undefined;
                }
            });
        } else {
            renderer.setPinnedTop(false);
        }

        if (appliedLyricsInputRef.current !== lyricsInput) {
            appliedLyricsInputRef.current = lyricsInput;
            renderer.setLyrics(lyricsInput, true);
        } else {
            renderer.syncStaticFrame(true);
        }

        return () => {
            unsubscribePinProgress?.();
        };
    }, [
        clearFreeTimer,
        clearPinTimer,
        lyricsInput,
        paddingLeft,
        paddingRight,
        preview,
        releasePin,
        suspended,
        typography,
    ]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || preview || compact || suspended) return;
        const onWheel = (event: WheelEvent) => {
            event.preventDefault();
            event.stopPropagation();
            const scale = event.deltaMode === 1 ? LINE_DELTA_PX : 1;
            releasePin();
            rendererRef.current?.wheel(event.deltaY * scale);
            clearFreeTimer();
            if (followEnabled) {
                freeTimerRef.current = window.setTimeout(followAgain, FREE_SCROLL_MS);
            }
        };
        canvas.addEventListener('wheel', onWheel, { passive: false });
        return () => canvas.removeEventListener('wheel', onWheel);
    }, [clearFreeTimer, compact, followAgain, followEnabled, preview, releasePin, suspended]);

    const lineStartAt = (event: React.MouseEvent<HTMLCanvasElement>): null | number => {
        const rect = event.currentTarget.getBoundingClientRect();
        return rendererRef.current?.lineStartAt(event.clientY - rect.top) ?? null;
    };

    const handleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
        if (preview) return;
        const startMs = lineStartAt(event);
        if (startMs === null) return;
        releasePin();
        clockRef.current?.seekTo(startMs);
        handleSeek(startMs / 1000);
        followAgain();
    };

    const handleMouseMove = (event: React.MouseEvent<HTMLCanvasElement>) => {
        if (preview) return;
        const cursor = lineStartAt(event) === null ? 'default' : 'pointer';
        if (event.currentTarget.style.cursor !== cursor) {
            event.currentTarget.style.cursor = cursor;
        }
    };

    const showHeaderMeta =
        !preview && !compact && (lyricsSettings.showProvider || lyricsSettings.showMatch);
    const headerMetaText = [
        lyricsSettings.showProvider && source ? source : null,
        lyricsSettings.showMatch && name ? `${name}${artist ? ` - ${artist}` : ''}` : null,
    ]
        .filter(Boolean)
        .join(' | ');

    return (
        <div className={styles.canvasHost} ref={hostRef} style={style}>
            {showHeaderMeta && headerMetaText && (
                <div className={styles.headerMeta}>{headerMetaText}</div>
            )}
            <div className={styles.canvasStage} ref={stageRef}>
                <canvas
                    aria-hidden
                    className={styles.baseCanvas}
                    onClick={preview ? undefined : handleClick}
                    onMouseMove={preview ? undefined : handleMouseMove}
                    ref={canvasRef}
                />
                <canvas aria-hidden className={styles.liveCanvas} ref={liveRef} />
            </div>
            {!preview && (
                <>
                    <div
                        aria-hidden
                        className={clsx(styles.edgeBlurTop, edges.atTop && styles.edgeHidden)}
                    />
                    <div
                        aria-hidden
                        className={clsx(styles.edgeBlurBottom, edges.atBottom && styles.edgeHidden)}
                    />
                </>
            )}
        </div>
    );
};
