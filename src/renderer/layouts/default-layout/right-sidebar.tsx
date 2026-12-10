import clsx from 'clsx';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './right-sidebar.module.css';

import { Lyrics, type LyricsAvailabilityStatus } from '/@/renderer/features/lyrics/lyrics';
import { useIsRadioActive } from '/@/renderer/features/radio/hooks/use-radio-player';
import { RightSidebarDetails } from '/@/renderer/layouts/default-layout/right-sidebar-details';
import { useFullScreenPlayerStore, useSidebarRightExpanded } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';

type RightSidebarTab = 'details' | 'lyrics';

const RIGHT_SIDEBAR_TAB_STORAGE_KEY = 'feishin-right-sidebar-tab';

const SIDEBAR_TRANSITION = {
    duration: 0.28,
    ease: [0.22, 1, 0.36, 1],
} as const;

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
    const {
        expanded: isFullScreenPlayerExpanded,
        videoExpanded: isFullScreenVideoExpanded,
        visualizerExpanded: isFullScreenVisualizerExpanded,
    } = useFullScreenPlayerStore();
    const [shouldRender, setShouldRender] = useState(rightExpanded);
    const isRadioActive = useIsRadioActive();
    const [activeTab, setActiveTab] = useState<RightSidebarTab>(readSavedTab);
    const [lyricsAvailability, setLyricsAvailability] =
        useState<LyricsAvailabilityStatus>('loading');

    const handleSelectTab = useCallback((tab: RightSidebarTab) => {
        setActiveTab(tab);
        try {
            localStorage.setItem(RIGHT_SIDEBAR_TAB_STORAGE_KEY, tab);
        } catch {
            // Ignore storage unavailability
        }
    }, []);

    useEffect(() => {
        if (activeTab === 'lyrics' && (isRadioActive || lyricsAvailability === 'none')) {
            handleSelectTab('details');
        }
    }, [activeTab, handleSelectTab, isRadioActive, lyricsAvailability]);

    const isFullscreenActive =
        isFullScreenPlayerExpanded || isFullScreenVisualizerExpanded || isFullScreenVideoExpanded;

    useEffect(() => {
        if (!rightExpanded) {
            setShouldRender(false);
            return undefined;
        }

        if (shouldRender) {
            return undefined;
        }

        const timeoutId = setTimeout(() => {
            setShouldRender(true);
        }, 280);

        return () => {
            clearTimeout(timeoutId);
        };
    }, [rightExpanded, shouldRender]);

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
                    <div className={styles.panelBody}>
                        <RightSidebarDetails
                            isActive={
                                !isFullscreenActive && shouldRender && activeTab === 'details'
                            }
                            onExpandLyrics={() => handleSelectTab('lyrics')}
                            renderLyrics={shouldRender}
                        />

                        <div
                            aria-hidden={activeTab !== 'lyrics'}
                            className={clsx(styles.lyricsSection, {
                                [styles.lyricsSectionOpen]: activeTab === 'lyrics',
                            })}
                        >
                            <ActionIcon
                                aria-label={t('common.collapse', 'Collapse')}
                                className={styles.lyricsCollapseBtn}
                                icon="shrink"
                                iconProps={{ size: 15 }}
                                onClick={() => handleSelectTab('details')}
                                size="sm"
                                tooltip={{ label: t('common.collapse', 'Collapse') }}
                                variant="transparent"
                            />
                            {shouldRender && (
                                <Lyrics
                                    fadeOutNoLyricsMessage={false}
                                    onAvailabilityChange={setLyricsAvailability}
                                    paused={isFullscreenActive || activeTab !== 'lyrics'}
                                    settingsKey="sidebar"
                                    showSettings={false}
                                />
                            )}
                        </div>
                    </div>
                </motion.aside>
            )}
        </AnimatePresence>
    );
};
