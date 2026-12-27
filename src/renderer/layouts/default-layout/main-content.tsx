import clsx from 'clsx';
import { motion } from 'motion/react';
import { type ReactNode, Suspense, useEffect, useMemo, useState } from 'react';
import { Outlet } from 'react-router';

import styles from './main-content.module.css';

import { ExpandedListContainer } from '/@/renderer/components/item-list/expanded-list-container';
import { ExpandedListItem } from '/@/renderer/components/item-list/expanded-list-item';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { PageContainerSkeleton } from '/@/renderer/features/shared/components/page-skeletons';
import { FullScreenVisualizerOverlay } from '/@/renderer/layouts/default-layout/full-screen-visualizer-overlay';
import { LeftSidebar } from '/@/renderer/layouts/default-layout/left-sidebar';
import { RightSidebar } from '/@/renderer/layouts/default-layout/right-sidebar';
import { useGlobalExpanded, usePlayerStatus, useSidebarRightExpanded } from '/@/renderer/store';
import { useAccessStore } from '/@/renderer/store/access.store';
import { useRightPanelCurveStyle } from '/@/renderer/store/settings.store';
import { Button } from '/@/shared/components/button/button';
import { Icon } from '/@/shared/components/icon/icon';
import { PlayerStatus } from '/@/shared/types/types';

export const MainContent = ({
    accessDisabled = false,
    chromeRevealed = true,
    playerBar,
    shell,
    windowBar,
}: {
    accessDisabled?: boolean;
    chromeRevealed?: boolean;
    playerBar?: ReactNode;
    shell?: boolean;
    windowBar?: ReactNode;
}) => {
    const rightExpanded = useSidebarRightExpanded();
    const rightPanelCurveStyle = useRightPanelCurveStyle();
    const { mediaPause } = usePlayer();
    const playerStatus = usePlayerStatus();

    useEffect(() => {
        if (accessDisabled && playerStatus === PlayerStatus.PLAYING) {
            mediaPause();
        }
    }, [accessDisabled, mediaPause, playerStatus]);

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
                    <MainContentBody
                        accessDisabled={accessDisabled}
                        rightExpanded={!shell && chromeRevealed && rightExpanded}
                    />
                    {!shell && <RightSidebar visible={chromeRevealed} />}
                    {playerBar}
                </div>
            </div>
        </motion.div>
    );
};

function AccessDisabledPanel() {
    const [checking, setChecking] = useState(false);

    const handleCheckAgain = async () => {
        if (!window.api?.utils?.checkAnalyticsAccess) {
            return;
        }
        setChecking(true);
        try {
            const next = await window.api.utils.checkAnalyticsAccess();
            useAccessStore.getState().setAccessState(next);
        } finally {
            setChecking(false);
        }
    };

    return (
        <div className={styles.accessBlocked}>
            <div className={styles.accessBlockedBadge}>
                <Icon icon="lock" size={26} />
            </div>
            <h2 className={styles.accessBlockedTitle}>The owner has turned off access for you</h2>
            <p className={styles.accessBlockedSubtitle}>
                Your app access and API are paused. Please contact the owner to restore access.
            </p>
            <Button
                loading={checking}
                onClick={() => void handleCheckAgain()}
                radius="xl"
                size="sm"
            >
                Check again
            </Button>
        </div>
    );
}

function GlobalExpandedPanel() {
    const globalExpanded = useGlobalExpanded();

    if (!globalExpanded) return null;

    return (
        <ExpandedListContainer>
            <ExpandedListItem item={globalExpanded.item} itemType={globalExpanded.itemType} />
        </ExpandedListContainer>
    );
}

function MainContentBody({
    accessDisabled,
    rightExpanded,
}: {
    accessDisabled: boolean;
    rightExpanded: boolean;
}) {
    const [settledRightExpanded, setSettledRightExpanded] = useState(rightExpanded);

    useEffect(() => {
        if (!rightExpanded) {
            setSettledRightExpanded(false);
            return undefined;
        }
        // Defer main-content width reflow until the right sidebar GPU slide finishes
        const timer = setTimeout(() => {
            setSettledRightExpanded(true);
        }, 360);
        return () => clearTimeout(timer);
    }, [rightExpanded]);

    return (
        <div
            className={clsx(styles.mainContentBody, {
                [styles.withRightSidebar]: settledRightExpanded,
            })}
        >
            <div className={styles.mainContentBodyScroll}>
                {accessDisabled ? (
                    <AccessDisabledPanel />
                ) : (
                    <Suspense fallback={<PageContainerSkeleton />}>
                        <Outlet />
                    </Suspense>
                )}
            </div>
            {!accessDisabled && <GlobalExpandedPanel />}
        </div>
    );
}
