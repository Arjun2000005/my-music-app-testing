import clsx from 'clsx';
import { type CSSProperties, memo, useEffect, useState } from 'react';

import styles from './static-hero-backdrop.module.css';

import {
    type CoverVisuals,
    getCachedCoverVisuals,
    resolveCoverVisuals,
} from '/@/renderer/utils/cover-palette';

interface StaticHeroBackdropProps {
    className?: string;
    imageUrl?: null | string;
    visuals?: CoverVisuals | null;
}

/**
 * Static single-color header wash extracted from cover art pixels with smooth top-to-bottom feathering.
 */
export const StaticHeroBackdrop = memo(
    ({ className, imageUrl, visuals }: StaticHeroBackdropProps) => {
        const [resolvedState, setResolvedState] = useState<{
            url: string;
            visuals: CoverVisuals | null;
        }>(() => ({
            url: imageUrl || '',
            visuals: imageUrl ? getCachedCoverVisuals(imageUrl) : null,
        }));

        useEffect(() => {
            if (visuals !== undefined || !imageUrl) {
                return undefined;
            }

            const cached = getCachedCoverVisuals(imageUrl);
            if (cached) {
                setResolvedState({ url: imageUrl, visuals: cached });
                return undefined;
            }

            let cancelled = false;
            void resolveCoverVisuals(imageUrl).then((nextVisuals) => {
                if (!cancelled) {
                    setResolvedState({ url: imageUrl, visuals: nextVisuals });
                }
            });

            return () => {
                cancelled = true;
            };
        }, [imageUrl, visuals]);

        const activeVisuals =
            visuals !== undefined
                ? visuals
                : imageUrl
                  ? (getCachedCoverVisuals(imageUrl) ??
                    (resolvedState.url === imageUrl ? resolvedState.visuals : null))
                  : null;

        const heroColor = activeVisuals?.auraStops?.[0] ?? activeVisuals?.palette?.ring0[0];

        return (
            <div
                aria-hidden="true"
                className={clsx(
                    styles.heroBackdrop,
                    heroColor && styles.heroBackdropVisible,
                    className,
                )}
                style={
                    heroColor
                        ? ({
                              '--hero-color': heroColor,
                          } as CSSProperties)
                        : undefined
                }
            >
                <div className={styles.heroGlow} />
            </div>
        );
    },
);

StaticHeroBackdrop.displayName = 'StaticHeroBackdrop';
