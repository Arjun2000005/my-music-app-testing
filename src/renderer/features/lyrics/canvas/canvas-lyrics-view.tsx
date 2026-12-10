import type { SyncedRomajiLyrics } from '/@/renderer/features/lyrics/hooks/use-furigana-lyrics';

import clsx from 'clsx';
import isElectron from 'is-electron';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import styles from './canvas-lyrics-view.module.css';

import { normalizeLyrics } from '/@/renderer/features/lyrics/api/lyrics-utils';
import { LyricsCanvasRenderer } from '/@/renderer/features/lyrics/canvas/draw-scene';
import { createFeishinLyricsClock } from '/@/renderer/features/lyrics/canvas/feishin-clock';
import { createLyricsTypography } from '/@/renderer/features/lyrics/canvas/math-and-timing';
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
const PREVIEW_FONT_SIZE = 20;
const COMPACT_SIDEBAR_DEFAULT_FONT_SIZE = 18;
const SIDEBAR_DEFAULT_FONT_SIZE = 21;
const FULLSCREEN_DEFAULT_FONT_SIZE = 32;
const FEISHIN_FACTORY_DEFAULT_FONT_SIZE = 24;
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

    const [edges, setEdges] = useState({ atBottom: true, atTop: true });

    const effectiveFontSize = useMemo(() => {
        if (preview) return PREVIEW_FONT_SIZE;
        const configured = displaySettings.fontSize;
        if (settingsKey === 'sidebar') {
            const sidebarBase =
                configured && configured !== FEISHIN_FACTORY_DEFAULT_FONT_SIZE
                    ? configured
                    : SIDEBAR_DEFAULT_FONT_SIZE;
            if (compact) {
                return Math.max(
                    15,
                    Math.round(
                        sidebarBase *
                            (COMPACT_SIDEBAR_DEFAULT_FONT_SIZE / SIDEBAR_DEFAULT_FONT_SIZE),
                    ),
                );
            }
            return sidebarBase;
        }
        if (!configured || configured === FEISHIN_FACTORY_DEFAULT_FONT_SIZE) {
            return FULLSCREEN_DEFAULT_FONT_SIZE;
        }
        return configured;
    }, [compact, displaySettings.fontSize, preview, settingsKey]);

    const typography = useMemo(
        () => createLyricsTypography(effectiveFontSize, compact ? 4 : 8),
        [compact, effectiveFontSize],
    );

    const paddingLeft = preview ? 0 : (displaySettings.paddingLeft ?? 0);
    const paddingRight = preview ? 0 : (displaySettings.paddingRight ?? 0);
    const followEnabled = !preview && lyricsSettings.follow;

    const normalizedLyrics = useMemo(() => normalizeLyrics(lyrics), [lyrics]);
    const forceLeftAlignment = !preview;

    const lyricsInput = useMemo(
        () => ({
            agents,
            alignment: forceLeftAlignment ? ('left' as const) : lyricsSettings.alignment,
            disableAgentAlignment: forceLeftAlignment,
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
    useEffect(() => {
        const host = hostRef.current;
        const stage = stageRef.current;
        const canvas = canvasRef.current;
        const live = liveRef.current;
        if (!host || !stage || !canvas || !live) return;

        const clockController = createFeishinLyricsClock({
            delayMsRef,
            onSeekOrStatusChange: () => rendererRef.current?.invalidate(),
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
        const updateSize = () => {
            const { dpr, height, width } = snapStage(host, stage);
            const next = `${width}x${height}@${dpr}`;
            if (next === currentSize) return;
            currentSize = next;
            if (width > 0 && height > 0) {
                renderer.resize(width, height, dpr);
            }
        };

        updateSize();
        const resizeObserver = new ResizeObserver(updateSize);
        resizeObserver.observe(host);
        window.addEventListener('resize', updateSize, { passive: true });

        return () => {
            clearFreeTimer();
            clearPinTimer();
            window.removeEventListener('resize', updateSize);
            resizeObserver.disconnect();
            reducedMotionQuery?.removeEventListener?.('change', onMotionChange);
            renderer.dispose();
            clockController.dispose();
            rendererRef.current = null;
            clockRef.current = null;
        };
    }, [clearFreeTimer, clearPinTimer]);

    // Sync typography & padding changes
    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;
        renderer.setTypography(typography);
        renderer.setPadding(paddingLeft, paddingRight);
    }, [paddingLeft, paddingRight, typography]);

    // Sync auto-follow toggle
    useEffect(() => {
        rendererRef.current?.setAutoFollow(followEnabled);
    }, [followEnabled]);

    // Pause animation loop when offscreen
    useEffect(() => {
        rendererRef.current?.setPaused(paused);
    }, [paused]);

    // Sync edge fog enabled state (disable edge fog in compact search preview)
    useEffect(() => {
        rendererRef.current?.setFogEnabled(!preview);
    }, [preview]);

    // Sync per-song / global offset
    useEffect(() => {
        delayMsRef.current = offsetMs ?? 0;
        rendererRef.current?.invalidate();
    }, [offsetMs]);

    // Sync lyrics dataset + fresh-track top pinning
    useEffect(() => {
        const renderer = rendererRef.current;
        if (!renderer) return;

        clearFreeTimer();
        clearPinTimer();
        renderer.setLyrics(lyricsInput);

        let unsubscribePinProgress: (() => void) | undefined;
        const initialTimeMs = useTimestampStoreBase.getState().timestamp * 1000;
        const shouldPinTop = !preview && initialTimeMs < FRESH_TRACK_MS;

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

        clockRef.current?.syncFromStore();

        return () => {
            unsubscribePinProgress?.();
        };
    }, [clearFreeTimer, clearPinTimer, lyricsInput, preview, releasePin]);

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas || preview || compact) return;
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
    }, [clearFreeTimer, compact, followAgain, followEnabled, preview, releasePin]);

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
