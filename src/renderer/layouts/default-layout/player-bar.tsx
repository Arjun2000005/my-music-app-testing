import clsx from 'clsx';

import styles from './player-bar.module.css';

import { Playerbar } from '/@/renderer/features/player/components/playerbar';
import { usePlayerbarOpenDrawer } from '/@/renderer/store';

interface PlayerBarProps {
    className?: string;
    floating?: boolean;
}

export const PlayerBar = ({ className, floating }: PlayerBarProps) => {
    const playerbarOpenDrawer = usePlayerbarOpenDrawer();

    return (
        <div
            className={clsx(
                {
                    [styles.container]: true,
                    [styles.floating]: floating,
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
