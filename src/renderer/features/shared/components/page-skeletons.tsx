import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { type FC, type ReactNode } from 'react';

import styles from './page-skeletons.module.css';

import { Spinner } from '/@/shared/components/spinner/spinner';
import { ListDisplayType } from '/@/shared/types/types';

interface CenteredLoaderProps {
    className?: string;
    size?: number;
    variant?: 'compact' | 'modal' | 'page' | 'section' | 'sidebar';
}

interface DetailLoadFallbackProps {
    backLabel?: string;
    message: string;
    onBack?: () => void;
    onRetry?: () => void;
    retryLabel?: string;
}

interface DetailPageSkeletonProps {
    avatarShape?: 'circle' | 'square';
    rowCount?: number;
}

interface MediaGridSkeletonProps {
    circle?: boolean;
    count?: number;
}

interface MediaRowsSkeletonProps {
    compact?: boolean;
    count?: number;
    withThumb?: boolean;
}

interface PageLoadTransitionProps {
    children: ReactNode;
    className?: string;
    contentKey?: string;
    isLoading: boolean;
    loader?: ReactNode;
    variant?: 'compact' | 'modal' | 'page' | 'section';
}

const LOADER_EXIT_TRANSITION = {
    duration: 0.16,
    ease: [0.22, 1, 0.36, 1] as const,
};

const CONTENT_ENTER_TRANSITION = {
    duration: 0.28,
    ease: [0.22, 1, 0.36, 1] as const,
};

export const CenteredLoader = ({ className, size, variant = 'page' }: CenteredLoaderProps) => {
    const defaultSize =
        variant === 'compact'
            ? 32
            : variant === 'sidebar'
              ? 28
              : variant === 'section' || variant === 'modal'
                ? 38
                : 44;

    const variantClass =
        variant === 'compact'
            ? clsx(styles.sectionCenter, styles.sectionCenterCompact)
            : variant === 'section'
              ? styles.sectionCenter
              : variant === 'sidebar'
                ? styles.sidebarCenter
                : variant === 'modal'
                  ? styles.modalCenter
                  : styles.pageCenter;

    return (
        <div className={clsx(variantClass, className)}>
            <Spinner size={size ?? defaultSize} />
        </div>
    );
};

export const PageLoadTransition = ({
    children,
    className,
    contentKey,
    isLoading,
    loader,
    variant = 'page',
}: PageLoadTransitionProps) => {
    return (
        <AnimatePresence initial={false} mode="wait">
            {isLoading ? (
                <motion.div
                    animate={{ opacity: 1 }}
                    className={clsx(styles.transitionContent, className)}
                    exit={{ opacity: 0 }}
                    initial={{ opacity: 0 }}
                    key="loading"
                    transition={LOADER_EXIT_TRANSITION}
                >
                    {loader ?? <CenteredLoader variant={variant} />}
                </motion.div>
            ) : (
                <motion.div
                    animate={{ opacity: 1 }}
                    className={clsx(styles.transitionContent, className)}
                    exit={{ opacity: 0 }}
                    initial={{ opacity: 0 }}
                    key={contentKey ?? 'content'}
                    transition={CONTENT_ENTER_TRANSITION}
                >
                    {children}
                </motion.div>
            )}
        </AnimatePresence>
    );
};

export const MediaRowsSkeleton = ({ compact = false }: MediaRowsSkeletonProps) => {
    return <CenteredLoader variant={compact ? 'compact' : 'section'} />;
};

export const MediaGridSkeleton: FC<MediaGridSkeletonProps> = () => {
    return <CenteredLoader variant="section" />;
};

export const ListViewSkeleton: FC<{ circle?: boolean; display?: ListDisplayType }> = () => {
    return <CenteredLoader variant="page" />;
};

export const DetailPageSkeleton: FC<DetailPageSkeletonProps> = () => {
    return <CenteredLoader variant="page" />;
};

export const FeatureCarouselSkeleton = () => {
    return <CenteredLoader variant="section" />;
};

export const GenrePillsSkeleton = () => {
    return <CenteredLoader variant="compact" />;
};

export const HomePageSkeleton = () => {
    return <CenteredLoader variant="page" />;
};

export const PageContainerSkeleton = () => {
    return <CenteredLoader variant="page" />;
};

export const SearchViewSkeleton = () => {
    return <CenteredLoader variant="page" />;
};

export const LyricsLinesSkeleton = ({ compact = false }: { compact?: boolean }) => {
    return <CenteredLoader variant={compact ? 'compact' : 'section'} />;
};

export const SidebarSkeleton = ({ collapsed = false }: { collapsed?: boolean }) => {
    return <CenteredLoader size={collapsed ? 24 : 32} variant="sidebar" />;
};

export const FilterSidebarSkeleton = () => {
    return <CenteredLoader variant="sidebar" />;
};

export const ModalContentSkeleton = () => {
    return <CenteredLoader variant="modal" />;
};

export const SystemMonitorOverviewSkeleton = () => {
    return <CenteredLoader variant="section" />;
};

export const DetailLoadFallback = ({
    backLabel = 'Back',
    message,
    onBack,
    onRetry,
    retryLabel = 'Retry',
}: DetailLoadFallbackProps) => {
    return (
        <div className={styles.detailLoadFallback}>
            <p className={styles.detailLoadFallbackMessage}>{message}</p>
            <div className={styles.detailLoadFallbackActions}>
                {onBack && (
                    <button
                        className={styles.detailLoadFallbackButton}
                        onClick={onBack}
                        type="button"
                    >
                        {backLabel}
                    </button>
                )}
                {onRetry && (
                    <button
                        className={clsx(
                            styles.detailLoadFallbackButton,
                            styles.detailLoadFallbackPrimary,
                        )}
                        onClick={onRetry}
                        type="button"
                    >
                        {retryLabel}
                    </button>
                )}
            </div>
        </div>
    );
};
