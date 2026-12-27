import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import styles from './visualizer.module.css';

import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';
import { getVisualizerAudioNodes } from '/@/renderer/features/player/utils/get-visualizer-audio-nodes';
import { openVisualizerSettingsModal } from '/@/renderer/features/player/utils/open-visualizer-settings-modal';
import { ComponentErrorBoundary } from '/@/renderer/features/shared/components/component-error-boundary';
import { usePlaybackType, useSettingsStore } from '/@/renderer/store';
import {
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
} from '/@/renderer/store/full-screen-player.store';
import { usePlayerStatus } from '/@/renderer/store/player.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Group } from '/@/shared/components/group/group';
import { PlayerStatus, PlayerType } from '/@/shared/types/types';

const VisualizerInner = () => {
    const { webAudio } = useWebAudio();
    const canvasRef = useRef<HTMLDivElement | null>(null);
    const visualizer = useSettingsStore((store) => store.visualizer);
    const playbackType = usePlaybackType();
    const opacity = useSettingsStore((store) => store.visualizer.audiomotionanalyzer.opacity);
    const videoExpanded = useFullScreenPlayerStore((store) => store.videoExpanded);
    const [motion, setMotion] = useState<any>();
    const [libraryLoaded, setLibraryLoaded] = useState(false);
    const AudioMotionAnalyzerRef = useRef<any>(null);
    const motionRef = useRef<any>(undefined);
    const pauseTimerRef = useRef<NodeJS.Timeout | undefined>(undefined);
    const isVisibleRef = useRef(true);
    const videoExpandedRef = useRef(videoExpanded);
    videoExpandedRef.current = videoExpanded;
    const playerStatus = usePlayerStatus();
    const isPlaying = playerStatus === PlayerStatus.PLAYING;

    useEffect(() => {
        let isMounted = true;

        const loadLibrary = async () => {
            try {
                const module = await import('audiomotion-analyzer');
                if (isMounted) {
                    AudioMotionAnalyzerRef.current = module.default;
                    setLibraryLoaded(true);
                }
            } catch (error) {
                console.error('Failed to load AudioMotionAnalyzer library:', error);
            }
        };

        loadLibrary();

        return () => {
            isMounted = false;
        };
    }, []);

    // Check if a gradient name is a custom gradient
    const isCustomGradient = useCallback(
        (gradientName: string | undefined): boolean => {
            if (!gradientName || visualizer.type !== 'audiomotionanalyzer') {
                return false;
            }

            const customGradients = visualizer.audiomotionanalyzer.customGradients || [];
            return customGradients.some((gradient) => gradient.name === gradientName);
        },
        [visualizer],
    );

    const [gradientsRegistered, setGradientsRegistered] = useState(false);

    const options = useMemo(() => {
        if (visualizer.type !== 'audiomotionanalyzer') {
            return {};
        }

        const ama = visualizer.audiomotionanalyzer;

        const defaults = {
            bgAlpha: 0,
            showBgColor: false,
        };

        const gradients: { gradient?: string; gradientLeft?: string; gradientRight?: string } = {};

        // Use default gradient if custom gradient is selected but not yet registered
        const getSafeGradient = (gradientName: string | undefined): string => {
            if (!gradientName) return 'classic';
            if (isCustomGradient(gradientName)) {
                // Use default until custom gradients are registered
                return gradientsRegistered ? gradientName : 'classic';
            }
            return gradientName;
        };

        if (ama.channelLayout === 'single') {
            gradients.gradient = getSafeGradient(ama.gradient);
        } else {
            gradients.gradientLeft = getSafeGradient(ama.gradientLeft);
            gradients.gradientRight = getSafeGradient(ama.gradientRight);
        }

        return {
            ...defaults,
            ...gradients,
            alphaBars: ama.alphaBars,
            ansiBands: ama.ansiBands,
            barSpace: ama.barSpace,
            channelLayout: ama.channelLayout,
            colorMode: ama.colorMode,
            connectSpeakers: false,
            fadePeaks: ama.fadePeaks,
            fftSize: ama.fftSize,
            fillAlpha: ama.fillAlpha,
            frequencyScale: ama.frequencyScale,
            gravity: ama.gravity,
            ledBars: ama.ledBars,
            linearAmplitude: ama.linearAmplitude,
            linearBoost: ama.linearBoost,
            lineWidth: ama.lineWidth,
            loRes: ama.loRes,
            lumiBars: ama.lumiBars,
            maxDecibels: ama.maxDecibels,
            maxFPS: ama.maxFPS,
            maxFreq: ama.maxFreq,
            minDecibels: ama.minDecibels,
            minFreq: ama.minFreq,
            mirror: ama.mirror,
            mode: ama.mode,
            noteLabels: ama.noteLabels,
            outlineBars: ama.outlineBars,
            overlay: true,
            peakFadeTime: ama.peakFadeTime,
            peakHoldTime: ama.peakHoldTime,
            peakLine: ama.peakLine,
            radial: ama.radial,
            radialInvert: ama.radialInvert,
            radius: ama.radius,
            reflexAlpha: ama.reflexAlpha,
            reflexBright: ama.reflexBright,
            reflexFit: ama.reflexFit,
            reflexRatio: ama.reflexRatio,
            roundBars: ama.roundBars,
            showFPS: ama.showFPS,
            showPeaks: ama.showPeaks,
            showScaleX: ama.showScaleX,
            showScaleY: ama.showScaleY,
            smoothing: ama.smoothing,
            spinSpeed: ama.spinSpeed,
            splitGradient: ama.splitGradient,
            trueLeds: ama.trueLeds,
            volume: ama.volume,
            weightingFilter: (ama.weightingFilter || '') as any,
        };
    }, [visualizer, gradientsRegistered, isCustomGradient]);

    const transformGradientForVisualizer = useCallback(
        (gradient: {
            colorStops: Array<{
                color: string;
                level?: number;
                levelEnabled?: boolean;
                pos?: number;
                positionEnabled?: boolean;
            }>;
            dir?: string;
        }): {
            colorStops: (string | { color: string; level?: number; pos?: number })[];
            dir?: string;
        } => {
            const transformedColorStops = gradient.colorStops.map((stop) => {
                // If neither position nor level is enabled, return just the color string
                if (!stop.positionEnabled && !stop.levelEnabled) {
                    return stop.color;
                }

                // Otherwise, return an object with only enabled properties
                const transformedStop: { color: string; level?: number; pos?: number } = {
                    color: stop.color,
                };

                if (stop.positionEnabled && stop.pos !== undefined) {
                    transformedStop.pos = stop.pos;
                }

                if (stop.levelEnabled && stop.level !== undefined) {
                    transformedStop.level = stop.level;
                }

                return transformedStop;
            });

            return {
                colorStops: transformedColorStops,
                ...(gradient.dir ? { dir: gradient.dir } : {}),
            };
        },
        [],
    );

    const registerCustomGradients = useCallback(
        (audioMotionInstance: any) => {
            if (visualizer.type !== 'audiomotionanalyzer') {
                return;
            }

            const customGradients = visualizer.audiomotionanalyzer.customGradients || [];

            customGradients.forEach((gradient) => {
                try {
                    const gradientConfig = transformGradientForVisualizer(gradient);

                    audioMotionInstance.registerGradient(gradient.name, gradientConfig as any);
                } catch (error) {
                    console.error(`Failed to register gradient "${gradient.name}":`, error);
                }
            });

            // Mark gradients as registered
            setGradientsRegistered(true);
        },
        [visualizer, transformGradientForVisualizer],
    );

    const optionsRef = useRef(options);
    optionsRef.current = options;
    const visualizerRef = useRef(visualizer);
    visualizerRef.current = visualizer;
    const isCustomGradientRef = useRef(isCustomGradient);
    isCustomGradientRef.current = isCustomGradient;
    const registerCustomGradientsRef = useRef(registerCustomGradients);
    registerCustomGradientsRef.current = registerCustomGradients;

    const syncAnalyzerPlayback = useCallback(() => {
        const current = motionRef.current;
        if (!current) return;
        const shouldPause = document.hidden || !isVisibleRef.current || videoExpandedRef.current;
        if (shouldPause) {
            if (current.isOn) {
                current.stop();
            }
        } else if (!current.isOn) {
            current.start();
        }
    }, []);

    // Destroy analyzer instance on unmount or audio backend/type change
    useEffect(() => {
        return () => {
            const current = motionRef.current;
            if (current) {
                try {
                    current.destroy();
                } catch {
                    // ignore (e.g. already destroyed by idle timer)
                }
                motionRef.current = undefined;
                setMotion(undefined);
            }
        };
    }, [playbackType, webAudio]);

    useEffect(() => {
        const { context } = webAudio || {};
        const inputNodes = getVisualizerAudioNodes(webAudio, playbackType);
        const shouldRunForWebPlayback = playbackType === PlayerType.WEB && isPlaying;
        const shouldRunForMpvLoopback =
            playbackType === PlayerType.LOCAL && isPlaying && inputNodes.length > 0;

        if (
            inputNodes.length > 0 &&
            context &&
            canvasRef.current &&
            !motionRef.current &&
            libraryLoaded &&
            (shouldRunForWebPlayback || shouldRunForMpvLoopback)
        ) {
            const AudioMotionAnalyzer = AudioMotionAnalyzerRef.current;
            if (!AudioMotionAnalyzer) return;

            // Reset gradients registered flag on new instance
            setGradientsRegistered(false);

            // Create options without custom gradients on first init
            const initOptions: any = { ...optionsRef.current };
            const currentVisualizer = visualizerRef.current;

            // Replace custom gradients with default 'classic' for initial setup
            if (currentVisualizer.type === 'audiomotionanalyzer') {
                const ama = currentVisualizer.audiomotionanalyzer;
                if (isCustomGradientRef.current(ama.gradient)) {
                    initOptions.gradient = 'classic';
                }
                if (isCustomGradientRef.current(ama.gradientLeft)) {
                    initOptions.gradientLeft = 'classic';
                }
                if (isCustomGradientRef.current(ama.gradientRight)) {
                    initOptions.gradientRight = 'classic';
                }
            }

            const audioMotion = new AudioMotionAnalyzer(canvasRef.current, {
                ...initOptions,
                audioCtx: context,
            });

            motionRef.current = audioMotion;

            // Register custom gradients (this will set gradientsRegistered to true)
            registerCustomGradientsRef.current(audioMotion);

            setMotion(audioMotion);
            for (const node of inputNodes) audioMotion.connectInput(node);
            syncAnalyzerPlayback();
        }
    }, [playbackType, webAudio, libraryLoaded, isPlaying, syncAnalyzerPlayback]);

    // Pause analyzer loop when window is hidden, offscreen, or covered by video overlay
    useEffect(() => {
        const container = canvasRef.current;
        if (!container) return undefined;

        let observer: IntersectionObserver | null = null;
        if (typeof IntersectionObserver !== 'undefined') {
            observer = new IntersectionObserver((entries) => {
                isVisibleRef.current = entries.some((entry) => entry.isIntersecting);
                syncAnalyzerPlayback();
            });
            observer.observe(container);
        }

        document.addEventListener('visibilitychange', syncAnalyzerPlayback);
        syncAnalyzerPlayback();

        return () => {
            observer?.disconnect();
            document.removeEventListener('visibilitychange', syncAnalyzerPlayback);
        };
    }, [syncAnalyzerPlayback, videoExpanded, motion]);

    // Kill visualizer after 5 seconds of pause
    useEffect(() => {
        if (isPlaying) {
            if (pauseTimerRef.current) {
                clearTimeout(pauseTimerRef.current);
                pauseTimerRef.current = undefined;
            }
            return;
        }

        if (!motion) return;

        pauseTimerRef.current = setTimeout(() => {
            const current = motionRef.current;
            if (current) {
                try {
                    current.destroy();
                } catch {
                    // ignore
                }
                motionRef.current = undefined;
            }
            setMotion(undefined);
            pauseTimerRef.current = undefined;
        }, 5000);

        return () => {
            if (pauseTimerRef.current) {
                clearTimeout(pauseTimerRef.current);
                pauseTimerRef.current = undefined;
            }
        };
    }, [isPlaying, motion]);

    // Re-register custom gradients when they change
    useEffect(() => {
        if (motion && visualizer.type === 'audiomotionanalyzer') {
            setGradientsRegistered(false);
            registerCustomGradients(motion);
        }
    }, [
        motion,
        registerCustomGradients,
        visualizer.audiomotionanalyzer.customGradients,
        visualizer.type,
    ]);

    // Update visualizer settings when they change
    useEffect(() => {
        if (motion) {
            motion.setOptions(options);
        }
    }, [motion, options]);

    return <div className={styles.visualizer} ref={canvasRef} style={{ opacity }} />;
};

export const Visualizer = () => {
    const expanded = useFullScreenPlayerStore((state) => state.expanded);
    const visualizerExpanded = useFullScreenPlayerStore((state) => state.visualizerExpanded);
    const visualizerReturnToPlayer = useFullScreenPlayerStore(
        (state) => state.visualizerReturnToPlayer,
    );
    const { setStore } = useFullScreenPlayerStoreActions();

    const handleToggleFullscreen = () => {
        if (visualizerExpanded) {
            setStore({
                expanded: visualizerReturnToPlayer,
                visualizerExpanded: false,
                visualizerReturnToPlayer: false,
            });
        } else {
            setStore({
                expanded: false,
                visualizerExpanded: true,
                visualizerReturnToPlayer: expanded,
            });
        }
    };

    return (
        <div className={styles.container}>
            <Group
                className={styles.iconGroup}
                gap="xs"
                pos="absolute"
                right="var(--theme-spacing-sm)"
                top="var(--theme-spacing-sm)"
            >
                <ActionIcon
                    icon={visualizerExpanded ? 'shrink' : 'expand'}
                    iconProps={{ size: 'lg' }}
                    onClick={handleToggleFullscreen}
                    variant="subtle"
                />
                <ActionIcon
                    icon="settings2"
                    iconProps={{ size: 'lg' }}
                    onClick={openVisualizerSettingsModal}
                    variant="subtle"
                />
            </Group>
            <ComponentErrorBoundary>
                <VisualizerInner />
            </ComponentErrorBoundary>
        </div>
    );
};
