import { describe, expect, it } from 'vitest';

import {
    type BangleRingInput,
    type BlobFrameState,
    buildAuraStopsFromRgb,
    buildBanglePaletteFromRgb,
    computeAudioBands,
    computeBandMicroFlux,
    computeBeatFlux,
    computeDetailedAudioBands,
    computeHighFlux,
    computeTimeDomainMetrics,
    computeVolumeCompensationDb,
    createBlobFrameState,
    createCoupledBanglesState,
    createRingPhysicsState,
    deriveDogThemeScaleFromPalette,
    detectSpectralOnset,
    estimateSpectralNoiseFloor,
    extractCoverAuraStopsFromPixels,
    extractCoverBanglePaletteFromPixels,
    FLUX_HISTORY_SIZE,
    resetCoupledBanglesAccumulator,
    stepAdaptiveBand,
    stepBeatImpulse,
    stepBlobKinematics,
    stepContinuousOnset,
    stepCoupledBanglesPhysics,
    stepExactSpring,
    stepLaggedWave,
    stepMicroImpulse,
    stepPassageDynamics,
    stepRingPhysics,
    toCalmBackdropColor,
} from '../src/renderer/features/home/components/audio-reactive-blobs-math';

describe('Audio-Reactive Bangles DSP Math', () => {
    it('extracts logarithmic bass, mid, and treble frequency bands', () => {
        const bins = new Uint8Array(1024);
        bins[3] = 220;
        bins[30] = 160;
        bins[213] = 180;

        const [bass, mid, treble] = computeAudioBands(bins, 48_000, 2048);
        expect(bass).toBeGreaterThan(150);
        expect(mid).toBeGreaterThan(75);
        expect(treble).toBeGreaterThan(105);
        expect(computeAudioBands([])).toEqual([0, 0, 0]);
    });

    it('restores quiet player volume headroom without lifting digital silence', () => {
        expect(computeVolumeCompensationDb(100, false)).toBeCloseTo(0, 5);
        expect(computeVolumeCompensationDb(0, false)).toBe(0);
        expect(computeVolumeCompensationDb(50, true)).toBe(0);

        const compensation35 = computeVolumeCompensationDb(35, false);
        expect(compensation35).toBeGreaterThan(15);

        const quietAudio = new Uint8Array(1024);
        quietAudio[3] = 45;
        quietAudio[28] = 35;

        const lifted = computeDetailedAudioBands(quietAudio, 48_000, 2048, compensation35, 87);
        const unlifted = computeDetailedAudioBands(quietAudio, 48_000, 2048, 0, 87);
        expect(lifted.bass).toBeGreaterThan(unlifted.bass);
        expect(lifted.mid).toBeGreaterThan(unlifted.mid);
        expect(lifted.vocalSpread).toBeGreaterThan(unlifted.vocalSpread);

        // Digital silence stays silent even when volume compensation is high
        const silence = new Uint8Array(1024);
        const liftedSilence = computeDetailedAudioBands(silence, 48_000, 2048, compensation35, 87);
        expect(liftedSilence.bass).toBe(0);
        expect(liftedSilence.treble).toBe(0);
    });

    it('computes waveform RMS, transient edge slope, and peak transients from time-domain samples', () => {
        const silent = new Uint8Array(256).fill(128);
        expect(computeTimeDomainMetrics(silent)).toEqual({ edge: 0, peak: 0, rms: 0 });
        expect(computeTimeDomainMetrics([])).toEqual({ edge: 0, peak: 0, rms: 0 });

        const kickWave = new Uint8Array(256).fill(128);
        kickWave[10] = 240;
        kickWave[11] = 20;
        const metrics = computeTimeDomainMetrics(kickWave, 6);
        expect(metrics.peak).toBeGreaterThan(0.8);
        expect(metrics.rms).toBeGreaterThan(0.05);
        expect(metrics.edge).toBeGreaterThan(0.05);
    });

    it('computes high beat contrast above the sustained floor', () => {
        const quietTracker = { floor: 70, peak: 140 };
        const sustained = stepAdaptiveBand(70, quietTracker, 1 / 60);
        const kickHit = stepAdaptiveBand(140, sustained.nextTracker, 1 / 60);

        expect(kickHit.normalized).toBeGreaterThan(sustained.normalized * 1.8);
    });

    it('measures low-end kick flux, high-end snare flux, and smooth beat shockwave lag', () => {
        const prev = new Uint8Array(1024);
        const curr = new Uint8Array(1024);
        curr[3] = 45;
        curr[4] = 35;
        curr[140] = 60;

        expect(computeBeatFlux(curr, null, 48_000, 2048)).toBe(0);
        expect(computeBeatFlux(curr, prev, 48_000, 2048)).toBe(80);
        expect(computeHighFlux(curr, prev, 48_000, 2048)).toBe(60);

        const history: number[] = [];
        for (let i = 0; i < FLUX_HISTORY_SIZE; i += 1) {
            expect(detectSpectralOnset(1, history)).toBe(false);
        }
        expect(history).toHaveLength(FLUX_HISTORY_SIZE);
        expect(detectSpectralOnset(80, history)).toBe(true);

        const rise = stepBeatImpulse({ dtSec: 0.016, onset: true, prevPulse: 0 });
        expect(rise).toBeCloseTo(0.92, 2);

        const lagged = stepLaggedWave(rise, 0, 0.016, 20);
        expect(lagged).toBeGreaterThan(0.15);
        expect(lagged).toBeLessThan(rise);

        const decay = stepBeatImpulse({ dtSec: 0.05, onset: false, prevPulse: rise });
        expect(decay).toBeLessThan(rise);
        expect(decay).toBeGreaterThan(0);
    });

    it('captures subtle per-band micro-flux details continuously without cooldown locks', () => {
        const prev = new Uint8Array(1024).fill(50);
        const curr = new Uint8Array(1024).fill(50);
        // Subtle 80Hz bass note change + subtle 800Hz vocal syllable + quiet 6kHz shaker tick
        curr[3] = 68;
        curr[34] = 66;
        curr[256] = 64;

        const [lowMicro, midMicro, highMicro] = computeBandMicroFlux(curr, prev, 48_000, 2048);
        expect(lowMicro).toBeGreaterThan(0.2);
        expect(midMicro).toBeGreaterThan(0.15);
        expect(highMicro).toBeGreaterThan(0.15);

        const attack = stepMicroImpulse(0.8, 0, 1 / 60);
        const release = stepMicroImpulse(0, attack, 1 / 60);
        expect(attack).toBeGreaterThan(0.4);
        expect(release).toBeLessThan(attack);
        expect(release).toBeGreaterThan(0);
    });

    it('advances smooth spring motion with elastic thickness, glow, and brightness on beat onset', () => {
        let energy = 0;
        let scale = 0.87;
        let velocity = 0;
        let lastFrame = stepBlobKinematics({
            beatPulse: 0,
            blobIndex: 0,
            dtSec: 1 / 60,
            normalizedBand: 0,
            prevEnergy: energy,
            prevScale: scale,
            prevVelocity: velocity,
        });

        for (let i = 0; i < 8; i += 1) {
            const next = stepBlobKinematics({
                beatPulse: 0.9,
                blobIndex: 0,
                dtSec: 1 / 60,
                microImpulse: 0.65,
                normalizedBand: 1.0,
                prevEnergy: energy,
                prevScale: scale,
                prevVelocity: velocity,
            });
            expect(next.scale).toBeGreaterThanOrEqual(scale);
            energy = next.energy;
            scale = next.scale;
            velocity = next.velocity;
            lastFrame = next;
        }

        expect(scale).toBeGreaterThan(1.06);
        expect(lastFrame.glowPx).toBeGreaterThan(25);
        expect(lastFrame.ringWidthPx).toBeGreaterThan(11);
        expect(lastFrame.brightness).toBeGreaterThan(1.15);
    });

    it('extracts cover-faithful dual-tone, warm monochrome, and grayscale palettes', () => {
        // Empty input returns null
        expect(extractCoverBanglePaletteFromPixels([])).toBeNull();
        expect(buildBanglePaletteFromRgb(null)).toBeNull();

        // Dual-tone red & cobalt blue cover (Starboy-like)
        const starboyPixels = new Uint8Array(64 * 4);
        for (let i = 0; i < 64; i += 1) {
            const offset = i * 4;
            if (i < 42) {
                starboyPixels[offset] = 210;
                starboyPixels[offset + 1] = 22;
                starboyPixels[offset + 2] = 48;
            } else {
                starboyPixels[offset] = 20;
                starboyPixels[offset + 1] = 72;
                starboyPixels[offset + 2] = 225;
            }
            starboyPixels[offset + 3] = 255;
        }
        const dual = extractCoverBanglePaletteFromPixels(starboyPixels);
        expect(dual).not.toBeNull();
        // ring0 preserves dominant red channel > blue channel
        const r0Match = dual?.ring0[1].match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
        expect(Number(r0Match?.[1])).toBeGreaterThan(Number(r0Match?.[3]));
        // ring1 picks up distinct cobalt blue swatch
        const r1Match = dual?.ring1[0].match(/rgb\((\d+),\s*(\d+),\s*(\d+)\)/);
        expect(Number(r1Match?.[3])).toBeGreaterThan(Number(r1Match?.[1]));

        // Grayscale / monochrome cover returns clean metallic silver/slate tones
        const monoPixels = new Uint8Array(32 * 4);
        for (let i = 0; i < 32; i += 1) {
            const offset = i * 4;
            const v = i % 2 === 0 ? 30 : 195;
            monoPixels[offset] = v;
            monoPixels[offset + 1] = v;
            monoPixels[offset + 2] = v;
            monoPixels[offset + 3] = 255;
        }
        const mono = extractCoverBanglePaletteFromPixels(monoPixels);
        expect(mono).not.toBeNull();
        expect(mono?.ring1[0]).not.toBe('#00ffc8');

        // Fallback RGB builder creates harmonious swatches without unrelated cyan/purple
        const warmFallback = buildBanglePaletteFromRgb('rgb(180, 35, 25)');
        expect(warmFallback).not.toBeNull();
        expect(warmFallback?.ring1[1]).not.toBe('#c800ff');
        expect(warmFallback?.ring2[0]).not.toBe('#50c8ff');

        // Tri-color artwork with shaded primary does not collapse secondary/tertiary rings into same hue
        const triPixels = new Uint8Array(100 * 4);
        for (let i = 0; i < 100; i += 1) {
            const offset = i * 4;
            if (i < 30) {
                triPixels[offset] = 95;
                triPixels[offset + 1] = 18;
                triPixels[offset + 2] = 24;
            } else if (i < 55) {
                triPixels[offset] = 240;
                triPixels[offset + 1] = 90;
                triPixels[offset + 2] = 100;
            } else if (i < 80) {
                triPixels[offset] = 30;
                triPixels[offset + 1] = 185;
                triPixels[offset + 2] = 85;
            } else {
                triPixels[offset] = 45;
                triPixels[offset + 1] = 95;
                triPixels[offset + 2] = 235;
            }
            triPixels[offset + 3] = 255;
        }
        const tri = extractCoverBanglePaletteFromPixels(triPixels);
        expect(tri).not.toBeNull();
        const parseRgb = (css: string) => css.match(/\d+/g)?.map(Number) ?? [0, 0, 0];
        const [r0, g0, b0] = parseRgb(tri!.ring0[1]);
        const [r1, g1, b1] = parseRgb(tri!.ring1[0]);
        const [r2, g2, b2] = parseRgb(tri!.ring2[0]);
        expect(r0).toBeGreaterThan(g0);
        expect(g1).toBeGreaterThan(r1);
        expect(g1).toBeGreaterThan(b1);
        expect(b2).toBeGreaterThan(g2);
        expect(b2).toBeGreaterThan(r2);
        expect(b0).toBeLessThan(r0);

        // Minor 6% contrasting corner sticker does not hijack dominant cover palette across bangles
        const dominantTealPixels = new Uint8Array(100 * 4);
        for (let i = 0; i < 100; i += 1) {
            const offset = i * 4;
            if (i < 94) {
                dominantTealPixels[offset] = 18;
                dominantTealPixels[offset + 1] = 135;
                dominantTealPixels[offset + 2] = 158;
            } else {
                dominantTealPixels[offset] = 248;
                dominantTealPixels[offset + 1] = 225;
                dominantTealPixels[offset + 2] = 20;
            }
            dominantTealPixels[offset + 3] = 255;
        }
        const cohesiveTeal = extractCoverBanglePaletteFromPixels(dominantTealPixels);
        expect(cohesiveTeal).not.toBeNull();
        const [tr1, tg1, tb1] = parseRgb(cohesiveTeal!.ring1[0]);
        expect(tb1).toBeGreaterThan(tr1);
        expect(tg1).toBeGreaterThan(tr1);
    });

    it('separates independent sub-bass, bass, mid, treble and estimates spectral noise floor', () => {
        const hist = new Uint16Array(256);
        const spectrum = new Uint8Array(1024).fill(14); // broadband tape hiss floor = 14
        spectrum[2] = 210; // ~47 Hz 808 sub-bass
        spectrum[4] = 85; // ~94 Hz bass punch
        spectrum[25] = 165; // ~585 Hz vocal/guitar core
        spectrum[260] = 150; // ~6.1 kHz hi-hat crispness

        expect(estimateSpectralNoiseFloor(spectrum, hist)).toBe(14);

        const bands = computeDetailedAudioBands(spectrum, 48_000, 2048, 0, 87, hist);
        expect(bands.noiseFloor).toBe(14);
        expect(bands.subBass).toBeGreaterThan(bands.bass * 1.4);
        expect(bands.mid).toBeGreaterThan(bands.lowMid);
        expect(bands.vocalSpread).toBeGreaterThan(bands.noiseFloor * 4);
        expect(bands.treble).toBeGreaterThan(bands.noiseFloor * 3);

        // Pure uniform broadband noise settles near 0 without inflating energy
        const pureHiss = new Uint8Array(1024).fill(8);
        const hissFloor = estimateSpectralNoiseFloor(pureHiss, hist);
        const hissAdaptive = stepAdaptiveBand(8, { floor: 0, peak: 10 }, 1 / 60, hissFloor);
        expect(hissAdaptive.normalized).toBeLessThan(0.2);
    });

    it('detects quiet piano, vocals, guitar, and rapid hi-hats without cooldown lockouts', () => {
        // Quiet piano note above soft noise floor moves mid-band clearly while bass stays calm
        const hist = new Uint16Array(256);
        const silence = new Uint8Array(1024).fill(4);
        const quietPiano = new Uint8Array(1024).fill(4);
        quietPiano[15] = 44; // ~350 Hz soft piano note
        quietPiano[30] = 36; // ~700 Hz harmonic overtone

        const pianoBands = computeDetailedAudioBands(quietPiano, 48_000, 2048, 0, 87, hist);
        const pianoMidStep = stepAdaptiveBand(
            pianoBands.mid,
            { floor: 2, peak: 12 },
            1 / 60,
            pianoBands.noiseFloor,
        );
        const pianoBassStep = stepAdaptiveBand(
            pianoBands.bass,
            { floor: 2, peak: 12 },
            1 / 60,
            pianoBands.noiseFloor,
        );
        const [, midDelta] = computeBandMicroFlux(
            quietPiano,
            silence,
            48_000,
            2048,
            pianoBands.noiseFloor,
        );
        expect(pianoMidStep.normalized).toBeGreaterThan(0.25);
        expect(pianoMidStep.normalized).toBeGreaterThan(pianoBassStep.normalized * 1.5);
        expect(midDelta).toBeGreaterThan(0.15);

        // Lockout-free onset detector catches back-to-back hi-hat / percussion hits 40ms apart
        const onsetState = { emaFloor: 4, emaVariance: 2 };
        const hit1 = stepContinuousOnset({ dtSec: 0.016, flux: 72, minFlux: 6, state: onsetState });
        const settle = stepContinuousOnset({ dtSec: 0.02, flux: 2, minFlux: 6, state: onsetState });
        const hit2 = stepContinuousOnset({ dtSec: 0.02, flux: 58, minFlux: 6, state: onsetState });

        expect(hit1.onsetStrength).toBeGreaterThan(0.45);
        expect(settle.onsetStrength).toBe(0);
        expect(hit2.onsetStrength).toBeGreaterThan(0.2);

        // Acoustic guitar & vocal sustain drives smooth positive mid ring glow & motion
        const vocalFrame = stepBlobKinematics({
            beatPulse: 0,
            blobIndex: 1,
            dtSec: 1 / 60,
            microImpulse: midDelta,
            normalizedBand: pianoMidStep.normalized,
            prevEnergy: 0.1,
            prevScale: 0.89,
            prevVelocity: 0,
        });
        expect(vocalFrame.scale).toBeGreaterThan(0.89);
        expect(vocalFrame.brightness).toBeGreaterThan(0.95);
    });

    it('settles smoothly during sustained silence with zero random jitter or flicker', () => {
        let energy = 0.72;
        let scale = 1.12;
        let velocity = 0.35;
        let pulse = 0.8;
        let micro = 0.6;

        for (let f = 0; f < 180; f += 1) {
            pulse = stepBeatImpulse({ dtSec: 1 / 60, onset: false, prevPulse: pulse, strength: 0 });
            micro = stepMicroImpulse(0, micro, 1 / 60);
            const next = stepBlobKinematics({
                beatPulse: pulse,
                blobIndex: 0,
                dtSec: 1 / 60,
                microImpulse: micro,
                normalizedBand: 0,
                prevEnergy: energy,
                prevScale: scale,
                prevVelocity: velocity,
                rippleEnergy: 0,
            });
            energy = next.energy;
            scale = next.scale;
            velocity = next.velocity;
        }

        expect(energy).toBeLessThan(0.001);
        expect(Math.abs(velocity)).toBeLessThan(0.001);
        expect(scale).toBeCloseTo(0.87, 3);
    });

    it('guarantees frame-rate independence, overshoot control, and large-dt spring stability', () => {
        // Exact analytical spring step gives identical states across 30Hz, 60Hz, 120Hz, 240Hz
        const one60 = stepExactSpring({
            dtSec: 1 / 60,
            omega: 23.5,
            position: 0.87,
            target: 1.15,
            velocity: 0.8,
            zeta: 0.85,
        });

        let state120 = { position: 0.87, velocity: 0.8 };
        for (let i = 0; i < 2; i += 1) {
            state120 = stepExactSpring({
                dtSec: 1 / 120,
                omega: 23.5,
                position: state120.position,
                target: 1.15,
                velocity: state120.velocity,
                zeta: 0.85,
            });
        }

        let state240 = { position: 0.87, velocity: 0.8 };
        for (let i = 0; i < 4; i += 1) {
            state240 = stepExactSpring({
                dtSec: 1 / 240,
                omega: 23.5,
                position: state240.position,
                target: 1.15,
                velocity: state240.velocity,
                zeta: 0.85,
            });
        }

        expect(state120.position).toBeCloseTo(one60.position, 10);
        expect(state120.velocity).toBeCloseTo(one60.velocity, 10);
        expect(state240.position).toBeCloseTo(one60.position, 10);

        // Large dropped-frame spike recovers cleanly without NaN or blowup
        const recovered = stepExactSpring({
            dtSec: 2.5,
            omega: 28,
            position: 1.25,
            target: 0.9,
            velocity: 4.0,
            zeta: 0.85,
        });
        expect(Number.isFinite(recovered.position)).toBe(true);
        expect(recovered.position).toBeCloseTo(0.9, 6);
        expect(Math.abs(recovered.velocity)).toBeLessThan(0.001);

        // Critically damped vocal spring exhibits zero overshoot above target
        let crit = { position: 0.89, velocity: 0 };
        for (let i = 0; i < 60; i += 1) {
            crit = stepExactSpring({
                dtSec: 1 / 60,
                omega: 15.5,
                position: crit.position,
                target: 1.08,
                velocity: crit.velocity,
                zeta: 1.0,
            });
            expect(crit.position).toBeLessThanOrEqual(1.080001);
        }
    });

    it('preserves active vocal/melodic sustain when overlapping beat shockwaves arrive & enforces bounds', () => {
        const dynamics = {
            bassDominance: 0,
            macroEnergy: 0.1,
            percussionDensity: 0,
            quietBoost: 1,
        };
        const ring1 = createRingPhysicsState(1);

        // Quiet vocal phrase lifts middle ring smoothly
        for (let f = 0; f < 25; f += 1) {
            stepPassageDynamics({
                activeSignal: true,
                bassLevel: 0.08,
                dtSec: 1 / 60,
                highFlux: 4,
                overallLevel: 0.18,
                state: dynamics,
            });
            stepRingPhysics({
                beatPulse: 0,
                dtSec: 1 / 60,
                dynamics,
                flexDrive: 0.008,
                impulseKick: 0,
                microRaw: 0.15,
                normalizedBand: 0.65,
                ringIndex: 1,
                state: ring1,
            });
        }
        const vocalScaleBeforeBeat = ring1.scale;
        expect(vocalScaleBeforeBeat).toBeGreaterThan(0.95);
        expect(dynamics.quietBoost).toBeGreaterThan(1.05);

        // Overlapping bass beat arrives without collapsing ongoing vocal expansion
        const onBeat = stepRingPhysics({
            beatPulse: 0.9,
            dtSec: 1 / 60,
            dynamics,
            flexDrive: 0.01,
            impulseKick: 0.3,
            microRaw: 0.35,
            normalizedBand: 0.65,
            ringIndex: 1,
            rippleEnergy: 0.7,
            state: ring1,
        });
        expect(onBeat.scale).toBeGreaterThanOrEqual(vocalScaleBeforeBeat);

        // Extreme overload hits strict safe clamping bounds & finite Poisson flex
        const extreme = createRingPhysicsState(0);
        for (let f = 0; f < 40; f += 1) {
            const clamped = stepRingPhysics({
                beatPulse: 5.0,
                dtSec: 1 / 60,
                dynamics,
                flexDrive: 1.0,
                impulseKick: 5.0,
                microRaw: 5.0,
                normalizedBand: 5.0,
                ringIndex: 0,
                rippleEnergy: 5.0,
                state: extreme,
            });
            expect(clamped.scaleX).toBeLessThanOrEqual(1.32);
            expect(clamped.scaleY).toBeLessThanOrEqual(1.32);
            expect(clamped.scale).toBeGreaterThanOrEqual(0.82);
            expect(clamped.ringWidthPx).toBeLessThanOrEqual(15.2);
            expect(clamped.glowPx).toBeLessThanOrEqual(46);
            expect(clamped.brightness).toBeLessThanOrEqual(1.34);
            expect(clamped.opacity).toBeLessThanOrEqual(1);
        }
    });

    it('processes synthesized waveforms cleanly end-to-end across bass kicks and quiet treble notes', () => {
        const sampleRate = 48_000;
        const fftSize = 2048;

        // Synthesize 60Hz sub-bass kick time-domain frame + subtle 8kHz hi-hat transient frame
        const kickTime = new Uint8Array(fftSize);
        const hatTime = new Uint8Array(fftSize);
        for (let i = 0; i < fftSize; i += 1) {
            const kickEnv = Math.exp(-i / 700);
            const bassVal = Math.sin((2 * Math.PI * 58 * i) / sampleRate) * 0.85 * kickEnv;
            kickTime[i] = Math.min(255, Math.max(0, Math.round(128 + bassVal * 120)));

            const hatVal =
                Math.sin((2 * Math.PI * 8200 * i) / sampleRate) * 0.22 +
                Math.sin((2 * Math.PI * 520 * i) / sampleRate) * 0.08;
            hatTime[i] = Math.min(255, Math.max(0, Math.round(128 + hatVal * 120)));
        }

        const kickMetrics = computeTimeDomainMetrics(kickTime, 0);
        const hatMetrics = computeTimeDomainMetrics(hatTime, 0);
        expect(kickMetrics.rms).toBeGreaterThan(hatMetrics.rms);
        expect(hatMetrics.edge).toBeGreaterThan(kickMetrics.edge * 2.5);
    });

    it('propagates coupled spring-damper shockwaves outward (inner -> middle -> outer) cleanly', () => {
        const state = createCoupledBanglesState();
        const outFrames: [BlobFrameState, BlobFrameState, BlobFrameState] = [
            createBlobFrameState(),
            createBlobFrameState(),
            createBlobFrameState(),
        ];
        const zeroInput = (): BangleRingInput => ({
            beatPulse: 0,
            flexDrive: 0,
            impulseKick: 0,
            microRaw: 0,
            normalizedBand: 0,
        });

        let peakFrame0 = -1;
        let peakDisp0 = 0;
        let peakFrame1 = -1;
        let peakDisp1 = 0;
        let peakFrame2 = -1;
        let peakDisp2 = 0;

        for (let f = 0; f < 45; f += 1) {
            const inputs: [BangleRingInput, BangleRingInput, BangleRingInput] = [
                {
                    beatPulse: f < 6 ? 0.9 : 0,
                    flexDrive: 0,
                    impulseKick: f === 0 ? 1.0 : 0,
                    microRaw: f === 0 ? 0.8 : 0,
                    normalizedBand: f < 4 ? 0.9 : 0,
                },
                zeroInput(),
                zeroInput(),
            ];

            stepCoupledBanglesPhysics({
                activeSignal: f < 6,
                dtSec: 1 / 120,
                inputs,
                outFrames,
                state,
            });

            if (state.disps[0] > peakDisp0) {
                peakDisp0 = state.disps[0];
                peakFrame0 = f;
            }
            if (state.disps[1] > peakDisp1) {
                peakDisp1 = state.disps[1];
                peakFrame1 = f;
            }
            if (state.disps[2] > peakDisp2) {
                peakDisp2 = state.disps[2];
                peakFrame2 = f;
            }
        }

        // Physical coupling pulls outer rings outward sequentially without runaway blowup
        expect(peakDisp0).toBeGreaterThan(0.06);
        expect(peakDisp1).toBeGreaterThan(0.01);
        expect(peakDisp2).toBeGreaterThan(0.002);
        expect(peakFrame1).toBeGreaterThan(peakFrame0);
        expect(peakFrame2).toBeGreaterThan(peakFrame1);
    });

    it('runs fixed-timestep Symplectic Euler identically across 30Hz, 60Hz, 120Hz, and 240Hz', () => {
        const simulateAtFps = (fps: number) => {
            const state = createCoupledBanglesState();
            const outFrames: [BlobFrameState, BlobFrameState, BlobFrameState] = [
                createBlobFrameState(),
                createBlobFrameState(),
                createBlobFrameState(),
            ];
            const inputs: [BangleRingInput, BangleRingInput, BangleRingInput] = [
                {
                    beatPulse: 0.4,
                    flexDrive: 0.01,
                    impulseKick: 0,
                    microRaw: 0.3,
                    normalizedBand: 0.7,
                },
                {
                    beatPulse: 0.2,
                    flexDrive: -0.01,
                    impulseKick: 0,
                    microRaw: 0.25,
                    normalizedBand: 0.55,
                },
                {
                    beatPulse: 0.1,
                    flexDrive: 0.008,
                    impulseKick: 0,
                    microRaw: 0.4,
                    normalizedBand: 0.45,
                },
            ];
            const totalSteps = Math.round(0.5 * fps);
            for (let step = 0; step < totalSteps; step += 1) {
                stepCoupledBanglesPhysics({
                    activeSignal: true,
                    dtSec: 1 / fps,
                    inputs,
                    outFrames,
                    state,
                });
            }
            return { outFrames, state };
        };

        const run30 = simulateAtFps(30);
        const run60 = simulateAtFps(60);
        const run120 = simulateAtFps(120);
        const run240 = simulateAtFps(240);

        for (let i = 0; i < 3; i += 1) {
            expect(run30.state.disps[i]).toBeCloseTo(run240.state.disps[i], 10);
            expect(run60.state.disps[i]).toBeCloseTo(run240.state.disps[i], 10);
            expect(run120.state.disps[i]).toBeCloseTo(run240.state.disps[i], 10);
            expect(run60.state.vels[i]).toBeCloseTo(run240.state.vels[i], 10);
        }
    });

    it('handles overlapping beat impulses, large frame interruptions, and natural silence settling', () => {
        const state = createCoupledBanglesState();
        const outFrames: [BlobFrameState, BlobFrameState, BlobFrameState] = [
            createBlobFrameState(),
            createBlobFrameState(),
            createBlobFrameState(),
        ];

        // Sustain vocals on middle ring cleanly, then strike rapid overlapping bass kicks
        for (let f = 0; f < 20; f += 1) {
            stepCoupledBanglesPhysics({
                activeSignal: true,
                dtSec: 1 / 60,
                inputs: [
                    {
                        beatPulse: 0,
                        flexDrive: 0,
                        impulseKick: f === 10 || f === 14 ? 0.9 : 0,
                        microRaw: 0,
                        normalizedBand: 0.4,
                    },
                    {
                        beatPulse: 0,
                        flexDrive: 0.01,
                        impulseKick: 0,
                        microRaw: 0.2,
                        normalizedBand: 0.7,
                    },
                    {
                        beatPulse: 0,
                        flexDrive: 0,
                        impulseKick: f === 12 ? 0.6 : 0,
                        microRaw: 0.5,
                        normalizedBand: 0.3,
                    },
                ],
                outFrames,
                state,
            });
        }
        expect(outFrames[0].scale).toBeGreaterThan(0.96);
        expect(outFrames[1].scale).toBeGreaterThan(0.95);
        expect(outFrames[2].scale).toBeGreaterThan(0.92);

        // Large dropped-frame jump recovers within clamped bounds and clears on accumulator reset
        stepCoupledBanglesPhysics({
            activeSignal: true,
            dtSec: 2.0,
            inputs: [
                { beatPulse: 1, flexDrive: 0.05, impulseKick: 1, microRaw: 1, normalizedBand: 1 },
                { beatPulse: 1, flexDrive: -0.05, impulseKick: 1, microRaw: 1, normalizedBand: 1 },
                { beatPulse: 1, flexDrive: 0.05, impulseKick: 1, microRaw: 1, normalizedBand: 1 },
            ],
            outFrames,
            state,
        });
        for (let i = 0; i < 3; i += 1) {
            expect(Number.isFinite(outFrames[i].scaleX)).toBe(true);
            expect(outFrames[i].scaleX).toBeLessThanOrEqual(1.32);
            expect(outFrames[i].scaleY).toBeGreaterThanOrEqual(0.82);
        }

        resetCoupledBanglesAccumulator(state);
        expect(state.accumulator).toBe(0);

        // Silence settles all 3 coupled rings back to baseline with zero residual oscillation
        const quietInput: [BangleRingInput, BangleRingInput, BangleRingInput] = [
            { beatPulse: 0, flexDrive: 0, impulseKick: 0, microRaw: 0, normalizedBand: 0 },
            { beatPulse: 0, flexDrive: 0, impulseKick: 0, microRaw: 0, normalizedBand: 0 },
            { beatPulse: 0, flexDrive: 0, impulseKick: 0, microRaw: 0, normalizedBand: 0 },
        ];
        for (let f = 0; f < 180; f += 1) {
            stepCoupledBanglesPhysics({
                activeSignal: false,
                dtSec: 1 / 60,
                inputs: quietInput,
                outFrames,
                state,
            });
        }
        expect(outFrames[0].scale).toBeCloseTo(0.87, 3);
        expect(outFrames[1].scale).toBeCloseTo(0.89, 3);
        expect(outFrames[2].scale).toBeCloseTo(0.91, 3);
        expect(Math.abs(outFrames[0].velocity)).toBeLessThan(0.001);
        expect(Math.abs(outFrames[1].velocity)).toBeLessThan(0.001);
        expect(Math.abs(outFrames[2].velocity)).toBeLessThan(0.001);
    });

    it('extracts a single cohesive dominant cover aura without pulling unrelated accent colors', () => {
        // 85% deep blue background + 15% bright yellow accent pixels -> aura stays strictly blue
        const pixels = new Uint8ClampedArray(100 * 4);
        for (let i = 0; i < 100; i += 1) {
            const offset = i * 4;
            if (i < 85) {
                pixels[offset] = 24;
                pixels[offset + 1] = 68;
                pixels[offset + 2] = 175;
                pixels[offset + 3] = 255;
            } else {
                pixels[offset] = 250;
                pixels[offset + 1] = 220;
                pixels[offset + 2] = 20;
                pixels[offset + 3] = 255;
            }
        }

        const aura = extractCoverAuraStopsFromPixels(pixels);
        expect(aura).not.toBeNull();
        expect(aura).toHaveLength(3);
        expect(aura![1]).toBe(aura![0]);
        expect(aura![2]).toBe(aura![0]);
        for (const stop of aura!) {
            const match = stop.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
            expect(match).not.toBeNull();
            const r = Number(match![1]);
            const b = Number(match![3]);
            expect(b).toBeGreaterThan(r * 1.6);
        }

        const rgbAura = buildAuraStopsFromRgb('rgb(180, 40, 60)');
        expect(rgbAura).not.toBeNull();
        expect(rgbAura).toHaveLength(3);
        expect(rgbAura![1]).toBe(rgbAura![0]);
        expect(rgbAura![2]).toBe(rgbAura![0]);
        for (const stop of rgbAura!) {
            const match = stop.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
            expect(match).not.toBeNull();
            const r = Number(match![1]);
            const g = Number(match![2]);
            expect(r).toBeGreaterThan(g * 1.5);
        }
    });

    it('derives cover-matched hex scales for the empty lyrics dog with clean theme fallback', () => {
        const fallback = ['#eef2ff', '#dbe4ff', '#bac8ff', '#91a7ff', '#748ffc', '#5c7cfa'];
        expect(deriveDogThemeScaleFromPalette(null, fallback)).toBe(fallback);

        const crimsonPalette = buildBanglePaletteFromRgb('rgb(198, 28, 48)');
        const crimsonDog = deriveDogThemeScaleFromPalette(crimsonPalette, fallback);
        expect(crimsonDog).toHaveLength(10);
        for (const hex of crimsonDog) {
            expect(hex).toMatch(/^#[0-9a-f]{6}$/);
        }
        // Main dog accent [5] preserves crimson dominance (R noticeably above G and B)
        const rMain = parseInt(crimsonDog[5].slice(1, 3), 16);
        const gMain = parseInt(crimsonDog[5].slice(3, 5), 16);
        const bMain = parseInt(crimsonDog[5].slice(5, 7), 16);
        expect(rMain).toBeGreaterThan(gMain * 1.8);
        expect(rMain).toBeGreaterThan(bMain * 1.6);

        // Teal cover shifts the dog cleanly toward blue/green dominance
        const tealPalette = buildBanglePaletteFromRgb('rgb(20, 165, 152)');
        const tealDog = deriveDogThemeScaleFromPalette(tealPalette, fallback);
        const rTeal = parseInt(tealDog[5].slice(1, 3), 16);
        const gTeal = parseInt(tealDog[5].slice(3, 5), 16);
        const bTeal = parseInt(tealDog[5].slice(5, 7), 16);
        expect(gTeal).toBeGreaterThan(rTeal * 1.5);
        expect(bTeal).toBeGreaterThan(rTeal * 1.5);
    });

    it('clamps static lyrics backdrop colors to legible dark luminance while keeping hue', () => {
        const luminanceOf = (rgb: string | undefined) => {
            const m = rgb?.match(/^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/);
            if (!m) return -1;
            const lin = (v: string) => {
                const c = Number(v) / 255;
                return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
            };
            return 0.2126 * lin(m[1]) + 0.7152 * lin(m[2]) + 0.0722 * lin(m[3]);
        };

        const samples = [
            'rgb(255, 255, 255)',
            'rgb(10, 10, 10)',
            'rgb(255, 238, 20)',
            'rgb(0, 240, 255)',
            'rgb(245, 200, 215)',
            'rgb(180, 18, 30)',
            'rgb(15, 20, 95)',
        ];
        for (const sample of samples) {
            const calmed = toCalmBackdropColor(sample);
            const y = luminanceOf(calmed);
            expect(y).toBeGreaterThan(0.008);
            expect(y).toBeLessThanOrEqual(0.052);
        }

        // Neutral monochrome stays charcoal, not shifted to a bright white or neon tint
        expect(toCalmBackdropColor('rgb(255, 255, 255)')).toBe('rgb(26, 27, 30)');
        expect(toCalmBackdropColor('rgb(10, 10, 10)')).toBe('rgb(26, 27, 30)');
        // Invalid input returns undefined so callers keep fallback
        expect(toCalmBackdropColor('var(--theme-colors-background)')).toBeUndefined();
    });
});
