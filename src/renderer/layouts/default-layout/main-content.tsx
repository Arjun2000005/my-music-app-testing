import clsx from 'clsx';
import { motion } from 'motion/react';
import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { Outlet } from 'react-router';
import { shallow } from 'zustand/shallow';

import styles from './main-content.module.css';

import { ExpandedListContainer } from '/@/renderer/components/item-list/expanded-list-container';
import { ExpandedListItem } from '/@/renderer/components/item-list/expanded-list-item';
import { PageContainerSkeleton } from '/@/renderer/features/shared/components/page-skeletons';
import { FullScreenOverlay } from '/@/renderer/layouts/default-layout/full-screen-overlay';
import { FullScreenVisualizerOverlay } from '/@/renderer/layouts/default-layout/full-screen-visualizer-overlay';
import { LeftSidebar } from '/@/renderer/layouts/default-layout/left-sidebar';
import { RightSidebar } from '/@/renderer/layouts/default-layout/right-sidebar';
import { useAppStore, useAppStoreActions, useGlobalExpanded } from '/@/renderer/store';
import { constrainSidebarWidth } from '/@/renderer/utils';

const MINIMUM_SIDEBAR_WIDTH = 260;

export const MainContent = ({ shell }: { shell?: boolean }) => {
    const { collapsed, leftWidth, rightExpanded } = useAppStore(
        (state) => ({
            collapsed: state.sidebar.collapsed,
            leftWidth: state.sidebar.leftWidth,
            rightExpanded: state.sidebar.rightExpanded,
        }),
        shallow,
    );
    const { setSideBar } = useAppStoreActions();
    const [isResizing, setIsResizing] = useState(false);

    const mainContentRef = useRef<HTMLDivElement | null>(null);
    const wasCollapsedDuringDragRef = useRef<boolean>(false);

    useEffect(() => {
        if (mainContentRef.current && !isResizing) {
            mainContentRef.current.style.setProperty('--sidebar-width', leftWidth);
        }
    }, [leftWidth, isResizing]);

    const startResizing = useCallback(() => {
        setIsResizing(true);
        wasCollapsedDuringDragRef.current = false;
    }, []);

    const stopResizing = useCallback(() => {
        if (isResizing && mainContentRef.current) {
            if (!wasCollapsedDuringDragRef.current) {
                const finalWidth = mainContentRef.current.style.getPropertyValue('--sidebar-width');
                if (finalWidth) {
                    setSideBar({ collapsed: false, leftWidth: finalWidth });
                }
            }
            setIsResizing(false);
            wasCollapsedDuringDragRef.current = false;
        }
    }, [isResizing, setSideBar]);

    const resize = useCallback(
        (mouseMoveEvent: any) => {
            if (!mainContentRef.current || !isResizing) return;

            const width = mouseMoveEvent.clientX;
            const constrainedWidthValue = constrainSidebarWidth(width);
            const constrainedWidth = `${constrainedWidthValue}px`;

            if (width < MINIMUM_SIDEBAR_WIDTH - 100) {
                if (!wasCollapsedDuringDragRef.current) {
                    wasCollapsedDuringDragRef.current = true;
                    setSideBar({ collapsed: true });
                }
            } else {
                if (wasCollapsedDuringDragRef.current) {
                    wasCollapsedDuringDragRef.current = false;
                    setSideBar({ collapsed: false });
                }
                mainContentRef.current.style.setProperty('--sidebar-width', constrainedWidth);
            }
        },
        [isResizing, setSideBar],
    );

    useEffect(() => {
        if (!isResizing) {
            return;
        }

        window.addEventListener('mousemove', resize);
        window.addEventListener('mouseup', stopResizing);

        return () => {
            window.removeEventListener('mousemove', resize);
            window.removeEventListener('mouseup', stopResizing);
        };
    }, [isResizing, resize, stopResizing]);

    return (
        <motion.div
            className={clsx(styles.mainContentContainer, {
                [styles.shell]: shell,
                [styles.sidebarCollapsed]: collapsed,
                [styles.sidebarExpanded]: !collapsed,
            })}
            id="main-content"
            ref={mainContentRef}
        >
            {!shell && (
                <>
                    <FullScreenVisualizerOverlay />
                    <FullScreenOverlay />
                    <LeftSidebar isResizing={isResizing} startResizing={startResizing} />
                </>
            )}
            <div className={styles.mainContentStage}>
                <MainContentBody rightExpanded={!shell && rightExpanded} />
                {!shell && <RightSidebar />}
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
