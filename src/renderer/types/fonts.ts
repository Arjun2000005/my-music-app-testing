import { z } from 'zod';

export type Font = {
    label: string;
    value: string;
};

export const DEFAULT_FALLBACK_FONTS =
    '"Noto Sans JP", "Noto Sans Hebrew", "Noto Sans Tamil", "Noto Sans Tamil UI", "Noto Serif Tamil", "Lohit Tamil", "Tamil Sangam MN", "Noto Sans Devanagari", "Noto Sans Malayalam", "Noto Sans Telugu", "Noto Sans Kannada", "Noto Sans Bengali", "Noto Sans Gujarati", "Noto Sans Gurmukhi", "Noto Sans Oriya", "Noto Sans Sinhala", "Noto Sans Arabic", "Noto Nastaliq Urdu", "Noto Sans Thai", "Noto Looped Thai", "Noto Sans CJK SC", "Noto Sans CJK TC", "Noto Sans CJK KR", "Noto Sans", "Nirmala UI", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", Symbola';

export const FONT_OPTIONS: Font[] = [
    { label: 'Inter', value: 'Inter' },
    { label: 'Poppins', value: 'Poppins' },
];

export const FontValueSchema = z.enum(
    FONT_OPTIONS.map((option) => option.value) as [string, ...string[]],
);
