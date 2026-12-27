import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';

import styles from './player-bar.module.css';

import { Playerbar } from '/@/renderer/features/player/components/playerbar';
import { usePlayerbarOpenDrawer, useVisualEffects } from '/@/renderer/store';

interface PlayerBarProps {
    className?: string;
    floating?: boolean;
    visible?: boolean;
}

const SLIDE_SETTLE_MS = 400;

export const PlayerBar = ({ className, floating, visible = true }: PlayerBarProps) => {
    const playerbarOpenDrawer = usePlayerbarOpenDrawer();
    const visualEffects = useVisualEffects();
    const prevVisibleRef = useRef(visible);
    const [isSliding, setIsSliding] = useState(false);

    useEffect(() => {
        if (prevVisibleRef.current === visible) {
            return undefined;
        }
        prevVisibleRef.current = visible;
        setIsSliding(true);
        const timer = setTimeout(() => {
            setIsSliding(false);
        }, SLIDE_SETTLE_MS);
        return () => clearTimeout(timer);
    }, [visible]);

    return (
        <div
            aria-hidden={!visible}
            className={clsx(
                {
                    [styles.container]: true,
                    [styles.floating]: floating,
                    [styles.hidden]: !visible,
                    [styles.noBlur]: floating && !visualEffects,
                    [styles.openDrawer]: playerbarOpenDrawer,
                    [styles.sliding]: floating && isSliding,
                },
                className,
            )}
            id="player-bar"
        >
            <Playerbar />
        </div>
    );
};
