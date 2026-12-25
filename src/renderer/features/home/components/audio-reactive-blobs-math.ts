export interface AdaptiveBandTracker {
    floor: number;
    peak: number;
}

export type AuroraAuraStops = [string, string, string];

export interface BanglePalette {
    ring0: [string, string];
    ring1: [string, string];
    ring2: [string, string];
}

export interface BangleRingInput {
    beatPulse: number;
    flexDrive: number;
    impulseKick: number;
    microRaw: number;
    normalizedBand: number;
}

export interface BlobFrameState {
    brightness: number;
    energy: number;
    glowPx: number;
    opacity: number;
    ringWidthPx: number;
    scale: number;
    scaleX: number;
    scaleY: number;
    velocity: number;
}

export interface CoupledBanglesPhysicsState {
    accumulator: number;
    disps: [number, number, number];
    energies: [number, number, number];
    flexPos: [number, number, number];
    flexVel: [number, number, number];
    impulseReserves: [number, number, number];
    microImpulses: [number, number, number];
    prevDisps: [number, number, number];
    prevFlexPos: [number, number, number];
    secondaryWaves: [number, number, number];
    targetDisps: [number, number, number];
    vels: [number, number, number];
}

export interface DetailedAudioBands {
    bass: number;
    highMid: number;
    lowMid: number;
    mid: number;
    noiseFloor: number;
    subBass: number;
    treble: number;
    vocalSpread: number;
}

export interface OnsetTrackerState {
    emaFloor: number;
    emaVariance: number;
}

export interface PassageDynamicsState {
    bassDominance: number;
    macroEnergy: number;
    percussionDensity: number;
    quietBoost: number;
}

export interface RingPhysicsState {
    energy: number;
    flexPos: number;
    flexVel: number;
    microImpulse: number;
    scale: number;
    secondaryWave: number;
    velocity: number;
}

export interface TimeDomainMetrics {
    edge: number;
    peak: number;
    rms: number;
}

export const FLUX_HISTORY_SIZE = 36;
export const PHYSICS_FIXED_DT = 1 / 240;

const ACCUM_EPS = 1e-9;
const MAX_PHYSICS_SUBSTEPS = 14;
const DEFAULT_DB_RANGE = 87;
const BASE_SCALES = [0.87, 0.89, 0.91] as const;
const BASE_RING_WIDTHS = [7.8, 7.8, 7.0] as const;
const ATTACK_RATES = [56, 34, 50] as const;
const RELEASE_RATES = [9.0, 5.2, 9.0] as const;
const SPRING_FREQUENCIES = [23.5, 15.5, 28] as const;
const SPRING_DAMPING_RATIOS = [0.85, 0.98, 0.89] as const;

// Physical ring personality constants: Inner (powerful/controlled), Middle (fluid/expressive), Outer (agile/delicate)
const RING_MASSES = [1.65, 1.0, 0.56] as const;
const RING_STIFFNESS = [860, 260, 460] as const;
const RING_DAMPING = [63, 29.8, 28.5] as const;
const RING_ELASTICITY = [4200, 1100, 1800] as const;
const RING_IMPULSE_GAINS = [0.056, 0.036, 0.028] as const;
const RING_MIN_DISPS = [-0.04, -0.04, -0.035] as const;
const RING_MAX_DISPS = [0.4, 0.36, 0.34] as const;

const COUPLING_K_01 = 155;
const COUPLING_C_01 = 9.5;
const COUPLING_BACK_01 = 0.12;
const COUPLING_K_12 = 125;
const COUPLING_C_12 = 7.2;
const COUPLING_BACK_12 = 0.14;

export function buildAuraStopsFromRgb(rgbString?: null | string): AuroraAuraStops | null {
    const hsl = parseRgbCssToHsl(rgbString);
    if (!hsl) return null;
    return auraStopsFromSeedHsl(hsl);
}

export function buildBanglePaletteFromRgb(rgbString?: null | string): BanglePalette | null {
    const hsl = parseRgbCssToHsl(rgbString);
    if (!hsl) return null;

    if (hsl[1] < 0.08) {
        const avgL = Math.min(0.68, Math.max(0.44, hsl[2] + 0.2));
        return monochromeBanglePalette(avgL);
    }

    return paletteFromSeedHsls(hsl, shiftHsl(hsl, 26, 0.06), shiftHsl(hsl, -26, -0.06));
}

export function computeAudioBands(
    freq: ArrayLike<number>,
    sampleRate = 48_000,
    fftSize = 2048,
): [number, number, number] {
    if (freq.length === 0) {
        return [0, 0, 0];
    }

    const hzPerBin = sampleRate / Math.max(2, fftSize);
    const toBin = (hz: number) => Math.round(hz / hzPerBin);

    const bass = readBandStats(freq, toBin(30), toBin(150), 0.72);
    const mid = readBandStats(freq, toBin(220), toBin(2200), 0.52);
    const treble = readBandStats(freq, toBin(2800), toBin(12000), 0.6);

    return [bass, mid, treble];
}

/**
 * Computes continuous per-band spectral novelty [low, mid, high] without cooldown locks
 * so subtle ghost notes, vocal syllables, plucks, and hi-hats register instantaneously.
 */
export function computeBandMicroFlux(
    current: ArrayLike<number>,
    previous: ArrayLike<number> | null,
    sampleRate = 48_000,
    fftSize = 2048,
    noiseFloor = 0,
): [number, number, number] {
    const out: [number, number, number] = [0, 0, 0];
    computeBandMicroFluxInto(current, previous, out, sampleRate, fftSize, noiseFloor);
    return out;
}

/**
 * In-place zero-allocation variant of computeBandMicroFlux for 60fps animation loops.
 */
export function computeBandMicroFluxInto(
    current: ArrayLike<number>,
    previous: ArrayLike<number> | null,
    out: [number, number, number],
    sampleRate = 48_000,
    fftSize = 2048,
    noiseFloor = 0,
): void {
    if (!previous || current.length === 0) {
        out[0] = 0;
        out[1] = 0;
        out[2] = 0;
        return;
    }

    out[0] = measureBandNovelty(current, previous, 24, 240, sampleRate, fftSize, noiseFloor);
    out[1] = measureBandNovelty(current, previous, 240, 2600, sampleRate, fftSize, noiseFloor);
    out[2] = measureBandNovelty(current, previous, 2600, 14500, sampleRate, fftSize, noiseFloor);
}

export function computeBeatFlux(
    current: ArrayLike<number>,
    previous: ArrayLike<number> | null,
    sampleRate = 48_000,
    fftSize = 2048,
): number {
    return computeFluxRange(current, previous, 28, 450, sampleRate, fftSize);
}

export function computeDetailedAudioBands(
    freq: ArrayLike<number>,
    sampleRate = 48_000,
    fftSize = 2048,
    compensationDb = 0,
    dbRange = DEFAULT_DB_RANGE,
    noiseHistogram?: Uint16Array,
): DetailedAudioBands {
    const out: DetailedAudioBands = {
        bass: 0,
        highMid: 0,
        lowMid: 0,
        mid: 0,
        noiseFloor: 0,
        subBass: 0,
        treble: 0,
        vocalSpread: 0,
    };
    computeDetailedAudioBandsInto(
        freq,
        out,
        sampleRate,
        fftSize,
        compensationDb,
        dbRange,
        noiseHistogram,
    );
    return out;
}

/**
 * In-place zero-allocation variant of computeDetailedAudioBands for 60fps animation loops.
 */
export function computeDetailedAudioBandsInto(
    freq: ArrayLike<number>,
    out: DetailedAudioBands,
    sampleRate = 48_000,
    fftSize = 2048,
    compensationDb = 0,
    dbRange = DEFAULT_DB_RANGE,
    noiseHistogram?: Uint16Array,
): void {
    if (freq.length === 0) {
        out.bass = 0;
        out.highMid = 0;
        out.lowMid = 0;
        out.mid = 0;
        out.noiseFloor = 0;
        out.subBass = 0;
        out.treble = 0;
        out.vocalSpread = 0;
        return;
    }

    let maxBin = 0;
    for (let i = 0; i < freq.length; i += 1) {
        if (freq[i] > maxBin) {
            maxBin = freq[i];
        }
    }

    const liftBytes =
        maxBin > 3 && compensationDb > 0 ? (compensationDb * 255) / Math.max(20, dbRange) : 0;
    const rawFloor = estimateSpectralNoiseFloor(freq, noiseHistogram);
    const noiseFloor = rawFloor > 2 ? Math.min(255, rawFloor + liftBytes * 0.35) : rawFloor;

    const hzPerBin = sampleRate / Math.max(2, fftSize);
    const toBin = (hz: number) => Math.round(hz / hzPerBin);

    out.subBass = readBandStats(freq, toBin(24), toBin(72), 0.78, liftBytes);
    out.bass = readBandStats(freq, toBin(68), toBin(160), 0.72, liftBytes);
    out.lowMid = readBandStats(freq, toBin(160), toBin(420), 0.58, liftBytes);
    out.mid = readBandStats(freq, toBin(420), toBin(1450), 0.54, liftBytes);
    out.highMid = readBandStats(freq, toBin(1450), toBin(2800), 0.56, liftBytes);
    out.treble = readBandStats(freq, toBin(2800), toBin(13500), 0.64, liftBytes);
    out.noiseFloor = noiseFloor;

    // Measure peak-vs-mean melodic richness across the core vocal/instrument formants
    const v0 = readBandStats(freq, toBin(240), toBin(550), 0.62, liftBytes);
    const v1 = readBandStats(freq, toBin(550), toBin(1150), 0.62, liftBytes);
    const v2 = readBandStats(freq, toBin(1150), toBin(2200), 0.62, liftBytes);
    out.vocalSpread = Math.max(v0, v1, v2);
}

export function computeHighFlux(
    current: ArrayLike<number>,
    previous: ArrayLike<number> | null,
    sampleRate = 48_000,
    fftSize = 2048,
): number {
    return computeFluxRange(current, previous, 1500, 9500, sampleRate, fftSize);
}

export function computeTimeDomainMetrics(
    timeData: ArrayLike<number>,
    compensationDb = 0,
): TimeDomainMetrics {
    const out: TimeDomainMetrics = { edge: 0, peak: 0, rms: 0 };
    computeTimeDomainMetricsInto(timeData, out, compensationDb);
    return out;
}

/**
 * In-place zero-allocation variant of computeTimeDomainMetrics for 60fps animation loops.
 */
export function computeTimeDomainMetricsInto(
    timeData: ArrayLike<number>,
    out: TimeDomainMetrics,
    compensationDb = 0,
): void {
    const len = timeData.length;
    if (len === 0) {
        out.edge = 0;
        out.peak = 0;
        out.rms = 0;
        return;
    }

    let sumSq = 0;
    let sumEdge = 0;
    let peak = 0;
    for (let i = 0; i < len; i += 1) {
        const sample = (timeData[i] - 128) / 128;
        const deviation = Math.abs(sample);
        sumSq += deviation * deviation;
        if (deviation > peak) {
            peak = deviation;
        }
        if (i > 0) {
            const prevSample = (timeData[i - 1] - 128) / 128;
            sumEdge += Math.abs(sample - prevSample);
        }
    }

    const rawRms = Math.sqrt(sumSq / len);
    if (rawRms < 0.0015 && peak < 0.004) {
        out.edge = 0;
        out.peak = 0;
        out.rms = 0;
        return;
    }

    const rawEdge = sumEdge / Math.max(1, len - 1);
    const gain = compensationDb > 0 ? Math.min(4.8, Math.pow(10, compensationDb / 20)) : 1;
    out.edge = Math.min(1, Math.pow(rawEdge * gain * 2.2, 0.78));
    out.peak = Math.min(1, peak * gain);
    out.rms = Math.min(1, rawRms * gain);
}

/**
 * Restores dynamic headroom lost when WebAudio HTMLMediaElement.volume attenuates pre-analyser audio.
 */
export function computeVolumeCompensationDb(volume: number, muted: boolean): number {
    const normalized = volume > 1 ? volume / 100 : volume;
    const linear = Number.isFinite(normalized) ? clamp01(normalized) : 0;
    if (muted || linear <= 0.001) {
        return 0;
    }

    const logGain = Math.max(0.04, linear * linear);
    return Math.max(0, -20 * Math.log10(logGain));
}

export function createBlobFrameState(): BlobFrameState {
    return {
        brightness: 0.92,
        energy: 0,
        glowPx: 8,
        opacity: 0.72,
        ringWidthPx: 8,
        scale: 0.9,
        scaleX: 0.9,
        scaleY: 0.9,
        velocity: 0,
    };
}

export function createCoupledBanglesState(): CoupledBanglesPhysicsState {
    return {
        accumulator: 0,
        disps: [0, 0, 0],
        energies: [0, 0, 0],
        flexPos: [0, 0, 0],
        flexVel: [0, 0, 0],
        impulseReserves: [0, 0, 0],
        microImpulses: [0, 0, 0],
        prevDisps: [0, 0, 0],
        prevFlexPos: [0, 0, 0],
        secondaryWaves: [0, 0, 0],
        targetDisps: [0, 0, 0],
        vels: [0, 0, 0],
    };
}

export function createRingPhysicsState(ringIndex: number): RingPhysicsState {
    return {
        energy: 0,
        flexPos: 0,
        flexVel: 0,
        microImpulse: 0,
        scale: BASE_SCALES[ringIndex] ?? 0.9,
        secondaryWave: 0,
        velocity: 0,
    };
}

/**
 * Maps a song cover BanglePalette into the 10-shade palette expected by EmptyLyricsLottie,
 * falling back cleanly to the active Mantine theme scale when no cover palette exists.
 */
export function deriveDogThemeScaleFromPalette(
    palette?: BanglePalette | null,
    fallbackScale: readonly string[] = [],
): readonly string[] {
    if (!palette) return fallbackScale;

    const primaryHsl = parseRgbCssToHsl(palette.ring0[1]) ?? parseRgbCssToHsl(palette.ring0[0]);
    if (!primaryHsl) return fallbackScale;

    const accentHsl = parseRgbCssToHsl(palette.ring1[0]) ?? primaryHsl;
    const isMono = primaryHsl[1] < 0.1;

    const p1 = hslToHex([
        primaryHsl[0],
        isMono ? primaryHsl[1] * 0.6 : Math.min(0.62, primaryHsl[1] * 0.72),
        0.87,
    ]);
    const p3 = hslToHex([
        accentHsl[0],
        accentHsl[1] < 0.1 ? accentHsl[1] : Math.max(0.38, Math.min(0.85, accentHsl[1] * 0.92)),
        Math.min(0.76, Math.max(0.56, accentHsl[2] + 0.1)),
    ]);
    const p5 = hslToHex([
        primaryHsl[0],
        isMono ? primaryHsl[1] : Math.max(0.45, Math.min(0.88, primaryHsl[1])),
        Math.min(0.64, Math.max(0.42, primaryHsl[2])),
    ]);
    const p9 = hslToHex([
        primaryHsl[0],
        isMono ? primaryHsl[1] * 0.9 : Math.min(0.7, primaryHsl[1] * 0.85),
        0.24,
    ]);

    return [p1, p1, p3, p3, p5, p5, p5, p9, p9, p9];
}

export function detectSpectralOnset(flux: number, history: number[], minFlux = 8): boolean {
    history.push(flux);
    if (history.length > FLUX_HISTORY_SIZE) {
        history.shift();
    }

    const sorted = [...history].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] || 0;
    const mean = history.reduce((sum, v) => sum + v, 0) / Math.max(1, history.length);
    const threshold = median + Math.max(2.0, mean * 0.72);

    return flux > threshold && flux > minFlux;
}

/**
 * Estimates broadband spectral noise floor (25th percentile) in O(N) without sorting or allocating.
 */
export function estimateSpectralNoiseFloor(
    freq: ArrayLike<number>,
    histogram?: Uint16Array,
): number {
    const len = freq.length;
    if (len === 0) return 0;

    const hist = histogram && histogram.length >= 256 ? histogram : new Uint16Array(256);
    hist.fill(0);

    let activeCount = 0;
    for (let i = 0; i < len; i += 1) {
        const v = Math.min(255, Math.max(0, Math.round(freq[i])));
        if (v > 0) {
            hist[v] += 1;
            activeCount += 1;
        }
    }

    if (activeCount < 8) return 0;

    const targetRank = Math.max(1, Math.floor(activeCount * 0.25));
    let seen = 0;
    for (let bin = 1; bin < 256; bin += 1) {
        seen += hist[bin];
        if (seen >= targetRank) {
            return bin;
        }
    }

    return 0;
}

/**
 * Extracts a single cohesive 3-stop aura anchored on the cover's true area-dominant mood hue
 * so the background feels like the song's atmosphere instead of a multi-color rainbow.
 */
export function extractCoverAuraStopsFromPixels(rgba: ArrayLike<number>): AuroraAuraStops | null {
    const pixelCount = Math.floor(rgba.length / 4);
    if (pixelCount === 0) return null;

    const sectorCount = 15;
    const bSums = new Float64Array(sectorCount);
    const gSums = new Float64Array(sectorCount);
    const rSums = new Float64Array(sectorCount);
    const weights = new Float64Array(sectorCount);

    let totalWeight = 0;
    let validPixels = 0;
    let lumaSum = 0;

    for (let i = 0; i + 3 < rgba.length; i += 4) {
        if (rgba[i + 3] < 128) continue;

        const r = rgba[i];
        const g = rgba[i + 1];
        const b = rgba[i + 2];
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        const [h, s, l] = rgbToHsl(r, g, b);

        validPixels += 1;
        lumaSum += l;

        if (chroma < 16 || l < 0.06 || l > 0.92 || s < 0.11) continue;

        // Weight predominantly by pixel area so small vivid logos do not override the cover mood
        const weight = (0.7 + s * 0.45) * (1 - Math.abs(l - 0.46) * 0.3);
        const sector = Math.floor(h / 24) % sectorCount;

        bSums[sector] += b * weight;
        gSums[sector] += g * weight;
        rSums[sector] += r * weight;
        weights[sector] += weight;
        totalWeight += weight;
    }

    if (validPixels === 0) return null;

    if (totalWeight < validPixels * 0.03) {
        const avgL = Math.min(0.56, Math.max(0.32, lumaSum / validPixels + 0.06));
        return auraStopsFromSeedHsl([215, 0.06, avgL]);
    }

    let bestSector = 0;
    let bestScore = -1;
    for (let sIdx = 0; sIdx < sectorCount; sIdx += 1) {
        const prev = (sIdx + sectorCount - 1) % sectorCount;
        const next = (sIdx + 1) % sectorCount;
        const neighborScore = weights[sIdx] + weights[prev] * 0.35 + weights[next] * 0.35;
        if (neighborScore > bestScore && weights[sIdx] > 0) {
            bestScore = neighborScore;
            bestSector = sIdx;
        }
    }

    const w = weights[bestSector];
    if (w <= 0) return null;

    const dominantHsl = rgbToHsl(
        rSums[bestSector] / w,
        gSums[bestSector] / w,
        bSums[bestSector] / w,
    );
    return auraStopsFromSeedHsl(dominantHsl);
}

/**
 * Extracts cover-matched concentric bangle gradients in HSL space so extracted
 * colors preserve true cover hue without falling back to unrelated neon defaults.
 */
export function extractCoverBanglePaletteFromPixels(rgba: ArrayLike<number>): BanglePalette | null {
    const pixelCount = Math.floor(rgba.length / 4);
    if (pixelCount === 0) return null;

    const sectorCount = 18;
    const bSums = new Float64Array(sectorCount);
    const gSums = new Float64Array(sectorCount);
    const rSums = new Float64Array(sectorCount);
    const weights = new Float64Array(sectorCount);

    let totalWeight = 0;
    let validPixels = 0;
    let lumaSum = 0;

    for (let i = 0; i + 3 < rgba.length; i += 4) {
        if (rgba[i + 3] < 128) continue;

        const r = rgba[i];
        const g = rgba[i + 1];
        const b = rgba[i + 2];
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        const [h, s, l] = rgbToHsl(r, g, b);

        validPixels += 1;
        lumaSum += l;

        if (chroma < 14 || l < 0.05 || l > 0.94 || s < 0.1) continue;

        const weight = (0.55 + chroma / 255) * (0.55 + s * 0.85) * (1 - Math.abs(l - 0.46) * 0.3);
        const hueSector = Math.floor(h / 20) % sectorCount;

        bSums[hueSector] += b * weight;
        gSums[hueSector] += g * weight;
        rSums[hueSector] += r * weight;
        weights[hueSector] += weight;
        totalWeight += weight;
    }

    if (validPixels === 0) return null;

    // Monochrome / low-chroma covers use clean silver-slate tones rather than unrelated neon defaults
    if (totalWeight < validPixels * 0.03) {
        const avgL = Math.min(0.68, Math.max(0.44, lumaSum / validPixels + 0.18));
        return monochromeBanglePalette(avgL);
    }

    const candidates: { hsl: [number, number, number]; weight: number }[] = [];
    for (let sIdx = 0; sIdx < sectorCount; sIdx += 1) {
        const w = weights[sIdx];
        if (w <= 0) continue;
        candidates.push({
            hsl: rgbToHsl(rSums[sIdx] / w, gSums[sIdx] / w, bSums[sIdx] / w),
            weight: w,
        });
    }

    if (candidates.length === 0) {
        const avgL = Math.min(0.68, Math.max(0.44, lumaSum / validPixels + 0.18));
        return monochromeBanglePalette(avgL);
    }

    candidates.sort((a, b) => b.weight - a.weight);

    const top = candidates[0];
    // Require true visual presence so minor cover labels/noise do not hijack entire bangles
    const second = candidates.find(
        (c) => c.weight >= top.weight * 0.16 && wrapHueDist(top.hsl[0], c.hsl[0]) >= 28,
    )?.hsl;
    const secondaryHsl = second ?? shiftHsl(top.hsl, 18, 0.07);

    const third = candidates.find(
        (c) =>
            c.weight >= top.weight * 0.12 &&
            wrapHueDist(top.hsl[0], c.hsl[0]) >= 24 &&
            wrapHueDist(secondaryHsl[0], c.hsl[0]) >= 24,
    )?.hsl;
    const tertiaryHsl = third
        ? third
        : second
          ? blendHslMidpoint(top.hsl, secondaryHsl)
          : shiftHsl(top.hsl, -16, -0.07);

    return paletteFromSeedHsls(top.hsl, secondaryHsl, tertiaryHsl);
}

export function resetCoupledBanglesAccumulator(state: CoupledBanglesPhysicsState): void {
    state.accumulator = 0;
    state.prevDisps[0] = state.disps[0];
    state.prevDisps[1] = state.disps[1];
    state.prevDisps[2] = state.disps[2];
    state.prevFlexPos[0] = state.flexPos[0];
    state.prevFlexPos[1] = state.flexPos[1];
    state.prevFlexPos[2] = state.flexPos[2];
}

export function stepAdaptiveBand(
    rawValue: number,
    tracker: AdaptiveBandTracker,
    dtSec: number,
    noiseFloor = 0,
    sensitivityBoost = 1,
): { nextTracker: AdaptiveBandTracker; normalized: number } {
    const nextTracker: AdaptiveBandTracker = { floor: tracker.floor, peak: tracker.peak };
    const normalized = stepAdaptiveBandInPlace(
        rawValue,
        nextTracker,
        dtSec,
        noiseFloor,
        sensitivityBoost,
    );
    return { nextTracker, normalized };
}

/**
 * In-place zero-allocation variant of stepAdaptiveBand that updates tracker in place.
 */
export function stepAdaptiveBandInPlace(
    rawValue: number,
    tracker: AdaptiveBandTracker,
    dtSec: number,
    noiseFloor = 0,
    sensitivityBoost = 1,
): number {
    const dt = Math.min(0.05, Math.max(0.002, dtSec));
    const signalAboveNoise = noiseFloor > 0 ? Math.max(0, rawValue - noiseFloor * 0.92) : rawValue;
    const floorFollowRate =
        signalAboveNoise < tracker.floor ? 1 - Math.exp(-dt * 3.5) : 1 - Math.exp(-dt * 0.55);
    const floor = tracker.floor + (signalAboveNoise - tracker.floor) * floorFollowRate;
    const peak = Math.max(signalAboveNoise, tracker.peak * Math.exp(-dt * 0.82), 10);

    tracker.floor = floor;
    tracker.peak = peak;

    if (signalAboveNoise < 1.5 && floor < 2) {
        return 0;
    }

    const baseline = floor * 0.84;
    const span = Math.max(10, peak - baseline);
    const contrast = Math.max(0, (signalAboveNoise - baseline) / span);
    const absoluteLevel = Math.min(1, signalAboveNoise / Math.max(peak, 10));
    const boost = Math.min(1.4, Math.max(0.85, sensitivityBoost));
    // Compressive curve lifts delicate micro-notes while preserving high beat contrast
    const shaped = Math.pow(Math.min(1.18, contrast * 0.78 + absoluteLevel * 0.28), 0.8) * boost;

    return Math.min(1.25, shaped);
}

export function stepBeatImpulse(args: {
    dtSec: number;
    onset: boolean;
    prevPulse: number;
    strength?: number;
}): number {
    return stepBeatImpulseValue(args.dtSec, args.onset, args.prevPulse, args.strength ?? 0.92);
}

/**
 * Scalar zero-allocation variant of stepBeatImpulse.
 */
export function stepBeatImpulseValue(
    dtSec: number,
    onset: boolean,
    prevPulse: number,
    strength = 0.92,
): number {
    const decayed = prevPulse * Math.exp(-dtSec * 7.2);
    if (onset && strength > 0) {
        return Math.min(1, Math.max(decayed, strength));
    }
    return decayed < 0.002 ? 0 : decayed;
}

export function stepBlobKinematics(args: {
    beatPulse: number;
    blobIndex: number;
    dtSec: number;
    microImpulse?: number;
    normalizedBand: number;
    prevEnergy: number;
    prevScale: number;
    prevVelocity: number;
    rippleEnergy?: number;
}): BlobFrameState {
    const {
        beatPulse,
        blobIndex,
        dtSec,
        microImpulse = 0,
        normalizedBand,
        prevEnergy,
        prevScale,
        prevVelocity,
        rippleEnergy = 0,
    } = args;

    const dt = Math.min(0.05, Math.max(0.002, dtSec));
    const attackRate = ATTACK_RATES[blobIndex] ?? 28;
    const releaseRate = RELEASE_RATES[blobIndex] ?? 8;

    const targetInput = Math.min(
        1.25,
        Math.max(0, normalizedBand * 0.8 + rippleEnergy * 0.14 + microImpulse * 0.18),
    );
    const alpha =
        targetInput > prevEnergy ? 1 - Math.exp(-dt * attackRate) : 1 - Math.exp(-dt * releaseRate);
    const energy = prevEnergy + (targetInput - prevEnergy) * alpha;

    const baseScale = BASE_SCALES[blobIndex] ?? 0.9;
    const scaleSpan = blobIndex === 0 ? 0.27 : blobIndex === 1 ? 0.22 : 0.19;
    const pulseContribution =
        blobIndex === 0 ? beatPulse * 0.21 : blobIndex === 1 ? beatPulse * 0.12 : beatPulse * 0.09;
    const microScaleLift =
        microImpulse * (blobIndex === 0 ? 0.048 : blobIndex === 1 ? 0.044 : 0.042);
    const targetScale = baseScale + energy * scaleSpan + pulseContribution + microScaleLift;

    const springStep = stepExactSpring({
        dtSec: dt,
        omega: SPRING_FREQUENCIES[blobIndex] ?? 20,
        position: prevScale,
        target: targetScale,
        velocity: prevVelocity,
        zeta: SPRING_DAMPING_RATIOS[blobIndex] ?? 1.0,
    });

    const scale = Math.max(0.82, Math.min(1.32, springStep.position));
    const opacity = Math.min(1, 0.72 + energy * 0.2 + beatPulse * 0.12 + microImpulse * 0.1);
    const glowPx = 8 + energy * 16 + beatPulse * 15 + microImpulse * 11;
    const baseWidth = BASE_RING_WIDTHS[blobIndex] ?? 8;
    const ringWidthPx = baseWidth + energy * 2.4 + beatPulse * 2.3 + microImpulse * 1.9;
    const brightness = Math.min(
        1.34,
        0.92 + energy * 0.18 + beatPulse * 0.14 + microImpulse * 0.16,
    );

    return {
        brightness,
        energy,
        glowPx,
        opacity,
        ringWidthPx,
        scale,
        scaleX: scale,
        scaleY: scale,
        velocity: springStep.velocity,
    };
}

/**
 * Lockout-free continuous onset detector using EMA floor & MAD-like variance without heap allocation.
 */
export function stepContinuousOnset(args: {
    dtSec: number;
    flux: number;
    minFlux?: number;
    state: OnsetTrackerState;
}): { onsetStrength: number } {
    return {
        onsetStrength: stepContinuousOnsetValue(
            args.dtSec,
            args.flux,
            args.state,
            args.minFlux ?? 5,
        ),
    };
}

/**
 * Scalar zero-allocation variant of stepContinuousOnset.
 */
export function stepContinuousOnsetValue(
    dtSec: number,
    flux: number,
    state: OnsetTrackerState,
    minFlux = 5,
): number {
    const dt = Math.min(0.05, Math.max(0.002, dtSec));

    const alphaFloor = 1 - Math.exp(-dt * 3.2);
    const nextFloor = state.emaFloor + (flux - state.emaFloor) * alphaFloor;
    const dev = Math.abs(flux - nextFloor);
    const alphaVar = 1 - Math.exp(-dt * 4.5);
    const nextVar = state.emaVariance + (dev - state.emaVariance) * alphaVar;

    state.emaFloor = nextFloor;
    state.emaVariance = nextVar;

    const threshold = nextFloor + Math.max(minFlux, nextVar * 1.15);
    if (flux <= threshold) {
        return 0;
    }

    const headroom = Math.max(8, threshold * 0.85);
    return Math.min(1, Math.pow((flux - threshold) / headroom, 0.72));
}

/**
 * Advances all 3 coupled rings simultaneously using a fixed-timestep Symplectic Euler
 * integrator (h = 1/240s) with residual time accumulation and snapshot interpolation.
 */
export function stepCoupledBanglesPhysics(args: {
    activeSignal: boolean;
    dtSec: number;
    dynamics?: PassageDynamicsState;
    inputs: readonly [BangleRingInput, BangleRingInput, BangleRingInput];
    outFrames: [BlobFrameState, BlobFrameState, BlobFrameState];
    state: CoupledBanglesPhysicsState;
}): [BlobFrameState, BlobFrameState, BlobFrameState] {
    const { activeSignal, dtSec, dynamics, inputs, outFrames, state } = args;
    const boundedDt = Math.min(0.05, Math.max(0.0005, dtSec));

    for (let i = 0; i < 3; i += 1) {
        const kick = Math.min(1, Math.max(0, inputs[i].impulseKick));
        if (kick > 0) {
            // Smooth impulse reservoir accumulates overlapping beats/plucks rate-independently
            state.impulseReserves[i] = Math.min(1.6, state.impulseReserves[i] + kick);
        }
    }

    state.accumulator += boundedDt;
    let subSteps = 0;

    while (state.accumulator + ACCUM_EPS >= PHYSICS_FIXED_DT && subSteps < MAX_PHYSICS_SUBSTEPS) {
        state.prevDisps[0] = state.disps[0];
        state.prevDisps[1] = state.disps[1];
        state.prevDisps[2] = state.disps[2];
        state.prevFlexPos[0] = state.flexPos[0];
        state.prevFlexPos[1] = state.flexPos[1];
        state.prevFlexPos[2] = state.flexPos[2];

        advanceCoupledSubstep({
            activeSignal,
            dynamics,
            inputs,
            state,
            subDt: PHYSICS_FIXED_DT,
        });

        state.accumulator = Math.max(0, state.accumulator - PHYSICS_FIXED_DT);
        subSteps += 1;
    }

    if (subSteps >= MAX_PHYSICS_SUBSTEPS && state.accumulator > PHYSICS_FIXED_DT) {
        state.accumulator = state.accumulator % PHYSICS_FIXED_DT;
    }

    const alpha = Math.min(1, Math.max(0, state.accumulator / PHYSICS_FIXED_DT));

    for (let i = 0; i < 3; i += 1) {
        const renderDisp = state.prevDisps[i] + (state.disps[i] - state.prevDisps[i]) * alpha;
        const renderFlex = state.prevFlexPos[i] + (state.flexPos[i] - state.prevFlexPos[i]) * alpha;

        const baseScale = BASE_SCALES[i];
        const scale = Math.max(0.82, Math.min(1.31, baseScale + renderDisp));
        const clampedFlex = Math.max(-0.022, Math.min(0.022, renderFlex));
        const scaleX = Math.max(0.82, Math.min(1.32, scale * (1 + clampedFlex)));
        const scaleY = Math.max(0.82, Math.min(1.32, scale * (1 - clampedFlex)));

        const energy = state.energies[i];
        const beatPulse = inputs[i].beatPulse;
        const microImpulse = state.microImpulses[i];
        const secondaryWave = state.secondaryWaves[i];

        const frame = outFrames[i];
        frame.energy = energy;
        frame.scale = scale;
        frame.scaleX = scaleX;
        frame.scaleY = scaleY;
        frame.velocity = state.vels[i];
        frame.opacity = Math.min(
            1,
            Math.max(0.68, 0.72 + energy * 0.2 + beatPulse * 0.11 + microImpulse * 0.09),
        );
        frame.glowPx = Math.min(
            46,
            Math.max(7, 8 + energy * 15 + beatPulse * 14 + secondaryWave * 6 + microImpulse * 10),
        );
        frame.ringWidthPx = Math.min(
            15.2,
            Math.max(
                6.4,
                BASE_RING_WIDTHS[i] + energy * 2.3 + beatPulse * 2.2 + microImpulse * 1.9,
            ),
        );
        frame.brightness = Math.min(
            1.34,
            Math.max(0.88, 0.92 + energy * 0.17 + beatPulse * 0.13 + microImpulse * 0.16),
        );
    }

    return outFrames;
}

/**
 * Closed-form analytical solution for a damped harmonic oscillator (u'' + 2*zeta*w*u' + w^2*u = 0).
 * Frame-rate independent and unconditionally stable across dropped frames without Euler blowups.
 */
export function stepExactSpring(args: {
    dtSec: number;
    omega: number;
    position: number;
    target: number;
    velocity: number;
    zeta: number;
}): { position: number; velocity: number } {
    const { dtSec, omega, position, target, velocity, zeta } = args;
    const dt = Math.max(0.0001, dtSec);
    const w = Math.max(0.1, omega);
    const u0 = position - target;

    if (zeta < 0.999) {
        const clampedZeta = Math.max(0.1, zeta);
        const wd = w * Math.sqrt(1 - clampedZeta * clampedZeta);
        const decay = Math.exp(-clampedZeta * w * dt);
        const a = u0;
        const b = (velocity + clampedZeta * w * u0) / wd;
        const cos = Math.cos(wd * dt);
        const sin = Math.sin(wd * dt);

        const nextU = decay * (a * cos + b * sin);
        const nextVel =
            decay * ((b * wd - clampedZeta * w * a) * cos - (a * wd + clampedZeta * w * b) * sin);

        return {
            position: target + nextU,
            velocity: nextVel,
        };
    }

    const decay = Math.exp(-w * dt);
    const c = velocity + w * u0;
    const nextU = decay * (u0 + c * dt);
    const nextVel = decay * (velocity - w * c * dt);

    return {
        position: target + nextU,
        velocity: nextVel,
    };
}

export function stepLaggedWave(
    leaderPulse: number,
    prevWave: number,
    dtSec: number,
    followRate = 18,
): number {
    const dt = Math.min(0.05, Math.max(0.002, dtSec));
    const alpha =
        leaderPulse > prevWave
            ? 1 - Math.exp(-dt * followRate)
            : 1 - Math.exp(-dt * (followRate * 0.45));
    const next = prevWave + (leaderPulse - prevWave) * alpha;
    return next < 0.002 ? 0 : Math.min(1, next);
}

export function stepMicroImpulse(rawDelta: number, prevMicro: number, dtSec: number): number {
    const dt = Math.min(0.05, Math.max(0.002, dtSec));
    const rate = rawDelta > prevMicro ? 56 : 13.5;
    const next = prevMicro + (rawDelta - prevMicro) * (1 - Math.exp(-dt * rate));
    return next < 0.002 ? 0 : Math.min(1, next);
}

export function stepPassageDynamics(args: {
    activeSignal: boolean;
    bassLevel: number;
    dtSec: number;
    highFlux: number;
    overallLevel: number;
    state: PassageDynamicsState;
}): PassageDynamicsState {
    const { activeSignal, bassLevel, dtSec, highFlux, overallLevel, state } = args;
    const dt = Math.min(0.05, Math.max(0.002, dtSec));

    const macroTarget = activeSignal ? clamp01(overallLevel) : 0;
    const macroAlpha =
        macroTarget > state.macroEnergy ? 1 - Math.exp(-dt * 1.4) : 1 - Math.exp(-dt * 0.55);
    const macroEnergy = state.macroEnergy + (macroTarget - state.macroEnergy) * macroAlpha;

    const percTarget = activeSignal ? clamp01(highFlux / 85) : 0;
    const percAlpha =
        percTarget > state.percussionDensity ? 1 - Math.exp(-dt * 4.0) : 1 - Math.exp(-dt * 1.1);
    const percussionDensity =
        state.percussionDensity + (percTarget - state.percussionDensity) * percAlpha;

    const bassRatioTarget =
        activeSignal && overallLevel > 0.02
            ? clamp01(bassLevel / Math.max(0.08, overallLevel * 1.15))
            : 0;
    const bassAlpha = 1 - Math.exp(-dt * 1.8);
    const bassDominance = state.bassDominance + (bassRatioTarget - state.bassDominance) * bassAlpha;

    // Quiet active passages get a bounded contrast boost (never above 1.38x) while dense drops stay controlled
    const quietBoost =
        activeSignal && macroEnergy > 0.015
            ? Math.min(1.38, Math.max(0.95, 1.36 - macroEnergy * 0.42))
            : 1.0;

    state.bassDominance = bassDominance;
    state.macroEnergy = macroEnergy;
    state.percussionDensity = percussionDensity;
    state.quietBoost = quietBoost;

    return state;
}

export function stepRingPhysics(args: {
    beatPulse: number;
    dtSec: number;
    dynamics?: PassageDynamicsState;
    flexDrive: number;
    impulseKick: number;
    microRaw: number;
    normalizedBand: number;
    ringIndex: number;
    rippleEnergy?: number;
    state: RingPhysicsState;
}): BlobFrameState {
    const {
        beatPulse,
        dtSec,
        dynamics,
        flexDrive,
        impulseKick,
        microRaw,
        normalizedBand,
        ringIndex,
        rippleEnergy = 0,
        state,
    } = args;

    const dt = Math.min(0.05, Math.max(0.002, dtSec));
    const mass = RING_MASSES[ringIndex] ?? 1.0;
    const attackRate = ATTACK_RATES[ringIndex] ?? 32;
    const baseRelease = RELEASE_RATES[ringIndex] ?? 7;
    // Dense percussion sharpens outer-ring transient separation slightly to preserve crisp hi-hat edges
    const percussionTighten =
        ringIndex === 2 && dynamics ? 1 + dynamics.percussionDensity * 0.35 : 1;
    const releaseRate = baseRelease * percussionTighten;

    const microImpulse = stepMicroImpulse(microRaw, state.microImpulse, dt);
    const secondaryWave = stepLaggedWave(
        beatPulse,
        state.secondaryWave,
        dt,
        ringIndex === 0 ? 22 : 16,
    );

    const bassBoost = ringIndex === 0 && dynamics ? 1 + dynamics.bassDominance * 0.12 : 1;
    const targetInput = Math.min(
        1.25,
        Math.max(0, (normalizedBand * 0.78 + rippleEnergy * 0.14 + microImpulse * 0.2) * bassBoost),
    );
    const envAlpha =
        targetInput > state.energy
            ? 1 - Math.exp(-dt * attackRate)
            : 1 - Math.exp(-dt * releaseRate);
    const energy = state.energy + (targetInput - state.energy) * envAlpha;

    const baseScale = BASE_SCALES[ringIndex] ?? 0.9;
    const scaleSpan = ringIndex === 0 ? 0.26 : ringIndex === 1 ? 0.21 : 0.18;
    const pulseLift =
        ringIndex === 0 ? beatPulse * 0.19 : ringIndex === 1 ? beatPulse * 0.11 : beatPulse * 0.085;
    const microLift = microImpulse * (ringIndex === 0 ? 0.044 : ringIndex === 1 ? 0.042 : 0.045);
    const targetScale = Math.min(1.3, baseScale + energy * scaleSpan + pulseLift + microLift);

    // Accumulate impulse momentum inversely proportional to mass without cancelling active vocal target displacement
    const clampedKick = Math.min(1, Math.max(0, impulseKick));
    const maxImpulseVel = ringIndex === 0 ? 2.4 : ringIndex === 1 ? 1.7 : 2.1;
    const injectedVel = Math.min(
        maxImpulseVel,
        state.velocity +
            (clampedKick * (ringIndex === 0 ? 1.85 : ringIndex === 1 ? 1.15 : 1.5)) / mass,
    );

    const springStep = stepExactSpring({
        dtSec: dt,
        omega: SPRING_FREQUENCIES[ringIndex] ?? 20,
        position: state.scale,
        target: targetScale,
        velocity: injectedVel,
        zeta: SPRING_DAMPING_RATIOS[ringIndex] ?? 0.95,
    });

    // Subtle orthogonal elastic flex (<= 2.2%, zero rotation) gives living membrane warmth while preserving circles
    const clampedFlexTarget = Math.max(-0.022, Math.min(0.022, flexDrive));
    const flexStep = stepExactSpring({
        dtSec: dt,
        omega: 8.5,
        position: state.flexPos,
        target: clampedFlexTarget,
        velocity: state.flexVel,
        zeta: 0.9,
    });

    const scale = Math.max(0.82, Math.min(1.31, springStep.position));
    const clampedFlex = Math.max(-0.022, Math.min(0.022, flexStep.position));
    const scaleX = Math.max(0.82, Math.min(1.32, scale * (1 + clampedFlex)));
    const scaleY = Math.max(0.82, Math.min(1.32, scale * (1 - clampedFlex)));

    const opacity = Math.min(
        1,
        Math.max(0.68, 0.72 + energy * 0.2 + beatPulse * 0.11 + microImpulse * 0.09),
    );
    const glowPx = Math.min(
        46,
        Math.max(7, 8 + energy * 15 + beatPulse * 14 + secondaryWave * 6 + microImpulse * 10),
    );
    const baseWidth = BASE_RING_WIDTHS[ringIndex] ?? 8;
    const ringWidthPx = Math.min(
        15.2,
        Math.max(6.4, baseWidth + energy * 2.3 + beatPulse * 2.2 + microImpulse * 1.9),
    );
    const brightness = Math.min(
        1.34,
        Math.max(0.88, 0.92 + energy * 0.17 + beatPulse * 0.13 + microImpulse * 0.16),
    );

    state.energy = energy;
    state.flexPos = clampedFlex;
    state.flexVel = flexStep.velocity;
    state.microImpulse = microImpulse;
    state.scale = scale;
    state.secondaryWave = secondaryWave;
    state.velocity = springStep.velocity;

    return {
        brightness,
        energy,
        glowPx,
        opacity,
        ringWidthPx,
        scale,
        scaleX,
        scaleY,
        velocity: springStep.velocity,
    };
}

/**
 * Normalizes any cover RGB color into a deep, velvety backdrop with bounded
 * relative luminance (0.022-0.048) so white lyrics stay crisp on bright,
 * neon, pastel, or monochrome artwork.
 */
export function toCalmBackdropColor(rgbString?: null | string): string | undefined {
    const hsl = parseRgbCssToHsl(rgbString);
    if (!hsl) return undefined;

    const [h, s, l] = hsl;
    if (s < 0.08) {
        return hslToRgbCss([220, 0.06, 0.11]);
    }

    const nextS = Math.min(0.46, Math.max(0.18, s * 0.64));
    let nextL = Math.min(0.32, Math.max(0.12, l * 0.45 + 0.05));
    const luminance = hslLuminance(h, nextS, nextL);

    if (luminance > 0.048) {
        nextL = tuneLightnessForLuminance(h, nextS, 0.06, nextL, 0.042);
    } else if (luminance < 0.022) {
        nextL = tuneLightnessForLuminance(h, nextS, nextL, 0.44, 0.026);
    }

    return hslToRgbCss([h, nextS, nextL]);
}

function advanceCoupledSubstep(args: {
    activeSignal: boolean;
    dynamics?: PassageDynamicsState;
    inputs: readonly [BangleRingInput, BangleRingInput, BangleRingInput];
    state: CoupledBanglesPhysicsState;
    subDt: number;
}): void {
    const { activeSignal, dynamics, inputs, state, subDt } = args;
    const targetDisps = state.targetDisps;

    const macroEnergy = dynamics ? dynamics.macroEnergy : 0.35;
    const bassDom = dynamics ? dynamics.bassDominance : 0.3;
    const percDensity = dynamics ? dynamics.percussionDensity : 0.2;

    // Adaptive physics: nimble viscous softening in quiet parts, controlled damping on silence/drops
    const globalDampFactor = !activeSignal
        ? 1.18
        : macroEnergy < 0.22
          ? 0.88
          : 1.0 + Math.max(0, macroEnergy - 0.6) * 0.22;

    const drainAlpha = 1 - Math.exp(-subDt * 38);
    const flexOmega = 8.5;
    const flexZeta = 0.9;
    const flexDamp = 2 * flexZeta * flexOmega;
    const flexStiff = flexOmega * flexOmega;

    for (let i = 0; i < 3; i += 1) {
        const input = inputs[i];
        const attackRate = ATTACK_RATES[i];
        const baseRelease = RELEASE_RATES[i];
        const percTighten = i === 2 ? 1 + percDensity * 0.35 : 1;
        const releaseRate = baseRelease * percTighten;

        state.microImpulses[i] = stepMicroImpulse(input.microRaw, state.microImpulses[i], subDt);
        state.secondaryWaves[i] = stepLaggedWave(
            input.beatPulse,
            state.secondaryWaves[i],
            subDt,
            i === 0 ? 22 : 16,
        );

        const bassWeight = i === 0 ? 1 + bassDom * 0.14 : 1;
        const targetEnergy = Math.min(
            1.25,
            Math.max(0, (input.normalizedBand * 0.82 + state.microImpulses[i] * 0.22) * bassWeight),
        );
        const alphaE =
            targetEnergy > state.energies[i]
                ? 1 - Math.exp(-subDt * attackRate)
                : 1 - Math.exp(-subDt * releaseRate);
        state.energies[i] += (targetEnergy - state.energies[i]) * alphaE;

        const span = i === 0 ? 0.25 : i === 1 ? 0.2 : 0.17;
        const pulseLift =
            i === 0
                ? input.beatPulse * 0.18
                : i === 1
                  ? input.beatPulse * 0.095
                  : input.beatPulse * 0.075;
        const microLift = state.microImpulses[i] * (i === 0 ? 0.042 : i === 1 ? 0.04 : 0.044);
        targetDisps[i] = Math.min(
            RING_MAX_DISPS[i],
            Math.max(0, state.energies[i] * span + pulseLift + microLift),
        );
    }

    const u0 = state.disps[0];
    const u1 = state.disps[1];
    const u2 = state.disps[2];
    const v0 = state.vels[0];
    const v1 = state.vels[1];
    const v2 = state.vels[2];

    // Bidirectional passive dashpot + progressive spring coupling (0 -> 1 -> 2 wave chain)
    const force01 = COUPLING_K_01 * (u0 - u1) + COUPLING_C_01 * (v0 - v1);
    const force12 = COUPLING_K_12 * (u1 - u2) + COUPLING_C_12 * (v1 - v2);

    for (let i = 0; i < 3; i += 1) {
        const diff = state.disps[i] - targetDisps[i];
        const absDiff = Math.abs(diff);
        const springAdapt = 1 + macroEnergy * (i === 0 ? 0.14 : 0.06);
        const fSpring =
            -RING_STIFFNESS[i] * springAdapt * diff - RING_ELASTICITY[i] * diff * absDiff * absDiff;

        const silenceExtraDamp =
            !activeSignal && Math.abs(state.disps[i]) < 0.01 ? 1.24 : globalDampFactor;
        const fDamp = -(RING_DAMPING[i] * silenceExtraDamp) * state.vels[i];

        let fCoupling = 0;
        if (i === 0) {
            fCoupling = -COUPLING_BACK_01 * force01;
        } else if (i === 1) {
            fCoupling = force01 - COUPLING_BACK_12 * force12;
        } else {
            fCoupling = force12;
        }

        const kickStep = state.impulseReserves[i] * drainAlpha;
        state.impulseReserves[i] -= kickStep;
        if (state.impulseReserves[i] < 0.0005) {
            state.impulseReserves[i] = 0;
        }
        const fImpulse = (kickStep / subDt) * RING_IMPULSE_GAINS[i] * RING_MASSES[i] * 28;

        const accel = (fSpring + fDamp + fCoupling + fImpulse) / RING_MASSES[i];
        let nextVel = Math.max(-4.5, Math.min(4.5, state.vels[i] + accel * subDt));
        const rawDisp = state.disps[i] + nextVel * subDt;
        const clampedDisp = Math.max(RING_MIN_DISPS[i], Math.min(RING_MAX_DISPS[i], rawDisp));
        if (clampedDisp !== rawDisp) {
            nextVel *= 0.25;
        }

        state.vels[i] = nextVel;
        state.disps[i] = clampedDisp;

        // Subtle orthogonal Poisson membrane flex (<= 2.2%, zero rotation)
        const flexTarget = Math.max(-0.022, Math.min(0.022, inputs[i].flexDrive));
        const flexAccel =
            -flexStiff * (state.flexPos[i] - flexTarget) - flexDamp * state.flexVel[i];
        state.flexVel[i] += flexAccel * subDt;
        state.flexPos[i] = Math.max(
            -0.022,
            Math.min(0.022, state.flexPos[i] + state.flexVel[i] * subDt),
        );
    }
}

function auraStopsFromSeedHsl([h, s, l]: [number, number, number]): AuroraAuraStops {
    if (s < 0.1) {
        const neutralL = Math.min(0.56, Math.max(0.32, l));
        const neutralColor = hslToRgbCss([h, 0.09, neutralL]);
        return [neutralColor, neutralColor, neutralColor];
    }

    const singleS = Math.min(0.84, Math.max(0.24, s * 0.94));
    const singleL = Math.min(0.54, Math.max(0.3, l * 0.94 + 0.05));
    const singleColor = hslToRgbCss([h, singleS, singleL]);
    return [singleColor, singleColor, singleColor];
}

function blendHslMidpoint(
    [h1, s1, l1]: [number, number, number],
    [h2, s2, l2]: [number, number, number],
): [number, number, number] {
    let delta = ((h2 - h1 + 540) % 360) - 180;
    if (delta === -180) delta = 180;
    return [(h1 + delta * 0.5 + 360) % 360, (s1 + s2) * 0.5, (l1 + l2) * 0.5];
}

function clamp01(value: number): number {
    return Math.min(1, Math.max(0, value));
}

function computeFluxRange(
    current: ArrayLike<number>,
    previous: ArrayLike<number> | null,
    startHz: number,
    endHz: number,
    sampleRate: number,
    fftSize: number,
): number {
    if (!previous) {
        return 0;
    }

    const hzPerBin = sampleRate / Math.max(2, fftSize);
    const startBin = Math.max(0, Math.round(startHz / hzPerBin));
    const endBin = Math.min(
        current.length,
        previous.length,
        Math.max(startBin + 2, Math.round(endHz / hzPerBin)),
    );

    let flux = 0;
    for (let i = startBin; i < endBin; i += 1) {
        const diff = current[i] - previous[i];
        if (diff > 0) {
            flux += diff;
        }
    }

    return flux;
}

function hslLuminance(hDeg: number, s: number, l: number): number {
    const h = (((hDeg % 360) + 360) % 360) / 360;
    const clampedS = clamp01(s);
    const clampedL = clamp01(l);
    const q =
        clampedL < 0.5 ? clampedL * (1 + clampedS) : clampedL + clampedS - clampedL * clampedS;
    const p = 2 * clampedL - q;
    const r = hueToChannel(p, q, h + 1 / 3);
    const g = hueToChannel(p, q, h);
    const b = hueToChannel(p, q, h - 1 / 3);
    return (
        0.2126 * srgbChannelToLinear(r) +
        0.7152 * srgbChannelToLinear(g) +
        0.0722 * srgbChannelToLinear(b)
    );
}

function hslToHex([hDeg, s, l]: [number, number, number]): string {
    const h = (((hDeg % 360) + 360) % 360) / 360;
    const clampedS = clamp01(s);
    const clampedL = clamp01(l);

    let r: number;
    let g: number;
    let b: number;
    if (clampedS === 0) {
        const gray = Math.round(clampedL * 255);
        r = gray;
        g = gray;
        b = gray;
    } else {
        const q =
            clampedL < 0.5 ? clampedL * (1 + clampedS) : clampedL + clampedS - clampedL * clampedS;
        const p = 2 * clampedL - q;
        r = Math.round(hueToChannel(p, q, h + 1 / 3) * 255);
        g = Math.round(hueToChannel(p, q, h) * 255);
        b = Math.round(hueToChannel(p, q, h - 1 / 3) * 255);
    }

    return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

function hslToRgbCss([hDeg, s, l]: [number, number, number]): string {
    const h = (((hDeg % 360) + 360) % 360) / 360;
    const clampedS = clamp01(s);
    const clampedL = clamp01(l);

    if (clampedS === 0) {
        const gray = Math.round(clampedL * 255);
        return `rgb(${gray}, ${gray}, ${gray})`;
    }

    const q =
        clampedL < 0.5 ? clampedL * (1 + clampedS) : clampedL + clampedS - clampedL * clampedS;
    const p = 2 * clampedL - q;

    const r = Math.round(hueToChannel(p, q, h + 1 / 3) * 255);
    const g = Math.round(hueToChannel(p, q, h) * 255);
    const b = Math.round(hueToChannel(p, q, h - 1 / 3) * 255);
    return `rgb(${r}, ${g}, ${b})`;
}

function hueToChannel(p: number, q: number, t: number): number {
    let wrapped = t;
    if (wrapped < 0) wrapped += 1;
    if (wrapped > 1) wrapped -= 1;
    if (wrapped < 1 / 6) return p + (q - p) * 6 * wrapped;
    if (wrapped < 1 / 2) return q;
    if (wrapped < 2 / 3) return p + (q - p) * (2 / 3 - wrapped) * 6;
    return p;
}

function measureBandNovelty(
    current: ArrayLike<number>,
    previous: ArrayLike<number>,
    startHz: number,
    endHz: number,
    sampleRate: number,
    fftSize: number,
    noiseFloor = 0,
): number {
    const hzPerBin = sampleRate / Math.max(2, fftSize);
    const startBin = Math.max(0, Math.round(startHz / hzPerBin));
    const endBin = Math.min(
        current.length,
        previous.length,
        Math.max(startBin + 2, Math.round(endHz / hzPerBin)),
    );
    const count = Math.max(1, endBin - startBin);
    const minActiveLevel = noiseFloor > 0 ? noiseFloor + 2 : 0;

    let sumDelta = 0;
    let peakDelta = 0;
    for (let i = startBin; i < endBin; i += 1) {
        if (current[i] <= minActiveLevel) continue;
        const diff = current[i] - previous[i];
        if (diff > 0) {
            sumDelta += diff;
            if (diff > peakDelta) {
                peakDelta = diff;
            }
        }
    }

    const avgDelta = sumDelta / count;
    const blended = avgDelta * 0.72 + peakDelta * 0.28;
    return blended < 0.75 ? 0 : Math.min(1, Math.pow(blended / 11.5, 0.72));
}

function monochromeBanglePalette(avgL: number): BanglePalette {
    return {
        ring0: [hslToRgbCss([215, 0.08, avgL + 0.12]), hslToRgbCss([215, 0.08, avgL])],
        ring1: [hslToRgbCss([215, 0.1, avgL - 0.04]), hslToRgbCss([215, 0.06, avgL + 0.08])],
        ring2: [hslToRgbCss([215, 0.08, avgL - 0.08]), hslToRgbCss([215, 0.1, avgL + 0.02])],
    };
}

function normalizeBangleHsl(
    [h, s, l]: [number, number, number],
    minL = 0.34,
    maxL = 0.74,
): [number, number, number] {
    const isNeutral = s < 0.1;
    const normS = isNeutral ? Math.min(0.18, s) : Math.min(0.92, Math.max(0.22, s * 1.06));
    const normL = Math.min(maxL, Math.max(minL, l < 0.26 ? 0.36 : l));
    return [((h % 360) + 360) % 360, normS, normL];
}

function paletteFromSeedHsls(
    c1: [number, number, number],
    c2: [number, number, number],
    c3: [number, number, number],
): BanglePalette {
    const h1 = normalizeBangleHsl(c1, 0.34, 0.7);
    const h2 = normalizeBangleHsl(c2, 0.34, 0.72);
    const h3 = normalizeBangleHsl(c3, 0.34, 0.74);

    return {
        ring0: [hslToRgbCss(shiftHsl(h1, 10, 0.1)), hslToRgbCss(h1)],
        ring1: [hslToRgbCss(h2), hslToRgbCss(shiftHsl(h2, 12, -0.07))],
        ring2: [hslToRgbCss(h3), hslToRgbCss(blendHslMidpoint(h3, h1))],
    };
}

function parseRgbCssToHsl(rgbString?: null | string): [number, number, number] | null {
    if (!rgbString) return null;
    const match = rgbString.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (!match) return null;

    const r = Number(match[1]);
    const g = Number(match[2]);
    const b = Number(match[3]);
    if (!Number.isFinite(r) || !Number.isFinite(g) || !Number.isFinite(b)) {
        return null;
    }

    return rgbToHsl(r, g, b);
}

function readBandStats(
    freq: ArrayLike<number>,
    startBin: number,
    endBin: number,
    peakWeight: number,
    liftBytes = 0,
): number {
    if (freq.length === 0) return 0;

    const start = Math.max(0, Math.min(freq.length - 1, startBin));
    const end = Math.max(start + 1, Math.min(freq.length, endBin));

    let sum = 0;
    let peak = 0;
    const count = end - start;

    for (let i = start; i < end; i += 1) {
        const raw = freq[i];
        // Lift only non-silent bins so quiet player volumes recover headroom without raising silence
        const v = raw > 2 ? Math.min(255, raw + liftBytes) : raw;
        sum += v;
        if (v > peak) {
            peak = v;
        }
    }

    const avg = sum / Math.max(1, count);
    return peak * peakWeight + avg * (1 - peakWeight);
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
    const rn = r / 255;
    const gn = g / 255;
    const bn = b / 255;
    const max = Math.max(rn, gn, bn);
    const min = Math.min(rn, gn, bn);
    const l = (max + min) * 0.5;
    const d = max - min;

    if (d === 0) {
        return [0, 0, l];
    }

    const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    let h = 0;
    if (max === rn) {
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
    } else if (max === gn) {
        h = (bn - rn) / d + 2;
    } else {
        h = (rn - gn) / d + 4;
    }

    return [h * 60, s, l];
}

function shiftHsl(
    [h, s, l]: [number, number, number],
    hueOffset: number,
    lightOffset: number,
): [number, number, number] {
    return [
        (((h + hueOffset) % 360) + 360) % 360,
        s,
        Math.min(0.76, Math.max(0.28, l + lightOffset)),
    ];
}

function srgbChannelToLinear(c: number): number {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function tuneLightnessForLuminance(
    hDeg: number,
    s: number,
    lowInit: number,
    highInit: number,
    target: number,
): number {
    let lo = lowInit;
    let hi = highInit;
    for (let i = 0; i < 12; i += 1) {
        const mid = (lo + hi) * 0.5;
        if (hslLuminance(hDeg, s, mid) < target) {
            lo = mid;
        } else {
            hi = mid;
        }
    }
    return (lo + hi) * 0.5;
}

function wrapHueDist(a: number, b: number): number {
    const diff = Math.abs(a - b) % 360;
    return diff > 180 ? 360 - diff : diff;
}
