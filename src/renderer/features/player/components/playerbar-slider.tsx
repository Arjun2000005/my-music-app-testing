import formatDuration from 'format-duration';
import { lazy, Suspense } from 'react';

import { PlayerbarSeekSlider } from './playerbar-seek-slider';
import styles from './playerbar-slider.module.css';

import { ScrobbleStatus } from '/@/renderer/features/player/components/scrobble-status';
import {
    useAppStore,
    useAppStoreActions,
    useFullScreenPlayerStore,
    usePlayerSong,
    usePlayerWholeSeconds,
} from '/@/renderer/store';
import { PlayerbarSliderType, usePlayerbarSlider } from '/@/renderer/store/settings.store';
import { Slider, SliderProps } from '/@/shared/components/slider/slider';
import { Text } from '/@/shared/components/text/text';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';

const PlayerbarWaveform = lazy(() =>
    import('./playerbar-waveform').then((module) => ({
        default: module.PlayerbarWaveform,
    })),
);

export const PlayerbarSlider = () => {
    const currentSong = usePlayerSong();
    const playerbarSlider = usePlayerbarSlider();
    const showTimeRemaining = useAppStore((state) => state.showTimeRemaining);
    const { setShowTimeRemaining } = useAppStoreActions();
    const isPlayerBarHidden = useFullScreenPlayerStore(
        (state) => state.videoExpanded || (state.expanded && state.activeTab === 'lyrics'),
    );

    const songDuration = currentSong?.duration
        ? currentSong.duration > 1000
            ? currentSong.duration / 1000
            : currentSong.duration
        : 0;
    const currentSeconds = usePlayerWholeSeconds(showTimeRemaining && !isPlayerBarHidden);

    const formattedDuration = formatDuration(songDuration * 1000 || 0);
    const remainingSec = Math.max(0, Math.floor(songDuration) - currentSeconds);
    const formattedTimeRemaining = `-${formatDuration(remainingSec * 1000 || 0)}`;

    const isWaveform = playerbarSlider?.type === PlayerbarSliderType.WAVEFORM;

    return (
        <>
            <div className={styles.sliderContainer}>
                <div className={styles.sliderValueWrapper}>
                    <ScrobbleStatus />
                </div>
                <div className={styles.sliderWrapper}>
                    {isWaveform ? (
                        <Suspense
                            fallback={
                                <div
                                    style={{
                                        background: 'var(--theme-colors-surface-filled)',
                                        borderRadius: '9999px',
                                        height: '8px',
                                        width: '100%',
                                    }}
                                />
                            }
                        >
                            <PlayerbarWaveform />
                        </Suspense>
                    ) : (
                        <PlayerbarSeekSlider max={songDuration} min={0} />
                    )}
                </div>
                <div className={styles.sliderValueWrapper}>
                    <Text
                        className={PlaybackSelectors.totalDuration}
                        fw={600}
                        isMuted
                        isNoSelect
                        onClick={(e) => {
                            setShowTimeRemaining(!showTimeRemaining);
                            e.stopPropagation();
                        }}
                        role="button"
                        size="xs"
                        style={{ cursor: 'pointer', userSelect: 'none' }}
                    >
                        {showTimeRemaining ? formattedTimeRemaining : formattedDuration}
                    </Text>
                </div>
            </div>
        </>
    );
};

export const CustomPlayerbarSlider = ({ ...props }: SliderProps) => {
    return (
        <Slider
            classNames={{
                bar: styles.bar,
                label: styles.label,
                root: styles.root,
                thumb: styles.thumb,
            }}
            {...props}
            size={6}
        />
    );
};
