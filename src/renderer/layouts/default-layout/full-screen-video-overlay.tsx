import { AnimatePresence } from 'motion/react';

import { FullScreenVideoPlayer } from '/@/renderer/features/player/components/full-screen-video-player';
import { useFullScreenPlayerStore, usePlayerSong } from '/@/renderer/store';

export const FullScreenVideoOverlay = () => {
    const videoExpanded = useFullScreenPlayerStore((state) => state.videoExpanded);
    const currentSong = usePlayerSong();

    return (
        <AnimatePresence initial={false}>
            {videoExpanded && currentSong?._isVideo && <FullScreenVideoPlayer />}
        </AnimatePresence>
    );
};
