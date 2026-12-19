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
                    {skip?.enabled && (
                        <SkipBackwardButton
                            disabled={isRadioActive}
                            seconds={skip.skipBackwardSeconds}
                        />
                    )}
                    <PreviousButton disabled={isRadioActive} />
                    <RadioCenterPlayButton />
                    <NextButton disabled={isRadioActive} />
                    {skip?.enabled && (
                        <SkipForwardButton
                            disabled={isRadioActive}
                            seconds={skip.skipForwardSeconds}
                        />
                    )}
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
                    {skip?.enabled && <SkipBackwardButton seconds={skip.skipBackwardSeconds} />}
                    <PreviousButton />
                    <CenterPlayButton />
                    <NextButton />
                    {skip?.enabled && <SkipForwardButton seconds={skip.skipForwardSeconds} />}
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

const SkipIcon = ({ direction, seconds }: { direction: 'back' | 'forward'; seconds: number }) => {
    const text = String(Math.max(0, Math.round(seconds)));
    const fontSize = text.length >= 3 ? 6.8 : text.length === 2 ? 7.8 : 9;

    return (
        <svg
            aria-hidden="true"
            className={styles.skipIcon}
            fill="none"
            height={21}
            viewBox="0 0 24 24"
            width={21}
        >
            {direction === 'back' ? (
                <>
                    <path
                        d="M5.5 12a7.5 7.5 0 1 0 2.2-5.3L5.5 8.9"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="1.9"
                    />
                    <path
                        d="M5.5 4.8v4.1h4.1"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="1.9"
                    />
                </>
            ) : (
                <>
                    <path
                        d="M18.5 12a7.5 7.5 0 1 1-2.2-5.3l2.2 2.2"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="1.9"
                    />
                    <path
                        d="M18.5 4.8v4.1h-4.1"
                        stroke="currentColor"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="1.9"
                    />
                </>
            )}
            <text
                dominantBaseline="central"
                fill="currentColor"
                fontSize={fontSize}
                fontWeight="700"
                textAnchor="middle"
                x="12"
                y="13"
            >
                {text}
            </text>
        </svg>
    );
};

const SkipBackwardButton = ({
    disabled,
    seconds = 5,
}: {
    disabled?: boolean;
    seconds?: number;
}) => {
    const { t } = useTranslation();
    const { mediaSkipBackward } = usePlayer();
    const label = `${t('player.skip', { context: 'back' })} ${seconds}s`;

    return (
        <Tooltip label={label} openDelay={0}>
            <button
                aria-label={label}
                className={clsx(styles.controlButton, styles.controlButtonSkip)}
                disabled={disabled}
                onClick={(e) => {
                    e.stopPropagation();
                    mediaSkipBackward();
                }}
                type="button"
            >
                <SkipIcon direction="back" seconds={seconds} />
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

const SkipForwardButton = ({
    disabled,
    seconds = 10,
}: {
    disabled?: boolean;
    seconds?: number;
}) => {
    const { t } = useTranslation();
    const { mediaSkipForward } = usePlayer();
    const label = `${t('player.skip', { context: 'forward' })} ${seconds}s`;

    return (
        <Tooltip label={label} openDelay={0}>
            <button
                aria-label={label}
                className={clsx(styles.controlButton, styles.controlButtonSkip)}
                disabled={disabled}
                onClick={(e) => {
                    e.stopPropagation();
                    mediaSkipForward();
                }}
                type="button"
            >
                <SkipIcon direction="forward" seconds={seconds} />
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
