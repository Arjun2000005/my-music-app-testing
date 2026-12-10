import clsx from 'clsx';
import { memo, useId } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './lyrics-searching.module.css';

interface LyricsSearchingIndicatorProps {
    className?: string;
    paused?: boolean;
}

export const LyricsSearchingIndicator = memo(
    ({ className, paused = false }: LyricsSearchingIndicatorProps) => {
        const { t } = useTranslation();
        const lensGradientId = useId();

        return (
            <div
                aria-label={t('common.searching', 'Searching for lyrics')}
                className={clsx(styles.searchingStage, paused && styles.paused, className)}
                role="status"
            >
                <span aria-hidden="true" className={styles.cloudAura} />
                <span aria-hidden="true" className={styles.scanRing} />
                <span aria-hidden="true" className={styles.scanRingDelayed} />
                <span aria-hidden="true" className={styles.glassMover}>
                    <svg fill="none" height="88" viewBox="0 0 80 80" width="88">
                        <defs>
                            <radialGradient cx="38%" cy="32%" id={lensGradientId} r="68%">
                                <stop offset="0%" stopColor="currentColor" stopOpacity="0.24" />
                                <stop offset="65%" stopColor="currentColor" stopOpacity="0.09" />
                                <stop offset="100%" stopColor="currentColor" stopOpacity="0.03" />
                            </radialGradient>
                        </defs>

                        {/* Handle neck collar */}
                        <line
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeOpacity="0.72"
                            strokeWidth="6.4"
                            x1="46.5"
                            x2="51.5"
                            y1="46.5"
                            y2="51.5"
                        />

                        {/* Chunky Clash-style handle */}
                        <line
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeWidth="8.2"
                            x1="50.5"
                            x2="66.5"
                            y1="50.5"
                            y2="66.5"
                        />
                        <line
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeOpacity="0.35"
                            strokeWidth="2"
                            x1="52.5"
                            x2="63.5"
                            y1="49"
                            y2="60"
                        />

                        {/* Convex glass lens */}
                        <circle
                            cx="33"
                            cy="33"
                            fill={`url(#${lensGradientId})`}
                            r="20.5"
                            stroke="currentColor"
                            strokeWidth="5.4"
                        />

                        {/* Inner bezel ring */}
                        <circle
                            cx="33"
                            cy="33"
                            r="16.4"
                            stroke="currentColor"
                            strokeOpacity="0.28"
                            strokeWidth="1.2"
                        />

                        {/* Specular curved glass shine */}
                        <g className={styles.lensGlint}>
                            <path
                                d="M21 27.5a13.5 13.5 0 0 1 11.5-8.5"
                                stroke="currentColor"
                                strokeLinecap="round"
                                strokeWidth="3.1"
                            />
                            <circle cx="24.5" cy="36.5" fill="currentColor" r="1.7" />
                        </g>
                    </svg>
                </span>
            </div>
        );
    },
);

LyricsSearchingIndicator.displayName = 'LyricsSearchingIndicator';
