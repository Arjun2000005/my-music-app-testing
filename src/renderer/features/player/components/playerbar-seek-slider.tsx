import { PillSeekSlider } from './pill-seek-slider';

import { useFullScreenPlayerStore } from '/@/renderer/store';

interface PlayerbarSeekSliderProps {
    max: number;
    min: number;
}

export const PlayerbarSeekSlider = ({ max }: PlayerbarSeekSliderProps) => {
    const isPlayerBarHidden = useFullScreenPlayerStore(
        (state) => state.videoExpanded || (state.expanded && state.activeTab === 'lyrics'),
    );

    return (
        <PillSeekSlider
            appearance="theme"
            maxDurationSec={max}
            size="bar"
            suspended={isPlayerBarHidden}
        />
    );
};
