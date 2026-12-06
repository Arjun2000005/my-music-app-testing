import { describe, expect, it } from 'vitest';

import type { LineLayout, LyricLineModel } from '../src/renderer/features/lyrics/canvas/types';

import {
    hasSingableLyrics,
    synthesizeWordCuesForSyncedLyrics,
} from '../src/renderer/features/lyrics/api/lyrics-utils';
import { buildFeishinLines } from '../src/renderer/features/lyrics/canvas/build-lines';
import {
    backgroundFont,
    createLyricsTypography,
    INTER_FONT_FAMILY,
    LYRICS_TYPOGRAPHY,
    mainFont,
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
});
