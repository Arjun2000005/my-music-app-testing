import clsx from 'clsx';
import { ComponentPropsWithoutRef } from 'react';

import styles from './explicit-indicator.module.css';

import { ExplicitStatus } from '/@/shared/types/domain-types';

export interface ExplicitIndicatorProps extends ComponentPropsWithoutRef<'span'> {
    explicitStatus: ExplicitStatus | null | undefined;
    size?: ExplicitIndicatorSize;
    withSpace?: boolean;
}

export type ExplicitIndicatorSize = '2xl' | '3xl' | '4xl' | 'lg' | 'md' | 'sm' | 'xl' | 'xs';

const BADGE_BOX_PATH =
    'M2.5 0H11.5A2.5 2.5 0 0 1 14 2.5V11.5A2.5 2.5 0 0 1 11.5 14H2.5A2.5 2.5 0 0 1 0 11.5V2.5A2.5 2.5 0 0 1 2.5 0Z';
const EXPLICIT_PATH = `${BADGE_BOX_PATH}M4.5 3H9.5V4.3H5.9V6.35H8.8V7.65H5.9V9.7H9.5V11H4.5Z`;
const CLEAN_PATH = `${BADGE_BOX_PATH}M10.38 4.12A4.0 4.0 0 1 0 10.38 9.88L9.44 8.91A2.65 2.65 0 1 1 9.44 5.09Z`;

export const ExplicitIndicator = ({
    className,
    explicitStatus,
    size = 'lg',
    withSpace = true,
    ...rest
}: ExplicitIndicatorProps) => {
    if (explicitStatus !== ExplicitStatus.EXPLICIT && explicitStatus !== ExplicitStatus.CLEAN) {
        return null;
    }

    const isExplicit = explicitStatus === ExplicitStatus.EXPLICIT;

    return (
        <span
            aria-label={isExplicit ? 'Explicit' : 'Clean'}
            className={clsx(styles.root, styles[`size-${size}`], className, {
                [styles.withSpace]: withSpace,
            })}
            {...rest}
        >
            <svg aria-hidden="true" className={styles.badge} viewBox="0 0 14 14">
                <path
                    clipRule="evenodd"
                    d={isExplicit ? EXPLICIT_PATH : CLEAN_PATH}
                    fill="currentColor"
                    fillRule="evenodd"
                />
            </svg>
        </span>
    );
};
