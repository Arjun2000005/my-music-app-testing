export type WindowRect = {
    height: number;
    width: number;
    x: number;
    y: number;
};

export const DEFAULT_WINDOW_BOUNDS = { height: 900, width: 1440 };
export const MIN_WINDOW_WIDTH = 900;
export const MIN_WINDOW_HEIGHT = 600;
// Calibrated to the 1920x1080 desktop baseline (workArea ~1920x1040 at ~0.935x zoom -> 2054x1112 CSS px).
// Every display scales linearly in logical workArea coordinates so 100% keeps identical UI proportions
// across small MX Linux laptops, Windows 100%/125%/150% displays, 1080p, 1440p, and 4K monitors.
export const DISPLAY_SCALE_REF_WIDTH = 2054;
export const DISPLAY_SCALE_REF_HEIGHT = 1112;
export const DISPLAY_SCALE_MIN = 0.5;
export const DISPLAY_SCALE_MAX = 2;

export const getEffectiveMinWindowSize = (
    workArea: Pick<WindowRect, 'height' | 'width'>,
): { minHeight: number; minWidth: number } => ({
    minHeight: Math.min(MIN_WINDOW_HEIGHT, Math.max(120, workArea.height)),
    minWidth: Math.min(MIN_WINDOW_WIDTH, Math.max(480, workArea.width)),
});

const isFiniteNumber = (value: unknown): value is number => {
    return typeof value === 'number' && Number.isFinite(value);
};

/**
 * Computes an OS-agnostic baseline zoom factor from the active display logical workArea
 * so every display keeps consistent UI proportions at 100% user zoom.
 */
export const getDisplayScaleBaseline = (workArea: Pick<WindowRect, 'height' | 'width'>): number => {
    if (
        !isFiniteNumber(workArea.width) ||
        !isFiniteNumber(workArea.height) ||
        workArea.width <= 0 ||
        workArea.height <= 0
    ) {
        return 1;
    }

    const raw = Math.min(
        workArea.width / DISPLAY_SCALE_REF_WIDTH,
        workArea.height / DISPLAY_SCALE_REF_HEIGHT,
    );
    const rounded = Math.round(raw * 1000) / 1000;
    return Math.min(DISPLAY_SCALE_MAX, Math.max(DISPLAY_SCALE_MIN, rounded));
};

export const computeEffectiveZoomFactor = (
    workArea: Pick<WindowRect, 'height' | 'width'>,
    userZoomPercent: number,
): number => {
    const clampedPercent = isFiniteNumber(userZoomPercent)
        ? Math.min(300, Math.max(50, userZoomPercent))
        : 100;
    const baseline = getDisplayScaleBaseline(workArea);
    const effective = baseline * (clampedPercent / 100);
    return Math.min(3, Math.max(0.5, Math.round(effective * 1000) / 1000));
};

const isOffScreen = (bounds: Pick<WindowRect, 'x' | 'y'>, workArea: WindowRect): boolean => {
    return (
        bounds.x > workArea.x + workArea.width ||
        bounds.x < workArea.x ||
        bounds.y < workArea.y ||
        bounds.y > workArea.y + workArea.height
    );
};

export const clampWindowBoundsToDisplay = (
    bounds: WindowRect,
    workArea: WindowRect,
): WindowRect => {
    const { minHeight, minWidth } = getEffectiveMinWindowSize(workArea);
    const width = Math.min(Math.max(bounds.width, minWidth), workArea.width);
    const height = Math.min(Math.max(bounds.height, minHeight), workArea.height);
    const maxX = workArea.x + workArea.width - width;
    const maxY = workArea.y + workArea.height - height;
    return {
        height,
        width,
        x: Math.min(Math.max(bounds.x, workArea.x), maxX),
        y: Math.min(Math.max(bounds.y, workArea.y), maxY),
    };
};

const resolveClampedDefaultBounds = (
    workArea: WindowRect,
    minWidth: number,
    minHeight: number,
): Partial<WindowRect> => ({
    height: Math.min(Math.max(DEFAULT_WINDOW_BOUNDS.height, minHeight), workArea.height),
    width: Math.min(Math.max(DEFAULT_WINDOW_BOUNDS.width, minWidth), workArea.width),
});

export const resolveWindowBounds = (
    saved: Partial<WindowRect> | undefined,
    workArea: WindowRect,
): Partial<WindowRect> => {
    const { minHeight, minWidth } = getEffectiveMinWindowSize(workArea);

    if (!saved || !isFiniteNumber(saved.width) || !isFiniteNumber(saved.height)) {
        return resolveClampedDefaultBounds(workArea, minWidth, minHeight);
    }

    if (saved.width < 1 || saved.height < 1) {
        return resolveClampedDefaultBounds(workArea, minWidth, minHeight);
    }

    const width = Math.min(Math.max(saved.width, minWidth), workArea.width);
    const height = Math.min(Math.max(saved.height, minHeight), workArea.height);

    if (
        !isFiniteNumber(saved.x) ||
        !isFiniteNumber(saved.y) ||
        isOffScreen({ x: saved.x, y: saved.y }, workArea)
    ) {
        if (saved.width >= workArea.width || saved.height >= workArea.height) {
            return resolveClampedDefaultBounds(workArea, minWidth, minHeight);
        }

        return { height, width };
    }

    const maxX = workArea.x + workArea.width - width;
    const maxY = workArea.y + workArea.height - height;

    return {
        height,
        width,
        x: Math.min(Math.max(saved.x, workArea.x), maxX),
        y: Math.min(Math.max(saved.y, workArea.y), maxY),
    };
};
