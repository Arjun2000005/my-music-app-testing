import clsx from 'clsx';
import { useTranslation } from 'react-i18next';

import styles from './center-controls.module.css';

import { PlayPauseMorphIcon } from '/@/renderer/features/player/components/play-pause-morph-icon';
import { PlayerbarSlider } from '/@/renderer/features/player/components/playerbar-slider';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    useIsPlayingRadio,
    useIsRadioActive,
    useRadioControls,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import {
    usePlayerRepeat,
    usePlayerShuffle,
    usePlayerSongProperties,
    usePlayerStatus,
    useSkipButtons,
} from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';
import { PlayerRepeat, PlayerShuffle, PlayerStatus } from '/@/shared/types/types';

export const CenterControls = () => {
    const skip = useSkipButtons();

    const isRadioActive = useIsRadioActive();

    if (isRadioActive) {
        return (
            <div className={styles.controlsContainer}>
                <div className={styles.buttonsContainer}>
                    <ShuffleButton disabled={isRadioActive} />
                    <PreviousButton disabled={isRadioActive} />
                    {skip?.enabled && <SkipBackwardButton disabled={isRadioActive} />}
                    <RadioCenterPlayButton />
                    {skip?.enabled && <SkipForwardButton disabled={isRadioActive} />}
                    <NextButton disabled={isRadioActive} />
                    <RepeatButton disabled={isRadioActive} />
                </div>
            </div>
        );
    }

    return (
        <>
            <div className={styles.controlsContainer}>
                <div className={styles.buttonsContainer}>
                    <ShuffleButton />
                    <PreviousButton />
                    {skip?.enabled && <SkipBackwardButton />}
                    <CenterPlayButton />
                    {skip?.enabled && <SkipForwardButton />}
                    <NextButton />
                    <RepeatButton />
                </div>
            </div>
            <PlayerbarSlider />
        </>
    );
};

const RadioCenterPlayButton = ({ disabled }: { disabled?: boolean }) => {
    const { t } = useTranslation();
    const { currentStreamUrl } = useRadioPlayer();
    const isPlayingRadio = useIsPlayingRadio();
    const { pause, play } = useRadioControls();

    const handleClick = () => {
        if (isPlayingRadio) {
            pause();
        } else if (currentStreamUrl) {
            play();
        }
    };

    const label = isPlayingRadio ? t('player.pause') : t('player.play');

    return (
        <Tooltip label={label} openDelay={0}>
            <button
                aria-label={label}
                className={clsx(
                    styles.controlButton,
                    styles.controlButtonPlay,
                    isPlayingRadio
                        ? PlaybackSelectors.playerStatePlaying
                        : PlaybackSelectors.playerStatePaused,
                )}
                disabled={disabled || !currentStreamUrl}
                onClick={(e) => {
                    e.stopPropagation();
                    handleClick();
                }}
                type="button"
            >
                <PlayPauseMorphIcon playing={isPlayingRadio} size={26} />
            </button>
        </Tooltip>
    );
};

const ShuffleButton = ({ disabled }: { disabled?: boolean }) => {
    const { t } = useTranslation();
    const shuffle = usePlayerShuffle();
    const { toggleShuffle } = usePlayer();
    const isActive = shuffle !== PlayerShuffle.NONE;
    const label = isActive ? t('player.shuffle') : t('player.shuffle', { context: 'off' });

    return (
        <Tooltip label={label} openDelay={0}>
            <button
                aria-label={label}
                aria-pressed={isActive}
                className={clsx(
                    styles.controlButton,
                    styles.controlButtonSecondary,
                    isActive && styles.controlButtonActive,
                )}
                disabled={disabled}
                onClick={(e) => {
                    e.stopPropagation();
                    toggleShuffle();
                }}
                type="button"
            >
                <Icon icon="mediaShuffle" size={18} />
            </button>
        </Tooltip>
    );
};

const PreviousButton = ({ disabled }: { disabled?: boolean }) => {
    const { t } = useTranslation();
    const { mediaPrevious } = usePlayer();

    return (
        <Tooltip
            label={
                <Stack gap="xs" justify="center">
                    <Text fw={500} ta="center">
                        {t('player.previous')}
                    </Text>
                    <Text fw={500} isMuted size="xs" ta="center">
                        {t('player.previousAlbum')}
                    </Text>
                </Stack>
            }
            openDelay={0}
        >
            <button
                aria-label={t('player.previous')}
                className={styles.controlButton}
                disabled={disabled}
                onClick={(e) => {
                    e.stopPropagation();
                    mediaPrevious(e.altKey);
                }}
                type="button"
            >
                <Icon icon="linerPrevious" size={20} />
            </button>
        </Tooltip>
    );
};

const SkipBackwardButton = ({ disabled }: { disabled?: boolean }) => {
    const { t } = useTranslation();
    const { mediaSkipBackward } = usePlayer();
    const label = t('player.skip', { context: 'back' });

    return (
        <Tooltip label={label} openDelay={0}>
            <button
                aria-label={label}
                className={styles.controlButton}
                disabled={disabled}
                onClick={(e) => {
                    e.stopPropagation();
                    mediaSkipBackward();
                }}
                type="button"
            >
                <Icon icon="mediaStepBackward" size={19} />
            </button>
        </Tooltip>
    );
};

const CenterPlayButton = ({ disabled }: { disabled?: boolean }) => {
    const { t } = useTranslation();
    const { id: currentSongId } = usePlayerSongProperties(['id']) ?? {};
    const status = usePlayerStatus();
    const { mediaTogglePlayPause } = usePlayer();
    const isPlaying = status === PlayerStatus.PLAYING;
    const label = isPlaying ? t('player.pause') : t('player.play');

    return (
        <Tooltip label={label} openDelay={0}>
            <button
                aria-label={label}
                className={clsx(
                    styles.controlButton,
                    styles.controlButtonPlay,
                    isPlaying
                        ? PlaybackSelectors.playerStatePlaying
                        : PlaybackSelectors.playerStatePaused,
                )}
                disabled={disabled || currentSongId === undefined}
                onClick={(e) => {
                    e.stopPropagation();
                    mediaTogglePlayPause();
                }}
                type="button"
            >
                <PlayPauseMorphIcon playing={isPlaying} size={26} />
            </button>
        </Tooltip>
    );
};

const SkipForwardButton = ({ disabled }: { disabled?: boolean }) => {
    const { t } = useTranslation();
    const { mediaSkipForward } = usePlayer();
    const label = t('player.skip', { context: 'forward' });

    return (
        <Tooltip label={label} openDelay={0}>
            <button
                aria-label={label}
                className={styles.controlButton}
                disabled={disabled}
                onClick={(e) => {
                    e.stopPropagation();
                    mediaSkipForward();
                }}
                type="button"
            >
                <Icon icon="mediaStepForward" size={19} />
            </button>
        </Tooltip>
    );
};

const NextButton = ({ disabled }: { disabled?: boolean }) => {
    const { t } = useTranslation();
    const { mediaNext } = usePlayer();

    return (
        <Tooltip
            label={
                <Stack gap="xs" justify="center">
                    <Text fw={500} ta="center">
                        {t('player.next')}
                    </Text>
                    <Text fw={500} isMuted size="xs" ta="center">
                        {t('player.nextAlbum')}
                    </Text>
                </Stack>
            }
            openDelay={0}
        >
            <button
                aria-label={t('player.next')}
                className={styles.controlButton}
                disabled={disabled}
                onClick={(e) => {
                    e.stopPropagation();
                    mediaNext(e.altKey);
                }}
                type="button"
            >
                <Icon icon="linerNext" size={20} />
            </button>
        </Tooltip>
    );
};

const RepeatButton = ({ disabled }: { disabled?: boolean }) => {
    const { t } = useTranslation();
    const repeat = usePlayerRepeat();
    const { toggleRepeat } = usePlayer();
    const isActive = repeat !== PlayerRepeat.NONE;
    const label =
        repeat === PlayerRepeat.NONE
            ? t('player.repeat', { context: 'off' })
            : repeat === PlayerRepeat.ALL
              ? t('player.repeat', { context: 'all' })
              : t('player.repeat', { context: 'one' });

    return (
        <Tooltip label={label} openDelay={0}>
            <button
                aria-label={label}
                aria-pressed={isActive}
                className={clsx(
                    styles.controlButton,
                    styles.controlButtonSecondary,
                    isActive && styles.controlButtonActive,
                )}
                disabled={disabled}
                onClick={(e) => {
                    e.stopPropagation();
                    toggleRepeat();
                }}
                type="button"
            >
                <Icon
                    icon={repeat === PlayerRepeat.ONE ? 'mediaRepeatOne' : 'mediaRepeat'}
                    size={18}
                />
            </button>
        </Tooltip>
    );
};
