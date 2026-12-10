export type LineAlign = 'center' | 'end' | 'start';

export interface LineLayout {
    height: number;
    line: LyricLineModel;
    subtitle: PlacedText[];
    tokens: PlacedToken[];
    top: number;
}

export interface LyricLineModel {
    align: LineAlign;
    durationMs: number;
    endMs: number;
    instrumental: boolean;
    nextStartMs: number;
    rtl: boolean;
    startMs: number;
    subtitle: null | string;
    tokens: LyricToken[];
}

export interface LyricPart {
    durationMs: number;
    isBackground?: boolean;
    startTimeMs: number;
    words: string;
}

export interface LyricsClock {
    playing: () => boolean;
    timeMs: () => number;
}

export interface LyricsModel {
    lines: LyricLineModel[];
    shiftMs: number;
    timed: boolean;
}

export interface LyricsTypography {
    family: string;
    lineHeight: number;
    paddingX: number;
    paddingY: number;
    size: number;
    weight: number;
}

export interface LyricToken {
    background: boolean;
    durationMs: number;
    space: boolean;
    startMs: number;
    text: string;
}

export interface PlacedText {
    baseline: number;
    scale?: number;
    text: string;
    x: number;
}

export interface PlacedToken {
    baseline: number;
    scale?: number;
    token: LyricToken;
    width: number;
    x: number;
}
