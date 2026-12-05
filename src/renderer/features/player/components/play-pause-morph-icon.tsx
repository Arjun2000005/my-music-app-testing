import { motion } from 'motion/react';

const PLAY_PAUSE_SPRING = {
    damping: 26,
    stiffness: 420,
    type: 'spring',
} as const;

const PAUSE_LEFT_PATH =
    'M 5.3 2.5 L 7.2 2.5 Q 10 2.5 10 5.3 L 10 18.7 Q 10 21.5 7.2 21.5 L 5.3 21.5 Q 2.5 21.5 2.5 18.7 L 2.5 5.3 Q 2.5 2.5 5.3 2.5 Z';
const PAUSE_RIGHT_PATH =
    'M 16.8 2.5 L 18.7 2.5 Q 21.5 2.5 21.5 5.3 L 21.5 18.7 Q 21.5 21.5 18.7 21.5 L 16.8 21.5 Q 14 21.5 14 18.7 L 14 5.3 Q 14 2.5 16.8 2.5 Z';

const PLAY_LEFT_PATH =
    'M 6.8 3.51 L 13.5 7.14 Q 13.5 7.14 13.5 7.14 L 13.5 16.86 Q 13.5 16.86 13.5 16.86 L 6.8 20.49 Q 4 22 4 18.8 L 4 5.2 Q 4 2 6.8 3.51 Z';
const PLAY_RIGHT_PATH =
    'M 12.7 6.7 L 19.8 10.54 Q 21.7 11.57 21.7 12 L 21.7 12 Q 21.7 12.43 19.8 13.46 L 12.7 17.3 Q 12.7 17.3 12.7 17.3 L 12.7 6.7 Q 12.7 6.7 12.7 6.7 Z';

/** Animated spring-morphed play/pause icon shared by fullscreen lyrics and video controls. */
export const PlayPauseMorphIcon = ({ playing, size = 42 }: { playing: boolean; size?: number }) => (
    <motion.svg
        animate={{ x: playing ? 0 : 1 }}
        aria-hidden="true"
        fill="currentColor"
        height={size}
        initial={false}
        stroke="none"
        transition={PLAY_PAUSE_SPRING}
        viewBox="0 0 24 24"
        width={size}
    >
        <motion.path
            animate={{ d: playing ? PAUSE_LEFT_PATH : PLAY_LEFT_PATH }}
            initial={false}
            transition={PLAY_PAUSE_SPRING}
        />
        <motion.path
            animate={{ d: playing ? PAUSE_RIGHT_PATH : PLAY_RIGHT_PATH }}
            initial={false}
            transition={PLAY_PAUSE_SPRING}
        />
    </motion.svg>
);
