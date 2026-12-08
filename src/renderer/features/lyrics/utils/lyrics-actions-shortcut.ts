export interface LyricsChordEventLike {
    altKey: boolean;
    code?: string;
    ctrlKey: boolean;
    key?: string;
    metaKey?: boolean;
    repeat?: boolean;
    shiftKey?: boolean;
}

export interface LyricsChordTrackerState {
    heldB: boolean;
    heldM: boolean;
    lastBMs: number;
    lastMMs: number;
    latched: boolean;
}

const RAPID_CHORD_WINDOW_MS = 600;

export function createLyricsChordTrackerState(): LyricsChordTrackerState {
    return {
        heldB: false,
        heldM: false,
        lastBMs: 0,
        lastMMs: 0,
        latched: false,
    };
}

export function resetLyricsChordTrackerState(state: LyricsChordTrackerState): void {
    state.heldB = false;
    state.heldM = false;
    state.lastBMs = 0;
    state.lastMMs = 0;
    state.latched = false;
}

/**
 * Tracks a 4-key Ctrl+Alt+B+M chord across simultaneous holds and rapid sequential B/M strokes.
 * Returns true once per chord engagement when both Ctrl and Alt are active with B and M.
 */
export function stepLyricsChordKeyDown(
    state: LyricsChordTrackerState,
    event: LyricsChordEventLike,
    nowMs: number,
): boolean {
    if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey) {
        resetLyricsChordTrackerState(state);
        return false;
    }

    if (event.repeat) {
        return false;
    }

    const hitB = isKeyB(event);
    const hitM = isKeyM(event);
    if (!hitB && !hitM) {
        return false;
    }

    if (hitB) {
        state.heldB = true;
        state.lastBMs = nowMs;
    }
    if (hitM) {
        state.heldM = true;
        state.lastMMs = nowMs;
    }

    const bothHeld = state.heldB && state.heldM;
    const rapidPair =
        (hitB && state.lastMMs > 0 && nowMs - state.lastMMs <= RAPID_CHORD_WINDOW_MS) ||
        (hitM && state.lastBMs > 0 && nowMs - state.lastBMs <= RAPID_CHORD_WINDOW_MS);

    if ((bothHeld || rapidPair) && !state.latched) {
        state.latched = true;
        state.lastBMs = 0;
        state.lastMMs = 0;
        return true;
    }

    return false;
}

export function stepLyricsChordKeyUp(
    state: LyricsChordTrackerState,
    event: LyricsChordEventLike,
): void {
    const releasedModifier =
        !event.ctrlKey ||
        !event.altKey ||
        event.key === 'Control' ||
        event.key === 'Alt' ||
        event.code === 'ControlLeft' ||
        event.code === 'ControlRight' ||
        event.code === 'AltLeft' ||
        event.code === 'AltRight';

    if (releasedModifier) {
        resetLyricsChordTrackerState(state);
        return;
    }

    if (isKeyB(event)) {
        state.heldB = false;
        state.latched = false;
    }
    if (isKeyM(event)) {
        state.heldM = false;
        state.latched = false;
    }
}

function isKeyB(event: LyricsChordEventLike): boolean {
    return event.code === 'KeyB' || event.key?.toLowerCase() === 'b';
}

function isKeyM(event: LyricsChordEventLike): boolean {
    return event.code === 'KeyM' || event.key?.toLowerCase() === 'm';
}
