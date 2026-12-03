import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './right-sidebar.module.css';

import { Lyrics } from '/@/renderer/features/lyrics/lyrics';
import { RightSidebarDetails } from '/@/renderer/layouts/default-layout/right-sidebar-details';
import {
    useAppStoreActions,
    useFullScreenPlayerStore,
    useSidebarRightExpanded,
} from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';

type RightSidebarTab = 'details' | 'lyrics';

const RIGHT_SIDEBAR_TAB_STORAGE_KEY = 'feishin-right-sidebar-tab';

const SIDEBAR_TRANSITION = {
    duration: 0.28,
    ease: [0.22, 1, 0.36, 1],
} as const;

const LYRICS_OVERLAY_TRANSITION = {
    damping: 32,
    stiffness: 310,
    type: 'spring' as const,
};

function readSavedTab(): RightSidebarTab {
    try {
        return localStorage.getItem(RIGHT_SIDEBAR_TAB_STORAGE_KEY) === 'lyrics'
            ? 'lyrics'
            : 'details';
    } catch {
        return 'details';
    }
}

export const RightSidebar = () => {
    const { t } = useTranslation();
    const rightExpanded = useSidebarRightExpanded();
    const { setSideBar } = useAppStoreActions();
    const {
        expanded: isFullScreenPlayerExpanded,
        visualizerExpanded: isFullScreenVisualizerExpanded,
    } = useFullScreenPlayerStore();
    const [shouldRender, setShouldRender] = useState(!isFullScreenPlayerExpanded);
    const [activeTab, setActiveTab] = useState<RightSidebarTab>(readSavedTab);
    const wasExpandedRef = useRef(rightExpanded);

    const handleSelectTab = (tab: RightSidebarTab) => {
        setActiveTab(tab);
        try {
            localStorage.setItem(RIGHT_SIDEBAR_TAB_STORAGE_KEY, tab);
        } catch {
            // Ignore storage unavailability
        }
    };

    useEffect(() => {
        if (!rightExpanded) {
            return undefined;
        }

        if (isFullScreenPlayerExpanded || isFullScreenVisualizerExpanded) {
            setShouldRender(false);
            return undefined;
        }

        const timeoutId = setTimeout(() => {
            setShouldRender(true);
        }, 500);

        return () => {
            clearTimeout(timeoutId);
        };
    }, [isFullScreenPlayerExpanded, isFullScreenVisualizerExpanded, rightExpanded]);

    const openedFreshToLyrics = !wasExpandedRef.current && rightExpanded && activeTab === 'lyrics';

    useEffect(() => {
        wasExpandedRef.current = rightExpanded;
    });

    return (
        <AnimatePresence initial={false}>
            {rightExpanded && (
                <motion.aside
                    animate={{ opacity: 1, x: 0 }}
                    className={styles.rightSidebarContainer}
                    exit={{ opacity: 0, x: '100%' }}
                    id="sidebar-queue"
                    initial={{ opacity: 0, x: '100%' }}
                    key="queue-sidebar"
                    transition={SIDEBAR_TRANSITION}
                >
                    <div className={styles.topNotch} role="tablist">
                        <div className={styles.notchTabs}>
                            {(
                                [
                                    ['details', t('common.details', 'Details')],
                                    ['lyrics', t('player.lyrics', 'Lyrics')],
                                ] as const
                            ).map(([tabId, label]) => (
                                <button
                                    aria-selected={activeTab === tabId}
                                    className={clsx(styles.notchTab, {
                                        [styles.notchTabActive]: activeTab === tabId,
                                    })}
                                    key={tabId}
                                    onClick={() => handleSelectTab(tabId)}
                                    role="tab"
                                    type="button"
                                >
                                    {label}
                                </button>
                            ))}
                        </div>
                    </div>

                    <ActionIcon
                        aria-label={t('common.close')}
                        className={styles.closeButton}
                        icon="x"
                        iconProps={{ size: 'sm' }}
                        onClick={() => setSideBar({ rightExpanded: false })}
                        size="xs"
                        tooltip={{ label: t('common.close') }}
                        variant="subtle"
                    />

                    <div className={styles.panelBody}>
                        <RightSidebarDetails isActive={shouldRender && activeTab === 'details'} />

                        <AnimatePresence>
                            {activeTab === 'lyrics' && (
                                <motion.div
                                    animate={{ y: 0 }}
                                    className={styles.lyricsSection}
                                    exit={{ y: '100%' }}
                                    initial={openedFreshToLyrics ? false : { y: '100%' }}
                                    key="lyrics-overlay"
                                    transition={LYRICS_OVERLAY_TRANSITION}
                                >
                                    {shouldRender && (
                                        <Lyrics
                                            fadeOutNoLyricsMessage={false}
                                            settingsKey="sidebar"
                                        />
                                    )}
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>
                </motion.aside>
            )}
        </AnimatePresence>
    );
};
