import clsx from 'clsx';
import { AnimatePresence, motion, Variants } from 'motion/react';
import { lazy, memo, Suspense } from 'react';

import styles from './full-screen-player-queue.module.css';

import { Lyrics, type LyricsAvailabilityStatus } from '/@/renderer/features/lyrics/lyrics';
import { PlayQueue } from '/@/renderer/features/now-playing/components/play-queue';
import { FullScreenSimilarSongs } from '/@/renderer/features/player/components/full-screen-similar-songs';
import { useListSettings, usePlaybackSettings, useSettingsStore } from '/@/renderer/store';
import { useFullScreenPlayerStore } from '/@/renderer/store/full-screen-player.store';
import { ItemListKey } from '/@/shared/types/types';

const AudioMotionAnalyzerVisualizer = lazy(() =>
    import('../../visualizer/components/audiomotionanalyzer/visualizer').then((module) => ({
        default: module.Visualizer,
    })),
);

const ButterchurnVisualizer = lazy(() =>
    import('../../visualizer/components/butternchurn/visualizer').then((module) => ({
        default: module.Visualizer,
    })),
);

const isDesktopPanelOpen = (activeTab: string, webAudio: boolean) =>
    activeTab === 'queue' ||
    activeTab === 'related' ||
    activeTab === 'lyrics' ||
    (activeTab === 'visualizer' && webAudio);

const moduleContentVariants: Variants = {
    animate: {
        opacity: 1,
        transition: {
            duration: 0.2,
            ease: [0.22, 1, 0.36, 1],
        },
        x: 0,
    },
    exit: {
        opacity: 0,
        transition: {
            duration: 0.16,
            ease: 'easeOut',
        },
        x: '4%',
    },
    initial: {
        opacity: 0,
        x: '4%',
    },
};

interface FullScreenPlayerQueueProps {
    isActive?: boolean;
    isPanelVisible?: boolean;
    isPaused?: boolean;
    onLyricsAvailabilityChange?: (status: LyricsAvailabilityStatus) => void;
}

export const FullScreenPlayerQueue = memo(
    ({
        isActive = true,
        isPanelVisible,
        isPaused = false,
        onLyricsAvailabilityChange,
    }: FullScreenPlayerQueueProps) => {
        const activeTab = useFullScreenPlayerStore((state) => state.activeTab);
        const { webAudio } = usePlaybackSettings();
        const visualizerType = useSettingsStore((store) => store.visualizer.type);
        const { table } = useListSettings(ItemListKey.FULL_SCREEN) || {};
        const queueContainerClassName = clsx(styles.queueContainer, {
            [styles.queueContainerFadeTopBottom]: !table?.enableHeader,
        });
        const isPanelOpen = isPanelVisible ?? isDesktopPanelOpen(activeTab, webAudio);
        const isCollapsed = !isPanelOpen;

        return (
            <div
                aria-hidden={isCollapsed}
                className={clsx(styles.gridContainer, 'full-screen-player-queue-container', {
                    [styles.gridContainerCollapsed]: isCollapsed,
                })}
            >
                <AnimatePresence initial={false} mode="wait">
                    {activeTab === 'queue' ? (
                        <motion.div
                            animate="animate"
                            className={queueContainerClassName}
                            exit="exit"
                            initial="initial"
                            key="queue"
                            variants={moduleContentVariants}
                        >
                            <PlayQueue
                                enableScrollShadow={false}
                                listKey={ItemListKey.FULL_SCREEN}
                                searchTerm={undefined}
                            />
                        </motion.div>
                    ) : activeTab === 'related' ? (
                        <motion.div
                            animate="animate"
                            className={queueContainerClassName}
                            exit="exit"
                            initial="initial"
                            key="related"
                            variants={moduleContentVariants}
                        >
                            <FullScreenSimilarSongs />
                        </motion.div>
                    ) : activeTab === 'lyrics' ? (
                        <motion.div
                            animate="animate"
                            className={styles.moduleContent}
                            exit="exit"
                            initial="initial"
                            key="lyrics"
                            variants={moduleContentVariants}
                        >
                            <Lyrics
                                fadeOutNoLyricsMessage={false}
                                onAvailabilityChange={onLyricsAvailabilityChange}
                                paused={isCollapsed || isPaused}
                                showSettings={false}
                                suspended={!isActive}
                            />
                        </motion.div>
                    ) : activeTab === 'visualizer' && webAudio ? (
                        <motion.div
                            animate="animate"
                            className={styles.moduleContent}
                            exit="exit"
                            initial="initial"
                            key="visualizer"
                            variants={moduleContentVariants}
                        >
                            <Suspense fallback={<></>}>
                                {visualizerType === 'butterchurn' ? (
                                    <ButterchurnVisualizer />
                                ) : (
                                    <AudioMotionAnalyzerVisualizer />
                                )}
                            </Suspense>
                        </motion.div>
                    ) : null}
                </AnimatePresence>
            </div>
        );
    },
);

FullScreenPlayerQueue.displayName = 'FullScreenPlayerQueue';
