import clsx from 'clsx';
import {
    ForwardedRef,
    forwardRef,
    HTMLAttributes,
    type ImgHTMLAttributes,
    memo,
    ReactNode,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';

import styles from './image.module.css';
import { useNativeImage } from './use-native-image';

import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { useDebouncedValue } from '/@/shared/hooks/use-debounced-value';
import { useInViewport } from '/@/shared/hooks/use-in-viewport';
import { ImageRequest } from '/@/shared/types/domain-types';

const loadedImageCacheKeys = new Set<string>();

export interface ImageProps extends Omit<ImgHTMLAttributes<HTMLImageElement>, 'src'> {
    containerClassName?: string;
    enableAnimation?: boolean;
    enableDebounce?: boolean;
    enableViewport?: boolean;
    fetchPriority?: 'auto' | 'high' | 'low';
    hashUrl?: null | string;
    imageContainerProps?: Omit<ImageContainerProps, 'children'>;
    imageRequest?: ImageRequest;
    includeLoader?: boolean;
    includeUnloader?: boolean;
    isExplicit?: boolean;
    src: string | undefined;
    unloaderIcon?: keyof typeof AppIcon;
}

interface ImageContainerProps extends HTMLAttributes<HTMLDivElement> {
    children: ReactNode;
    hashUrl?: null | string;
    isExplicit?: boolean;
}

interface ImageLoaderProps {
    className?: string;
}

interface ImageUnloaderProps {
    className?: string;
    icon?: keyof typeof AppIcon;
}

export const FALLBACK_SVG =
    'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIzMDAiIGhlaWdodD0iMzAwIj48ZmlsdGVyIGlkPSJhIiB4PSIwIiB5PSIwIj48ZmVUdXJidWxlbmNlIHR5cGU9ImZyYWN0YWxOb2lzZSIgYmFzZUZyZXF1ZW5jeT0iLjc1IiBzdGl0Y2hUaWxlcz0ic3RpdGNoIi8+PGZlQ29sb3JNYXRyaXggdHlwZT0ic2F0dXJhdGUiIHZhbHVlcz0iMCIvPjwvZmlsdGVyPjxwYXRoIGZpbHRlcj0idXJsKCNhKSIgb3BhY2l0eT0iLjA1IiBkPSJNMCAwaDMwMHYzMDBIMHoiLz48L3N2Zz4=';

const getNextFallbackCandidate = (
    currentUrl: string,
    originalSrc: string | undefined,
    triedUrls: Set<string>,
): string | null => {
    if (!currentUrl) return null;

    const tryCandidate = (cand: string | null | undefined): string | null => {
        if (!cand) return null;
        const trimmed = cand.trim();
        if (!trimmed || triedUrls.has(trimmed)) return null;
        return trimmed;
    };

    // 1. YouTube Video Thumbnails (ytimg.com)
    if (currentUrl.includes('ytimg.com')) {
        if (
            currentUrl.includes('maxresdefault') ||
            currentUrl.includes('sddefault') ||
            currentUrl.includes('mqdefault') ||
            currentUrl.includes('default.jpg') ||
            currentUrl.includes('.webp')
        ) {
            const hqCandidate = currentUrl.replace(
                /\/(default|mqdefault|sddefault|maxresdefault|hqdefault)\.(jpg|webp)/i,
                '/hqdefault.jpg',
            );
            const res = tryCandidate(hqCandidate);
            if (res) return res;
        }

        const videoIdMatch = currentUrl.match(/\/vi(?:_webp)?\/([a-zA-Z0-9_-]{11})\//);
        if (videoIdMatch?.[1]) {
            const idCandidate = `https://i.ytimg.com/vi/${videoIdMatch[1]}/hqdefault.jpg`;
            const res = tryCandidate(idCandidate);
            if (res) return res;
        }
    }

    // 2. Google User Content CDN
    if (currentUrl.includes('googleusercontent.com')) {
        const queryIndex = currentUrl.indexOf('?');
        const queryParams = queryIndex !== -1 ? currentUrl.slice(queryIndex) : '';
        const pathWithoutQuery = queryIndex !== -1 ? currentUrl.slice(0, queryIndex) : currentUrl;
        const baseUrl = pathWithoutQuery.split('=')[0];

        let candidate = tryCandidate(`${baseUrl}=w544-h544-l90-rj${queryParams}`);
        if (candidate) return candidate;

        candidate = tryCandidate(`${baseUrl}=s800${queryParams}`);
        if (candidate) return candidate;

        candidate = tryCandidate(`${baseUrl}=s576-c-k-no${queryParams}`);
        if (candidate) return candidate;

        candidate = tryCandidate(`${baseUrl}${queryParams}`);
        if (candidate) return candidate;

        // If signed query params (sqp/rs) failed, try clean baseUrl without signature parameters
        if (queryParams) {
            candidate = tryCandidate(`${baseUrl}=w544-h544-l90-rj`);
            if (candidate) return candidate;

            candidate = tryCandidate(`${baseUrl}=s800`);
            if (candidate) return candidate;

            candidate = tryCandidate(baseUrl);
            if (candidate) return candidate;
        }
    }

    // 3. GGPHT CDN
    if (currentUrl.includes('ggpht.com')) {
        const queryIndex = currentUrl.indexOf('?');
        const queryParams = queryIndex !== -1 ? currentUrl.slice(queryIndex) : '';
        const pathWithoutQuery = queryIndex !== -1 ? currentUrl.slice(0, queryIndex) : currentUrl;
        const baseUrl = pathWithoutQuery.split('=')[0];

        let candidate = tryCandidate(`${baseUrl}=s800${queryParams}`);
        if (candidate) return candidate;

        candidate = tryCandidate(`${baseUrl}=s576-c-k-no${queryParams}`);
        if (candidate) return candidate;

        candidate = tryCandidate(`${baseUrl}${queryParams}`);
        if (candidate) return candidate;
    }

    // 4. Original untransformed source if different and not yet tried
    if (originalSrc && originalSrc !== currentUrl) {
        const candidate = tryCandidate(originalSrc);
        if (candidate) return candidate;
    }

    return null;
};

export function BaseImage({
    className,
    containerClassName,
    enableAnimation = false,
    enableDebounce = false,
    enableViewport = true,
    fetchPriority = 'low',
    hashUrl,
    imageContainerProps,
    imageRequest,
    includeLoader = true,
    includeUnloader = true,
    isExplicit = false,
    onError,
    onLoad,
    src,
    unloaderIcon = 'emptyImage',
    ...props
}: ImageProps) {
    const viewport = useInViewport();
    const { inViewport, ref } = enableViewport ? viewport : { inViewport: true, ref: undefined };
    const { className: containerPropsClassName, ...restContainerProps } = imageContainerProps || {};

    const rawImageRequest = useMemo(
        () => imageRequest ?? (src ? { cacheKey: src, url: src } : undefined),
        [imageRequest, src],
    );
    const isInSessionCache = Boolean(
        rawImageRequest?.cacheKey && loadedImageCacheKeys.has(rawImageRequest.cacheKey),
    );
    const [debouncedImageRequest] = useDebouncedValue(rawImageRequest, 100, {
        waitForInitial: true,
    });
    const effectiveImageRequest =
        isInSessionCache || !enableDebounce ? rawImageRequest : debouncedImageRequest;

    const [hasLoadedInInstance, setHasLoadedInInstance] = useState(false);
    const [hasFailed, setHasFailed] = useState(false);
    const [fallbackSrc, setFallbackSrc] = useState<string | null>(null);

    const failedUrlsRef = useRef<Set<string>>(new Set());

    // Reset state only when cacheKey or src actually changes
    useEffect(() => {
        failedUrlsRef.current.clear();
        setHasLoadedInInstance(false);
        setHasFailed(false);
        setFallbackSrc(null);
    }, [effectiveImageRequest?.cacheKey, src]);

    const shouldLoadImage = Boolean(
        effectiveImageRequest &&
        (!enableViewport || isInSessionCache || inViewport || hasLoadedInInstance),
    );

    const nativeImage = useNativeImage({
        enabled: shouldLoadImage,
        fetchPriority,
        onFetchError: src
            ? () => {
                  (onError as ((event: undefined) => void) | undefined)?.(undefined);
              }
            : undefined,
        request: effectiveImageRequest,
    });

    useEffect(() => {
        if (!nativeImage.isLoaded || !effectiveImageRequest?.cacheKey) {
            return;
        }

        loadedImageCacheKeys.add(effectiveImageRequest.cacheKey);
        setHasLoadedInInstance(true);
    }, [effectiveImageRequest?.cacheKey, nativeImage.isLoaded]);

    const activeDisplaySrc = !hasFailed
        ? fallbackSrc || nativeImage.displaySrc || src || undefined
        : undefined;

    const handleImgError = useCallback((e: React.SyntheticEvent<HTMLImageElement, Event>) => {
        const currentSrc = (e.target as HTMLImageElement)?.src || activeDisplaySrc || '';
        if (currentSrc) {
            failedUrlsRef.current.add(currentSrc);
        }

        const nextFallback = getNextFallbackCandidate(currentSrc, src, failedUrlsRef.current);

        if (nextFallback && !failedUrlsRef.current.has(nextFallback)) {
            setFallbackSrc(nextFallback);
        } else {
            setFallbackSrc(null);
            setHasFailed(true);
            onError?.(e);
        }
    }, [activeDisplaySrc, onError, src]);

    const handleImgLoad = useCallback((e: React.SyntheticEvent<HTMLImageElement, Event>) => {
        setHasLoadedInInstance(true);
        if (effectiveImageRequest?.cacheKey) {
            loadedImageCacheKeys.add(effectiveImageRequest.cacheKey);
        }
        if (src) {
            loadedImageCacheKeys.add(src);
        }
        if (activeDisplaySrc) {
            loadedImageCacheKeys.add(activeDisplaySrc);
        }
        onLoad?.(e);
    }, [activeDisplaySrc, effectiveImageRequest?.cacheKey, onLoad, src]);

    return (
        <ImageContainer
            className={clsx(containerClassName, containerPropsClassName)}
            {...restContainerProps}
            hashUrl={hashUrl}
            isExplicit={isExplicit}
            ref={ref}
        >
            {activeDisplaySrc ? (
                <img
                    className={clsx(styles.image, className, {
                        [styles.animated]: enableAnimation || Boolean(hashUrl),
                    })}
                    decoding="async"
                    fetchPriority={fetchPriority}
                    onError={handleImgError}
                    onLoad={handleImgLoad}
                    referrerPolicy="no-referrer"
                    src={activeDisplaySrc}
                    {...props}
                />
            ) : hasFailed || (!src && !activeDisplaySrc) ? (
                includeUnloader ? <ImageUnloader className={className} icon={unloaderIcon} /> : null
            ) : hashUrl ? null : includeLoader ? (
                <ImageLoader className={className} />
            ) : includeUnloader ? (
                <ImageUnloader className={className} icon={unloaderIcon} />
            ) : null}
        </ImageContainer>
    );
}

export const Image = memo(BaseImage);

const ImageContainer = forwardRef(
    (
        { children, className, hashUrl, isExplicit, ...props }: ImageContainerProps,
        ref: ForwardedRef<HTMLDivElement>,
    ) => {
        return (
            <div
                className={clsx(styles.imageContainer, className, {
                    [styles.censored]: isExplicit,
                })}
                ref={ref}
                {...props}
            >
                {hashUrl && (
                    <div
                        aria-hidden
                        className={styles.hash}
                        style={{ backgroundImage: `url(${hashUrl})` }}
                    />
                )}
                {children}
            </div>
        );
    },
);

export function ImageLoader({ className }: ImageLoaderProps) {
    return (
        <Skeleton
            className={clsx(styles.skeleton, styles.loader, className)}
            containerClassName={styles.skeletonContainer}
        />
    );
}

export function ImageUnloader({ className, icon = 'emptyImage' }: ImageUnloaderProps) {
    return (
        <div className={clsx(styles.unloader, className)}>
            <Icon color="default" icon={icon} size="25%" />
        </div>
    );
}
