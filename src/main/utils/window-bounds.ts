export type WindowRect = {
    height: number;
    width: number;
    x: number;
    y: number;
};

export const DEFAULT_WINDOW_BOUNDS = { height: 900, width: 1440 };
export const MIN_WINDOW_WIDTH = 900;
export const MIN_WINDOW_HEIGHT = 600;

export const getEffectiveMinWindowSize = (
    workArea: Pick<WindowRect, 'height' | 'width'>,
): { minHeight: number; minWidth: number } => ({
    minHeight: Math.min(MIN_WINDOW_HEIGHT, Math.max(120, workArea.height)),
    minWidth: Math.min(MIN_WINDOW_WIDTH, Math.max(480, workArea.width)),
});

const isFiniteNumber = (value: unknown): value is number => {
    return typeof value === 'number' && Number.isFinite(value);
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
