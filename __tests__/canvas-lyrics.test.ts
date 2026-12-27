import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LineLayout, LyricLineModel } from '../src/renderer/features/lyrics/canvas/types';

import {
    hasSingableLyrics,
    synthesizeWordCuesForSyncedLyrics,
} from '../src/renderer/features/lyrics/api/lyrics-utils';
import { buildFeishinLines } from '../src/renderer/features/lyrics/canvas/build-lines';
import { LyricsCanvasRenderer } from '../src/renderer/features/lyrics/canvas/draw-scene';
import {
    createTextMeasure,
    layoutLines,
    type TextMeasure,
} from '../src/renderer/features/lyrics/canvas/layout';
import {
    backgroundFont,
    createLyricsTypography,
    INTER_FONT_FAMILY,
    loadLyricsFonts,
    LYRICS_TYPOGRAPHY,
    mainFont,
    resolveCanvasLyricsFontSize,
    subtitleFont,
} from '../src/renderer/features/lyrics/canvas/math-and-timing';
import {
    ACTIVE_BASE_ALPHA,
    instrumentalState,
    lineFocusStyle,
    tokenHighlight,
} from '../src/renderer/features/lyrics/canvas/math-and-timing';
import {
    maxScrollFor,
    ScrollFollower,
    ScrollMotion,
    scrollTarget,
} from '../src/renderer/features/lyrics/canvas/scroll-motion';

describe('Canvas Lyrics Engine (Liner animation in Inter font)', () => {
    it('configures Inter typography defaults and proportional scaling', () => {
        expect(INTER_FONT_FAMILY).toContain('Inter');
        expect(LYRICS_TYPOGRAPHY.family).toBe(INTER_FONT_FAMILY);
        expect(LYRICS_TYPOGRAPHY.size).toBe(32);
        expect(LYRICS_TYPOGRAPHY.weight).toBe(600);
        expect(mainFont(LYRICS_TYPOGRAPHY)).toBe(`600 32px ${INTER_FONT_FAMILY}`);
        expect(backgroundFont(LYRICS_TYPOGRAPHY)).toBe(`500 24px ${INTER_FONT_FAMILY}`);
        expect(subtitleFont(LYRICS_TYPOGRAPHY)).toBe(`600 25.6px ${INTER_FONT_FAMILY}`);

        const compact = createLyricsTypography(24, 4);
        expect(compact.lineHeight).toBe(33.6);
        expect(compact.paddingY).toBe(15);
        expect(compact.paddingX).toBe(4);
    });

    it('maps true word-synced cues with durations, background vocals, agents, and overlays', () => {
        const model = buildFeishinLines({
            agents: [
                { id: 'v1', role: 'main' },
                { id: 'v2', role: 'duet' },
                { id: 'v_bg', role: 'bg' },
            ],
            alignment: 'left',
            isRealWordSynced: true,
            lyrics: [
                {
                    cueLines: [
                        {
                            agentId: 'v1',
                            endMs: 2000,
                            index: 0,
                            startMs: 1000,
                            value: 'Hello world',
                            words: [
                                { endMs: 1400, startMs: 1000, text: 'Hello ' },
                                { endMs: 2000, startMs: 1400, text: 'world' },
                            ],
                        },
                        {
                            agentId: 'v_bg',
                            endMs: 2400,
                            index: 1,
                            startMs: 1800,
                            value: '(yeah)',
                            words: [{ endMs: 2400, startMs: 1800, text: '(yeah)' }],
                        },
                    ],
                    startMs: 1000,
                    text: 'Hello world',
                },
                {
                    cueLines: [
                        {
                            agentId: 'v2',
                            endMs: 4200,
                            index: 0,
                            startMs: 3000,
                            value: 'Reply line',
                            words: [{ endMs: 4200, startMs: 3000, text: 'Reply line' }],
                        },
                    ],
                    startMs: 3000,
                    text: 'Reply line',
                },
                {
                    cueLines: [
                        {
                            agentId: 'v1000',
                            endMs: 6500,
                            index: 0,
                            startMs: 5000,
                            value: 'Chorus line',
                            words: [{ endMs: 6500, startMs: 5000, text: 'Chorus line' }],
                        },
                    ],
                    startMs: 5000,
                    text: 'Chorus line',
                },
            ],
            romajiLyrics: [
                { startMs: 1000, text: 'Haro warudo' },
                { startMs: 3000, text: 'Reply line' }, // identical -> skipped
                { startMs: 5000, text: '' },
            ],
            translatedLyrics: 'Bonjour le monde\nRéponse\nRefrain',
        });

        expect(model.timed).toBe(true);
        expect(model.shiftMs).toBe(150);
        expect(model.lines).toHaveLength(3);

        const first = model.lines[0];
        expect(first.align).toBe('start');
        expect(first.rtl).toBe(false);
        expect(first.subtitle).toBe('Haro warudo · Bonjour le monde');
        const mainWords = first.tokens.filter((t) => !t.background && !t.space);
        const bgWords = first.tokens.filter((t) => t.background && !t.space);
        expect(mainWords.map((w) => [w.text, w.startMs, w.durationMs])).toEqual([
            ['Hello', 1000, 400],
            ['world', 1400, 600],
        ]);
        expect(bgWords.map((w) => [w.text, w.startMs, w.durationMs])).toEqual([
            ['(yeah)', 1800, 600],
        ]);

        expect(model.lines[1].align).toBe('end');
        expect(model.lines[1].subtitle).toBe('Réponse');
        expect(model.lines[2].align).toBe('center');
    });

    it('uses cascading 50ms line-synced parts for plain LRC even after fallback word synthesis', () => {
        const synthesized = synthesizeWordCuesForSyncedLyrics([
            { startMs: 1000, text: 'One two three' },
            { startMs: 5000, text: 'Next line' },
        ]);

        const model = buildFeishinLines({
            isRealWordSynced: false,
            lyrics: synthesized,
        });

        expect(model.shiftMs).toBe(115);
        const words = model.lines[0].tokens.filter((t) => !t.space);
        expect(words.map((w) => [w.text, w.startMs, w.durationMs])).toEqual([
            ['One', 1000, 0],
            ['two', 1050, 0],
            ['three', 1100, 0],
        ]);
    });

    it('detects RTL scripts, instrumental gaps, strips ruby HTML, and drops trailing EOF blanks', () => {
        const model = buildFeishinLines({
            isRealWordSynced: false,
            lyrics: [
                { startMs: 1000, text: 'مرحبا بكم' },
                { startMs: 3000, text: '' }, // 3s gap -> instrumental
                { startMs: 6000, text: '<ruby>夢<rt>ゆめ</rt></ruby>の中' },
                { startMs: 9000, text: '' }, // trailing EOF blank -> dropped
            ],
        });

        expect(model.lines).toHaveLength(3);
        expect(model.lines[0].rtl).toBe(true);
        expect(model.lines[1].instrumental).toBe(true);
        expect(model.lines[1].durationMs).toBe(3000);
        expect(
            model.lines[2].tokens
                .filter((t) => !t.space)
                .map((t) => t.text)
                .join(''),
        ).toBe('夢の中');
    });

    it('computes sweep progress, sustained-word glow, exit fade, and instrumental state', () => {
        const sustainedToken = {
            background: false,
            durationMs: 2000,
            space: false,
            startMs: 1000,
            text: 'forever',
        };
        const line: LyricLineModel = {
            align: 'start',
            durationMs: 2500,
            endMs: 3500,
            instrumental: false,
            nextStartMs: 4000,
            rtl: false,
            startMs: 1000,
            subtitle: null,
            tokens: [sustainedToken],
        };

        expect(tokenHighlight(sustainedToken, line, 900, 0)).toBeNull();

        const mid = tokenHighlight(sustainedToken, line, 2000, 1000);
        expect(mid).not.toBeNull();
        expect(mid!.opacity).toBe(1);
        expect(mid!.solid).toBeGreaterThan(0);
        expect(mid!.clear).toBeGreaterThan(mid!.solid);
        expect(mid!.glowRem).toBeGreaterThan(0);

        const fading = tokenHighlight(sustainedToken, line, 4100, 4100);
        expect(fading).not.toBeNull();
        expect(fading!.opacity).toBeLessThan(1);
        expect(fading!.opacity).toBeGreaterThan(0);

        const done = tokenHighlight(sustainedToken, line, 4600, 4600);
        expect(done).toBeNull();

        const gapLine: LyricLineModel = {
            align: 'start',
            durationMs: 4000,
            endMs: 5000,
            instrumental: true,
            nextStartMs: 5000,
            rtl: false,
            startMs: 1000,
            subtitle: null,
            tokens: [],
        };
        const inst = instrumentalState(gapLine, 3000, 2000);
        expect(inst).not.toBeNull();
        expect(inst!.opacity).toBe(1);
        expect(inst!.shift).toBeLessThan(0.78);
    });

    it('plans smooth auto-follow targets and clamps scroll bounds', () => {
        const makeLayout = (
            top: number,
            height: number,
            startMs: number,
            endMs: number,
        ): LineLayout => ({
            height,
            line: {
                align: 'start',
                durationMs: endMs - startMs,
                endMs,
                instrumental: false,
                nextStartMs: endMs + 500,
                rtl: false,
                startMs,
                subtitle: null,
                tokens: [],
            },
            subtitle: [],
            tokens: [],
            top,
        });

        const layouts: LineLayout[] = [
            makeLayout(32, 80, 1000, 3000),
            makeLayout(112, 80, 3500, 6000),
            makeLayout(192, 80, 6500, 9000),
            makeLayout(272, 80, 9500, 12000),
            makeLayout(352, 80, 12500, 15000),
        ];
        const viewportHeight = 300;
        const maxScroll = maxScrollFor(layouts, viewportHeight);
        expect(maxScroll).toBeGreaterThan(0);

        const target = scrollTarget(layouts, 9800, viewportHeight);
        expect(target.active).toContain(3);

        const motion = new ScrollMotion();
        motion.setMax(maxScroll);
        const follower = new ScrollFollower();
        follower.apply(motion, layouts, 9600, viewportHeight, false, 1000);
        expect(motion.position).toBeGreaterThan(0);
        expect(motion.position).toBeLessThanOrEqual(maxScroll);
    });

    it('clears blur while browsing and matches active line unlit intensity, restoring blur when following', () => {
        const playingDistant = lineFocusStyle(3, 32);
        expect(playingDistant.blurPx).toBeGreaterThan(0);

        const scrolling = lineFocusStyle(null, 32);
        expect(scrolling.blurPx).toBe(0);
        expect(scrolling.alpha).toBe(ACTIVE_BASE_ALPHA);
        expect(scrolling.alpha).toBeGreaterThan(playingDistant.alpha);
    });

    it('aligns all duet and group agents to start when disableAgentAlignment is enabled', () => {
        const model = buildFeishinLines({
            alignment: 'left',
            disableAgentAlignment: true,
            isRealWordSynced: true,
            lyrics: [
                {
                    cueLines: [
                        {
                            agentId: 'v1',
                            endMs: 2000,
                            index: 0,
                            startMs: 1000,
                            value: 'First',
                            words: [],
                        },
                    ],
                    startMs: 1000,
                    text: 'First',
                },
                {
                    cueLines: [
                        {
                            agentId: 'v2',
                            endMs: 4000,
                            index: 0,
                            startMs: 2500,
                            value: 'Second',
                            words: [],
                        },
                    ],
                    startMs: 2500,
                    text: 'Second',
                },
                {
                    cueLines: [
                        {
                            agentId: 'v3',
                            endMs: 6000,
                            index: 0,
                            startMs: 4500,
                            value: 'Third',
                            words: [],
                        },
                    ],
                    startMs: 4500,
                    text: 'Third',
                },
                {
                    cueLines: [
                        {
                            agentId: 'v1000',
                            endMs: 8000,
                            index: 0,
                            startMs: 6500,
                            value: 'All',
                            words: [],
                        },
                    ],
                    startMs: 6500,
                    text: 'All',
                },
            ],
        });

        expect(model.lines.map((line) => line.align)).toEqual(['start', 'start', 'start', 'start']);
    });

    it('treats gap-only, note-only, and instrumental-marker lines as non-singable lyrics', () => {
        expect(hasSingableLyrics([])).toBe(false);
        expect(hasSingableLyrics([{ isGap: true, startMs: 0, text: '' }])).toBe(false);
        expect(
            hasSingableLyrics([
                { startMs: 0, text: '♪' },
                { startMs: 5000, text: '♫ ♪' },
                { startMs: 10000, text: '[Instrumental]' },
                { startMs: 15000, text: '(Music)' },
                { startMs: 20000, text: '<i>♪</i>' },
            ]),
        ).toBe(false);

        expect(
            hasSingableLyrics([
                { isGap: true, startMs: 0, text: '' },
                { startMs: 5000, text: '♪' },
                { startMs: 12000, text: 'Real vocal line' },
            ]),
        ).toBe(true);
    });

    it('re-applies ctx.font in createTextMeasure even after an external canvas reset', () => {
        const fakeCtx = {
            font: '10px sans-serif',
            measureText: (text: string) => ({
                actualBoundingBoxAscent: 12,
                actualBoundingBoxDescent: 4,
                fontBoundingBoxAscent: 12,
                fontBoundingBoxDescent: 4,
                width: fakeCtx.font.includes('32px') ? text.length * 16 : text.length * 5,
            }),
        } as unknown as CanvasRenderingContext2D;

        const measure = createTextMeasure(fakeCtx);
        const font = '600 32px "Inter", sans-serif';

        expect(measure.width(font, 'Right')).toBe(5 * 16);

        // Simulate HTMLCanvasElement width reassignment wiping ctx.font back to default
        fakeCtx.font = '10px sans-serif';

        expect(measure.width(font, 'before')).toBe(6 * 16);
        expect(fakeCtx.font).toBe(font);
    });

    it('prevents right-edge overflow and wrapped-line space indents for Tamil and long single words', () => {
        // Approximate realistic widths where 'என்னென்னைக்கும்' (15 * 28 = 420px) > frame.width (346px)
        const measure: TextMeasure = {
            ascent: () => 16,
            descent: () => 5,
            inkWidth: (_font, text) => text.length * 28 + (text.endsWith('ம்') ? 4 : 0),
            width: (_font, text) => (text === ' ' ? 6 : text.length * 28),
        };

        const model = buildFeishinLines({
            alignment: 'left',
            disableAgentAlignment: true,
            isRealWordSynced: false,
            lyrics: [
                {
                    startMs: 1000,
                    text: '  இன்னைக்கும் என்னென்னைக்கும் ஒரு தலைவன்தான்',
                },
            ],
        });

        const frame = { left: 18, top: 32, width: 346 };
        const layouts = layoutLines(model.lines, measure, createLyricsTypography(18, 4), frame);
        const tokens = layouts[0].tokens;

        expect(tokens.map((t) => t.token.text)).toEqual([
            'இன்னைக்கும்',
            'என்னென்னைக்கும்',
            'ஒரு',
            'தலைவன்தான்',
        ]);

        // Group placed tokens into rows by baseline
        const rowsByBaseline = new Map<number, typeof tokens>();
        for (const placed of tokens) {
            const group = rowsByBaseline.get(placed.baseline) ?? [];
            group.push(placed);
            rowsByBaseline.set(placed.baseline, group);
        }

        const rows = Array.from(rowsByBaseline.values());
        expect(rows).toHaveLength(4);
        // Every row must start strictly flush at frame.left (no space-indent on 'ஒரு')
        for (const row of rows) {
            expect(row[0].x).toBe(frame.left);
            const rowRight = Math.max(...row.map((t) => t.x + t.width));
            expect(rowRight).toBeLessThanOrEqual(frame.left + frame.width + 0.01);
        }
        // Oversized single word scaled uniformly to fit frame.width
        expect(rows[1][0].scale).toBeLessThan(1);
    });

    it('wraps unspaced Japanese, Chinese, Korean, and Thai lyrics cleanly within frame bounds', () => {
        const measure: TextMeasure = {
            ascent: () => 14,
            descent: () => 4,
            inkWidth: (_font, text) => Array.from(text).length * 20,
            width: (_font, text) => Array.from(text).length * 20,
        };

        const model = buildFeishinLines({
            alignment: 'left',
            isRealWordSynced: false,
            lyrics: [
                { startMs: 1000, text: 'あなたと見た夜空の星が今も光っているよ' },
                { startMs: 5000, text: 'ฉันยังคงรอเธออยู่ที่เดิมเสมอมา' },
            ],
            translatedLyrics: '没有空格的长中文翻译句子也需要自动换行\nSecond',
        });

        const frame = { left: 16, top: 32, width: 200 };
        const layouts = layoutLines(model.lines, measure, createLyricsTypography(18, 4), frame);

        for (const layout of layouts) {
            const uniqueBaselines = new Set(layout.tokens.map((t) => t.baseline));
            expect(uniqueBaselines.size).toBeGreaterThan(1);
            for (const placed of layout.tokens) {
                expect(placed.x).toBeGreaterThanOrEqual(frame.left - 0.01);
                expect(placed.x + placed.width).toBeLessThanOrEqual(
                    frame.left + frame.width + 0.01,
                );
            }
            for (const sub of layout.subtitle) {
                expect(sub.x).toBeGreaterThanOrEqual(frame.left - 0.01);
            }
        }
    });

    it('preserves Indic conjuncts, classifies RTL/LTR scripts, and avoids false mid-word space injection', () => {
        const model = buildFeishinLines({
            isRealWordSynced: true,
            lyrics: [
                {
                    cueLines: [
                        {
                            endMs: 4000,
                            index: 0,
                            startMs: 1000,
                            value: 'இன்னைக்கும் என்னென்னைக்கும் ஒரு',
                            words: [
                                { endMs: 1400, startMs: 1000, text: 'இன்' },
                                { endMs: 1800, startMs: 1400, text: 'னைக்' },
                                { endMs: 2200, startMs: 1800, text: 'கும்' },
                                { endMs: 2600, startMs: 2200, text: 'என்னென்னைக்' },
                                { endMs: 3200, startMs: 2600, text: 'கும்' },
                                { endMs: 4000, startMs: 3200, text: 'ஒரு' },
                            ],
                        },
                    ],
                    startMs: 1000,
                    text: 'இன்னைக்கும் என்னென்னைக்கும் ஒரு',
                },
                { startMs: 5000, text: 'தமிழ் (Live) - مرحبا' },
                { startMs: 8000, text: 'ক্ষত্রियअतिदीर्घशब्दःएकत्रितम्' },
            ],
        });

        // No spurious space inside 'என்னென்னைக்கும்' or 'இன்னைக்கும்'
        const tamilWords = model.lines[0].tokens.filter((t) => !t.space).map((t) => t.text);
        expect(tamilWords).toEqual(['இன்', 'னைக்', 'கும்', 'என்னென்னைக்', 'கும்', 'ஒரு']);
        const spaceCount = model.lines[0].tokens.filter((t) => t.space).length;
        expect(spaceCount).toBe(2);

        // Tamil leading text followed by RTL text still classifies as LTR
        expect(model.lines[1].rtl).toBe(false);

        // Extreme Hindi/Devanagari conjunct-heavy word wraps without splitting conjuncts like 'क्ष' or 'त्र'
        const measure: TextMeasure = {
            ascent: () => 14,
            descent: () => 4,
            width: (_font, text) => text.length * 18,
        };
        const devLayout = layoutLines([model.lines[2]], measure, createLyricsTypography(18, 4), {
            left: 16,
            top: 32,
            width: 160,
        })[0];
        const joined = devLayout.tokens.map((t) => t.token.text).join('');
        expect(joined).toBe('ক্ষত্রियअतिदीर्घशब्दःएकत्रितम्');
        expect(devLayout.tokens.length).toBeGreaterThan(1);
        for (const placed of devLayout.tokens) {
            expect(placed.token.text.startsWith('\u09CD')).toBe(false);
            expect(placed.token.text.startsWith('\u09BC')).toBe(false);
            expect(placed.x + placed.width).toBeLessThanOrEqual(16 + 160 + 0.01);
        }
    });
});

describe('loadLyricsFonts', () => {
    const originalDocument = globalThis.document;

    afterEach(() => {
        if (originalDocument === undefined) {
            // @ts-expect-error test cleanup when document did not exist
            delete globalThis.document;
        } else {
            globalThis.document = originalDocument;
        }
    });

    it('returns false immediately without calling fonts.load when check confirms fonts are ready', async () => {
        const load = vi.fn().mockResolvedValue([{}]);
        const check = vi.fn().mockReturnValue(true);
        // @ts-expect-error minimal document stub
        globalThis.document = { fonts: { check, load } };

        const loaded = await loadLyricsFonts(createLyricsTypography(32, 8), 'Hello world');
        expect(loaded).toBe(false);
        expect(check).toHaveBeenCalledTimes(3);
        expect(load).not.toHaveBeenCalled();
    });

    it('loads fonts and returns true only when font faces are actually loaded', async () => {
        const load = vi.fn().mockResolvedValue([{ family: 'Inter' }]);
        const check = vi.fn().mockReturnValue(false);
        // @ts-expect-error minimal document stub
        globalThis.document = { fonts: { check, load } };

        const loaded = await loadLyricsFonts(createLyricsTypography(32, 8), 'aabb');
        expect(loaded).toBe(true);
        expect(load).toHaveBeenCalledTimes(3);
        expect(load.mock.calls[0][1]).toBe('ab');

        const emptyLoad = vi.fn().mockResolvedValue([]);
        // @ts-expect-error minimal document stub
        globalThis.document = { fonts: { check, load: emptyLoad } };
        expect(await loadLyricsFonts(createLyricsTypography(32, 8))).toBe(false);
    });
});

describe('resolveCanvasLyricsFontSize', () => {
    it('keeps mini-lyrics, right-sidebar full lyrics, and full-screen lyrics unlinked', () => {
        // Unified defaults across all OSes: mini-lyrics = 27 < right sidebar full = 32 < full-screen = 44
        expect(
            resolveCanvasLyricsFontSize({
                compact: true,
                configuredFontSize: 24,
                isWindows: true,
                settingsKey: 'compact',
            }),
        ).toBe(27);
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 24,
                isWindows: true,
                settingsKey: 'sidebar',
            }),
        ).toBe(32);
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 24,
                isWindows: true,
                settingsKey: 'default',
            }),
        ).toBe(44);

        // Linux and non-Windows share the exact same 27 / 32 / 44 defaults
        expect(
            resolveCanvasLyricsFontSize({
                compact: true,
                configuredFontSize: 24,
                isLinux: true,
                settingsKey: 'compact',
            }),
        ).toBe(27);
        expect(
            resolveCanvasLyricsFontSize({
                compact: true,
                configuredFontSize: 24,
                isWindows: false,
                settingsKey: 'compact',
            }),
        ).toBe(27);
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 24,
                isLinux: true,
                settingsKey: 'sidebar',
            }),
        ).toBe(32);
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 24,
                isWindows: false,
                settingsKey: 'sidebar',
            }),
        ).toBe(32);
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 24,
                isLinux: true,
                settingsKey: 'default',
            }),
        ).toBe(44);
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 24,
                isWindows: false,
                settingsKey: 'default',
            }),
        ).toBe(44);

        // Full-page lyrics auto-scale by geometric mean of container width and height
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 24,
                containerHeight: 500,
                containerWidth: 500,
                settingsKey: 'default',
            }),
        ).toBe(28);
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 24,
                containerHeight: 850,
                containerWidth: 861,
                settingsKey: 'default',
            }),
        ).toBe(38);
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 24,
                containerHeight: 1000,
                containerWidth: 995,
                settingsKey: 'default',
            }),
        ).toBe(44);
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 24,
                containerHeight: 1130,
                containerWidth: 994,
                settingsKey: 'default',
            }),
        ).toBe(47);
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 24,
                containerHeight: 1600,
                containerWidth: 2000,
                settingsKey: 'default',
            }),
        ).toBe(60);

        // Customizing one view does not cross-scale or affect another view
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 50,
                containerHeight: 500,
                containerWidth: 500,
                isWindows: true,
                settingsKey: 'sidebar',
            }),
        ).toBe(50);
        expect(
            resolveCanvasLyricsFontSize({
                compact: false,
                configuredFontSize: 40,
                containerHeight: 1400,
                containerWidth: 1800,
                settingsKey: 'default',
            }),
        ).toBe(40);
        expect(
            resolveCanvasLyricsFontSize({
                compact: true,
                configuredFontSize: 22,
                isWindows: true,
                settingsKey: 'compact',
            }),
        ).toBe(22);
    });

    it('renders background vocal lines at main size when disableBackground is enabled', () => {
        const lyrics = [
            {
                cueLines: [
                    {
                        agentId: 'bg',
                        endMs: 2000,
                        isBg: true,
                        startMs: 1000,
                        value: 'Woah- woah- woah',
                        words: [
                            { endMs: 1300, startMs: 1000, text: 'Woah-' },
                            { endMs: 1600, startMs: 1300, text: 'woah-' },
                            { endMs: 2000, startMs: 1600, text: 'woah' },
                        ],
                    },
                ],
                isBackground: true,
                startMs: 1000,
                text: 'Woah- woah- woah',
            },
        ];

        const compactModel = buildFeishinLines({
            disableBackground: true,
            isRealWordSynced: true,
            lyrics,
        });
        expect(compactModel.lines[0].tokens.every((token) => !token.background)).toBe(true);

        const defaultModel = buildFeishinLines({
            isRealWordSynced: true,
            lyrics,
        });
        expect(defaultModel.lines[0].tokens.some((token) => token.background)).toBe(true);
    });
});

function withRendererHarness(
    run: (ctx: {
        baseDrawImages: { dx: number; dy: number }[];
        baseFillTexts: { text: string; y: number }[];
        baseStyle: {
            fontVariantNumeric?: string;
            height: string;
            transform: string;
            visibility: string;
        };
        flushRaf: (now: number) => void;
        hasRaf: () => boolean;
        liveFillTexts: { text: string; y: number }[];
        liveStyle: {
            fontVariantNumeric?: string;
            height: string;
            transform: string;
            visibility: string;
        };
        makeRenderer: (clock: {
            playing: () => boolean;
            timeMs: () => number;
        }) => LyricsCanvasRenderer;
    }) => void,
) {
    const origDocument = globalThis.document;
    const origWindow = globalThis.window;
    const origRaf = globalThis.requestAnimationFrame;
    const origCancelRaf = globalThis.cancelAnimationFrame;

    const baseDrawImages: { dx: number; dy: number }[] = [];
    const baseFillTexts: { text: string; y: number }[] = [];
    const liveFillTexts: { text: string; y: number }[] = [];
    let rafCb: FrameRequestCallback | null = null;

    const makeCtx = (label: string) => {
        const ctx: Record<string, unknown> = {
            clearRect: vi.fn(),
            createLinearGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
            direction: 'ltr',
            drawImage: vi.fn((_img, _sx, _sy, _sw, _sh, dx: number, dy: number) => {
                if (label === 'base') baseDrawImages.push({ dx, dy });
            }),
            fillRect: vi.fn(),
            fillStyle: '#fff',
            fillText: vi.fn((text: string, _x: number, y: number) => {
                if (label === 'base') baseFillTexts.push({ text, y });
                if (label === 'live') liveFillTexts.push({ text, y });
            }),
            font: '600 32px Inter',
            globalAlpha: 1,
            globalCompositeOperation: 'source-over',
            imageSmoothingEnabled: true,
            measureText: vi.fn((text: string) => ({
                actualBoundingBoxAscent: 24,
                actualBoundingBoxDescent: 6,
                actualBoundingBoxLeft: 0,
                actualBoundingBoxRight: text.length * 14,
                fontBoundingBoxAscent: 24,
                fontBoundingBoxDescent: 6,
                width: text.length * 14,
            })),
            restore: vi.fn(),
            save: vi.fn(),
            setTransform: vi.fn(),
            textAlign: 'left',
            textBaseline: 'alphabetic',
        };
        return ctx as unknown as CanvasRenderingContext2D;
    };

    const makeCanvas = (label: string, fontVariantNumeric = '') => {
        const ctx = makeCtx(label);
        return {
            getContext: () => ctx,
            height: 0,
            style: { fontVariantNumeric, height: '', transform: '', visibility: '' },
            width: 0,
        } as unknown as HTMLCanvasElement;
    };

    vi.stubGlobal('document', {
        addEventListener: vi.fn(),
        createElement: () => makeCanvas('offscreen'),
        fonts: {
            addEventListener: vi.fn(),
            check: vi.fn(() => true),
            load: vi.fn().mockResolvedValue([]),
            removeEventListener: vi.fn(),
        },
        removeEventListener: vi.fn(),
        visibilityState: 'visible',
    });
    vi.stubGlobal('window', {
        clearTimeout: vi.fn(),
        setTimeout: vi.fn(() => 1),
    });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
        rafCb = cb;
        return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());

    const baseCanvas = makeCanvas('base', 'tabular-nums');
    const liveCanvas = makeCanvas('live', 'tabular-nums');

    try {
        run({
            baseDrawImages,
            baseFillTexts,
            baseStyle: baseCanvas.style,
            flushRaf: (now: number) => rafCb!(now),
            hasRaf: () => rafCb !== null,
            liveFillTexts,
            liveStyle: liveCanvas.style,
            makeRenderer: (clock) =>
                new LyricsCanvasRenderer(baseCanvas, liveCanvas, clock, () => {}),
        });
    } finally {
        vi.restoreAllMocks();
        vi.stubGlobal('requestAnimationFrame', origRaf);
        vi.stubGlobal('cancelAnimationFrame', origCancelRaf);
        if (origDocument === undefined) {
            // @ts-expect-error restoring undefined global
            delete globalThis.document;
        } else {
            vi.stubGlobal('document', origDocument);
        }
        if (origWindow === undefined) {
            // @ts-expect-error restoring undefined global
            delete globalThis.window;
        } else {
            vi.stubGlobal('window', origWindow);
        }
    }
}

describe('LyricsCanvasRenderer scroll smoothness', () => {
    it('keeps moving live lines on the bitmap drawImage path and snaps boxLeft to device pixels', () => {
        let fakeNow = 1000;
        let currentTimeMs = 1000;
        vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);

        withRendererHarness(
            ({ baseDrawImages, baseFillTexts, flushRaf, hasRaf, liveFillTexts, makeRenderer }) => {
                const renderer = makeRenderer({
                    playing: () => true,
                    timeMs: () => currentTimeMs,
                });
                renderer.resize(500, 600, 1.5, true);
                renderer.setLyrics(
                    {
                        isRealWordSynced: false,
                        lyrics: [
                            { startMs: 1000, text: 'First lyric line' },
                            { startMs: 2500, text: 'Second lyric line' },
                            { startMs: 4000, text: 'Third lyric line' },
                            { startMs: 5500, text: 'Fourth lyric line' },
                            { startMs: 7000, text: 'Fifth lyric line' },
                            { startMs: 8500, text: 'Sixth lyric line' },
                            { startMs: 10000, text: 'Seventh lyric line' },
                        ],
                    },
                    true,
                );

                // Trigger scroll glide onto line 4 (scrollTime = 5900 >= 5500; timeMs = 5515 activates line 4)
                currentTimeMs = 5400;
                fakeNow = 1400;
                renderer.invalidate();
                expect(hasRaf()).toBe(true);
                flushRaf(fakeNow);

                // Advance past the 280ms blur-in tween while the scroll glide (~750ms+) is still moving:
                // line 4 is now live, unblurred, and moving (the exact window where direct fillText jerked).
                currentTimeMs = 5405;
                fakeNow = 1720;
                baseDrawImages.length = 0;
                baseFillTexts.length = 0;
                liveFillTexts.length = 0;
                flushRaf(fakeNow);

                // While scrolling, baseCanvas composites all lines via drawImage (no direct fillText snapping)
                expect(baseFillTexts).toHaveLength(0);
                expect(baseDrawImages.length).toBeGreaterThan(0);
                // Every bitmap boxLeft is aligned to integer device pixels at DPR 1.5
                for (const call of baseDrawImages) {
                    expect(Number.isInteger(call.dx * 1.5)).toBe(true);
                }

                // Once settled after the glide completes, stationary live line uses LiveLayer directly
                currentTimeMs = 5420;
                fakeNow = 4000;
                baseFillTexts.length = 0;
                liveFillTexts.length = 0;
                flushRaf(fakeNow);

                expect(baseFillTexts).toHaveLength(0);
                expect(liveFillTexts.length).toBeGreaterThan(0);

                renderer.dispose();
            },
        );
    });

    it('overrides inherited tabular-nums on DOM canvases so measurement matches offscreen bitmaps', () => {
        withRendererHarness(({ baseStyle, liveStyle, makeRenderer }) => {
            expect(baseStyle.fontVariantNumeric).toBe('tabular-nums');
            expect(liveStyle.fontVariantNumeric).toBe('tabular-nums');

            const renderer = makeRenderer({ playing: () => false, timeMs: () => 0 });
            expect(baseStyle.fontVariantNumeric).toBe('normal');
            expect(liveStyle.fontVariantNumeric).toBe('normal');

            renderer.resize(500, 600, 1, true);
            renderer.setLyrics(
                { isRealWordSynced: false, lyrics: [{ startMs: 1000, text: 'Tell a rap ****' }] },
                true,
            );

            expect(baseStyle.fontVariantNumeric).toBe('normal');
            expect(liveStyle.fontVariantNumeric).toBe('normal');
            renderer.dispose();
        });
    });

    it('snaps back to the currently playing lyric after manual scroll when auto-follow is restored before syncStaticFrame', () => {
        let fakeNow = 1000;
        vi.spyOn(performance, 'now').mockImplementation(() => fakeNow);

        withRendererHarness(({ flushRaf, makeRenderer }) => {
            const renderer = makeRenderer({ playing: () => true, timeMs: () => 8500 });
            renderer.resize(500, 600, 1, true);
            const lyrics = Array.from({ length: 20 }, (_, idx) => ({
                startMs: (idx + 1) * 2000,
                text: `Lyric line number ${idx + 1}`,
            }));
            renderer.setLyrics({ isRealWordSynced: false, lyrics }, true);

            const focusedStartAt = renderer.lineStartAt(220);
            expect(focusedStartAt).toBe(8000);

            renderer.wheel(600);
            for (let i = 1; i <= 10; i += 1) {
                fakeNow = 1000 + i * 50;
                flushRaf(fakeNow);
            }
            const scrolledStartAt = renderer.lineStartAt(220);
            expect(scrolledStartAt).toBeGreaterThan(focusedStartAt!);

            // Without restoring auto-follow, syncStaticFrame leaves the view stuck at the manual offset
            renderer.syncStaticFrame(true);
            expect(renderer.lineStartAt(220)).toBe(scrolledStartAt);

            // Restoring auto-follow on close/reopen refocuses the currently playing lyric
            renderer.setAutoFollow(true);
            renderer.syncStaticFrame(true);
            expect(renderer.lineStartAt(220)).toBe(focusedStartAt);

            renderer.dispose();
        });
    });
});
