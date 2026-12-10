import clsx from 'clsx';
import { memo, useEffect, useId, useMemo, useRef } from 'react';

import {
    AdaptiveBandTracker,
    type BanglePalette,
    computeDetailedAudioBands,
    computeTimeDomainMetrics,
    computeVolumeCompensationDb,
    PassageDynamicsState,
    stepAdaptiveBand,
    stepPassageDynamics,
} from './audio-reactive-blobs-math';
import {
    createMusicalStaffState,
    createStaffRenderBuffers,
    DEFAULT_MUSICAL_STAFF_CONFIG,
    MusicalNoteColorKey,
    MusicalNoteKind,
    MusicalStaffConfig,
    MusicalStemDirection,
    requestStaffTrackChange,
    resolveMusicalStaffPalette,
    resolveStaffConfig,
    StaffAudioFeatures,
    stepMusicalStaffFrame,
} from './wavy-musical-staff-math';
import styles from './wavy-musical-staff.module.css';

import { useWebAudio } from '/@/renderer/features/player/hooks/use-webaudio';
import { getVisualizerAudioNodes } from '/@/renderer/features/player/utils/get-visualizer-audio-nodes';
import {
    useFullScreenPlayerStore,
    usePlaybackType,
    usePlayerMuted,
    usePlayerSong,
    usePlayerStatus,
    usePlayerVolume,
} from '/@/renderer/store';
import { PlayerStatus } from '/@/shared/types/types';

export interface WavyMusicalStaffProps {
    className?: string;
    config?: Partial<MusicalStaffConfig>;
    isBuffering?: boolean;
    isPlaying?: boolean;
    noteCount?: number;
    palette?: BanglePalette | null;
    trackKey?: null | string;
}

const DB_MIN = -105;
const DB_MAX = -18;
const DB_RANGE = DB_MAX - DB_MIN;

const COLOR_KEYS: readonly MusicalNoteColorKey[] = ['orange', 'amber', 'coral'];
const NOTE_KINDS: readonly MusicalNoteKind[] = [
    'eighth',
    'dottedEighth',
    'beamedPair',
    'dottedBeamedPair',
    'doubleBeam',
    'dottedQuarter',
    'beamedTrio',
];
const STEM_DIRECTIONS: readonly MusicalStemDirection[] = ['up', 'down'];
const STAFF_LINE_BASE_OPACITIES = [0.22, 0.28, 0.42, 0.28, 0.22] as const;

// Calligraphic S-curve G-clef anchored strictly on (0, 0) = Line 3 (G4) at lineSpacing = 12
const TREBLE_CLEF_SPINE_PATH =
    'M -0.9 1.6 C -5.5 -2.8 -4.6 -9.4 0.7 -9.4 C 6.4 -9.4 9.6 -4.4 9.2 -0.9 ' +
    'C 8.7 5.2 4.2 11.6 -1.5 11.8 C -8.8 11.8 -11.8 3.0 -9.4 -6.8 ' +
    'C -6.8 -17.0 6.1 -24.8 7.6 -36.2 C 8.5 -43.8 4.6 -49.5 0.5 -49.5 ' +
    'C -3.5 -49.5 -4.8 -42.6 -2.4 -28.8 C -0.4 -17.2 0.9 -4.4 1.5 11.0 ' +
    'C 2.0 20.6 1.3 24.8 -4.0 26.6 C -7.4 27.7 -9.2 24.0 -8.2 20.0';

// Tapered outer calligraphy weight strokes matching classic engraved G-clef proportions
const TREBLE_CLEF_ACCENT_PATH =
    'M 7.4 -35.0 C 8.2 -42.8 4.4 -48.6 0.6 -48.6 ' +
    'M 9.0 -1.2 C 8.8 5.0 4.0 11.2 -1.4 11.5 ' +
    'M -9.2 2.4 C -10.8 -1.2 -10.6 -5.0 -9.0 -8.2';

// Authentic engraved oblique black notehead silhouette (14.4 wide x 10.4 tall) centered at (0,0)
const NOTEHEAD_PATH =
    'M 7.0 -2.4 C 7.5 0.8 3.6 5.2 -2.2 5.2 C -5.8 5.2 -7.6 3.0 -7.0 -0.2 ' +
    'C -6.2 -3.4 -1.6 -5.4 2.8 -5.0 C 5.4 -4.8 6.7 -3.9 7.0 -2.4 Z';

const createTracker = (floor = 12, peak = 42): AdaptiveBandTracker => ({ floor, peak });

const createInitialTrackers = () => ({
    bass: createTracker(16, 48),
    highMid: createTracker(11, 36),
    lowMid: createTracker(14, 42),
    mid: createTracker(13, 40),
    subBass: createTracker(18, 52),
    treble: createTracker(10, 34),
    vocal: createTracker(12, 38),
});

function AugmentationDot({
    cx,
    cy,
    paint,
    r = 2.6,
}: {
    cx: number;
    cy: number;
    paint: string;
    r?: number;
}) {
    return (
        <g>
            <circle cx={cx} cy={cy} fill={paint} opacity={0.24} r={r * 1.42} />
            <circle cx={cx} cy={cy} fill={paint} r={r} />
        </g>
    );
}

function EngravedNotehead({ paint, tx = 0, ty = 0 }: { paint: string; tx?: number; ty?: number }) {
    const transform = tx === 0 && ty === 0 ? undefined : `translate(${tx} ${ty})`;
    return (
        <g transform={transform}>
            <path d={NOTEHEAD_PATH} fill={paint} opacity={0.2} transform="scale(1.18)" />
            <path d={NOTEHEAD_PATH} fill={paint} />
        </g>
    );
}

function NoteGlyphDef({
    gradientId,
    id,
    kind,
    stemDir,
}: {
    gradientId: string;
    id: string;
    kind: MusicalNoteKind;
    stemDir: MusicalStemDirection;
}) {
    const paint = `url(#${gradientId})`;
    const isDown = stemDir === 'down';

    if (kind === 'dottedQuarter') {
        return (
            <g id={id}>
                <EngravedNotehead paint={paint} />
                <rect
                    fill={paint}
                    height="35.5"
                    rx="1.4"
                    width="2.8"
                    x={isDown ? '-7.0' : '4.2'}
                    y={isDown ? '1.0' : '-36.5'}
                />
                <AugmentationDot cx={11.8} cy={-2.0} paint={paint} r={2.7} />
            </g>
        );
    }

    if (kind === 'dottedEighth') {
        return (
            <g id={id}>
                <EngravedNotehead paint={paint} />
                <rect
                    fill={paint}
                    height="35.5"
                    rx="1.4"
                    width="2.8"
                    x={isDown ? '-7.0' : '4.2'}
                    y={isDown ? '1.0' : '-36.5'}
                />
                <path
                    d={
                        isDown
                            ? 'M -6.8 36.5 C -5.6 30.9 0.2 28.7 4.6 24.1 C 9.4 18.9 10.2 11.1 6.4 4.3 C 5.7 3.1 4.4 3.5 4.8 4.7 C 7.2 11.3 6.2 17.1 1.4 20.9 C -1.6 23.3 -4.4 24.3 -6.8 24.9 Z'
                            : 'M 4.4 -36.5 C 5.6 -30.9 11.4 -28.7 15.8 -24.1 C 20.6 -18.9 21.4 -11.1 17.6 -4.3 C 16.9 -3.1 15.6 -3.5 16.0 -4.7 C 18.4 -11.3 17.4 -17.1 12.6 -20.9 C 9.6 -23.3 6.8 -24.3 4.4 -24.9 Z'
                    }
                    fill={paint}
                />
                <AugmentationDot cx={11.8} cy={-2.0} paint={paint} r={2.6} />
            </g>
        );
    }

    if (kind === 'dottedBeamedPair') {
        const y2 = isDown ? 5.5 : -5.5;
        return (
            <g id={id}>
                <EngravedNotehead paint={paint} />
                <rect
                    fill={paint}
                    height="36.2"
                    rx="1.4"
                    width="2.8"
                    x={isDown ? '-7.0' : '4.2'}
                    y={isDown ? '1.0' : '-37.2'}
                />
                <AugmentationDot cx={12.6} cy={-1.8} paint={paint} r={2.4} />
                <EngravedNotehead paint={paint} tx={26} ty={y2} />
                <rect
                    fill={paint}
                    height="36.2"
                    rx="1.4"
                    width="2.8"
                    x={isDown ? '19.0' : '30.2'}
                    y={isDown ? '6.5' : '-42.7'}
                />
                <path
                    d={
                        isDown
                            ? 'M -7.0 32.0 L 21.8 37.6 L 21.8 42.8 L -7.0 37.2 Z'
                            : 'M 4.2 -37.2 L 33.0 -42.8 L 33.0 -37.6 L 4.2 -32.0 Z'
                    }
                    fill={paint}
                />
                <path
                    d={
                        isDown
                            ? 'M 10.2 27.1 L 21.8 29.4 L 21.8 34.2 L 10.2 31.9 Z'
                            : 'M 21.4 -31.9 L 33.0 -34.2 L 33.0 -29.4 L 21.4 -27.1 Z'
                    }
                    fill={paint}
                />
            </g>
        );
    }

    if (kind === 'beamedPair') {
        const y2 = isDown ? 5.5 : -5.5;
        return (
            <g id={id}>
                <EngravedNotehead paint={paint} />
                <rect
                    fill={paint}
                    height="35.0"
                    rx="1.4"
                    width="2.8"
                    x={isDown ? '-7.0' : '4.2'}
                    y={isDown ? '1.0' : '-36.0'}
                />
                <EngravedNotehead paint={paint} tx={25} ty={y2} />
                <rect
                    fill={paint}
                    height="35.0"
                    rx="1.4"
                    width="2.8"
                    x={isDown ? '18.0' : '29.2'}
                    y={isDown ? '6.5' : '-41.5'}
                />
                <path
                    d={
                        isDown
                            ? 'M -7.0 30.0 L 20.8 35.6 L 20.8 41.8 L -7.0 36.2 Z'
                            : 'M 4.2 -36.2 L 32.0 -41.8 L 32.0 -35.6 L 4.2 -30.0 Z'
                    }
                    fill={paint}
                />
            </g>
        );
    }

    if (kind === 'doubleBeam') {
        const y2 = isDown ? 5.5 : -5.5;
        return (
            <g id={id}>
                <EngravedNotehead paint={paint} />
                <rect
                    fill={paint}
                    height="36.2"
                    rx="1.4"
                    width="2.8"
                    x={isDown ? '-7.0' : '4.2'}
                    y={isDown ? '1.0' : '-37.2'}
                />
                <EngravedNotehead paint={paint} tx={26} ty={y2} />
                <rect
                    fill={paint}
                    height="36.2"
                    rx="1.4"
                    width="2.8"
                    x={isDown ? '19.0' : '30.2'}
                    y={isDown ? '6.5' : '-42.7'}
                />
                <path
                    d={
                        isDown
                            ? 'M -7.0 32.0 L 21.8 37.6 L 21.8 42.8 L -7.0 37.2 Z'
                            : 'M 4.2 -37.2 L 33.0 -42.8 L 33.0 -37.6 L 4.2 -32.0 Z'
                    }
                    fill={paint}
                />
                <path
                    d={
                        isDown
                            ? 'M -7.0 23.8 L 21.8 29.4 L 21.8 34.2 L -7.0 28.6 Z'
                            : 'M 4.2 -28.6 L 33.0 -34.2 L 33.0 -29.4 L 4.2 -23.8 Z'
                    }
                    fill={paint}
                />
            </g>
        );
    }

    if (kind === 'beamedTrio') {
        const y2 = isDown ? 4.2 : -4.2;
        const y3 = isDown ? 8.4 : -8.4;
        return (
            <g id={id}>
                <EngravedNotehead paint={paint} />
                <rect
                    fill={paint}
                    height="33.8"
                    rx="1.35"
                    width="2.7"
                    x={isDown ? '-7.0' : '4.2'}
                    y={isDown ? '1.0' : '-34.8'}
                />
                <EngravedNotehead paint={paint} tx={19} ty={y2} />
                <rect
                    fill={paint}
                    height="33.8"
                    rx="1.35"
                    width="2.7"
                    x={isDown ? '12.0' : '23.2'}
                    y={isDown ? '5.2' : '-39.0'}
                />
                <EngravedNotehead paint={paint} tx={38} ty={y3} />
                <rect
                    fill={paint}
                    height="33.8"
                    rx="1.35"
                    width="2.7"
                    x={isDown ? '31.0' : '42.2'}
                    y={isDown ? '9.4' : '-43.2'}
                />
                <path
                    d={
                        isDown
                            ? 'M -7.0 29.2 L 33.7 37.6 L 33.7 43.4 L -7.0 35.0 Z'
                            : 'M 4.2 -35.0 L 44.9 -43.4 L 44.9 -37.6 L 4.2 -29.2 Z'
                    }
                    fill={paint}
                />
            </g>
        );
    }

    return (
        <g id={id}>
            <EngravedNotehead paint={paint} />
            <rect
                fill={paint}
                height="35.5"
                rx="1.4"
                width="2.8"
                x={isDown ? '-7.0' : '4.2'}
                y={isDown ? '1.0' : '-36.5'}
            />
            <path
                d={
                    isDown
                        ? 'M -6.8 36.5 C -5.6 30.9 0.2 28.7 4.6 24.1 C 9.4 18.9 10.2 11.1 6.4 4.3 C 5.7 3.1 4.4 3.5 4.8 4.7 C 7.2 11.3 6.2 17.1 1.4 20.9 C -1.6 23.3 -4.4 24.3 -6.8 24.9 Z'
                        : 'M 4.4 -36.5 C 5.6 -30.9 11.4 -28.7 15.8 -24.1 C 20.6 -18.9 21.4 -11.1 17.6 -4.3 C 16.9 -3.1 15.6 -3.5 16.0 -4.7 C 18.4 -11.3 17.4 -17.1 12.6 -20.9 C 9.6 -23.3 6.8 -24.3 4.4 -24.9 Z'
                }
                fill={paint}
            />
        </g>
    );
}

export const WavyMusicalStaff = memo(
    ({
        className,
        config: configOverrides,
        isBuffering = false,
        isPlaying: isPlayingOverride,
        noteCount: noteCountOverride,
        palette,
        trackKey: trackKeyOverride,
    }: WavyMusicalStaffProps) => {
        const rawUid = useId();
        const uid = useMemo(() => `staff-${rawUid.replace(/:/g, '')}`, [rawUid]);

        const config = useMemo(
            () =>
                resolveStaffConfig({
                    ...configOverrides,
                    ...(noteCountOverride !== undefined ? { noteCount: noteCountOverride } : {}),
                }),
            [configOverrides, noteCountOverride],
        );

        const { webAudio } = useWebAudio();
        const playbackType = usePlaybackType();
        const playerStatus = usePlayerStatus();
        const currentSong = usePlayerSong();
        const playerVolume = usePlayerVolume();
        const playerMuted = usePlayerMuted();
        const isFullScreenCovered = useFullScreenPlayerStore(
            (state) => state.expanded || state.visualizerExpanded || state.videoExpanded,
        );

        const resolvedIsPlaying =
            isPlayingOverride !== undefined
                ? isPlayingOverride
                : playerStatus === PlayerStatus.PLAYING;
        const resolvedTrackKey =
            trackKeyOverride !== undefined
                ? trackKeyOverride || 'echo-default'
                : currentSong?.id || 'echo-default';

        const containerRef = useRef<HTMLDivElement | null>(null);
        const linePathRefs = useRef<(null | SVGPathElement)[]>([]);
        const clefGroupRefs = useRef<(null | SVGGElement)[]>([null, null]);
        const clefGlowRefs = useRef<(null | SVGPathElement)[]>([null, null]);
        const noteGroupRefs = useRef<(null | SVGGElement)[]>([]);
        const noteUseRefs = useRef<(null | SVGUseElement)[]>([]);
        const wakeRef = useRef<(() => void) | null>(null);

        const analyserRef = useRef<AnalyserNode | null>(null);
        const freqDataRef = useRef<null | Uint8Array<ArrayBuffer>>(null);
        const timeDataRef = useRef<null | Uint8Array<ArrayBuffer>>(null);

        const isPlayingRef = useRef(resolvedIsPlaying);
        const isBufferingRef = useRef(isBuffering);
        const isFullScreenCoveredRef = useRef(isFullScreenCovered);
        const volumeRef = useRef(playerVolume);
        const mutedRef = useRef(playerMuted);
        const configRef = useRef(config);
        const uidRef = useRef(uid);

        const staffStateRef = useRef(
            createMusicalStaffState({
                initialPlaying: false,
                noteCount: config.noteCount,
                trackKey: resolvedTrackKey,
            }),
        );
        const renderBuffersRef = useRef(
            createStaffRenderBuffers(config.noteCount, config.lineCount),
        );
        const trackersRef = useRef(createInitialTrackers());
        const dynamicsRef = useRef<PassageDynamicsState>({
            bassDominance: 0,
            macroEnergy: 0,
            percussionDensity: 0,
            quietBoost: 1,
        });

        isPlayingRef.current = resolvedIsPlaying;
        isBufferingRef.current = isBuffering;
        isFullScreenCoveredRef.current = isFullScreenCovered;
        volumeRef.current = playerVolume;
        mutedRef.current = playerMuted;
        configRef.current = config;
        uidRef.current = uid;

        if (renderBuffersRef.current.noteFrames.length !== config.noteCount) {
            staffStateRef.current = createMusicalStaffState({
                initialPlaying: resolvedIsPlaying,
                noteCount: config.noteCount,
                trackKey: resolvedTrackKey,
            });
            renderBuffersRef.current = createStaffRenderBuffers(config.noteCount, config.lineCount);
        }

        useEffect(() => {
            requestStaffTrackChange(staffStateRef.current, resolvedTrackKey);
            trackersRef.current = createInitialTrackers();
            dynamicsRef.current = {
                bassDominance: 0,
                macroEnergy: 0,
                percussionDensity: 0,
                quietBoost: 1,
            };
            wakeRef.current?.();
        }, [resolvedTrackKey]);

        useEffect(() => {
            wakeRef.current?.();
        }, [resolvedIsPlaying, isBuffering, isFullScreenCovered, config]);

        useEffect(() => {
            if (resolvedIsPlaying && webAudio?.context.state === 'suspended') {
                webAudio.context.resume().catch(() => {});
            }
        }, [resolvedIsPlaying, webAudio]);

        useEffect(() => {
            if (!webAudio || webAudio.context.state === 'closed') {
                analyserRef.current = null;
                freqDataRef.current = null;
                timeDataRef.current = null;
                return;
            }

            const nodes = getVisualizerAudioNodes(webAudio, playbackType);
            if (nodes.length === 0) {
                analyserRef.current = null;
                freqDataRef.current = null;
                timeDataRef.current = null;
                return;
            }

            const analyser = webAudio.context.createAnalyser();
            analyser.fftSize = 2048;
            analyser.minDecibels = DB_MIN;
            analyser.maxDecibels = DB_MAX;
            // High hardware smoothing softens sharp kick transients cleanly into mild liquid momentum
            analyser.smoothingTimeConstant = 0.72;

            const connectedNodes: AudioNode[] = [];
            for (const node of nodes) {
                try {
                    node.connect(analyser);
                    connectedNodes.push(node);
                } catch {
                    // ignore disconnected or foreign nodes
                }
            }

            if (connectedNodes.length === 0) {
                analyserRef.current = null;
                freqDataRef.current = null;
                timeDataRef.current = null;
                return;
            }

            analyserRef.current = analyser;
            freqDataRef.current = new Uint8Array(analyser.frequencyBinCount);
            timeDataRef.current = new Uint8Array(analyser.fftSize);

            return () => {
                for (const node of connectedNodes) {
                    try {
                        node.disconnect(analyser);
                    } catch {
                        // ignore teardown disconnect failure
                    }
                }
                analyserRef.current = null;
                freqDataRef.current = null;
                timeDataRef.current = null;
            };
        }, [playbackType, webAudio]);

        useEffect(() => {
            let rafId = 0;
            let isVisible = true;
            let lastTimeMs = performance.now();
            const noiseHistogram = new Uint16Array(256);
            const audioFeatures: StaffAudioFeatures = { bass: 0, mid: 0, treble: 0 };
            const lastLinePaths: string[] = [];
            const lastClefTransforms: string[] = [];
            const lastClefOpacities: string[] = [];
            const lastClefGlowOpacities: string[] = [];
            const lastNoteHrefIds: string[] = [];
            const lastNoteTransforms: string[] = [];
            const lastNoteOpacities: string[] = [];

            const reduceMotionMedia =
                typeof window !== 'undefined' && typeof window.matchMedia === 'function'
                    ? window.matchMedia('(prefers-reduced-motion: reduce)')
                    : null;
            let reducedMotion = reduceMotionMedia?.matches ?? false;

            const applyFrameToDom = () => {
                const buffers = renderBuffersRef.current;
                const activeConfig = configRef.current;
                const prefix = uidRef.current;

                for (let lineIdx = 0; lineIdx < activeConfig.lineCount; lineIdx += 1) {
                    const lineEl = linePathRefs.current[lineIdx];
                    const nextPath = buffers.linePaths[lineIdx];
                    if (lineEl && lastLinePaths[lineIdx] !== nextPath) {
                        lineEl.setAttribute('d', nextPath);
                        lastLinePaths[lineIdx] = nextPath;
                    }
                }

                for (let c = 0; c < 2; c += 1) {
                    const clefGroup = clefGroupRefs.current[c];
                    const clefGlow = clefGlowRefs.current[c];
                    const clefFrame = buffers.clefFrames[c];

                    if (clefGroup) {
                        const nextTransform = `translate(${clefFrame.x.toFixed(2)}, ${clefFrame.y.toFixed(2)}) rotate(${clefFrame.rotationDeg.toFixed(2)}) scale(${clefFrame.scale.toFixed(3)})`;
                        if (lastClefTransforms[c] !== nextTransform) {
                            clefGroup.setAttribute('transform', nextTransform);
                            lastClefTransforms[c] = nextTransform;
                        }
                        const nextOpacity = clefFrame.opacity.toFixed(3);
                        if (lastClefOpacities[c] !== nextOpacity) {
                            clefGroup.setAttribute('opacity', nextOpacity);
                            lastClefOpacities[c] = nextOpacity;
                        }
                    }

                    if (clefGlow) {
                        const nextGlow = clefFrame.glowOpacity.toFixed(3);
                        if (lastClefGlowOpacities[c] !== nextGlow) {
                            clefGlow.setAttribute('opacity', nextGlow);
                            lastClefGlowOpacities[c] = nextGlow;
                        }
                    }
                }

                for (let n = 0; n < activeConfig.noteCount; n += 1) {
                    const noteGroup = noteGroupRefs.current[n];
                    const noteUse = noteUseRefs.current[n];
                    const frame = buffers.noteFrames[n];
                    if (!noteGroup || !noteUse || !frame) {
                        continue;
                    }

                    const targetId = `#${prefix}-note-${frame.kind}-${frame.stemDir}-${frame.colorKey}`;
                    if (lastNoteHrefIds[n] !== targetId) {
                        noteUse.setAttribute('href', targetId);
                        lastNoteHrefIds[n] = targetId;
                    }

                    if (frame.opacity <= 0.002) {
                        if (lastNoteOpacities[n] !== '0') {
                            noteGroup.setAttribute('opacity', '0');
                            lastNoteOpacities[n] = '0';
                        }
                        continue;
                    }

                    const nextTransform = `translate(${frame.x.toFixed(2)}, ${frame.y.toFixed(2)}) rotate(${frame.rotationDeg.toFixed(2)}) scale(${frame.scale.toFixed(3)})`;
                    if (lastNoteTransforms[n] !== nextTransform) {
                        noteGroup.setAttribute('transform', nextTransform);
                        lastNoteTransforms[n] = nextTransform;
                    }
                    const nextOpacity = frame.opacity.toFixed(3);
                    if (lastNoteOpacities[n] !== nextOpacity) {
                        noteGroup.setAttribute('opacity', nextOpacity);
                        lastNoteOpacities[n] = nextOpacity;
                    }
                }
            };

            const renderStaticFrame = () => {
                audioFeatures.bass = 0;
                audioFeatures.mid = 0;
                audioFeatures.treble = 0;

                stepMusicalStaffFrame({
                    audio: audioFeatures,
                    buffers: renderBuffersRef.current,
                    config: configRef.current,
                    dtSec: 0.016,
                    isBuffering: false,
                    isPlaying: false,
                    reducedMotion: true,
                    state: staffStateRef.current,
                });
                applyFrameToDom();
            };

            const shouldScheduleNextFrame = () => {
                if (
                    reducedMotion ||
                    !isVisible ||
                    document.hidden ||
                    isFullScreenCoveredRef.current
                ) {
                    return false;
                }
                if (isPlayingRef.current) {
                    return true;
                }
                return !staffStateRef.current.isSettled;
            };

            const tick = (nowMs: number) => {
                rafId = 0;

                const dtSec = Math.min(0.05, Math.max(0.004, (nowMs - lastTimeMs) / 1000));
                lastTimeMs = nowMs;

                const playing = isPlayingRef.current;
                const buffering = isBufferingRef.current;
                const analyser = analyserRef.current;
                const freqData = freqDataRef.current;
                const timeData = timeDataRef.current;

                if (playing && !buffering && analyser && freqData && timeData) {
                    analyser.getByteFrequencyData(freqData);
                    analyser.getByteTimeDomainData(timeData);

                    const sampleRate = analyser.context.sampleRate || 48_000;
                    const fftSize = analyser.fftSize || 2048;
                    const compensationDb = computeVolumeCompensationDb(
                        volumeRef.current,
                        mutedRef.current,
                    );

                    const bands = computeDetailedAudioBands(
                        freqData,
                        sampleRate,
                        fftSize,
                        compensationDb,
                        DB_RANGE,
                        noiseHistogram,
                    );
                    const timeMetrics = computeTimeDomainMetrics(timeData, compensationDb);
                    const floor = bands.noiseFloor;
                    const peakSignal = Math.max(bands.subBass, bands.bass, bands.mid, bands.treble);
                    const activeSignal =
                        timeMetrics.rms > 0.001 || Math.max(0, peakSignal - floor) > 2;
                    const overallLevel = Math.min(
                        1,
                        (bands.subBass + bands.bass + bands.mid + bands.treble) / 520,
                    );
                    const bassLevel = Math.min(1, (bands.subBass + bands.bass) / 300);

                    const dynamics = stepPassageDynamics({
                        activeSignal,
                        bassLevel,
                        dtSec,
                        highFlux: 0,
                        overallLevel,
                        state: dynamicsRef.current,
                    });
                    const boost = dynamics.quietBoost;
                    const tr = trackersRef.current;

                    const subBassStep = stepAdaptiveBand(
                        bands.subBass,
                        tr.subBass,
                        dtSec,
                        floor,
                        boost,
                    );
                    const bassStep = stepAdaptiveBand(bands.bass, tr.bass, dtSec, floor, boost);
                    const lowMidStep = stepAdaptiveBand(
                        bands.lowMid,
                        tr.lowMid,
                        dtSec,
                        floor,
                        boost,
                    );
                    const midStep = stepAdaptiveBand(bands.mid, tr.mid, dtSec, floor, boost);
                    const highMidStep = stepAdaptiveBand(
                        bands.highMid,
                        tr.highMid,
                        dtSec,
                        floor,
                        boost,
                    );
                    const trebleStep = stepAdaptiveBand(
                        bands.treble,
                        tr.treble,
                        dtSec,
                        floor,
                        boost,
                    );
                    const vocalStep = stepAdaptiveBand(
                        bands.vocalSpread,
                        tr.vocal,
                        dtSec,
                        floor,
                        boost,
                    );

                    tr.subBass = subBassStep.nextTracker;
                    tr.bass = bassStep.nextTracker;
                    tr.lowMid = lowMidStep.nextTracker;
                    tr.mid = midStep.nextTracker;
                    tr.highMid = highMidStep.nextTracker;
                    tr.treble = trebleStep.nextTracker;
                    tr.vocal = vocalStep.nextTracker;

                    audioFeatures.bass = Math.min(
                        1,
                        subBassStep.normalized * 0.42 +
                            bassStep.normalized * 0.46 +
                            timeMetrics.rms * 0.2,
                    );
                    audioFeatures.mid = Math.min(
                        1,
                        lowMidStep.normalized * 0.25 +
                            midStep.normalized * 0.4 +
                            vocalStep.normalized * 0.35,
                    );
                    audioFeatures.treble = Math.min(
                        1,
                        trebleStep.normalized * 0.62 + highMidStep.normalized * 0.38,
                    );
                } else if (playing && !buffering && !analyser) {
                    audioFeatures.bass = 0.22;
                    audioFeatures.mid = 0.26;
                    audioFeatures.treble = 0.18;
                } else {
                    audioFeatures.bass = 0;
                    audioFeatures.mid = 0;
                    audioFeatures.treble = 0;
                    stepPassageDynamics({
                        activeSignal: false,
                        bassLevel: 0,
                        dtSec,
                        highFlux: 0,
                        overallLevel: 0,
                        state: dynamicsRef.current,
                    });
                }

                stepMusicalStaffFrame({
                    audio: audioFeatures,
                    buffers: renderBuffersRef.current,
                    config: configRef.current,
                    dtSec,
                    isBuffering: buffering,
                    isPlaying: playing,
                    reducedMotion,
                    state: staffStateRef.current,
                });
                applyFrameToDom();

                if (shouldScheduleNextFrame()) {
                    rafId = requestAnimationFrame(tick);
                }
            };

            const wake = () => {
                if (reducedMotion) {
                    if (rafId) {
                        cancelAnimationFrame(rafId);
                        rafId = 0;
                    }
                    renderStaticFrame();
                    return;
                }

                if (isPlayingRef.current) {
                    staffStateRef.current.isSettled = false;
                }

                if (!rafId && shouldScheduleNextFrame()) {
                    lastTimeMs = performance.now();
                    rafId = requestAnimationFrame(tick);
                } else if (!rafId && !isPlayingRef.current && staffStateRef.current.isSettled) {
                    renderStaticFrame();
                }
            };
            wakeRef.current = wake;

            const onVisibilityChange = () => {
                wake();
            };

            const onReducedMotionChange = (event: MediaQueryListEvent) => {
                reducedMotion = event.matches;
                wake();
            };

            let observer: IntersectionObserver | null = null;
            if (containerRef.current && typeof IntersectionObserver !== 'undefined') {
                observer = new IntersectionObserver((entries) => {
                    isVisible = entries.some((entry) => entry.isIntersecting);
                    wake();
                });
                observer.observe(containerRef.current);
            }

            document.addEventListener('visibilitychange', onVisibilityChange);
            reduceMotionMedia?.addEventListener('change', onReducedMotionChange);

            if (reducedMotion || !isPlayingRef.current) {
                renderStaticFrame();
            } else {
                wake();
            }

            return () => {
                wakeRef.current = null;
                observer?.disconnect();
                document.removeEventListener('visibilitychange', onVisibilityChange);
                reduceMotionMedia?.removeEventListener('change', onReducedMotionChange);
                if (rafId) {
                    cancelAnimationFrame(rafId);
                }
            };
        }, []);

        const activePalette = useMemo(() => resolveMusicalStaffPalette(palette), [palette]);

        const lineIndices = useMemo(
            () => Array.from({ length: config.lineCount }, (_, index) => index),
            [config.lineCount],
        );
        const noteSlots = useMemo(
            () => Array.from({ length: config.noteCount }, (_, index) => index),
            [config.noteCount],
        );

        const maskX = -60;
        const maskY = -40;
        const maskW = config.viewBoxWidth + 120;
        const maskH = config.viewBoxHeight + 80;

        return (
            <div
                aria-hidden="true"
                className={clsx(styles.staffContainer, className)}
                ref={containerRef}
            >
                <svg
                    className={styles.staffSvg}
                    preserveAspectRatio="xMinYMid meet"
                    viewBox={`0 0 ${config.viewBoxWidth} ${config.viewBoxHeight}`}
                >
                    <defs>
                        <filter
                            height="180%"
                            id={`${uid}-edge-blur`}
                            width="124%"
                            x="-12%"
                            y="-40%"
                        >
                            <feGaussianBlur stdDeviation="5.5 3.6" />
                        </filter>

                        <linearGradient
                            gradientUnits="userSpaceOnUse"
                            id={`${uid}-focus-grad`}
                            x1="0"
                            x2={config.viewBoxWidth}
                            y1="0"
                            y2="0"
                        >
                            <stop offset="0%" stopColor="#000" />
                            <stop offset="5%" stopColor="#323232" />
                            <stop offset="12%" stopColor="#fff" />
                            <stop offset="76%" stopColor="#fff" />
                            <stop offset="88%" stopColor="#262626" />
                            <stop offset="96%" stopColor="#000" />
                            <stop offset="100%" stopColor="#000" />
                        </linearGradient>

                        <mask
                            height={maskH}
                            id={`${uid}-focus-mask`}
                            maskUnits="userSpaceOnUse"
                            width={maskW}
                            x={maskX}
                            y={maskY}
                        >
                            <rect
                                fill={`url(#${uid}-focus-grad)`}
                                height={maskH}
                                width={maskW}
                                x={maskX}
                                y={maskY}
                            />
                        </mask>

                        <linearGradient
                            gradientUnits="userSpaceOnUse"
                            id={`${uid}-blur-grad`}
                            x1="0"
                            x2={config.viewBoxWidth}
                            y1="0"
                            y2="0"
                        >
                            <stop offset="0%" stopColor="#000" />
                            <stop offset="3.5%" stopColor="#a8a8a8" />
                            <stop offset="8.5%" stopColor="#e8e8e8" />
                            <stop offset="16%" stopColor="#242424" />
                            <stop offset="50%" stopColor="#141414" />
                            <stop offset="73%" stopColor="#282828" />
                            <stop offset="84%" stopColor="#f2f2f2" />
                            <stop offset="93.5%" stopColor="#727272" />
                            <stop offset="99%" stopColor="#000" />
                            <stop offset="100%" stopColor="#000" />
                        </linearGradient>

                        <mask
                            height={maskH}
                            id={`${uid}-blur-mask`}
                            maskUnits="userSpaceOnUse"
                            width={maskW}
                            x={maskX}
                            y={maskY}
                        >
                            <rect
                                fill={`url(#${uid}-blur-grad)`}
                                height={maskH}
                                width={maskW}
                                x={maskX}
                                y={maskY}
                            />
                        </mask>

                        <linearGradient
                            gradientUnits="userSpaceOnUse"
                            id={`${uid}-clef-grad`}
                            x1="-12"
                            x2="12"
                            y1="-50"
                            y2="28"
                        >
                            <stop
                                className={styles.staffStop}
                                offset="0%"
                                stopColor={activePalette.clefStops[0]}
                            />
                            <stop
                                className={styles.staffStop}
                                offset="48%"
                                stopColor={activePalette.clefStops[1]}
                            />
                            <stop
                                className={styles.staffStop}
                                offset="100%"
                                stopColor={activePalette.clefStops[2]}
                            />
                        </linearGradient>

                        <linearGradient
                            gradientUnits="userSpaceOnUse"
                            id={`${uid}-line-grad`}
                            x1="0"
                            x2={config.viewBoxWidth}
                            y1="0"
                            y2="0"
                        >
                            <stop
                                className={styles.staffStop}
                                offset="0%"
                                stopColor={activePalette.lineStops[0]}
                                stopOpacity="0.48"
                            />
                            <stop
                                className={styles.staffStop}
                                offset="50%"
                                stopColor={activePalette.lineStops[1]}
                                stopOpacity="0.72"
                            />
                            <stop
                                className={styles.staffStop}
                                offset="100%"
                                stopColor={activePalette.lineStops[2]}
                                stopOpacity="0.42"
                            />
                        </linearGradient>

                        {COLOR_KEYS.map((colorKey) => {
                            const [startColor, endColor] = activePalette.notePairs[colorKey];
                            return (
                                <linearGradient
                                    gradientUnits="userSpaceOnUse"
                                    id={`${uid}-grad-${colorKey}`}
                                    key={colorKey}
                                    x1="-10"
                                    x2="34"
                                    y1="32"
                                    y2="-32"
                                >
                                    <stop
                                        className={styles.staffStop}
                                        offset="0%"
                                        stopColor={startColor}
                                    />
                                    <stop
                                        className={styles.staffStop}
                                        offset="100%"
                                        stopColor={endColor}
                                    />
                                </linearGradient>
                            );
                        })}

                        {NOTE_KINDS.map((kind) =>
                            STEM_DIRECTIONS.map((stemDir) =>
                                COLOR_KEYS.map((colorKey) => (
                                    <NoteGlyphDef
                                        gradientId={`${uid}-grad-${colorKey}`}
                                        id={`${uid}-note-${kind}-${stemDir}-${colorKey}`}
                                        key={`${kind}-${stemDir}-${colorKey}`}
                                        kind={kind}
                                        stemDir={stemDir}
                                    />
                                )),
                            ),
                        )}
                    </defs>

                    <g mask={`url(#${uid}-focus-mask)`}>
                        <g id={`${uid}-scene`}>
                            <g>
                                {lineIndices.map((lineIdx) => {
                                    const isMiddleAccent = lineIdx === 2;
                                    return (
                                        <path
                                            className={
                                                isMiddleAccent
                                                    ? styles.staffLineAccent
                                                    : styles.staffLine
                                            }
                                            key={lineIdx}
                                            ref={(el) => {
                                                linePathRefs.current[lineIdx] = el;
                                            }}
                                            stroke={
                                                isMiddleAccent
                                                    ? `url(#${uid}-line-grad)`
                                                    : undefined
                                            }
                                            strokeOpacity={
                                                isMiddleAccent
                                                    ? 0.62
                                                    : (STAFF_LINE_BASE_OPACITIES[lineIdx] ?? 0.24)
                                            }
                                        />
                                    );
                                })}
                            </g>

                            <g>
                                {noteSlots.map((slotIndex) => (
                                    <g
                                        className={styles.noteGroup}
                                        key={slotIndex}
                                        opacity={0}
                                        ref={(el) => {
                                            noteGroupRefs.current[slotIndex] = el;
                                        }}
                                    >
                                        <use
                                            href={`#${uid}-note-eighth-up-orange`}
                                            ref={(el) => {
                                                noteUseRefs.current[slotIndex] = el;
                                            }}
                                        />
                                    </g>
                                ))}
                            </g>

                            <g
                                className={styles.clefGroup}
                                opacity={0.94}
                                ref={(el) => {
                                    clefGroupRefs.current[0] = el;
                                }}
                            >
                                <path
                                    d={TREBLE_CLEF_SPINE_PATH}
                                    fill="none"
                                    opacity={0.18}
                                    ref={(el) => {
                                        clefGlowRefs.current[0] = el;
                                    }}
                                    stroke={`url(#${uid}-clef-grad)`}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth="7.4"
                                />
                                <path
                                    d={TREBLE_CLEF_SPINE_PATH}
                                    fill="none"
                                    stroke={`url(#${uid}-clef-grad)`}
                                    strokeLinecap="round"
                                    strokeLinejoin="round"
                                    strokeWidth="2.8"
                                />
                                <path
                                    d={TREBLE_CLEF_ACCENT_PATH}
                                    fill="none"
                                    stroke={`url(#${uid}-clef-grad)`}
                                    strokeLinecap="round"
                                    strokeWidth="4.6"
                                />
                                <circle
                                    cx="-6.6"
                                    cy="19.6"
                                    fill={`url(#${uid}-clef-grad)`}
                                    r="3.4"
                                />
                            </g>

                            {config.showSecondaryClef && (
                                <g
                                    className={styles.clefGroup}
                                    opacity={0.36}
                                    ref={(el) => {
                                        clefGroupRefs.current[1] = el;
                                    }}
                                >
                                    <path
                                        d={TREBLE_CLEF_SPINE_PATH}
                                        fill="none"
                                        opacity={0.12}
                                        ref={(el) => {
                                            clefGlowRefs.current[1] = el;
                                        }}
                                        stroke={`url(#${uid}-clef-grad)`}
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeWidth="6.0"
                                    />
                                    <path
                                        d={TREBLE_CLEF_SPINE_PATH}
                                        fill="none"
                                        stroke={`url(#${uid}-clef-grad)`}
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        strokeWidth="2.5"
                                    />
                                    <path
                                        d={TREBLE_CLEF_ACCENT_PATH}
                                        fill="none"
                                        stroke={`url(#${uid}-clef-grad)`}
                                        strokeLinecap="round"
                                        strokeWidth="3.8"
                                    />
                                    <circle
                                        cx="-6.6"
                                        cy="19.6"
                                        fill={`url(#${uid}-clef-grad)`}
                                        r="2.9"
                                    />
                                </g>
                            )}
                        </g>
                    </g>

                    <use
                        filter={`url(#${uid}-edge-blur)`}
                        href={`#${uid}-scene`}
                        mask={`url(#${uid}-blur-mask)`}
                    />
                </svg>
            </div>
        );
    },
);

WavyMusicalStaff.displayName = 'WavyMusicalStaff';
export { DEFAULT_MUSICAL_STAFF_CONFIG };
