import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    clampWindowBoundsToDisplay,
    computeEffectiveZoomFactor,
    DEFAULT_WINDOW_BOUNDS,
    getDisplayScaleBaseline,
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

    it('computes OS-agnostic display scale baseline across common Linux and Windows displays', () => {
        expect(getDisplayScaleBaseline({ height: 728, width: 1024 })).toBe(0.5);
        expect(getDisplayScaleBaseline({ height: 582, width: 1092 })).toBe(0.523);
        expect(getDisplayScaleBaseline({ height: 680, width: 1280 })).toBe(0.612);
        expect(getDisplayScaleBaseline({ height: 728, width: 1366 })).toBe(0.655);
        expect(getDisplayScaleBaseline({ height: 860, width: 1440 })).toBe(0.701);
        expect(getDisplayScaleBaseline({ height: 824, width: 1536 })).toBe(0.741);
        expect(getDisplayScaleBaseline({ height: 1040, width: 1920 })).toBe(0.935);
        expect(getDisplayScaleBaseline({ height: 1160, width: 1920 })).toBe(0.935);
        expect(getDisplayScaleBaseline({ height: 1400, width: 2560 })).toBe(1.246);
        expect(getDisplayScaleBaseline({ height: 1400, width: 3440 })).toBe(1.259);
        expect(getDisplayScaleBaseline({ height: 2120, width: 3840 })).toBe(1.87);
        expect(getDisplayScaleBaseline({ height: 0, width: 0 })).toBe(1);

        // Keeps widescreen effective CSS viewport consistent with the 1920x1040 desktop reference
        for (const workArea of [
            { height: 582, width: 1092 },
            { height: 680, width: 1280 },
            { height: 728, width: 1366 },
            { height: 824, width: 1536 },
            { height: 1040, width: 1920 },
            { height: 1400, width: 2560 },
            { height: 2120, width: 3840 },
        ]) {
            const zoom = computeEffectiveZoomFactor(workArea, 100);
            expect(workArea.width / zoom).toBeGreaterThanOrEqual(2040);
            expect(workArea.width / zoom).toBeLessThanOrEqual(2100);
            expect(workArea.height / zoom).toBeGreaterThanOrEqual(1105);
            expect(workArea.height / zoom).toBeLessThanOrEqual(1140);
        }

        expect(computeEffectiveZoomFactor({ height: 680, width: 1280 }, 100)).toBe(0.612);
        expect(computeEffectiveZoomFactor({ height: 680, width: 1280 }, 110)).toBe(0.673);
        expect(computeEffectiveZoomFactor({ height: 1040, width: 1920 }, 100)).toBe(0.935);
        expect(computeEffectiveZoomFactor({ height: 1040, width: 1920 }, 110)).toBe(1.029);
        expect(computeEffectiveZoomFactor({ height: 1400, width: 2560 }, 100)).toBe(1.246);
        expect(computeEffectiveZoomFactor({ height: 2120, width: 3840 }, 100)).toBe(1.87);
        expect(computeEffectiveZoomFactor({ height: 1040, width: 1920 }, 500)).toBe(2.805);
        expect(computeEffectiveZoomFactor({ height: 1040, width: 1920 }, 10)).toBe(0.5);
        expect(computeEffectiveZoomFactor({ height: 2120, width: 3840 }, 500)).toBe(3);
    });

    it('wires unified display-aware zoom scaling without OS-specific zoom baselines', () => {
        const mainIndex = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8');
        const preloadLocalSettings = readFileSync(
            join(process.cwd(), 'src/preload/local-settings.ts'),
            'utf8',
        );

        expect(preloadLocalSettings).toContain("ipcRenderer.send('window-zoom-set', zoomFactor)");
        expect(preloadLocalSettings).not.toContain('LINUX_ZOOM_BASELINE');
        expect(mainIndex).toContain('computeEffectiveZoomFactor');
        expect(mainIndex).toContain("ipcMain.on('window-zoom-set'");
        expect(mainIndex).toContain("screen.on('display-metrics-changed'");
    });
});
