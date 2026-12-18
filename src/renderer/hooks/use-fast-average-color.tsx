import { FastAverageColor, FastAverageColorIgnoredColor } from 'fast-average-color';
import { useEffect, useRef, useState } from 'react';

const ignoredColors: FastAverageColorIgnoredColor = [
    [255, 255, 255, 255, 90], // White
    [255, 255, 255, 255, 50], // Light gray
    [255, 255, 255, 255, 30], // Very light gray
    [255, 255, 255, 255, 10], // Very very light gray
    [0, 0, 0, 255, 30], // Black
    [0, 0, 0, 0, 40], // Transparent
];

interface ColorCacheEntry {
    background: string | undefined;
    isDark: boolean;
    isLight: boolean;
}

const MAX_COLOR_CACHE = 64;
const colorCache = new Map<string, ColorCacheEntry>();
const pendingColorRequests = new Map<string, Promise<ColorCacheEntry | null>>();

const buildColorCacheKey = (src: string, algorithm?: 'dominant' | 'simple' | 'sqrt') =>
    `${algorithm || 'dominant'}|${src}`;

const setColorCacheEntry = (key: string, entry: ColorCacheEntry) => {
    if (colorCache.size >= MAX_COLOR_CACHE) {
        const oldestKey = colorCache.keys().next().value;
        if (oldestKey !== undefined) {
            colorCache.delete(oldestKey);
        }
    }
    colorCache.set(key, entry);
};

export const prewarmFastAverageColor = (args: {
    algorithm?: 'dominant' | 'simple' | 'sqrt';
    src?: null | string;
}): Promise<ColorCacheEntry | null> => {
    const { algorithm, src } = args;
    if (!src) return Promise.resolve(null);
    const key = buildColorCacheKey(src, algorithm);
    const cached = colorCache.get(key);
    if (cached) return Promise.resolve(cached);

    const existing = pendingColorRequests.get(key);
    if (existing) return existing;

    const fac = new FastAverageColor();
    const request = fac
        .getColorAsync(src, {
            algorithm: algorithm || 'dominant',
            ignoredColor: ignoredColors,
            mode: 'speed',
        })
        .then((color) => {
            const entry: ColorCacheEntry = {
                background: color.rgb,
                isDark: color.isDark,
                isLight: color.isLight,
            };
            setColorCacheEntry(key, entry);
            return entry;
        })
        .catch(() => null)
        .finally(() => {
            fac.destroy();
            pendingColorRequests.delete(key);
        });

    pendingColorRequests.set(key, request);
    return request;
};

export const getFastAverageColor = async (args: {
    algorithm?: 'dominant' | 'simple' | 'sqrt';
    src: string;
}) => {
    const cached = colorCache.get(buildColorCacheKey(args.src, args.algorithm));
    if (cached?.background) {
        return cached.background;
    }

    return new Promise<string>((resolve, reject) => {
        setTimeout(() => {
            const fac = new FastAverageColor();
            fac.getColorAsync(args.src, {
                algorithm: args.algorithm || 'dominant',
                ignoredColor: ignoredColors,
                mode: 'speed',
            })
                .then((background) => {
                    setColorCacheEntry(buildColorCacheKey(args.src, args.algorithm), {
                        background: background.rgb,
                        isDark: background.isDark,
                        isLight: background.isLight,
                    });
                    resolve(background.rgb);
                    fac.destroy();
                })
                .catch((error) => {
                    fac.destroy();
                    reject(error);
                });
        });
    });
};

export const useFastAverageColor = (args: {
    algorithm?: 'dominant' | 'simple' | 'sqrt';
    default?: string;
    id?: string;
    src?: null | string;
    srcLoaded?: boolean;
}) => {
    const { algorithm, default: defaultColor, id, src, srcLoaded } = args;
    const idRef = useRef<string | undefined>(id);
    const processingSrcRef = useRef<null | string | undefined>(null);

    const [isLoading, setIsLoading] = useState(false);

    const [background, setBackground] = useState<ColorCacheEntry>(() => {
        if (src && srcLoaded) {
            const cached = colorCache.get(buildColorCacheKey(src, algorithm));
            if (cached) {
                return cached;
            }
        }
        return {
            background: defaultColor,
            isDark: true,
            isLight: false,
        };
    });

    useEffect(() => {
        let isMounted = true;
        let fac: FastAverageColor | null = null;
        let timeoutId: NodeJS.Timeout | null = null;

        // Reset loading state when src changes or srcLoaded becomes false
        if (!src || !srcLoaded) {
            setIsLoading(false);
            processingSrcRef.current = null;
        }

        if (src && srcLoaded) {
            const cacheKey = buildColorCacheKey(src, algorithm);
            const cached = colorCache.get(cacheKey);
            if (cached) {
                idRef.current = id;
                processingSrcRef.current = null;
                setBackground(cached);
                setIsLoading(false);
                return undefined;
            }

            processingSrcRef.current = src;
            setIsLoading(true);

            timeoutId = setTimeout(() => {
                // Check if src has changed since we started processing
                if (!isMounted || processingSrcRef.current !== src) {
                    return;
                }

                fac = new FastAverageColor();
                fac.getColorAsync(src, {
                    algorithm: algorithm || 'dominant',
                    ignoredColor: ignoredColors,
                    mode: 'speed',
                })
                    .then((color) => {
                        const entry: ColorCacheEntry = {
                            background: color.rgb,
                            isDark: color.isDark,
                            isLight: color.isLight,
                        };
                        setColorCacheEntry(cacheKey, entry);
                        // Only update if this is still the current src being processed
                        if (isMounted && processingSrcRef.current === src) {
                            idRef.current = id;
                            setBackground(entry);
                            setIsLoading(false);
                            processingSrcRef.current = null;
                        }
                        if (fac) {
                            fac.destroy();
                            fac = null;
                        }
                    })
                    .catch((e) => {
                        // Only update if this is still the current src being processed
                        if (isMounted && processingSrcRef.current === src) {
                            console.error('Error fetching average color', e);
                            idRef.current = id;
                            setBackground({
                                background: 'rgba(0, 0, 0, 0)',
                                isDark: true,
                                isLight: false,
                            });
                            setIsLoading(false);
                            processingSrcRef.current = null;
                        }
                        if (fac) {
                            fac.destroy();
                            fac = null;
                        }
                    });
            });
        } else if (srcLoaded) {
            if (isMounted) {
                idRef.current = id;
                setBackground({
                    background: 'var(--theme-colors-foreground-muted)',
                    isDark: true,
                    isLight: false,
                });
                setIsLoading(false);
                processingSrcRef.current = null;
            }
        }

        return () => {
            isMounted = false;
            processingSrcRef.current = null;
            if (timeoutId) {
                clearTimeout(timeoutId);
                timeoutId = null;
            }
            if (fac) {
                fac.destroy();
                fac = null;
            }
        };
    }, [algorithm, srcLoaded, src, id]);

    return {
        background: background.background,
        colorId: idRef.current,
        isDark: background.isDark,
        isLight: background.isLight,
        isLoading,
    };
};

export const useWaitForColorCalculation = (args: {
    hasImage: boolean;
    isLoading: boolean;
    routeId: string;
    showBlurredImage: boolean;
    timeoutMs?: number;
}) => {
    const { hasImage, isLoading, routeId, showBlurredImage, timeoutMs = 1000 } = args;
    const [timeoutReached, setTimeoutReached] = useState(false);

    const shouldWaitForColor = hasImage && !showBlurredImage;

    useEffect(() => {
        setTimeoutReached(false);

        if (!shouldWaitForColor) {
            return;
        }

        const timeoutId = setTimeout(() => {
            setTimeoutReached(true);
        }, timeoutMs);

        return () => {
            clearTimeout(timeoutId);
        };
    }, [shouldWaitForColor, routeId, timeoutMs]);

    const isReady = !shouldWaitForColor || !isLoading || timeoutReached;

    return { isReady };
};
