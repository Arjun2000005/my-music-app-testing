import clsx from 'clsx';

import styles from './player-bar.module.css';

import { Playerbar } from '/@/renderer/features/player/components/playerbar';
import { usePlayerbarOpenDrawer, useVisualEffects } from '/@/renderer/store';

interface PlayerBarProps {
    className?: string;
    floating?: boolean;
}

export const PlayerBar = ({ className, floating }: PlayerBarProps) => {
    const playerbarOpenDrawer = usePlayerbarOpenDrawer();
    const visualEffects = useVisualEffects();

    return (
        <div
            className={clsx(
                {
                    [styles.container]: true,
                    [styles.floating]: floating,
                    [styles.noBlur]: floating && !visualEffects,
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
