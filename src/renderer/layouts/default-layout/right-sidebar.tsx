import clsx from 'clsx';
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
const SIDEBAR_OPEN_MS = 350;
const SIDEBAR_CLOSE_MS = 310;

function readSavedTab(): RightSidebarTab {
    try {
        return localStorage.getItem(RIGHT_SIDEBAR_TAB_STORAGE_KEY) === 'lyrics'
            ? 'lyrics'
            : 'details';
    } catch {
        return 'details';
    }
}

export const RightSidebar = ({ visible = true }: { visible?: boolean }) => {
    const { t } = useTranslation();
    const rightExpanded = useSidebarRightExpanded();
    const effectiveExpanded = visible && rightExpanded;
    const isFullscreenActive = useFullScreenPlayerStore(
        (state) => state.expanded || state.visualizerExpanded || state.videoExpanded,
    );
    const [shouldRender, setShouldRender] = useState(effectiveExpanded);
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

    useEffect(() => {
        if (effectiveExpanded === shouldRender) {
            return undefined;
        }

        const timeoutId = setTimeout(
            () => {
                setShouldRender(effectiveExpanded);
            },
            effectiveExpanded ? SIDEBAR_OPEN_MS : SIDEBAR_CLOSE_MS,
        );

        return () => {
            clearTimeout(timeoutId);
        };
    }, [effectiveExpanded, shouldRender]);

    return (
        <aside
            aria-hidden={!effectiveExpanded}
            className={clsx(styles.rightSidebarContainer, {
                [styles.rightSidebarHidden]: !effectiveExpanded,
            })}
            id="sidebar-queue"
        >
            <div className={styles.panelBody}>
                {shouldRender && (
                    <>
                        <RightSidebarDetails
                            isActive={
                                !isFullscreenActive && effectiveExpanded && activeTab === 'details'
                            }
                            onExpandLyrics={() => handleSelectTab('lyrics')}
                            renderLyrics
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
                            <Lyrics
                                fadeOutNoLyricsMessage={false}
                                onAvailabilityChange={setLyricsAvailability}
                                paused={
                                    isFullscreenActive ||
                                    !effectiveExpanded ||
                                    activeTab !== 'lyrics'
                                }
                                settingsKey="sidebar"
                                showSettings={false}
                                suspended={
                                    isFullscreenActive ||
                                    !effectiveExpanded ||
                                    activeTab !== 'lyrics'
                                }
                            />
                        </div>
                    </>
                )}
            </div>
        </aside>
    );
};
