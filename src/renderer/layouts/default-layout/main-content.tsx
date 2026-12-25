import clsx from 'clsx';
import { motion } from 'motion/react';
import { type ReactNode, Suspense, useEffect, useMemo, useRef } from 'react';
import { Outlet } from 'react-router';

import styles from './main-content.module.css';

import { ExpandedListContainer } from '/@/renderer/components/item-list/expanded-list-container';
import { ExpandedListItem } from '/@/renderer/components/item-list/expanded-list-item';
import { PageContainerSkeleton } from '/@/renderer/features/shared/components/page-skeletons';
import { FullScreenVisualizerOverlay } from '/@/renderer/layouts/default-layout/full-screen-visualizer-overlay';
import { LeftSidebar } from '/@/renderer/layouts/default-layout/left-sidebar';
import { RightSidebar } from '/@/renderer/layouts/default-layout/right-sidebar';
import { useGlobalExpanded, useSidebarRightExpanded } from '/@/renderer/store';
import { useRightPanelCurveStyle } from '/@/renderer/store/settings.store';

export const MainContent = ({
    playerBar,
    shell,
    windowBar,
}: {
    playerBar?: ReactNode;
    shell?: boolean;
    windowBar?: ReactNode;
}) => {
    const rightExpanded = useSidebarRightExpanded();
    const rightPanelCurveStyle = useRightPanelCurveStyle();

    const containerClassName = useMemo(
        () =>
            clsx(styles.mainContentContainer, styles.sidebarCollapsed, {
                [styles.rightPanelJoined]: rightPanelCurveStyle === 'joined',
                [styles.shell]: shell,
            }),
        [rightPanelCurveStyle, shell],
    );

    return (
        <motion.div className={containerClassName} id="main-content">
            {!shell && (
                <>
                    <FullScreenVisualizerOverlay />
                    <LeftSidebar />
                </>
            )}
            <div className={styles.mainContentStage}>
                {windowBar}
                <div className={styles.mainContentViewport}>
                    <MainContentBody rightExpanded={!shell && rightExpanded} />
                    {!shell && <RightSidebar />}
                    {playerBar}
                </div>
            </div>
        </motion.div>
    );
};

function GlobalExpandedPanel() {
    const globalExpanded = useGlobalExpanded();

    if (!globalExpanded) return null;

    return (
        <ExpandedListContainer>
            <ExpandedListItem item={globalExpanded.item} itemType={globalExpanded.itemType} />
        </ExpandedListContainer>
    );
}

function MainContentBody({ rightExpanded }: { rightExpanded: boolean }) {
    const bodyRef = useRef<HTMLDivElement | null>(null);
    const hasMountedRef = useRef(false);
    const transitionAnimRef = useRef<Animation | null>(null);

    useEffect(() => {
        if (!hasMountedRef.current) {
            hasMountedRef.current = true;
            return;
        }

        const el = bodyRef.current;
        if (!el) return;

        // Avoid per-frame ResizeObserver reflows while gently settling the single layout update
        transitionAnimRef.current?.cancel();
        transitionAnimRef.current = el.animate([{ opacity: 0.6 }, { opacity: 1 }], {
            duration: 240,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
        });

        return () => {
            transitionAnimRef.current?.cancel();
        };
    }, [rightExpanded]);

    return (
        <div
            className={clsx(styles.mainContentBody, {
                [styles.withRightSidebar]: rightExpanded,
            })}
            ref={bodyRef}
        >
            <div className={styles.mainContentBodyScroll}>
                <Suspense fallback={<PageContainerSkeleton />}>
                    <Outlet />
                </Suspense>
            </div>
            <GlobalExpandedPanel />
        </div>
    );
}
