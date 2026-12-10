import { describe, expect, it } from 'vitest';

import {
    createMusicalStaffState,
    createStaffRenderBuffers,
    DEFAULT_MUSICAL_STAFF_CONFIG,
    MUSICAL_NOTE_PALETTE,
    requestStaffTrackChange,
    resolveMusicalStaffPalette,
    resolveStaffConfig,
    sampleStaffPoint,
    sampleStaffSlotY,
    seedNotesForTrack,
    stepMusicalStaffFrame,
} from '../src/renderer/features/home/components/wavy-musical-staff-math';

describe('Wavy Musical Staff Flow Engine', () => {
    it('renders all 5 continuous curved staff lines smoothly and stays completely static when stopped/paused', () => {
        const state = createMusicalStaffState({ initialPlaying: false, trackKey: 'song-a' });
        const buffers = createStaffRenderBuffers();

        const firstFrame = stepMusicalStaffFrame({
            buffers,
            dtSec: 0.016,
            isPlaying: false,
            state,
        });

        expect(firstFrame.linePaths).toHaveLength(5);
        for (const d of firstFrame.linePaths) {
            expect(d.startsWith('M ')).toBe(true);
            expect(d).toContain(' C ');
        }

        const yCrest = sampleStaffSlotY(230, 2, state);
        const yTrough = sampleStaffSlotY(690, 2, state);
        expect(Math.abs(yCrest - yTrough)).toBeGreaterThan(4.0);

        const initialPaths = [...firstFrame.linePaths];
        for (let f = 0; f < 30; f += 1) {
            stepMusicalStaffFrame({
                buffers,
                dtSec: 0.016,
                isPlaying: false,
                state,
            });
        }

        expect(state.isSettled).toBe(true);
        expect(buffers.linePaths).toEqual(initialPaths);
        for (const note of buffers.noteFrames) {
            expect(note.opacity).toBe(0);
        }
    });

    it('uses song cover palette when provided and warm orange, amber, and coral fallback colors', () => {
        expect(Object.keys(MUSICAL_NOTE_PALETTE).sort()).toEqual(['amber', 'coral', 'orange']);
        const notes = seedNotesForTrack('sunset-groove', 12);
        const colors = new Set(notes.map((note) => note.colorKey));
        const kinds = new Set(notes.map((note) => note.kind));

        expect(colors).toEqual(new Set(['amber', 'coral', 'orange']));
        expect(kinds).toEqual(
            new Set([
                'beamedPair',
                'beamedTrio',
                'dottedBeamedPair',
                'dottedEighth',
                'dottedQuarter',
                'doubleBeam',
                'eighth',
            ]),
        );

        const defaultPalette = resolveMusicalStaffPalette(null);
        expect(defaultPalette.notePairs).toEqual(MUSICAL_NOTE_PALETTE);

        const coverPalette = {
            ring0: ['#42f59b', '#1b9e5a'] as [string, string],
            ring1: ['#d6c854', '#9c8c28'] as [string, string],
            ring2: ['#52d178', '#2a7d45'] as [string, string],
        };
        const resolvedFromCover = resolveMusicalStaffPalette(coverPalette);
        expect(resolvedFromCover.notePairs.orange).toEqual(coverPalette.ring0);
        expect(resolvedFromCover.notePairs.amber).toEqual(coverPalette.ring1);
        expect(resolvedFromCover.notePairs.coral).toEqual(coverPalette.ring2);
        expect(resolvedFromCover.clefStops).toEqual([
            coverPalette.ring1[1],
            coverPalette.ring0[0],
            coverPalette.ring2[0],
        ]);
    });

    it('clefs stay anchored cleanly on line 3 (G4) without overlapping the moving note phrase', () => {
        const state = createMusicalStaffState({ initialPlaying: true, trackKey: 'clef-test' });
        const buffers = createStaffRenderBuffers();

        stepMusicalStaffFrame({
            buffers,
            dtSec: 0.016,
            isPlaying: true,
            state,
        });

        const expectedPrimaryY = sampleStaffPoint(buffers.clefFrames[0].x, 3, state).y;
        const expectedSecondaryY = sampleStaffPoint(buffers.clefFrames[1].x, 3, state).y;

        expect(buffers.clefFrames[0].y).toBeCloseTo(expectedPrimaryY, 4);
        expect(buffers.clefFrames[1].y).toBeCloseTo(expectedSecondaryY, 4);
        expect(buffers.clefFrames[0].scale).toBe(1);
        expect(buffers.clefFrames[1].scale).toBe(0.72);
        expect(buffers.clefFrames[0].opacity).toBeGreaterThan(0.8);
        expect(buffers.clefFrames[1].opacity).toBeGreaterThan(0.25);

        for (const frame of buffers.noteFrames) {
            expect(frame.x).toBeGreaterThan(buffers.clefFrames[0].x + 25);
            expect(frame.x).toBeLessThan(buffers.clefFrames[1].x - 25);
        }

        const singleClefConfig = resolveStaffConfig({ showSecondaryClef: false });
        stepMusicalStaffFrame({
            buffers,
            config: singleClefConfig,
            dtSec: 0.016,
            isPlaying: true,
            state,
        });
        expect(buffers.clefFrames[1].opacity).toBe(0);
    });

    it('flows continuously with distinct per-line phase offsets when playing', () => {
        const state = createMusicalStaffState({ initialPlaying: true, trackKey: 'wave-motion' });
        const buffers = createStaffRenderBuffers();

        const beforePaths = stepMusicalStaffFrame({
            buffers,
            dtSec: 0.016,
            isPlaying: true,
            state,
        }).linePaths.slice();

        for (let i = 0; i < 20; i += 1) {
            stepMusicalStaffFrame({
                buffers,
                dtSec: 0.016,
                isPlaying: true,
                state,
            });
        }

        for (let lineIdx = 0; lineIdx < 5; lineIdx += 1) {
            expect(buffers.linePaths[lineIdx]).not.toBe(beforePaths[lineIdx]);
        }

        const spacingA = sampleStaffSlotY(240, 1, state) - sampleStaffSlotY(240, 0, state);
        const spacingB = sampleStaffSlotY(520, 4, state) - sampleStaffSlotY(520, 3, state);
        expect(Math.abs(spacingA - spacingB)).toBeGreaterThan(0.4);
    });

    it('moves notes steadily along live staff curvature without jumping or excessive rotation', () => {
        const state = createMusicalStaffState({ initialPlaying: true, trackKey: 'melody-track' });
        const buffers = createStaffRenderBuffers();

        for (let i = 0; i < 40; i += 1) {
            stepMusicalStaffFrame({
                buffers,
                dtSec: 0.016,
                isPlaying: true,
                state,
            });
        }

        const startXs = buffers.noteFrames.map((n) => n.x);
        const visibleNotes = buffers.noteFrames.filter((n) => n.opacity > 0.1);
        expect(visibleNotes.length).toBeGreaterThanOrEqual(4);

        for (let idx = 0; idx < buffers.noteFrames.length; idx += 1) {
            const frame = buffers.noteFrames[idx];
            const descriptor = state.notes[idx];
            const expectedStem = descriptor.baseSlot <= 1.75 ? 'down' : 'up';
            expect(frame.stemDir).toBe(expectedStem);

            const onLineY = sampleStaffPoint(frame.x, descriptor.baseSlot, state).y;
            expect(frame.y).toBeCloseTo(onLineY, 3);

            expect(frame.y).toBeGreaterThanOrEqual(20);
            expect(frame.y).toBeLessThanOrEqual(DEFAULT_MUSICAL_STAFF_CONFIG.viewBoxHeight - 20);
            expect(Math.abs(frame.rotationDeg)).toBeLessThanOrEqual(11);
            expect(frame.scale).toBeGreaterThanOrEqual(0.72);
            expect(frame.scale).toBeLessThanOrEqual(1.18);
        }

        for (let i = 0; i < 20; i += 1) {
            stepMusicalStaffFrame({
                buffers,
                dtSec: 0.016,
                isPlaying: true,
                state,
            });
        }

        const movedNotes = buffers.noteFrames.filter((frame, idx) => frame.x !== startXs[idx]);
        expect(movedNotes.length).toBe(buffers.noteFrames.length);

        // Long-run conveyor test across 2500+ frames and track changes guarantees zero overlap
        let minNeighborGap = Number.POSITIVE_INFINITY;
        for (let frameIdx = 0; frameIdx < 2500; frameIdx += 1) {
            if (frameIdx === 800) {
                requestStaffTrackChange(state, 'second-song-overlap-check');
            }
            if (frameIdx === 1600) {
                requestStaffTrackChange(state, 'third-song-overlap-check');
            }

            stepMusicalStaffFrame({
                audio: { bass: 0.72, mid: 0.65, treble: 0.58 },
                buffers,
                dtSec: 0.02,
                isPlaying: true,
                state,
            });

            const sortedXs = buffers.noteFrames.map((n) => n.x).sort((a, b) => a - b);
            for (let k = 1; k < sortedXs.length; k += 1) {
                minNeighborGap = Math.min(minNeighborGap, sortedXs[k] - sortedXs[k - 1]);
            }
        }
        expect(minNeighborGap).toBeGreaterThanOrEqual(80);
    });

    it('applies mild critically damped song physics without beat overshoot or erratic jumps', () => {
        const calmState = createMusicalStaffState({
            initialPlaying: true,
            trackKey: 'mild-physics',
        });
        const warmState = createMusicalStaffState({
            initialPlaying: true,
            trackKey: 'mild-physics',
        });
        const calmBuffers = createStaffRenderBuffers();
        const warmBuffers = createStaffRenderBuffers();

        for (let i = 0; i < 45; i += 1) {
            stepMusicalStaffFrame({
                audio: { bass: 0, mid: 0, treble: 0 },
                buffers: calmBuffers,
                dtSec: 0.016,
                isPlaying: true,
                state: calmState,
            });
            stepMusicalStaffFrame({
                audio: { bass: 0.85, mid: 0.78, treble: 0.72 },
                buffers: warmBuffers,
                dtSec: 0.016,
                isPlaying: true,
                state: warmState,
            });
        }

        // Critically damped springs approach cleanly within [0, 1] without overshoot
        expect(warmState.swellPos).toBeGreaterThan(0.65);
        expect(warmState.swellPos).toBeLessThanOrEqual(1);
        expect(warmState.melodyPos).toBeGreaterThan(0.65);
        expect(warmState.melodyPos).toBeLessThanOrEqual(1);

        // Clef breath stays very subtle (<= 3%) and wave swells only mildly stronger than quiet flow
        expect(warmBuffers.clefFrames[0].scale).toBeGreaterThan(calmBuffers.clefFrames[0].scale);
        expect(warmBuffers.clefFrames[0].scale).toBeLessThanOrEqual(1.03);

        const restState = createMusicalStaffState({
            initialPlaying: false,
            trackKey: 'mild-physics',
        });
        let calmSpan = 0;
        let warmSpan = 0;
        for (let x = 140; x <= 780; x += 64) {
            const restY = sampleStaffSlotY(x, 2, restState);
            calmSpan = Math.max(calmSpan, Math.abs(sampleStaffSlotY(x, 2, calmState) - restY));
            warmSpan = Math.max(warmSpan, Math.abs(sampleStaffSlotY(x, 2, warmState) - restY));
        }
        expect(warmSpan).toBeGreaterThan(calmSpan);
        expect(warmSpan).toBeLessThan(calmSpan * 2.1);
    });

    it('smoothly transitions Playing -> Paused to complete rest and resumes on Paused -> Playing', () => {
        const state = createMusicalStaffState({
            initialPlaying: true,
            trackKey: 'transition-test',
        });
        const buffers = createStaffRenderBuffers();

        for (let i = 0; i < 20; i += 1) {
            stepMusicalStaffFrame({
                buffers,
                dtSec: 0.016,
                isPlaying: true,
                state,
            });
        }
        expect(state.playbackMix).toBeGreaterThan(0.9);
        expect(state.isSettled).toBe(false);

        stepMusicalStaffFrame({
            buffers,
            dtSec: 0.016,
            isPlaying: false,
            state,
        });
        expect(state.playbackMix).toBeGreaterThan(0.5);

        for (let i = 0; i < 160; i += 1) {
            stepMusicalStaffFrame({
                buffers,
                dtSec: 0.016,
                isPlaying: false,
                state,
            });
        }

        expect(state.isSettled).toBe(true);
        expect(state.playbackMix).toBe(0);
        expect(state.noteVisibility).toBe(0);
        for (const frame of buffers.noteFrames) {
            expect(frame.opacity).toBe(0);
        }

        stepMusicalStaffFrame({
            buffers,
            dtSec: 0.016,
            isPlaying: true,
            state,
        });
        expect(state.isSettled).toBe(false);
        expect(state.playbackMix).toBeGreaterThan(0);
        expect(state.playbackMix).toBeLessThan(0.3);
    });

    it('damps motion gracefully during buffering and crossfades cleanly on song switch', () => {
        const state = createMusicalStaffState({ initialPlaying: true, trackKey: 'song-one' });
        const buffers = createStaffRenderBuffers();

        for (let i = 0; i < 20; i += 1) {
            stepMusicalStaffFrame({
                buffers,
                dtSec: 0.016,
                isBuffering: false,
                isPlaying: true,
                state,
            });
        }
        expect(state.bufferingMix).toBe(0);

        for (let i = 0; i < 40; i += 1) {
            stepMusicalStaffFrame({
                buffers,
                dtSec: 0.016,
                isBuffering: true,
                isPlaying: true,
                state,
            });
        }
        expect(state.bufferingMix).toBeGreaterThan(0.85);

        requestStaffTrackChange(state, 'song-two');
        stepMusicalStaffFrame({
            buffers,
            dtSec: 0.03,
            isBuffering: false,
            isPlaying: true,
            state,
        });
        expect(state.trackTransitionMix).toBeLessThan(1);

        for (let i = 0; i < 30; i += 1) {
            stepMusicalStaffFrame({
                buffers,
                dtSec: 0.03,
                isBuffering: false,
                isPlaying: true,
                state,
            });
        }
        expect(state.trackKey).toBe('song-two');
        expect(state.trackTransitionMix).toBe(1);
    });

    it('respects prefers-reduced-motion, bounds large frame spikes, and reuses render buffers', () => {
        const state = createMusicalStaffState({
            initialPlaying: true,
            trackKey: 'reduced-motion',
        });
        const buffers = createStaffRenderBuffers();
        const noteFramesRef = buffers.noteFrames;
        const linePathsRef = buffers.linePaths;
        const sampleXsRef = buffers.sampleXs;
        const sampleYsRef = buffers.sampleYs;

        stepMusicalStaffFrame({
            buffers,
            dtSec: 5.0,
            isPlaying: true,
            reducedMotion: true,
            state,
        });

        expect(state.isSettled).toBe(true);
        expect(state.playbackMix).toBe(0);
        expect(buffers.noteFrames).toBe(noteFramesRef);
        expect(buffers.linePaths).toBe(linePathsRef);
        expect(buffers.sampleXs).toBe(sampleXsRef);
        expect(buffers.sampleYs).toBe(sampleYsRef);

        const liveState = createMusicalStaffState({ initialPlaying: true, trackKey: 'spike-test' });
        stepMusicalStaffFrame({
            buffers,
            dtSec: 12.0,
            isPlaying: true,
            reducedMotion: false,
            state: liveState,
        });
        for (const frame of buffers.noteFrames) {
            expect(Number.isFinite(frame.x)).toBe(true);
            expect(Number.isFinite(frame.y)).toBe(true);
            expect(Number.isFinite(frame.rotationDeg)).toBe(true);
            expect(Number.isFinite(frame.scale)).toBe(true);
        }
    });
});
