import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    clampWindowBoundsToDisplay,
    DEFAULT_WINDOW_BOUNDS,
    getEffectiveMinWindowSize,
    MIN_WINDOW_HEIGHT,
    MIN_WINDOW_WIDTH,
    resolveWindowBounds,
} from '../src/main/utils/window-bounds';

describe('Desktop minimum window bounds and fullscreen lyrics sync', () => {
    it('enforces desktop minimum window dimensions on standard laptops and desktops', () => {
        expect(MIN_WINDOW_WIDTH).toBe(900);
        expect(MIN_WINDOW_HEIGHT).toBe(600);

        expect(getEffectiveMinWindowSize({ height: 1080, width: 1920 })).toEqual({
            minHeight: 600,
            minWidth: 900,
        });
        expect(getEffectiveMinWindowSize({ height: 720, width: 1280 })).toEqual({
            minHeight: 600,
            minWidth: 900,
        });
        // Scaled 1366x768 at 150% DPI (~910x512 logical px) clamps safely to workArea height
        expect(getEffectiveMinWindowSize({ height: 512, width: 910 })).toEqual({
            minHeight: 512,
            minWidth: 900,
        });
    });

    it('clamps undersized saved or restored bounds up to minimum desktop size within workArea', () => {
        const workArea = { height: 1040, width: 1920, x: 0, y: 0 };

        expect(resolveWindowBounds({ height: 120, width: 480, x: 100, y: 100 }, workArea)).toEqual({
            height: 600,
            width: 900,
            x: 100,
            y: 100,
        });

        expect(
            clampWindowBoundsToDisplay({ height: 300, width: 520, x: 40, y: 40 }, workArea),
        ).toEqual({
            height: 600,
            width: 900,
            x: 40,
            y: 40,
        });

        expect(resolveWindowBounds(undefined, workArea)).toEqual(DEFAULT_WINDOW_BOUNDS);

        // Shifts bottom/right overflow back inside workArea so the OS taskbar never overlaps
        expect(
            clampWindowBoundsToDisplay({ height: 900, width: 1440, x: 600, y: 260 }, workArea),
        ).toEqual({
            height: 900,
            width: 1440,
            x: 480,
            y: 140,
        });
        expect(resolveWindowBounds({ height: 900, width: 1440, x: 600, y: 260 }, workArea)).toEqual(
            {
                height: 900,
                width: 1440,
                x: 480,
                y: 140,
            },
        );
    });

    it('wires fullscreen zoom restoration and external-exit sync for fullscreen lyrics', () => {
        const mainIndex = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8');
        const preloadBrowser = readFileSync(join(process.cwd(), 'src/preload/browser.ts'), 'utf8');
        const responsiveLayout = readFileSync(
            join(process.cwd(), 'src/renderer/layouts/responsive-layout.tsx'),
            'utf8',
        );

        expect(mainIndex).toContain('getEffectiveMinWindowSize(workArea)');
        expect(mainIndex).toContain(
            'mainWindow.setMinimumSize(effectiveMinWidth, effectiveMinHeight)',
        );
        expect(mainIndex).toContain('mainWindow.maximize()');
        expect(mainIndex).toContain('restoreWindowAfterAutoFs()');
        expect(mainIndex).toContain('window-external-exit-fullscreen');

        expect(preloadBrowser).toContain('onExternalExitFullScreen');
        expect(responsiveLayout).toContain('onExternalExitFullScreen');
        expect(responsiveLayout).toContain('if (!isElectron() && isMobile)');
        expect(mainIndex).toContain('mainWindow.setSize(Math.max(width, minWidth)');
    });
});
