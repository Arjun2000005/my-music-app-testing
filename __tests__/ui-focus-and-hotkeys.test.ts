import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LuRepeat, LuRepeat1 } from 'react-icons/lu';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('/@/renderer/hooks/use-hotkeys', () => ({
    useHotkeys: vi.fn(),
}));

vi.mock('/@/renderer/store', () => ({
    useAppStore: vi.fn(),
    useHotkeySettings: vi.fn(),
    usePlayerStore: vi.fn(),
}));

import {
    createSpacePlayPauseHandler,
    isEditableOrMenuTarget,
} from '../src/renderer/features/player/hooks/use-playback-hotkeys';
import { AppIcon, FILLED_GLYPH_ICONS, Icon } from '../src/shared/components/icon/icon';
import styles from '../src/shared/components/icon/icon.module.css';

class MockElement {
    isContentEditable: boolean;
    tagName: string;
    private selectors: Set<string>;

    constructor(tagName: string, options?: { isContentEditable?: boolean; selectors?: string[] }) {
        this.tagName = tagName;
        this.isContentEditable = options?.isContentEditable ?? false;
        this.selectors = new Set(options?.selectors ?? []);
    }

    closest(selector: string) {
        for (const token of selector.split(',').map((part) => part.trim())) {
            if (this.selectors.has(token)) {
                return this;
            }
        }
        return null;
    }
}

describe('Repeat Icon Visibility and Spacebar Play/Pause Guard', () => {
    const originalElement = globalThis.Element;
    const originalReact = (globalThis as { React?: typeof React }).React;

    beforeAll(() => {
        (globalThis as { Element?: typeof Element }).Element =
            MockElement as unknown as typeof Element;
        (globalThis as { React?: typeof React }).React = React;
    });

    afterAll(() => {
        if (originalElement === undefined) {
            delete (globalThis as { Element?: typeof Element }).Element;
        } else {
            globalThis.Element = originalElement;
        }
        if (originalReact === undefined) {
            delete (globalThis as { React?: typeof React }).React;
        } else {
            (globalThis as { React?: typeof React }).React = originalReact;
        }
    });

    it('renders crisp visible stroke SVGs for repeat icons and preserves filled-glyph visibility', () => {
        expect(AppIcon.mediaRepeat).toBe(LuRepeat);
        expect(AppIcon.mediaRepeatOne).toBe(LuRepeat1);

        expect(FILLED_GLYPH_ICONS.has('spinner')).toBe(true);
        expect(FILLED_GLYPH_ICONS.has('mediaRandom')).toBe(true);
        expect(FILLED_GLYPH_ICONS.has('mediaRepeat')).toBe(false);
        expect(FILLED_GLYPH_ICONS.has('favorite')).toBe(false);

        const repeatHtml = renderToStaticMarkup(React.createElement(Icon, { icon: 'mediaRepeat' }));
        const repeatOneHtml = renderToStaticMarkup(
            React.createElement(Icon, { icon: 'mediaRepeatOne' }),
        );
        const spinnerHtml = renderToStaticMarkup(React.createElement(Icon, { icon: 'spinner' }));
        const favoriteHtml = renderToStaticMarkup(React.createElement(Icon, { icon: 'favorite' }));

        expect(repeatHtml).toContain('<svg');
        expect(repeatHtml).toContain('stroke="currentColor"');
        expect(repeatOneHtml).toContain('<svg');
        expect(repeatOneHtml).toContain('stroke="currentColor"');

        expect(spinnerHtml).toContain('<svg');
        expect(spinnerHtml).toContain('fill="currentColor"');
        expect(favoriteHtml).toContain('<svg');

        if (styles.fill) {
            expect(spinnerHtml).not.toContain(styles.fill);
            expect(favoriteHtml).toContain(styles.fill);
        }
    });

    it('identifies editable and popup menu targets accurately', () => {
        expect(isEditableOrMenuTarget(null)).toBe(false);
        expect(isEditableOrMenuTarget(new MockElement('BUTTON'))).toBe(false);
        expect(isEditableOrMenuTarget(new MockElement('DIV'))).toBe(false);

        expect(isEditableOrMenuTarget(new MockElement('INPUT'))).toBe(true);
        expect(isEditableOrMenuTarget(new MockElement('TEXTAREA'))).toBe(true);
        expect(isEditableOrMenuTarget(new MockElement('SELECT'))).toBe(true);
        expect(isEditableOrMenuTarget(new MockElement('DIV', { isContentEditable: true }))).toBe(
            true,
        );
        expect(
            isEditableOrMenuTarget(
                new MockElement('SPAN', { selectors: ['[contenteditable="true"]'] }),
            ),
        ).toBe(true);
        expect(
            isEditableOrMenuTarget(new MockElement('BUTTON', { selectors: ['[role="menu"]'] })),
        ).toBe(true);
        expect(
            isEditableOrMenuTarget(new MockElement('DIV', { selectors: ['[role="listbox"]'] })),
        ).toBe(true);
    });

    it('intercepts plain Space on buttons/tiles to toggle play/pause without keyup activation', () => {
        const toggle = vi.fn();
        const handler = createSpacePlayPauseHandler(toggle);
        const homeTileTarget = new MockElement('DIV');
        const buttonTarget = new MockElement('BUTTON');

        const makeEvent = (
            overrides: Partial<Parameters<typeof handler>[0]> = {},
        ): Parameters<typeof handler>[0] => ({
            altKey: false,
            code: 'Space',
            ctrlKey: false,
            metaKey: false,
            preventDefault: vi.fn(),
            repeat: false,
            shiftKey: false,
            stopPropagation: vi.fn(),
            target: homeTileTarget as unknown as EventTarget,
            type: 'keydown',
            ...overrides,
        });

        // Pressing Space on a focused Home card toggles playback once and blocks card keydown
        const downEvent = makeEvent();
        handler(downEvent);
        expect(downEvent.preventDefault).toHaveBeenCalledOnce();
        expect(downEvent.stopPropagation).toHaveBeenCalledOnce();
        expect(toggle).toHaveBeenCalledOnce();

        // Key repeat keeps suppressing default/propagation without double-toggling
        const repeatEvent = makeEvent({ repeat: true });
        handler(repeatEvent);
        expect(repeatEvent.preventDefault).toHaveBeenCalledOnce();
        expect(repeatEvent.stopPropagation).toHaveBeenCalledOnce();
        expect(toggle).toHaveBeenCalledOnce();

        // Keyup on a focused <button> suppresses native Chromium button click activation
        const upEvent = makeEvent({
            target: buttonTarget as unknown as EventTarget,
            type: 'keyup',
        });
        handler(upEvent);
        expect(upEvent.preventDefault).toHaveBeenCalledOnce();
        expect(upEvent.stopPropagation).toHaveBeenCalledOnce();
        expect(toggle).toHaveBeenCalledOnce();

        // Typing Space in an input or using modifiers never intercepts
        const inputEvent = makeEvent({
            target: new MockElement('INPUT') as unknown as EventTarget,
        });
        handler(inputEvent);
        expect(inputEvent.preventDefault).not.toHaveBeenCalled();

        const modEvent = makeEvent({ ctrlKey: true });
        handler(modEvent);
        expect(modEvent.preventDefault).not.toHaveBeenCalled();
        expect(toggle).toHaveBeenCalledOnce();
    });
});
