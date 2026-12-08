import { lazy, Suspense } from 'react';

import styles from './left-sidebar.module.css';

import { SidebarSkeleton } from '/@/renderer/features/shared/components/page-skeletons';

const CollapsedSidebar = lazy(() =>
    import('/@/renderer/features/sidebar/components/collapsed-sidebar').then((module) => ({
        default: module.CollapsedSidebar,
    })),
);

export const LeftSidebar = () => {
    return (
        <aside className={styles.container} id="sidebar">
            <Suspense fallback={<SidebarSkeleton collapsed />}>
                <CollapsedSidebar />
            </Suspense>
        </aside>
    );
};
