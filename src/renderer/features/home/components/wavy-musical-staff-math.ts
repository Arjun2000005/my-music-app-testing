import { type BanglePalette, stepExactSpring } from './audio-reactive-blobs-math';

export type MusicalNoteColorKey = 'amber' | 'coral' | 'orange';
export type MusicalNoteKind =
    | 'beamedPair'
    | 'beamedTrio'
    | 'dottedBeamedPair'
    | 'dottedEighth'
    | 'dottedQuarter'
    | 'doubleBeam'
    | 'eighth';
export interface MusicalStaffConfig {
    amplitudeScale: number;
    baseArchPx: number;
    centerY: number;
    lineCount: number;
    lineSpacing: number;
    noteCount: number;
    showSecondaryClef: boolean;
    speedScale: number;
    viewBoxHeight: number;
    viewBoxWidth: number;
}

export interface MusicalStaffState {
    bufferingMix: number;
    conveyorU: number;
    harmonicPhase: number;
    isSettled: boolean;
    melodyPos: number;
    melodyVel: number;
    notes: StaffNoteDescriptor[];
    noteVisibility: number;
    pendingMotifKey: null | string;
    playbackMix: number;
    swellPos: number;
    swellVel: number;
    trackFadeDir: -1 | 0 | 1;
    trackKey: string;
    trackTransitionMix: number;
    trebleGlow: number;
    wavePhase: number;
}

export type MusicalStemDirection = 'down' | 'up';

export interface ResolvedStaffPalette {
    clefStops: [string, string, string];
    lineStops: [string, string, string];
    notePairs: Record<MusicalNoteColorKey, readonly [string, string]>;
}

export interface StaffAudioFeatures {
    bass: number;
    mid: number;
    treble: number;
}

export interface StaffClefFrame {
    glowOpacity: number;
    opacity: number;
    rotationDeg: number;
    scale: number;
    x: number;
    y: number;
}

export interface StaffNoteDescriptor {
    baseScale: number;
    baseSlot: number;
    colorKey: MusicalNoteColorKey;
    kind: MusicalNoteKind;
    phase: number;
    stemDir: MusicalStemDirection;
    swayAmpDeg: number;
    u: number;
}

export interface StaffNoteFrame {
    colorKey: MusicalNoteColorKey;
    kind: MusicalNoteKind;
    opacity: number;
    rotationDeg: number;
    scale: number;
    stemDir: MusicalStemDirection;
    x: number;
    y: number;
}

export interface StaffRenderBuffers {
    clefFrames: [StaffClefFrame, StaffClefFrame];
    linePaths: string[];
    noteFrames: StaffNoteFrame[];
    pathSegments: string[];
    sampleXs: Float64Array;
    sampleYs: Float64Array;
}

export const DEFAULT_MUSICAL_STAFF_CONFIG: MusicalStaffConfig = {
    amplitudeScale: 1,
    baseArchPx: 5.4,
    centerY: 74,
    lineCount: 5,
    lineSpacing: 12,
    noteCount: 7,
    showSecondaryClef: true,
    speedScale: 1,
    viewBoxHeight: 148,
    viewBoxWidth: 920,
};

export const MUSICAL_NOTE_PALETTE: Record<MusicalNoteColorKey, readonly [string, string]> = {
    amber: ['#ff9f1c', '#ffd166'],
    coral: ['#ff5468', '#ff9482'],
    orange: ['#ff731d', '#ffaa5c'],
};

const STAFF_SAMPLE_COUNT = 28;
const LINE_PHASE_OFFSETS = [0.0, 0.56, 1.16, 1.78, 2.46] as const;
const NOTE_COLORS: readonly MusicalNoteColorKey[] = ['orange', 'amber', 'coral'];
const NOTE_KINDS: readonly MusicalNoteKind[] = [
    'dottedEighth',
    'beamedPair',
    'dottedBeamedPair',
    'doubleBeam',
    'dottedQuarter',
    'eighth',
    'beamedTrio',
];
// Diatonic staff line (0,1,2,3,4) and space (0.5,1.5,2.5,3.5) engraving slots
const MELODIC_SLOTS = [3.5, 2.5, 1.5, 2.0, 3.0, 1.0, 2.5, 3.5, 0.5, 2.0, 3.0, 1.5] as const;
const NEUTRAL_AUDIO: StaffAudioFeatures = { bass: 0, mid: 0, treble: 0 };

const clamp = (value: number, min: number, max: number): number =>
    Math.min(max, Math.max(min, value));

const clamp01 = (value: number): number => clamp(value, 0, 1);

const expApproach = (current: number, target: number, rate: number, dtSec: number): number => {
    const alpha = 1 - Math.exp(-rate * dtSec);
    return current + (target - current) * alpha;
};

export function createMusicalStaffState(args?: {
    initialPlaying?: boolean;
    noteCount?: number;
    trackKey?: null | string;
}): MusicalStaffState {
    const initialPlaying = Boolean(args?.initialPlaying);
    const trackKey = args?.trackKey || 'echo-default';
    const noteCount = args?.noteCount ?? DEFAULT_MUSICAL_STAFF_CONFIG.noteCount;

    return {
        bufferingMix: 0,
        conveyorU: 0,
        harmonicPhase: 0.7,
        isSettled: !initialPlaying,
        melodyPos: 0,
        melodyVel: 0,
        notes: seedNotesForTrack(trackKey, noteCount),
        noteVisibility: initialPlaying ? 1 : 0,
        pendingMotifKey: null,
        playbackMix: initialPlaying ? 1 : 0,
        swellPos: 0,
        swellVel: 0,
        trackFadeDir: 0,
        trackKey,
        trackTransitionMix: 1,
        trebleGlow: 0,
        wavePhase: 0,
    };
}

export function createStaffRenderBuffers(
    noteCount = DEFAULT_MUSICAL_STAFF_CONFIG.noteCount,
    lineCount = DEFAULT_MUSICAL_STAFF_CONFIG.lineCount,
): StaffRenderBuffers {
    const noteFrames: StaffNoteFrame[] = [];
    for (let i = 0; i < noteCount; i += 1) {
        noteFrames.push({
            colorKey: NOTE_COLORS[i % NOTE_COLORS.length],
            kind: NOTE_KINDS[i % NOTE_KINDS.length],
            opacity: 0,
            rotationDeg: 0,
            scale: 1,
            stemDir: 'up',
            x: 0,
            y: 0,
        });
    }

    const linePaths: string[] = [];
    for (let i = 0; i < lineCount; i += 1) {
        linePaths.push('');
    }

    const pathSegments = new Array<string>(STAFF_SAMPLE_COUNT);
    for (let i = 0; i < STAFF_SAMPLE_COUNT; i += 1) {
        pathSegments[i] = '';
    }

    return {
        clefFrames: [
            { glowOpacity: 0.2, opacity: 0.94, rotationDeg: 0, scale: 1, x: 104, y: 86 },
            { glowOpacity: 0.14, opacity: 0.36, rotationDeg: 0, scale: 0.72, x: 838, y: 86 },
        ],
        linePaths,
        noteFrames,
        pathSegments,
        sampleXs: new Float64Array(STAFF_SAMPLE_COUNT),
        sampleYs: new Float64Array(STAFF_SAMPLE_COUNT),
    };
}

export function requestStaffTrackChange(
    state: MusicalStaffState,
    nextTrackKey: null | string | undefined,
): void {
    const resolvedKey = nextTrackKey || 'echo-default';
    if (resolvedKey === state.trackKey && state.pendingMotifKey === null) {
        return;
    }

    if (state.playbackMix < 0.08 && state.noteVisibility < 0.08) {
        state.trackKey = resolvedKey;
        state.pendingMotifKey = null;
        state.notes = seedNotesForTrack(resolvedKey, state.notes.length, state.notes);
        state.trackFadeDir = 0;
        state.trackTransitionMix = 1;
        return;
    }

    state.pendingMotifKey = resolvedKey;
    state.trackFadeDir = -1;
}

export function resolveMusicalStaffPalette(palette?: BanglePalette | null): ResolvedStaffPalette {
    if (!palette) {
        return {
            clefStops: ['#ffd166', '#ff9a3c', '#ff6b6b'],
            lineStops: ['#ff9f43', '#ffb84d', '#ff6b6b'],
            notePairs: MUSICAL_NOTE_PALETTE,
        };
    }

    return {
        clefStops: [palette.ring1[1], palette.ring0[0], palette.ring2[0]],
        lineStops: [palette.ring0[1], palette.ring1[0], palette.ring2[1]],
        notePairs: {
            amber: palette.ring1,
            coral: palette.ring2,
            orange: palette.ring0,
        },
    };
}

export function resolveStaffConfig(partial?: Partial<MusicalStaffConfig>): MusicalStaffConfig {
    if (!partial) {
        return DEFAULT_MUSICAL_STAFF_CONFIG;
    }

    return {
        amplitudeScale: clamp(
            partial.amplitudeScale ?? DEFAULT_MUSICAL_STAFF_CONFIG.amplitudeScale,
            0.1,
            2.5,
        ),
        baseArchPx: clamp(partial.baseArchPx ?? DEFAULT_MUSICAL_STAFF_CONFIG.baseArchPx, 0, 14),
        centerY: partial.centerY ?? DEFAULT_MUSICAL_STAFF_CONFIG.centerY,
        lineCount: Math.max(
            5,
            Math.min(5, partial.lineCount ?? DEFAULT_MUSICAL_STAFF_CONFIG.lineCount),
        ),
        lineSpacing: clamp(partial.lineSpacing ?? DEFAULT_MUSICAL_STAFF_CONFIG.lineSpacing, 6, 18),
        noteCount: clamp(
            Math.round(partial.noteCount ?? DEFAULT_MUSICAL_STAFF_CONFIG.noteCount),
            4,
            16,
        ),
        showSecondaryClef:
            partial.showSecondaryClef ?? DEFAULT_MUSICAL_STAFF_CONFIG.showSecondaryClef,
        speedScale: clamp(partial.speedScale ?? DEFAULT_MUSICAL_STAFF_CONFIG.speedScale, 0.2, 2.5),
        viewBoxHeight: partial.viewBoxHeight ?? DEFAULT_MUSICAL_STAFF_CONFIG.viewBoxHeight,
        viewBoxWidth: partial.viewBoxWidth ?? DEFAULT_MUSICAL_STAFF_CONFIG.viewBoxWidth,
    };
}

export function sampleStaffPoint(
    x: number,
    slot: number,
    state: MusicalStaffState,
    config: MusicalStaffConfig = DEFAULT_MUSICAL_STAFF_CONFIG,
): { angleDeg: number; y: number } {
    const leftX = Math.max(0, x - 3);
    const rightX = Math.min(config.viewBoxWidth, x + 3);
    const y = sampleStaffSlotY(x, slot, state, config);
    const yLeft = sampleStaffSlotY(leftX, slot, state, config);
    const yRight = sampleStaffSlotY(rightX, slot, state, config);
    const spanX = Math.max(1, rightX - leftX);
    const angleDeg = (Math.atan2(yRight - yLeft, spanX) * 180) / Math.PI;

    return { angleDeg, y };
}

/**
 * Evaluates smooth continuous curved staff ribbons (or fractional note slots).
 * Uses critically damped mild song-energy springs atop a steady silk flow while playing,
 * and settles to a completely static S-curve when paused or stopped.
 */
export function sampleStaffSlotY(
    x: number,
    slot: number,
    state: MusicalStaffState,
    config: MusicalStaffConfig = DEFAULT_MUSICAL_STAFF_CONFIG,
): number {
    const width = Math.max(1, config.viewBoxWidth);
    const u = clamp01(x / width);

    const arch =
        Math.sin(u * Math.PI * 2.0 - 0.14) * config.baseArchPx +
        Math.cos(u * Math.PI * 0.92 + slot * 0.08) * 1.25;
    const edgePinch = 1 - Math.pow(Math.abs(u - 0.5) * 1.15, 2) * 0.085;

    const flowActivity =
        state.playbackMix * (1 - state.bufferingMix * 0.72) * config.amplitudeScale;
    const mildSpreadBoost = 1 + state.swellPos * 0.05;
    const accordionSpread =
        flowActivity > 0.0005
            ? 1 +
              flowActivity *
                  (0.13 * Math.sin(u * Math.PI * 2.1 - state.wavePhase * 0.72) * mildSpreadBoost)
            : 1;

    const restY =
        config.centerY + (slot - 2) * config.lineSpacing * edgePinch * accordionSpread + arch;

    if (flowActivity <= 0.0005) {
        return clamp(restY, 20, config.viewBoxHeight - 20);
    }

    const linePhase = interpolateLinePhase(slot);
    const edgeDistanceFromCenter = Math.abs(slot - 2) / 2;
    const edgeEnvelope = 0.24 + 0.76 * Math.pow(Math.sin(u * Math.PI), 0.5);

    // Mild critically damped song physics deepen swells softly without beat-bouncing
    const primaryAmp = (5.4 + state.swellPos * 3.1) * flowActivity;
    const counterAmp =
        (2.6 + state.melodyPos * 2.1) * flowActivity * (0.75 + edgeDistanceFromCenter * 0.35);

    const primarySwell = Math.sin(u * Math.PI * 2.6 - state.wavePhase + linePhase) * primaryAmp;
    const counterFlow =
        Math.sin(u * Math.PI * 4.2 + state.harmonicPhase * 1.618 + linePhase * 0.68) * counterAmp;

    const rawY = restY + edgeEnvelope * (primarySwell + counterFlow);
    return clamp(rawY, 20, config.viewBoxHeight - 20);
}

export function seedNotesForTrack(
    trackKey: string,
    noteCount: number,
    preserveProgressFrom?: readonly StaffNoteDescriptor[],
): StaffNoteDescriptor[] {
    const safeCount = clamp(Math.round(noteCount), 4, 16);
    const seed = hashTrackKey(trackKey || 'echo-default');
    const slotOffset = seed % MELODIC_SLOTS.length;
    const colorOffset = (seed >>> 4) % NOTE_COLORS.length;
    const kindOffset = (seed >>> 8) % NOTE_KINDS.length;
    const anchorU = preserveProgressFrom?.[0]?.u ?? 0;

    const notes: StaffNoteDescriptor[] = [];
    for (let i = 0; i < safeCount; i += 1) {
        const randA = nextSeededUnit(seed, i * 3);
        const randB = nextSeededUnit(seed, i * 3 + 1);
        const randC = nextSeededUnit(seed, i * 3 + 2);
        const prev = preserveProgressFrom?.[i];
        const slotIndex = (i + slotOffset + (randB > 0.68 ? 1 : 0)) % MELODIC_SLOTS.length;
        const baseSlot = MELODIC_SLOTS[slotIndex];

        // Standard engraving rule: upper notes (C5 and above, slot <= 1.75) use downward stems
        const stemDir: MusicalStemDirection = baseSlot <= 1.75 ? 'down' : 'up';

        // Strict uniform partition spacing guarantees neighboring notes never drift or overlap
        const uniformU = (anchorU + i / safeCount) % 1;

        notes.push({
            baseScale: 0.98 + randC * 0.06,
            baseSlot,
            colorKey: NOTE_COLORS[(i + colorOffset) % NOTE_COLORS.length],
            kind: NOTE_KINDS[(i + kindOffset) % NOTE_KINDS.length],
            phase: prev ? prev.phase : randA * Math.PI * 2,
            stemDir,
            swayAmpDeg: 1.3 + randC * 1.1,
            u: uniformU,
        });
    }

    return notes;
}

export function stepMusicalStaffFrame(args: {
    audio?: StaffAudioFeatures;
    buffers: StaffRenderBuffers;
    config?: MusicalStaffConfig;
    dtSec: number;
    isBuffering?: boolean;
    isPlaying: boolean;
    reducedMotion?: boolean;
    state: MusicalStaffState;
}): StaffRenderBuffers {
    const {
        audio = NEUTRAL_AUDIO,
        buffers,
        config = DEFAULT_MUSICAL_STAFF_CONFIG,
        dtSec,
        isBuffering = false,
        isPlaying,
        reducedMotion = false,
        state,
    } = args;

    const dt = clamp(dtSec, 0.001, 0.05);

    if (reducedMotion) {
        state.playbackMix = 0;
        state.noteVisibility = 0;
        state.bufferingMix = 0;
        state.swellPos = 0;
        state.swellVel = 0;
        state.melodyPos = 0;
        state.melodyVel = 0;
        state.trebleGlow = 0;
        state.isSettled = true;
    } else {
        const playTarget = isPlaying ? 1 : 0;
        const noteTarget = isPlaying ? 1 : 0;
        const bufferTarget = isPlaying && isBuffering ? 1 : 0;

        state.playbackMix = expApproach(state.playbackMix, playTarget, isPlaying ? 4.8 : 4.2, dt);
        state.noteVisibility = expApproach(
            state.noteVisibility,
            noteTarget,
            isPlaying ? 5.2 : 5.4,
            dt,
        );
        state.bufferingMix = expApproach(state.bufferingMix, bufferTarget, 5.5, dt);

        if (state.trackFadeDir === -1) {
            state.trackTransitionMix = Math.max(0, state.trackTransitionMix - dt * 5.2);
            if (state.trackTransitionMix <= 0.01) {
                const targetKey = state.pendingMotifKey || state.trackKey;
                state.trackKey = targetKey;
                state.pendingMotifKey = null;
                state.notes = seedNotesForTrack(targetKey, state.notes.length, state.notes);
                state.trackFadeDir = 1;
            }
        } else if (state.trackFadeDir === 1) {
            state.trackTransitionMix = Math.min(1, state.trackTransitionMix + dt * 4.8);
            if (state.trackTransitionMix >= 0.999) {
                state.trackTransitionMix = 1;
                state.trackFadeDir = 0;
            }
        }

        const activeAudio = isPlaying && !isBuffering;
        const bassNorm = activeAudio ? clamp01(audio.bass) : 0;
        const midNorm = activeAudio ? clamp01(audio.mid) : 0;
        const trebleNorm = activeAudio ? clamp01(audio.treble) : 0;

        // Critically damped analytical springs (zeta = 1.0) give silky musical inertia without beat overshoot
        const swellTarget = clamp01(bassNorm * 0.62 + midNorm * 0.38);
        const melodyTarget = clamp01(midNorm * 0.72 + trebleNorm * 0.28);

        const nextSwell = stepExactSpring({
            dtSec: dt,
            omega: 5.8,
            position: state.swellPos,
            target: swellTarget,
            velocity: state.swellVel,
            zeta: 1.0,
        });
        state.swellPos = clamp01(nextSwell.position);
        state.swellVel = nextSwell.velocity;

        const nextMelody = stepExactSpring({
            dtSec: dt,
            omega: 6.8,
            position: state.melodyPos,
            target: melodyTarget,
            velocity: state.melodyVel,
            zeta: 1.0,
        });
        state.melodyPos = clamp01(nextMelody.position);
        state.melodyVel = nextMelody.velocity;

        state.trebleGlow = expApproach(state.trebleGlow, trebleNorm, 6.0, dt);

        const bufferingDamp = 1 - state.bufferingMix * 0.72;
        const activeRate = state.playbackMix * bufferingDamp * config.speedScale;

        if (activeRate > 0.001) {
            state.wavePhase += dt * (1.55 + state.swellPos * 0.42) * activeRate;
            state.harmonicPhase += dt * (1.08 + state.melodyPos * 0.36) * activeRate;
        }

        const driftSpeed = (0.041 + state.melodyPos * 0.011 + state.swellPos * 0.006) * activeRate;
        if (activeRate > 0.001) {
            state.conveyorU = (state.conveyorU + driftSpeed * dt) % 1;
            const noteCount = state.notes.length;
            const notePhaseDelta = dt * (1.05 + state.melodyPos * 0.25) * activeRate;
            for (let i = 0; i < noteCount; i += 1) {
                const note = state.notes[i];
                note.u = (state.conveyorU + i / noteCount) % 1;
                note.phase += notePhaseDelta;
            }
        }

        const settled =
            !isPlaying &&
            state.playbackMix < 0.0015 &&
            state.noteVisibility < 0.0015 &&
            Math.abs(state.swellPos) < 0.002 &&
            Math.abs(state.swellVel) < 0.002 &&
            Math.abs(state.melodyPos) < 0.002 &&
            Math.abs(state.melodyVel) < 0.002;
        if (settled) {
            state.playbackMix = 0;
            state.noteVisibility = 0;
            state.bufferingMix = 0;
            state.swellPos = 0;
            state.swellVel = 0;
            state.melodyPos = 0;
            state.melodyVel = 0;
            state.trebleGlow = 0;
            state.isSettled = true;
        } else {
            state.isSettled = false;
        }
    }

    // Build all 5 continuous curved staff paths into reusable scratch arrays
    const stepX = config.viewBoxWidth / (STAFF_SAMPLE_COUNT - 1);
    for (let s = 0; s < STAFF_SAMPLE_COUNT; s += 1) {
        buffers.sampleXs[s] = s * stepX;
    }

    for (let lineIdx = 0; lineIdx < config.lineCount; lineIdx += 1) {
        for (let s = 0; s < STAFF_SAMPLE_COUNT; s += 1) {
            buffers.sampleYs[s] = sampleStaffSlotY(buffers.sampleXs[s], lineIdx, state, config);
        }
        buffers.linePaths[lineIdx] = buildCatmullRomPath(
            buffers.sampleXs,
            buffers.sampleYs,
            STAFF_SAMPLE_COUNT,
            buffers.pathSegments,
        );
    }

    // Opening clef sits at left measure start cleanly clear of moving notes; trailing echo clef sits in right fade
    const primaryClefX = 104;
    const primaryClefSample = sampleStaffPoint(primaryClefX, 3, state, config);
    buffers.clefFrames[0].x = primaryClefX;
    buffers.clefFrames[0].y = primaryClefSample.y;
    buffers.clefFrames[0].rotationDeg = primaryClefSample.angleDeg * 0.4;
    buffers.clefFrames[0].scale = 1 + state.swellPos * 0.028 * state.playbackMix;
    buffers.clefFrames[0].opacity = 0.94 - state.bufferingMix * 0.2;
    buffers.clefFrames[0].glowOpacity =
        0.2 + (state.playbackMix * 0.08 + state.swellPos * 0.08) * state.playbackMix;

    const secondaryClefX = config.viewBoxWidth * 0.91;
    const secondaryClefSample = sampleStaffPoint(secondaryClefX, 3, state, config);
    buffers.clefFrames[1].x = secondaryClefX;
    buffers.clefFrames[1].y = secondaryClefSample.y;
    buffers.clefFrames[1].rotationDeg = secondaryClefSample.angleDeg * 0.5;
    buffers.clefFrames[1].scale = 0.72 * (1 + state.melodyPos * 0.022 * state.playbackMix);
    buffers.clefFrames[1].opacity = config.showSecondaryClef
        ? 0.36 + state.playbackMix * 0.14 - state.bufferingMix * 0.14
        : 0;
    buffers.clefFrames[1].glowOpacity = 0.14 + state.melodyPos * 0.08 * state.playbackMix;

    // Notes enter cleanly past the opening clef (x=144) and dissolve cleanly into end blur before trailing clef
    const noteStartX = 144;
    const noteSpanX = Math.max(140, config.viewBoxWidth - 260);
    const activeNoteCount = Math.min(state.notes.length, buffers.noteFrames.length);
    const visibility =
        state.noteVisibility * state.trackTransitionMix * (1 - state.bufferingMix * 0.45);

    for (let i = 0; i < activeNoteCount; i += 1) {
        const note = state.notes[i];
        const out = buffers.noteFrames[i];
        const x = noteStartX + note.u * noteSpanX;
        const staffSample = sampleStaffPoint(x, note.baseSlot, state, config);

        const edgeInFade = smoothstep(0.0, 0.12, note.u);
        const edgeOutFade = 1 - smoothstep(0.84, 1.0, note.u);
        const trebleLift = 0.92 + state.trebleGlow * 0.08;
        const opacity = clamp01(visibility * edgeInFade * edgeOutFade * trebleLift);

        const mistEntranceScale = 0.86 + 0.14 * smoothstep(0.0, 0.12, note.u);
        const mistExitScale = 1 - 0.12 * smoothstep(0.8, 1.0, note.u);
        const mildBreath = 1 + state.melodyPos * 0.032 * state.playbackMix;
        const swayDeg = Math.sin(note.phase) * note.swayAmpDeg * state.playbackMix;

        out.colorKey = note.colorKey;
        out.kind = note.kind;
        out.stemDir = note.stemDir;
        out.x = x;
        out.y = clamp(staffSample.y, 20, config.viewBoxHeight - 20);
        out.rotationDeg = clamp(staffSample.angleDeg * 0.55 + swayDeg, -11, 11);
        out.scale = clamp(
            note.baseScale * mistEntranceScale * mistExitScale * mildBreath,
            0.72,
            1.18,
        );
        out.opacity = opacity;
    }

    return buffers;
}

function buildCatmullRomPath(
    xs: Float64Array,
    ys: Float64Array,
    count: number,
    segments: string[],
): string {
    if (count < 2) {
        return '';
    }

    segments[0] = `M ${xs[0].toFixed(2)} ${ys[0].toFixed(2)}`;
    for (let i = 0; i < count - 1; i += 1) {
        const i0 = Math.max(0, i - 1);
        const i1 = i;
        const i2 = i + 1;
        const i3 = Math.min(count - 1, i + 2);

        const cp1x = xs[i1] + (xs[i2] - xs[i0]) / 6;
        const cp1y = ys[i1] + (ys[i2] - ys[i0]) / 6;
        const cp2x = xs[i2] - (xs[i3] - xs[i1]) / 6;
        const cp2y = ys[i2] - (ys[i3] - ys[i1]) / 6;

        segments[i + 1] =
            `C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)} ${cp2x.toFixed(2)} ${cp2y.toFixed(2)} ${xs[i2].toFixed(2)} ${ys[i2].toFixed(2)}`;
    }

    return segments.slice(0, count).join(' ');
}

function hashTrackKey(input: string): number {
    let hash = 2166136261;
    for (let i = 0; i < input.length; i += 1) {
        hash ^= input.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return hash >>> 0;
}

function interpolateLinePhase(slot: number): number {
    const clampedSlot = clamp(slot, 0, LINE_PHASE_OFFSETS.length - 1);
    const lowIndex = Math.floor(clampedSlot);
    const highIndex = Math.min(LINE_PHASE_OFFSETS.length - 1, lowIndex + 1);
    const frac = clampedSlot - lowIndex;
    return (
        LINE_PHASE_OFFSETS[lowIndex] +
        (LINE_PHASE_OFFSETS[highIndex] - LINE_PHASE_OFFSETS[lowIndex]) * frac
    );
}

function nextSeededUnit(seed: number, step: number): number {
    let x = (seed ^ Math.imul(step + 1, 0x9e3779b1)) >>> 0;
    x ^= x >>> 16;
    x = Math.imul(x, 0x85ebca6b) >>> 0;
    x ^= x >>> 13;
    return (x >>> 0) / 4294967295;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
    const t = clamp01((x - edge0) / Math.max(0.0001, edge1 - edge0));
    return t * t * (3 - 2 * t);
}
