import clsx from 'clsx';

import styles from './player-bar.module.css';

import { Playerbar } from '/@/renderer/features/player/components/playerbar';
import { usePlayerbarOpenDrawer } from '/@/renderer/store';

export const PlayerBar = ({ className }: { className?: string }) => {
    const playerbarOpenDrawer = usePlayerbarOpenDrawer();

    return (
        <div
            className={clsx(
                {
                    [styles.container]: true,
                    [styles.openDrawer]: playerbarOpenDrawer,
                },
                className,
            )}
            id="player-bar"
        >
            <Playerbar />
        </div>
    );
};
