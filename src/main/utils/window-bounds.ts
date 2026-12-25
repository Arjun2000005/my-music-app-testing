export type WindowRect = {
    height: number;
    width: number;
    x: number;
    y: number;
};

export const DEFAULT_WINDOW_BOUNDS = { height: 900, width: 1440 };
export const MIN_WINDOW_WIDTH = 900;
export const MIN_WINDOW_HEIGHT = 600;
export const DISPLAY_SCALE_REF_WIDTH = 1520;
export const DISPLAY_SCALE_REF_HEIGHT = 860;
export const DISPLAY_SCALE_MIN = 0.75;
export const DISPLAY_SCALE_MAX = 1.5;
export const DISPLAY_SCALE_UP_FACTOR = 0.5;
// Treat the previous 85% zoom look as the new 100% baseline across Windows and Linux.
export const DEFAULT_UI_SCALE = 0.85;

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
 * Computes a universal, OS-agnostic baseline zoom factor from the active display workArea
 * so default UI proportions stay consistent across small laptops, high-DPI Windows laptops,
 * Linux displays, and large desktop monitors (gently scaling up above 1.0 on larger displays).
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
    const adjusted = raw > 1 ? 1 + (raw - 1) * DISPLAY_SCALE_UP_FACTOR : raw;
    const snapped = Math.round(adjusted * 20) / 20;
    return Math.min(DISPLAY_SCALE_MAX, Math.max(DISPLAY_SCALE_MIN, snapped));
};

export const computeEffectiveZoomFactor = (
    workArea: Pick<WindowRect, 'height' | 'width'>,
    userZoomPercent: number,
): number => {
    const clampedPercent = isFiniteNumber(userZoomPercent)
        ? Math.min(300, Math.max(50, userZoomPercent))
        : 100;
    const baseline = getDisplayScaleBaseline(workArea);
    const effective = baseline * DEFAULT_UI_SCALE * (clampedPercent / 100);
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
