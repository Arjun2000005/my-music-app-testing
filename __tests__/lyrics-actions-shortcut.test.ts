import { describe, expect, it } from 'vitest';

import {
    createLyricsChordTrackerState,
    resetLyricsChordTrackerState,
    stepLyricsChordKeyDown,
    stepLyricsChordKeyUp,
} from '../src/renderer/features/lyrics/utils/lyrics-actions-shortcut';

describe('Full Lyrics Actions Ctrl+Alt+B+M Chord', () => {
    it('triggers once when Ctrl+Alt+B+M are pressed in either order without repeat glitches', () => {
        const state = createLyricsChordTrackerState();

        expect(
            stepLyricsChordKeyDown(state, { altKey: true, code: 'KeyB', ctrlKey: true }, 100),
        ).toBe(false);
        expect(
            stepLyricsChordKeyDown(state, { altKey: true, code: 'KeyM', ctrlKey: true }, 140),
        ).toBe(true);

        // Held key auto-repeat must not double-toggle
        expect(
            stepLyricsChordKeyDown(
                state,
                { altKey: true, code: 'KeyM', ctrlKey: true, repeat: true },
                180,
            ),
        ).toBe(false);

        // Release both keys cleanly and trigger in reverse M -> B order
        stepLyricsChordKeyUp(state, { altKey: true, code: 'KeyM', ctrlKey: true });
        stepLyricsChordKeyUp(state, { altKey: true, code: 'KeyB', ctrlKey: true });

        expect(
            stepLyricsChordKeyDown(state, { altKey: true, code: 'KeyM', ctrlKey: true }, 400),
        ).toBe(false);
        expect(
            stepLyricsChordKeyDown(state, { altKey: true, code: 'KeyB', ctrlKey: true }, 450),
        ).toBe(true);
    });

    it('supports rapid sequential Ctrl+Alt B->M taps within 600ms and rejects expired/incomplete chords', () => {
        const state = createLyricsChordTrackerState();

        // Tap B and release while keeping Ctrl+Alt held, then tap M within 300ms
        expect(
            stepLyricsChordKeyDown(state, { altKey: true, code: 'KeyB', ctrlKey: true }, 1000),
        ).toBe(false);
        stepLyricsChordKeyUp(state, { altKey: true, code: 'KeyB', ctrlKey: true });
        expect(
            stepLyricsChordKeyDown(state, { altKey: true, code: 'KeyM', ctrlKey: true }, 1300),
        ).toBe(true);

        // Reset via modifier release
        stepLyricsChordKeyUp(state, { altKey: false, code: 'AltLeft', ctrlKey: true });

        // Slow gap > 600ms does not trigger
        expect(
            stepLyricsChordKeyDown(state, { altKey: true, code: 'KeyB', ctrlKey: true }, 2000),
        ).toBe(false);
        stepLyricsChordKeyUp(state, { altKey: true, code: 'KeyB', ctrlKey: true });
        expect(
            stepLyricsChordKeyDown(state, { altKey: true, code: 'KeyM', ctrlKey: true }, 2750),
        ).toBe(false);

        // Missing modifier or extra Shift/Meta resets without triggering
        resetLyricsChordTrackerState(state);
        expect(
            stepLyricsChordKeyDown(
                state,
                { altKey: true, code: 'KeyB', ctrlKey: false, shiftKey: false },
                3000,
            ),
        ).toBe(false);
        expect(
            stepLyricsChordKeyDown(
                state,
                { altKey: true, code: 'KeyM', ctrlKey: true, shiftKey: true },
                3020,
            ),
        ).toBe(false);
    });
});
