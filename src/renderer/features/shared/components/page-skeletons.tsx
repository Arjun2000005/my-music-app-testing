import clsx from 'clsx';

import styles from './page-skeletons.module.css';

import { Skeleton } from '/@/shared/components/skeleton/skeleton';
import { Stack } from '/@/shared/components/stack/stack';
import { ListDisplayType } from '/@/shared/types/types';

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

const LYRIC_LINE_WIDTHS = ['68%', '84%', '52%', '76%', '62%', '88%', '46%', '74%', '60%', '80%'];
const LYRIC_LINE_WIDTHS_COMPACT = ['72%', '86%', '58%', '78%', '64%', '82%'];
const ROW_TITLE_WIDTHS = ['58%', '44%', '66%', '52%', '61%', '48%', '55%', '63%'];
const ROW_SUBTITLE_WIDTHS = ['34%', '28%', '40%', '31%', '37%', '26%', '33%', '39%'];
const GENRE_PILL_WIDTHS = [84, 110, 92, 126, 78, 104, 118, 96, 88, 112];

export const MediaRowsSkeleton = ({
    compact = false,
    count = 8,
    withThumb = true,
}: MediaRowsSkeletonProps) => {
    return (
        <div className={styles.rowsStack}>
            {Array.from({ length: count }, (_, idx) => (
                <div
                    className={clsx(styles.rowItem, { [styles.rowItemCompact]: compact })}
                    key={idx}
                >
                    {withThumb && (
                        <div
                            className={clsx(styles.rowThumb, {
                                [styles.rowThumbCompact]: compact,
                            })}
                        >
                            <Skeleton borderRadius="6px" />
                        </div>
                    )}
                    <div className={styles.rowMeta}>
                        <Skeleton
                            height={compact ? '0.85rem' : '0.95rem'}
                            width={ROW_TITLE_WIDTHS[idx % ROW_TITLE_WIDTHS.length]}
                        />
                        <Skeleton
                            height={compact ? '0.7rem' : '0.75rem'}
                            width={ROW_SUBTITLE_WIDTHS[idx % ROW_SUBTITLE_WIDTHS.length]}
                        />
                    </div>
                    <div className={styles.rowEnd}>
                        <Skeleton height="0.75rem" width="36px" />
                    </div>
                </div>
            ))}
        </div>
    );
};

export const MediaGridSkeleton = ({ circle = false, count = 12 }: MediaGridSkeletonProps) => {
    return (
        <div className={styles.pageContainer}>
            <div className={styles.cardGrid}>
                {Array.from({ length: count }, (_, idx) => (
                    <div className={styles.cardItem} key={idx}>
                        <div className={styles.cardArt}>
                            <Skeleton borderRadius={circle ? '9999px' : '10px'} circle={circle} />
                        </div>
                        <Skeleton height="0.9rem" width={idx % 2 === 0 ? '82%' : '68%'} />
                        <Skeleton height="0.75rem" width="54%" />
                    </div>
                ))}
            </div>
        </div>
    );
};

export const ListViewSkeleton = ({
    circle = false,
    display,
}: {
    circle?: boolean;
    display?: ListDisplayType;
}) => {
    if (display === ListDisplayType.TABLE) {
        return (
            <div className={styles.pageContainer}>
                <MediaRowsSkeleton count={10} />
            </div>
        );
    }

    return <MediaGridSkeleton circle={circle} />;
};

export const DetailPageSkeleton = ({
    avatarShape = 'square',
    rowCount = 6,
}: DetailPageSkeletonProps) => {
    return (
        <div className={styles.detailPage}>
            <div className={styles.detailHero}>
                <div className={styles.detailHeroArt}>
                    <Skeleton
                        borderRadius={avatarShape === 'circle' ? '9999px' : '12px'}
                        circle={avatarShape === 'circle'}
                    />
                </div>
                <div className={styles.detailHeroMeta}>
                    <Skeleton height="0.85rem" width="90px" />
                    <Skeleton height="2.4rem" width="58%" />
                    <Skeleton height="1rem" width="38%" />
                    <div className={styles.detailActions}>
                        <Skeleton borderRadius="9999px" height="38px" width="112px" />
                        <Skeleton borderRadius="9999px" height="38px" width="96px" />
                    </div>
                </div>
            </div>

            <MediaRowsSkeleton count={rowCount} />

            <div className={styles.cardGrid}>
                {Array.from({ length: 5 }, (_, idx) => (
                    <div className={styles.cardItem} key={idx}>
                        <div className={styles.cardArt}>
                            <Skeleton borderRadius="10px" />
                        </div>
                        <Skeleton height="0.85rem" width="76%" />
                        <Skeleton height="0.75rem" width="52%" />
                    </div>
                ))}
            </div>
        </div>
    );
};

export const FeatureCarouselSkeleton = () => {
    return (
        <div className={styles.featureGrid}>
            {Array.from({ length: 4 }, (_, idx) => (
                <div className={styles.featureCard} key={idx}>
                    <Skeleton borderRadius="12px" />
                </div>
            ))}
        </div>
    );
};

export const GenrePillsSkeleton = () => {
    return (
        <Stack gap="md">
            <Skeleton height="1.5rem" width="140px" />
            <div className={styles.genrePills}>
                {GENRE_PILL_WIDTHS.map((width, idx) => (
                    <Skeleton borderRadius="9999px" height="36px" key={idx} width={`${width}px`} />
                ))}
            </div>
        </Stack>
    );
};

export const HomePageSkeleton = () => {
    return (
        <div className={styles.pageContainer}>
            <FeatureCarouselSkeleton />
            <GenrePillsSkeleton />
            {Array.from({ length: 2 }, (_, shelfIdx) => (
                <Stack gap="md" key={shelfIdx}>
                    <Skeleton height="1.5rem" width="180px" />
                    <div className={styles.cardGrid}>
                        {Array.from({ length: 6 }, (_, cardIdx) => (
                            <div className={styles.cardItem} key={cardIdx}>
                                <div className={styles.cardArt}>
                                    <Skeleton borderRadius="10px" />
                                </div>
                                <Skeleton height="0.9rem" width="78%" />
                                <Skeleton height="0.75rem" width="50%" />
                            </div>
                        ))}
                    </div>
                </Stack>
            ))}
        </div>
    );
};

export const PageContainerSkeleton = () => {
    return (
        <div className={styles.pageContainer}>
            <Skeleton height="2rem" width="220px" />
            <div className={styles.cardGrid}>
                {Array.from({ length: 12 }, (_, idx) => (
                    <div className={styles.cardItem} key={idx}>
                        <div className={styles.cardArt}>
                            <Skeleton borderRadius="10px" />
                        </div>
                        <Skeleton height="0.9rem" width="76%" />
                        <Skeleton height="0.75rem" width="52%" />
                    </div>
                ))}
            </div>
        </div>
    );
};

export const SearchViewSkeleton = () => {
    return (
        <Stack gap="xl" w="100%">
            <div className={styles.searchTopGrid}>
                <Skeleton borderRadius="12px" height="220px" />
                <MediaRowsSkeleton compact count={4} />
            </div>
            <div className={styles.cardGrid}>
                {Array.from({ length: 6 }, (_, idx) => (
                    <div className={styles.cardItem} key={idx}>
                        <div className={styles.cardArt}>
                            <Skeleton borderRadius="10px" />
                        </div>
                        <Skeleton height="0.9rem" width="78%" />
                        <Skeleton height="0.75rem" width="52%" />
                    </div>
                ))}
            </div>
        </Stack>
    );
};

export const LyricsLinesSkeleton = ({ compact = false }: { compact?: boolean }) => {
    const widths = compact ? LYRIC_LINE_WIDTHS_COMPACT : LYRIC_LINE_WIDTHS;

    return (
        <div
            className={clsx(styles.lyricsContainer, {
                [styles.lyricsContainerCompact]: compact,
            })}
        >
            {widths.map((width, idx) => (
                <Skeleton
                    borderRadius="8px"
                    height={compact ? '1rem' : '1.45rem'}
                    key={idx}
                    width={width}
                />
            ))}
        </div>
    );
};

export const SidebarSkeleton = ({ collapsed = false }: { collapsed?: boolean }) => {
    if (collapsed) {
        return (
            <div className={clsx(styles.sidebarSkeleton, styles.sidebarSkeletonCollapsed)}>
                {Array.from({ length: 8 }, (_, idx) => (
                    <Skeleton borderRadius="10px" height="44px" key={idx} width="44px" />
                ))}
            </div>
        );
    }

    return (
        <div className={styles.sidebarSkeleton}>
            <Skeleton borderRadius="8px" height="36px" />
            <Stack gap="xs">
                {Array.from({ length: 5 }, (_, idx) => (
                    <Skeleton borderRadius="8px" height="32px" key={idx} width="88%" />
                ))}
            </Stack>
            <Skeleton height="0.85rem" width="46%" />
            <Stack gap="xs">
                {Array.from({ length: 6 }, (_, idx) => (
                    <Skeleton borderRadius="6px" height="24px" key={idx} width="78%" />
                ))}
            </Stack>
        </div>
    );
};

export const FilterSidebarSkeleton = () => {
    return (
        <Stack gap="md" p="sm" w="100%">
            {Array.from({ length: 4 }, (_, idx) => (
                <Stack gap="xs" key={idx}>
                    <Skeleton height="0.85rem" width="45%" />
                    <Skeleton borderRadius="8px" height="34px" />
                </Stack>
            ))}
        </Stack>
    );
};

export const ModalContentSkeleton = () => {
    return (
        <Stack gap="md" p="md" w="100%">
            <Skeleton height="1.25rem" width="48%" />
            <Skeleton borderRadius="8px" height="38px" />
            <Skeleton borderRadius="8px" height="38px" />
            <Skeleton borderRadius="8px" height="96px" />
        </Stack>
    );
};

export const SystemMonitorOverviewSkeleton = () => {
    return (
        <Stack gap="md" w="100%">
            <Skeleton borderRadius="12px" height="92px" />
            <div className={styles.monitorSummaryGrid}>
                {Array.from({ length: 4 }, (_, idx) => (
                    <Skeleton borderRadius="10px" height="84px" key={idx} />
                ))}
            </div>
            <Skeleton borderRadius="12px" height="180px" />
        </Stack>
    );
};

interface DetailLoadFallbackProps {
    backLabel?: string;
    message: string;
    onBack?: () => void;
    onRetry?: () => void;
    retryLabel?: string;
}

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
