import clsx from 'clsx';
import { memo, useEffect, useLayoutEffect, useRef } from 'react';

import {
    AdaptiveBandTracker,
    type BanglePalette,
    type BangleRingInput,
    type BlobFrameState,
    computeBandMicroFluxInto,
    computeBeatFlux,
    computeDetailedAudioBandsInto,
    computeHighFlux,
    computeTimeDomainMetricsInto,
    computeVolumeCompensationDb,
    createBlobFrameState,
    createCoupledBanglesState,
    type DetailedAudioBands,
    OnsetTrackerState,
    PassageDynamicsState,
    resetCoupledBanglesAccumulator,
    stepAdaptiveBandInPlace,
    stepBeatImpulseValue,
    stepContinuousOnsetValue,
    stepCoupledBanglesPhysics,
    stepLaggedWave,
    stepPassageDynamics,
    type TimeDomainMetrics,
} from './audio-reactive-blobs-math';
import styles from './echo-audio-reactive-blobs.module.css';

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

export type { BanglePalette };

interface EchoAudioReactiveBlobsProps {
    palette?: BanglePalette | null;
}

const DEFAULT_PALETTE: BanglePalette = {
    ring0: ['#9288ff', '#5c52d6'],
    ring1: ['#7a8cff', '#4850c8'],
    ring2: ['#6878e8', '#4238a8'],
};

const DB_MIN = -105;
const DB_MAX = -18;
const DB_RANGE = DB_MAX - DB_MIN;
const RING_SPRITE_PAD = 16;
const RING_GLOW_BLURS = [5, 5, 6] as const;
const RING_GLOW_ALPHA = 0.35;
const RING_FALLBACK_DIAMETERS = [102, 184, 266] as const;
const RING_FALLBACK_WIDTHS = [9.5, 9.5, 8.5] as const;

function bakeRingSpriteCanvas(
    canvas: HTMLCanvasElement,
    slot: HTMLElement,
    ringIndex: number,
    colors: readonly [string, string],
): void {
    const diameter = slot.clientWidth || RING_FALLBACK_DIAMETERS[ringIndex] || 102;
    const rawRingWidth = Number.parseFloat(getComputedStyle(slot).getPropertyValue('--ring-width'));
    const ringWidth =
        Number.isFinite(rawRingWidth) && rawRingWidth > 0
            ? rawRingWidth
            : RING_FALLBACK_WIDTHS[ringIndex] || 8;
    const blurPx = RING_GLOW_BLURS[ringIndex] || 5;

    const dpr = Math.min(1.5, window.devicePixelRatio || 1);
    const spriteKey = `${diameter}|${ringWidth}|${dpr}|${RING_SPRITE_PAD}|${blurPx}|${RING_GLOW_ALPHA}|${colors[0]}|${colors[1]}`;
    if (canvas.dataset.spriteKey === spriteKey) return;
    canvas.dataset.spriteKey = spriteKey;

    const cssSize = diameter + RING_SPRITE_PAD * 2;
    const pixelSize = Math.max(1, Math.round(cssSize * dpr));
    if (canvas.width !== pixelSize) canvas.width = pixelSize;
    if (canvas.height !== pixelSize) canvas.height = pixelSize;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssSize, cssSize);

    const cx = cssSize / 2;
    const cy = cssSize / 2;
    const radius = Math.max(4, diameter / 2 - ringWidth / 2);
    const diag = (diameter / 2) * Math.SQRT1_2;
    const grad = ctx.createLinearGradient(cx - diag, cy - diag, cx + diag, cy + diag);
    grad.addColorStop(0, colors[0]);
    grad.addColorStop(1, colors[1]);

    ctx.save();
    ctx.strokeStyle = grad;
    ctx.lineWidth = ringWidth;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    // Subtle translucent glow pass underneath a crisp ring stroke for a cleaner halo
    ctx.globalAlpha = RING_GLOW_ALPHA;
    ctx.shadowColor = colors[0];
    ctx.shadowBlur = blurPx;
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';
    ctx.stroke();
    ctx.restore();
}

const createTracker = (floor = 12, peak = 42): AdaptiveBandTracker => ({ floor, peak });

const INITIAL_TRACKERS = () => ({
    bass: createTracker(16, 48),
    highMid: createTracker(11, 36),
    lowMid: createTracker(14, 42),
    mid: createTracker(13, 40),
    subBass: createTracker(18, 52),
    treble: createTracker(10, 34),
    vocal: createTracker(12, 38),
});

export const EchoAudioReactiveBlobs = memo(({ palette }: EchoAudioReactiveBlobsProps) => {
    const { webAudio } = useWebAudio();
    const playbackType = usePlaybackType();
    const playerStatus = usePlayerStatus();
    const currentSong = usePlayerSong();
    const playerVolume = usePlayerVolume();
    const playerMuted = usePlayerMuted();
    const isFullScreenCovered = useFullScreenPlayerStore(
        (state) =>
            state.expanded ||
            state.fullScreenMounted ||
            state.visualizerExpanded ||
            state.videoExpanded,
    );
    const isPlaying = playerStatus === PlayerStatus.PLAYING;

    const stageRef = useRef<HTMLDivElement | null>(null);
    const blobRefs = useRef<(HTMLDivElement | null)[]>([null, null, null]);
    const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([null, null, null]);
    const wakeRef = useRef<(() => void) | null>(null);
    const analyserRef = useRef<AnalyserNode | null>(null);
    const freqDataRef = useRef<null | Uint8Array<ArrayBuffer>>(null);
    const prevFreqDataRef = useRef<null | Uint8Array<ArrayBuffer>>(null);
    const timeDataRef = useRef<null | Uint8Array<ArrayBuffer>>(null);
    const hasPrevSpectrumRef = useRef(false);

    const isPlayingRef = useRef(isPlaying);
    const isFullScreenCoveredRef = useRef(isFullScreenCovered);
    const volumeRef = useRef(playerVolume);
    const mutedRef = useRef(playerMuted);
    const paletteRef = useRef<BanglePalette>(palette || DEFAULT_PALETTE);
    const trackersRef = useRef(INITIAL_TRACKERS());
    const kickOnsetStateRef = useRef<OnsetTrackerState>({ emaFloor: 6, emaVariance: 4 });
    const highOnsetStateRef = useRef<OnsetTrackerState>({ emaFloor: 8, emaVariance: 5 });
    const dynamicsRef = useRef<PassageDynamicsState>({
        bassDominance: 0,
        macroEnergy: 0,
        percussionDensity: 0,
        quietBoost: 1,
    });
    const coupledStateRef = useRef(createCoupledBanglesState());

    isPlayingRef.current = isPlaying;
    isFullScreenCoveredRef.current = isFullScreenCovered;
    volumeRef.current = playerVolume;
    mutedRef.current = playerMuted;
    paletteRef.current = palette || DEFAULT_PALETTE;

    useEffect(() => {
        wakeRef.current?.();
    }, [isFullScreenCovered, isPlaying, palette]);

    useEffect(() => {
        trackersRef.current = INITIAL_TRACKERS();
        kickOnsetStateRef.current = { emaFloor: 6, emaVariance: 4 };
        highOnsetStateRef.current = { emaFloor: 8, emaVariance: 5 };
        dynamicsRef.current = {
            bassDominance: 0,
            macroEnergy: 0,
            percussionDensity: 0,
            quietBoost: 1,
        };
        resetCoupledBanglesAccumulator(coupledStateRef.current);
        hasPrevSpectrumRef.current = false;
    }, [currentSong?.id]);

    useEffect(() => {
        if (isPlaying && webAudio?.context.state === 'suspended') {
            webAudio.context.resume().catch(() => {});
        }
    }, [isPlaying, webAudio]);

    useEffect(() => {
        if (!webAudio || webAudio.context.state === 'closed') {
            analyserRef.current = null;
            freqDataRef.current = null;
            prevFreqDataRef.current = null;
            timeDataRef.current = null;
            hasPrevSpectrumRef.current = false;
            return;
        }

        const nodes = getVisualizerAudioNodes(webAudio, playbackType);
        if (nodes.length === 0) {
            analyserRef.current = null;
            freqDataRef.current = null;
            prevFreqDataRef.current = null;
            timeDataRef.current = null;
            hasPrevSpectrumRef.current = false;
            return;
        }

        const analyser = webAudio.context.createAnalyser();
        analyser.fftSize = 1024;
        analyser.minDecibels = DB_MIN;
        analyser.maxDecibels = DB_MAX;
        analyser.smoothingTimeConstant = 0.24;

        const connectedNodes: AudioNode[] = [];
        for (const node of nodes) {
            try {
                node.connect(analyser);
                connectedNodes.push(node);
            } catch {
                // ignore cross-context or disposed nodes
            }
        }

        if (connectedNodes.length === 0) {
            analyserRef.current = null;
            freqDataRef.current = null;
            prevFreqDataRef.current = null;
            timeDataRef.current = null;
            hasPrevSpectrumRef.current = false;
            return;
        }

        analyserRef.current = analyser;
        freqDataRef.current = new Uint8Array(analyser.frequencyBinCount);
        prevFreqDataRef.current = new Uint8Array(analyser.frequencyBinCount);
        timeDataRef.current = new Uint8Array(analyser.fftSize);
        hasPrevSpectrumRef.current = false;

        return () => {
            for (const node of connectedNodes) {
                try {
                    node.disconnect(analyser);
                } catch {
                    // ignore disconnect errors during teardown
                }
            }
            analyserRef.current = null;
            freqDataRef.current = null;
            prevFreqDataRef.current = null;
            timeDataRef.current = null;
            hasPrevSpectrumRef.current = false;
        };
    }, [playbackType, webAudio]);

    useEffect(() => {
        let rafId = 0;
        let isVisible = true;
        let lastTimeMs = performance.now();
        let beatPulse0 = 0;
        let beatPulse1 = 0;
        let beatPulse2 = 0;
        let snarePulse = 0;
        let prevKickStrength = 0;
        let prevHighStrength = 0;
        let prevMicro1 = 0;
        let prevMicro2 = 0;
        let lastPlaying = isPlayingRef.current;

        // Preallocated scratch & physics buffers eliminate per-frame heap churn
        const noiseHistogram = new Uint16Array(256);
        const bandsOut: DetailedAudioBands = {
            bass: 0,
            highMid: 0,
            lowMid: 0,
            mid: 0,
            noiseFloor: 0,
            subBass: 0,
            treble: 0,
            vocalSpread: 0,
        };
        const timeMetricsOut: TimeDomainMetrics = { edge: 0, peak: 0, rms: 0 };
        const microFluxOut: [number, number, number] = [0, 0, 0];
        const dynamicsArgs = {
            activeSignal: false,
            bassLevel: 0,
            dtSec: 0,
            highFlux: 0,
            overallLevel: 0,
            state: dynamicsRef.current,
        };
        const outFrames: [BlobFrameState, BlobFrameState, BlobFrameState] = [
            createBlobFrameState(),
            createBlobFrameState(),
            createBlobFrameState(),
        ];
        const ringInputs: [BangleRingInput, BangleRingInput, BangleRingInput] = [
            { beatPulse: 0, flexDrive: 0, impulseKick: 0, microRaw: 0, normalizedBand: 0 },
            { beatPulse: 0, flexDrive: 0, impulseKick: 0, microRaw: 0, normalizedBand: 0 },
            { beatPulse: 0, flexDrive: 0, impulseKick: 0, microRaw: 0, normalizedBand: 0 },
        ];
        const physicsArgs = {
            activeSignal: false,
            dtSec: 0,
            dynamics: dynamicsRef.current,
            inputs: ringInputs,
            outFrames,
            state: coupledStateRef.current,
        };
        const ringSettled = [false, false, false];
        const lastScaleX = [-1, -1, -1];
        const lastScaleY = [-1, -1, -1];
        const lastOpacityVals = [-1, -1, -1];
        let lastFrameCommitMs = 0;

        const shouldRun = () => isVisible && !document.hidden && !isFullScreenCoveredRef.current;

        const pauseLoop = () => {
            if (rafId) {
                cancelAnimationFrame(rafId);
                rafId = 0;
            }
        };

        const tick = (nowMs: number) => {
            rafId = 0;
            if (!shouldRun()) {
                return;
            }

            // Avoid redundant >60fps DOM writes on high-refresh monitors while keeping smooth dt integration
            if (lastFrameCommitMs && nowMs - lastFrameCommitMs < 15) {
                rafId = requestAnimationFrame(tick);
                return;
            }
            lastFrameCommitMs = nowMs;

            const dtSec = Math.min(0.05, Math.max(0.004, (nowMs - lastTimeMs) / 1000));
            lastTimeMs = nowMs;

            for (let i = 0; i < 3; i += 1) {
                ringInputs[i].beatPulse = 0;
                ringInputs[i].flexDrive = 0;
                ringInputs[i].impulseKick = 0;
                ringInputs[i].microRaw = 0;
                ringInputs[i].normalizedBand = 0;
            }

            let kickStrength = 0;
            let highStrength = 0;
            let activeSignal = false;

            const analyser = analyserRef.current;
            const freqData = freqDataRef.current;
            const prevFreqData = prevFreqDataRef.current;
            const timeData = timeDataRef.current;
            const playing = isPlayingRef.current;

            if (playing && analyser && freqData && prevFreqData && timeData) {
                analyser.getByteFrequencyData(freqData);
                analyser.getByteTimeDomainData(timeData);

                const sampleRate = analyser.context.sampleRate || 48_000;
                const fftSize = analyser.fftSize || 1024;
                const compensationDb = computeVolumeCompensationDb(
                    volumeRef.current,
                    mutedRef.current,
                );

                computeDetailedAudioBandsInto(
                    freqData,
                    bandsOut,
                    sampleRate,
                    fftSize,
                    compensationDb,
                    DB_RANGE,
                    noiseHistogram,
                );
                computeTimeDomainMetricsInto(timeData, timeMetricsOut, compensationDb);

                const prevSpectrum = hasPrevSpectrumRef.current ? prevFreqData : null;
                const kickFlux = computeBeatFlux(freqData, prevSpectrum, sampleRate, fftSize);
                const highFlux = computeHighFlux(freqData, prevSpectrum, sampleRate, fftSize);
                const floor = bandsOut.noiseFloor;
                computeBandMicroFluxInto(
                    freqData,
                    prevSpectrum,
                    microFluxOut,
                    sampleRate,
                    fftSize,
                    floor,
                );
                prevFreqData.set(freqData);
                hasPrevSpectrumRef.current = true;

                const peakSignal = Math.max(
                    bandsOut.subBass,
                    bandsOut.bass,
                    bandsOut.mid,
                    bandsOut.treble,
                );
                activeSignal = timeMetricsOut.rms > 0.001 || Math.max(0, peakSignal - floor) > 2;

                const overallLevel = Math.min(
                    1,
                    (bandsOut.subBass + bandsOut.bass + bandsOut.mid + bandsOut.treble) / 520,
                );
                const bassLevel = Math.min(1, (bandsOut.subBass + bandsOut.bass) / 300);

                dynamicsArgs.activeSignal = activeSignal;
                dynamicsArgs.bassLevel = bassLevel;
                dynamicsArgs.dtSec = dtSec;
                dynamicsArgs.highFlux = highFlux;
                dynamicsArgs.overallLevel = overallLevel;
                dynamicsArgs.state = dynamicsRef.current;
                const dynamics = stepPassageDynamics(dynamicsArgs);
                const boost = dynamics.quietBoost;

                const tr = trackersRef.current;
                const subBassNorm = stepAdaptiveBandInPlace(
                    bandsOut.subBass,
                    tr.subBass,
                    dtSec,
                    floor,
                    boost,
                );
                const bassNorm = stepAdaptiveBandInPlace(
                    bandsOut.bass,
                    tr.bass,
                    dtSec,
                    floor,
                    boost,
                );
                const lowMidNorm = stepAdaptiveBandInPlace(
                    bandsOut.lowMid,
                    tr.lowMid,
                    dtSec,
                    floor,
                    boost,
                );
                const midNorm = stepAdaptiveBandInPlace(bandsOut.mid, tr.mid, dtSec, floor, boost);
                const highMidNorm = stepAdaptiveBandInPlace(
                    bandsOut.highMid,
                    tr.highMid,
                    dtSec,
                    floor,
                    boost,
                );
                const trebleNorm = stepAdaptiveBandInPlace(
                    bandsOut.treble,
                    tr.treble,
                    dtSec,
                    floor,
                    boost,
                );
                const vocalNorm = stepAdaptiveBandInPlace(
                    bandsOut.vocalSpread,
                    tr.vocal,
                    dtSec,
                    floor,
                    boost,
                );

                kickStrength = stepContinuousOnsetValue(
                    dtSec,
                    kickFlux,
                    kickOnsetStateRef.current,
                    5,
                );
                highStrength = stepContinuousOnsetValue(
                    dtSec,
                    highFlux,
                    highOnsetStateRef.current,
                    6,
                );

                const transientCrest = Math.max(0, timeMetricsOut.peak - timeMetricsOut.rms);
                const micro0 = Math.min(1, microFluxOut[0] * 0.78 + transientCrest * 0.42);
                const micro1 = Math.min(1, microFluxOut[1] * 0.86 + timeMetricsOut.edge * 0.24);
                const micro2 = Math.min(1, microFluxOut[2] * 0.76 + timeMetricsOut.edge * 0.56);

                ringInputs[0].microRaw = micro0;
                ringInputs[1].microRaw = micro1;
                ringInputs[2].microRaw = micro2;

                ringInputs[0].normalizedBand = Math.min(
                    1.25,
                    subBassNorm * 0.38 +
                        bassNorm * 0.44 +
                        timeMetricsOut.rms * 0.34 +
                        transientCrest * 0.3,
                );
                ringInputs[1].normalizedBand = Math.min(
                    1.25,
                    lowMidNorm * 0.26 + midNorm * 0.38 + vocalNorm * 0.32 + highMidNorm * 0.14,
                );
                ringInputs[2].normalizedBand = Math.min(
                    1.25,
                    trebleNorm * 0.55 +
                        highMidNorm * 0.28 +
                        timeMetricsOut.edge * 0.3 +
                        snarePulse * 0.25,
                );

                // Inject discrete rising-edge impact momentum cleanly so frame rates never scale impulse energy
                ringInputs[0].impulseKick = Math.max(0, kickStrength - prevKickStrength * 0.65);
                ringInputs[1].impulseKick = Math.max(0, micro1 - prevMicro1) * 0.6;
                ringInputs[2].impulseKick = Math.max(
                    0,
                    Math.max(highStrength - prevHighStrength * 0.65, (micro2 - prevMicro2) * 0.75),
                );

                prevKickStrength = kickStrength;
                prevHighStrength = highStrength;
                prevMicro1 = micro1;
                prevMicro2 = micro2;

                ringInputs[0].flexDrive = (subBassNorm - bassNorm) * 0.016;
                ringInputs[1].flexDrive = (lowMidNorm - highMidNorm) * 0.02;
                ringInputs[2].flexDrive = (highMidNorm - trebleNorm) * 0.018;
            } else {
                hasPrevSpectrumRef.current = false;
                prevKickStrength = 0;
                prevHighStrength = 0;
                prevMicro1 = 0;
                prevMicro2 = 0;
                dynamicsArgs.activeSignal = false;
                dynamicsArgs.bassLevel = 0;
                dynamicsArgs.dtSec = dtSec;
                dynamicsArgs.highFlux = 0;
                dynamicsArgs.overallLevel = 0;
                dynamicsArgs.state = dynamicsRef.current;
                stepPassageDynamics(dynamicsArgs);
            }

            const playingChanged = playing !== lastPlaying;
            lastPlaying = playing;
            if (playingChanged) {
                resetCoupledBanglesAccumulator(coupledStateRef.current);
            }

            beatPulse0 = stepBeatImpulseValue(dtSec, kickStrength > 0, beatPulse0, kickStrength);
            snarePulse = stepBeatImpulseValue(dtSec, highStrength > 0, snarePulse, highStrength);
            beatPulse1 = stepLaggedWave(beatPulse0, beatPulse1, dtSec, 22);
            beatPulse2 = stepLaggedWave(beatPulse1, beatPulse2, dtSec, 20);

            ringInputs[0].beatPulse = beatPulse0;
            ringInputs[1].beatPulse = beatPulse1;
            ringInputs[2].beatPulse = beatPulse2;

            const coupledState = coupledStateRef.current;
            physicsArgs.activeSignal = activeSignal;
            physicsArgs.dtSec = dtSec;
            physicsArgs.dynamics = dynamicsRef.current;
            physicsArgs.inputs = ringInputs;
            physicsArgs.outFrames = outFrames;
            physicsArgs.state = coupledState;
            stepCoupledBanglesPhysics(physicsArgs);

            let allSettled = true;
            for (let i = 0; i < 3; i += 1) {
                const el = blobRefs.current[i];
                if (!el) continue;

                const frame = outFrames[i];
                const isCalm =
                    !playing &&
                    frame.energy < 0.0015 &&
                    Math.abs(frame.velocity) < 0.001 &&
                    Math.abs(coupledState.disps[i]) < 0.0005 &&
                    Math.abs(coupledState.flexPos[i]) < 0.0005 &&
                    coupledState.impulseReserves[i] === 0 &&
                    ringInputs[i].beatPulse === 0 &&
                    coupledState.microImpulses[i] === 0;

                if (!isCalm) {
                    allSettled = false;
                }

                if (isCalm && ringSettled[i] && !playingChanged) {
                    continue;
                }

                ringSettled[i] = isCalm;

                // Animate only static pre-baked GPU bitmap layers via transform & opacity above epsilon
                const targetOpacity = playing ? frame.opacity : 0.76;
                if (
                    Math.abs(frame.scaleX - lastScaleX[i]) > 1e-4 ||
                    Math.abs(frame.scaleY - lastScaleY[i]) > 1e-4
                ) {
                    lastScaleX[i] = frame.scaleX;
                    lastScaleY[i] = frame.scaleY;
                    el.style.transform = `translate3d(-50%, -50%, 0) scale(${frame.scaleX.toFixed(4)}, ${frame.scaleY.toFixed(4)})`;
                }
                if (Math.abs(targetOpacity - lastOpacityVals[i]) > 5e-4) {
                    lastOpacityVals[i] = targetOpacity;
                    el.style.opacity = targetOpacity.toFixed(3);
                }
            }

            if (shouldRun() && (playing || !allSettled)) {
                rafId = requestAnimationFrame(tick);
            }
        };

        const wake = () => {
            if (!shouldRun()) {
                pauseLoop();
                return;
            }
            if (!rafId) {
                lastTimeMs = performance.now();
                lastFrameCommitMs = 0;
                resetCoupledBanglesAccumulator(coupledStateRef.current);
                rafId = requestAnimationFrame(tick);
            }
        };
        wakeRef.current = wake;

        const onVisibilityChange = () => {
            if (document.hidden) {
                pauseLoop();
            } else {
                wake();
            }
        };

        let observer: IntersectionObserver | null = null;
        if (stageRef.current && typeof IntersectionObserver !== 'undefined') {
            observer = new IntersectionObserver((entries) => {
                isVisible = entries.some((entry) => entry.isIntersecting);
                if (!isVisible) {
                    pauseLoop();
                } else {
                    wake();
                }
            });
            observer.observe(stageRef.current);
        }

        document.addEventListener('visibilitychange', onVisibilityChange);
        wake();

        return () => {
            wakeRef.current = null;
            observer?.disconnect();
            document.removeEventListener('visibilitychange', onVisibilityChange);
            if (rafId) {
                cancelAnimationFrame(rafId);
            }
        };
    }, []);

    const activePalette = palette || DEFAULT_PALETTE;
    const activePaletteRef = useRef(activePalette);
    activePaletteRef.current = activePalette;

    const syncSprites = (nextPalette: BanglePalette) => {
        const rings = [nextPalette.ring0, nextPalette.ring1, nextPalette.ring2] as const;
        for (let i = 0; i < 3; i += 1) {
            const slot = blobRefs.current[i];
            const canvas = canvasRefs.current[i];
            if (slot && canvas) {
                bakeRingSpriteCanvas(canvas, slot, i, rings[i]);
            }
        }
    };
    const syncSpritesRef = useRef(syncSprites);
    syncSpritesRef.current = syncSprites;

    useLayoutEffect(() => {
        syncSpritesRef.current(activePalette);
    }, [activePalette]);

    useEffect(() => {
        const stage = stageRef.current;
        if (!stage || typeof ResizeObserver === 'undefined') return undefined;
        let rafId = 0;
        let lastWidth = Math.round(stage.clientWidth);
        let lastHeight = Math.round(stage.clientHeight);
        const syncIfChanged = () => {
            rafId = 0;
            const nextWidth = Math.round(stage.clientWidth);
            const nextHeight = Math.round(stage.clientHeight);
            if (nextWidth === lastWidth && nextHeight === lastHeight) return;
            lastWidth = nextWidth;
            lastHeight = nextHeight;
            syncSpritesRef.current(activePaletteRef.current);
        };
        const observer = new ResizeObserver(() => {
            if (!rafId) {
                rafId = requestAnimationFrame(syncIfChanged);
            }
        });
        observer.observe(stage);
        return () => {
            if (rafId) cancelAnimationFrame(rafId);
            observer.disconnect();
        };
    }, []);

    return (
        <div aria-hidden="true" className={styles.blobsStage} ref={stageRef}>
            {([styles.blob0, styles.blob1, styles.blob2] as const).map((ringClass, i) => (
                <div
                    className={clsx(styles.blob, ringClass)}
                    key={ringClass}
                    ref={(el) => {
                        blobRefs.current[i] = el;
                    }}
                >
                    <canvas
                        className={styles.blobCanvas}
                        ref={(el) => {
                            canvasRefs.current[i] = el;
                        }}
                    />
                </div>
            ))}
        </div>
    );
});

EchoAudioReactiveBlobs.displayName = 'EchoAudioReactiveBlobs';
