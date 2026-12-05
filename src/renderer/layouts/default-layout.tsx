import clsx from 'clsx';
import isElectron from 'is-electron';

import styles from './default-layout.module.css';

import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { MainContent } from '/@/renderer/layouts/default-layout/main-content';
import { PlayerBar } from '/@/renderer/layouts/default-layout/player-bar';
import { WindowBar } from '/@/renderer/layouts/window-bar';
import { useFullScreenPlayerStore, usePlayerSong } from '/@/renderer/store';
import { useSettingsStore, useWindowBarStyle } from '/@/renderer/store/settings.store';
import { Platform, PlayerType } from '/@/shared/types/types';

if (!isElectron()) {
    useSettingsStore.getState().actions.setSettings({
        playback: {
            type: PlayerType.WEB,
        },
    });
}

interface DefaultLayoutProps {
    shell?: boolean;
}

export const DefaultLayout = ({ shell }: DefaultLayoutProps) => {
    const windowBarStyle = useWindowBarStyle();
    const currentSong = usePlayerSong();
    const isOverlayFullScreen = useFullScreenPlayerStore(
        (state) =>
            !shell &&
            ((state.videoExpanded && Boolean(currentSong?._isVideo)) ||
                (state.expanded && state.activeTab === 'lyrics')),
    );
    const chromeHiddenClass = isOverlayFullScreen ? styles.chromeHidden : undefined;

    return (
        <>
            <div
                className={clsx(styles.layout, {
                    [styles.lyricsFullscreen]: isOverlayFullScreen,
                    [styles.macos]: windowBarStyle === Platform.MACOS,
                    [styles.windows]: windowBarStyle === Platform.WINDOWS,
                })}
                id="default-layout"
            >
                <WindowBar className={chromeHiddenClass} />
                <MainContent shell={shell} />
                <PlayerBar className={chromeHiddenClass} />
            </div>
            <ContextMenuController.Root />
        </>
    );
};
