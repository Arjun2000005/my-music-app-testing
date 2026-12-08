import clsx from 'clsx';
import { memo, useEffect, useRef } from 'react';

import {
    AdaptiveBandTracker,
    type BanglePalette,
    type BangleRingInput,
    type BlobFrameState,
    computeBandMicroFlux,
    computeBeatFlux,
    computeDetailedAudioBands,
    computeHighFlux,
    computeTimeDomainMetrics,
    computeVolumeCompensationDb,
    createBlobFrameState,
    createCoupledBanglesState,
    OnsetTrackerState,
    PassageDynamicsState,
    resetCoupledBanglesAccumulator,
    stepAdaptiveBand,
    stepBeatImpulse,
    stepContinuousOnset,
    stepCoupledBanglesPhysics,
    stepLaggedWave,
    stepPassageDynamics,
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
        (state) => state.expanded || state.visualizerExpanded || state.videoExpanded,
    );
    const isPlaying = playerStatus === PlayerStatus.PLAYING;

    const stageRef = useRef<HTMLDivElement | null>(null);
    const blobRefs = useRef<(HTMLDivElement | null)[]>([null, null, null]);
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
        analyser.fftSize = 2048;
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
        const ringPrimaryColors = ['', '', ''];
        const lastAppliedColors = ['', '', ''];
        const ringSettled = [false, false, false];

        const shouldRun = () => isVisible && !document.hidden && !isFullScreenCoveredRef.current;

        const tick = (nowMs: number) => {
            if (!shouldRun()) {
                rafId = 0;
                return;
            }
            rafId = requestAnimationFrame(tick);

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

                const prevSpectrum = hasPrevSpectrumRef.current ? prevFreqData : null;
                const kickFlux = computeBeatFlux(freqData, prevSpectrum, sampleRate, fftSize);
                const highFlux = computeHighFlux(freqData, prevSpectrum, sampleRate, fftSize);
                const floor = bands.noiseFloor;
                const microFlux = computeBandMicroFlux(
                    freqData,
                    prevSpectrum,
                    sampleRate,
                    fftSize,
                    floor,
                );
                prevFreqData.set(freqData);
                hasPrevSpectrumRef.current = true;

                const peakSignal = Math.max(bands.subBass, bands.bass, bands.mid, bands.treble);
                activeSignal = timeMetrics.rms > 0.001 || Math.max(0, peakSignal - floor) > 2;

                const overallLevel = Math.min(
                    1,
                    (bands.subBass + bands.bass + bands.mid + bands.treble) / 520,
                );
                const bassLevel = Math.min(1, (bands.subBass + bands.bass) / 300);

                const dynamics = stepPassageDynamics({
                    activeSignal,
                    bassLevel,
                    dtSec,
                    highFlux,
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
                const lowMidStep = stepAdaptiveBand(bands.lowMid, tr.lowMid, dtSec, floor, boost);
                const midStep = stepAdaptiveBand(bands.mid, tr.mid, dtSec, floor, boost);
                const highMidStep = stepAdaptiveBand(
                    bands.highMid,
                    tr.highMid,
                    dtSec,
                    floor,
                    boost,
                );
                const trebleStep = stepAdaptiveBand(bands.treble, tr.treble, dtSec, floor, boost);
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

                kickStrength = stepContinuousOnset({
                    dtSec,
                    flux: kickFlux,
                    minFlux: 5,
                    state: kickOnsetStateRef.current,
                }).onsetStrength;
                highStrength = stepContinuousOnset({
                    dtSec,
                    flux: highFlux,
                    minFlux: 6,
                    state: highOnsetStateRef.current,
                }).onsetStrength;

                const transientCrest = Math.max(0, timeMetrics.peak - timeMetrics.rms);
                const micro0 = Math.min(1, microFlux[0] * 0.78 + transientCrest * 0.42);
                const micro1 = Math.min(1, microFlux[1] * 0.86 + timeMetrics.edge * 0.24);
                const micro2 = Math.min(1, microFlux[2] * 0.76 + timeMetrics.edge * 0.56);

                ringInputs[0].microRaw = micro0;
                ringInputs[1].microRaw = micro1;
                ringInputs[2].microRaw = micro2;

                ringInputs[0].normalizedBand = Math.min(
                    1.25,
                    subBassStep.normalized * 0.38 +
                        bassStep.normalized * 0.44 +
                        timeMetrics.rms * 0.34 +
                        transientCrest * 0.3,
                );
                ringInputs[1].normalizedBand = Math.min(
                    1.25,
                    lowMidStep.normalized * 0.26 +
                        midStep.normalized * 0.38 +
                        vocalStep.normalized * 0.32 +
                        highMidStep.normalized * 0.14,
                );
                ringInputs[2].normalizedBand = Math.min(
                    1.25,
                    trebleStep.normalized * 0.55 +
                        highMidStep.normalized * 0.28 +
                        timeMetrics.edge * 0.3 +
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

                ringInputs[0].flexDrive = (subBassStep.normalized - bassStep.normalized) * 0.016;
                ringInputs[1].flexDrive = (lowMidStep.normalized - highMidStep.normalized) * 0.02;
                ringInputs[2].flexDrive = (highMidStep.normalized - trebleStep.normalized) * 0.018;
            } else {
                hasPrevSpectrumRef.current = false;
                prevKickStrength = 0;
                prevHighStrength = 0;
                prevMicro1 = 0;
                prevMicro2 = 0;
                stepPassageDynamics({
                    activeSignal: false,
                    bassLevel: 0,
                    dtSec,
                    highFlux: 0,
                    overallLevel: 0,
                    state: dynamicsRef.current,
                });
            }

            const playingChanged = playing !== lastPlaying;
            lastPlaying = playing;
            if (playingChanged) {
                resetCoupledBanglesAccumulator(coupledStateRef.current);
            }

            beatPulse0 = stepBeatImpulse({
                dtSec,
                onset: kickStrength > 0,
                prevPulse: beatPulse0,
                strength: kickStrength,
            });
            snarePulse = stepBeatImpulse({
                dtSec,
                onset: highStrength > 0,
                prevPulse: snarePulse,
                strength: highStrength,
            });
            beatPulse1 = stepLaggedWave(beatPulse0, beatPulse1, dtSec, 22);
            beatPulse2 = stepLaggedWave(beatPulse1, beatPulse2, dtSec, 20);

            ringInputs[0].beatPulse = beatPulse0;
            ringInputs[1].beatPulse = beatPulse1;
            ringInputs[2].beatPulse = beatPulse2;

            const currentPalette = paletteRef.current;
            ringPrimaryColors[0] = currentPalette.ring0[0];
            ringPrimaryColors[1] = currentPalette.ring1[0];
            ringPrimaryColors[2] = currentPalette.ring2[0];

            const coupledState = coupledStateRef.current;
            stepCoupledBanglesPhysics({
                activeSignal,
                dtSec,
                dynamics: dynamicsRef.current,
                inputs: ringInputs,
                outFrames,
                state: coupledState,
            });

            for (let i = 0; i < 3; i += 1) {
                const el = blobRefs.current[i];
                if (!el) continue;

                const frame = outFrames[i];
                const isCalm =
                    frame.energy < 0.0015 &&
                    Math.abs(frame.velocity) < 0.001 &&
                    Math.abs(coupledState.disps[i]) < 0.0005 &&
                    Math.abs(coupledState.flexPos[i]) < 0.0005 &&
                    coupledState.impulseReserves[i] === 0 &&
                    ringInputs[i].beatPulse === 0 &&
                    coupledState.microImpulses[i] === 0;
                const colorChanged = ringPrimaryColors[i] !== lastAppliedColors[i];

                if (isCalm && ringSettled[i] && !colorChanged && !playingChanged) {
                    continue;
                }

                ringSettled[i] = isCalm;
                lastAppliedColors[i] = ringPrimaryColors[i];

                el.style.transform = `translate(-50%, -50%) scale(${frame.scaleX.toFixed(4)}, ${frame.scaleY.toFixed(4)})`;
                el.style.opacity = (playing ? frame.opacity : 0.76).toFixed(3);
                el.style.setProperty('--ring-width', `${frame.ringWidthPx.toFixed(2)}px`);
                el.style.filter = `drop-shadow(0 0 ${frame.glowPx.toFixed(1)}px ${ringPrimaryColors[i]}) brightness(${frame.brightness.toFixed(3)})`;
            }
        };

        const wake = () => {
            if (!rafId && shouldRun()) {
                lastTimeMs = performance.now();
                rafId = requestAnimationFrame(tick);
            }
        };
        wakeRef.current = wake;

        const onVisibilityChange = () => {
            wake();
        };

        let observer: IntersectionObserver | null = null;
        if (stageRef.current && typeof IntersectionObserver !== 'undefined') {
            observer = new IntersectionObserver((entries) => {
                isVisible = entries.some((entry) => entry.isIntersecting);
                wake();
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

    return (
        <div aria-hidden="true" className={styles.blobsStage} ref={stageRef}>
            <div
                className={clsx(styles.blob, styles.blob0)}
                ref={(el) => {
                    blobRefs.current[0] = el;
                }}
                style={{
                    background: `linear-gradient(135deg, ${activePalette.ring0[0]}, ${activePalette.ring0[1]})`,
                }}
            />
            <div
                className={clsx(styles.blob, styles.blob1)}
                ref={(el) => {
                    blobRefs.current[1] = el;
                }}
                style={{
                    background: `linear-gradient(135deg, ${activePalette.ring1[0]}, ${activePalette.ring1[1]})`,
                }}
            />
            <div
                className={clsx(styles.blob, styles.blob2)}
                ref={(el) => {
                    blobRefs.current[2] = el;
                }}
                style={{
                    background: `linear-gradient(135deg, ${activePalette.ring2[0]}, ${activePalette.ring2[1]})`,
                }}
            />
        </div>
    );
});

EchoAudioReactiveBlobs.displayName = 'EchoAudioReactiveBlobs';
