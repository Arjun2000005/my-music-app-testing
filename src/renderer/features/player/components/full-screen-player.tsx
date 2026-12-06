import clsx from 'clsx';
import { motion, Variants } from 'motion/react';
import { memo, ReactNode, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router';

import styles from './full-screen-player.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { type LyricsAvailabilityStatus } from '/@/renderer/features/lyrics/lyrics';
import { AppleMusicBackground } from '/@/renderer/features/player/components/apple-music-background';
import { FullScreenPlayerImage } from '/@/renderer/features/player/components/full-screen-player-image';
import { FullScreenPlayerQueue } from '/@/renderer/features/player/components/full-screen-player-queue';
import { SharedFullscreenPlayerSettings } from '/@/renderer/features/player/components/shared-full-screen-player-settings';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { useFastAverageColor } from '/@/renderer/hooks';
import {
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
    usePlaybackSettings,
    usePlayerSong,
} from '/@/renderer/store';
import { Group } from '/@/shared/components/group/group';
import { LibraryItem } from '/@/shared/types/domain-types';

const mainBackground = 'var(--theme-colors-background)';

const containerVariants: Variants = {
    closed: {
        transition: {
            duration: 0.5,
            ease: 'easeOut',
        },
        y: '100%',
    },
    open: (custom) => {
        const { background, dynamicBackground } = custom;
        return {
            backgroundColor: dynamicBackground ? 'transparent' : background || mainBackground,
            transition: {
                delay: 0.1,
                duration: 0.5,
                ease: 'easeOut',
            },
            y: 0,
        };
    },
};

interface PlayerContainerProps {
    children: ReactNode;
    dynamicBackground: boolean | undefined;
    opacity: number;
}

const PlayerContainer = memo(({ children, dynamicBackground, opacity }: PlayerContainerProps) => {
    const currentSong = usePlayerSong();
    const isRadioActive = useIsRadioActive();
    const { currentStationArt: currentRadioStationArt } = useRadioPlayer();

    const imageId = isRadioActive ? currentRadioStationArt?.imageId : currentSong?.imageId;
    const currentImageUrl = isRadioActive
        ? currentRadioStationArt?.imageUrl
        : currentSong?.imageUrl;

    const imageUrl = useItemImageUrl({
        id: dynamicBackground ? undefined : imageId || undefined,
        imageUrl: dynamicBackground ? undefined : currentImageUrl,
        itemType: LibraryItem.SONG,
        type: 'itemCard',
    });
    const { background } = useFastAverageColor({
        algorithm: 'dominant',
        src: imageUrl,
        srcLoaded: !dynamicBackground,
    });

    return (
        <motion.div
            animate="open"
            className={styles.container}
            custom={{ background, dynamicBackground }}
            exit="closed"
            initial="closed"
            transition={{ duration: 2 }}
            variants={containerVariants}
        >
            <AppleMusicBackground dynamicBackground={dynamicBackground} opacity={opacity} />
            {children}
        </motion.div>
    );
});

PlayerContainer.displayName = 'PlayerContainer';

export const FullScreenPlayer = () => {
    const activeTab = useFullScreenPlayerStore((state) => state.activeTab);
    const dynamicBackground = useFullScreenPlayerStore((state) => state.dynamicBackground);
    const opacity = useFullScreenPlayerStore((state) => state.opacity);
    const { setStore } = useFullScreenPlayerStoreActions();
    const { webAudio } = usePlaybackSettings();
    const [hasLyricsPanel, setHasLyricsPanel] = useState(true);

    useLayoutEffect(() => {
        if (activeTab !== 'lyrics') {
            setHasLyricsPanel(true);
        }
    }, [activeTab]);

    const handleLyricsAvailabilityChange = useCallback((status: LyricsAvailabilityStatus) => {
        // Keep the current layout during background fetches so consecutive tracks do not jump.
        if (status === 'available') {
            setHasLyricsPanel(true);
        } else if (status === 'none') {
            setHasLyricsPanel(false);
        }
    }, []);

    const showSidePanel =
        activeTab === 'queue' ||
        activeTab === 'related' ||
        (activeTab === 'lyrics' && hasLyricsPanel) ||
        (activeTab === 'visualizer' && webAudio);

    const isRadioActive = useIsRadioActive();
    const { isPlaying: isRadioPlaying } = useRadioPlayer();

    const isPlayingRadio = isRadioActive && isRadioPlaying;
    const effectiveDynamicBackground = dynamicBackground && !isPlayingRadio;

    const location = useLocation();
    const isOpenedRef = useRef<boolean | null>(null);

    useLayoutEffect(() => {
        if (isOpenedRef.current !== null) {
            setStore({ expanded: false });
        }

        isOpenedRef.current = true;
    }, [location, setStore]);

    return (
        <PlayerContainer dynamicBackground={effectiveDynamicBackground} opacity={opacity}>
            <Group
                className="full-screen-player-controls-container"
                gap="sm"
                p="0.5rem"
                pos="absolute"
                style={{
                    background: `rgb(var(--theme-colors-background-transparent))`,
                    left: 0,
                    top: 0,
                }}
            >
                <SharedFullscreenPlayerSettings showListConfig={false} />
            </Group>
            <div className={styles.responsiveContainer}>
                <div
                    className={clsx(styles.imageColumn, {
                        [styles.imageColumnFull]: !showSidePanel,
                    })}
                >
                    <FullScreenPlayerImage layout={showSidePanel ? 'vertical' : 'horizontal'} />
                </div>
                <FullScreenPlayerQueue
                    isPanelVisible={showSidePanel}
                    onLyricsAvailabilityChange={handleLyricsAvailabilityChange}
                />
            </div>
        </PlayerContainer>
    );
};
