import clsx from 'clsx';
import { type CSSProperties, memo, useEffect, useState } from 'react';

import styles from './skeleton.module.css';

interface SkeletonProps {
    baseColor?: string;
    borderRadius?: string;
    circle?: boolean;
    className?: string;
    containerClassName?: string;
    count?: number;
    delayMs?: number;
    direction?: 'ltr' | 'rtl';
    enableAnimation?: boolean;
    height?: number | string;
    inline?: boolean;
    isCentered?: boolean;
    style?: CSSProperties;
    width?: number | string;
}

export function BaseSkeleton({
    baseColor,
    borderRadius,
    circle,
    className,
    containerClassName,
    count = 1,
    delayMs = 120,
    direction = 'ltr',
    enableAnimation = true,
    height,
    inline,
    isCentered,
    style,
    width,
}: SkeletonProps) {
    const [isDocumentVisible, setIsDocumentVisible] = useState(
        typeof document === 'undefined' ? true : document.visibilityState === 'visible',
    );

    useEffect(() => {
        if (!enableAnimation || typeof document === 'undefined') {
            return;
        }

        const handleVisibilityChange = () => {
            setIsDocumentVisible(document.visibilityState === 'visible');
        };

        document.addEventListener('visibilitychange', handleVisibilityChange);

        return () => {
            document.removeEventListener('visibilitychange', handleVisibilityChange);
        };
    }, [enableAnimation]);

    const shouldAnimate = enableAnimation && isDocumentVisible;
    const effectiveRadius = circle ? '9999px' : borderRadius;

    const containerStyle: CSSProperties | undefined =
        delayMs > 0
            ? ({ ['--skeleton-delay' as string]: `${delayMs}ms` } as CSSProperties)
            : undefined;

    const skeletonStyle: CSSProperties = {
        ...style,
        ...(baseColor && { ['--base-color' as string]: baseColor }),
        ...(effectiveRadius && { ['--skeleton-border-radius' as string]: effectiveRadius }),
        ...(height !== undefined && {
            height: typeof height === 'number' ? `${height}px` : height,
        }),
        ...(width !== undefined && { width: typeof width === 'number' ? `${width}px` : width }),
    };

    const containerClasses = clsx(styles.skeletonContainer, containerClassName, {
        [styles.centered]: isCentered,
        [styles.delayed]: delayMs > 0,
        [styles.inline]: inline,
        [styles.rtl]: direction === 'rtl',
    });

    const skeletonClasses = clsx(styles.skeleton, className, {
        [styles.animated]: shouldAnimate,
    });

    if (count <= 1) {
        return (
            <div aria-hidden="true" className={containerClasses} style={containerStyle}>
                <div className={skeletonClasses} style={skeletonStyle} />
            </div>
        );
    }

    return (
        <div
            aria-hidden="true"
            className={clsx(containerClasses, styles.skeletonWrapper)}
            dir={direction}
            style={containerStyle}
        >
            {Array.from({ length: count }, (_, i) => (
                <div className={skeletonClasses} key={i} style={skeletonStyle} />
            ))}
        </div>
    );
}

export const Skeleton = memo(BaseSkeleton);

Skeleton.displayName = 'Skeleton';
