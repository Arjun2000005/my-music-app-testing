import clsx from 'clsx';
import isElectron from 'is-electron';

import styles from './default-layout.module.css';

import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { FullScreenOverlay } from '/@/renderer/layouts/default-layout/full-screen-overlay';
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
    const isVideoFullScreen = useFullScreenPlayerStore(
        (state) => !shell && state.videoExpanded && Boolean(currentSong?._isVideo),
    );
    const isLyricsFullScreen = useFullScreenPlayerStore(
        (state) => !shell && state.expanded && state.activeTab === 'lyrics',
    );
    const chromeClassName = isVideoFullScreen
        ? styles.chromeHidden
        : isLyricsFullScreen
          ? styles.chromeCovered
          : undefined;

    return (
        <>
            <div
                className={clsx(styles.layout, {
                    [styles.lyricsFullscreen]: isVideoFullScreen,
                    [styles.macos]: windowBarStyle === Platform.MACOS,
                    [styles.windows]: windowBarStyle === Platform.WINDOWS,
                })}
                id="default-layout"
            >
                <WindowBar className={chromeClassName} />
                <MainContent
                    playerBar={<PlayerBar className={chromeClassName} floating />}
                    shell={shell}
                />
                {!shell && <FullScreenOverlay />}
            </div>
            <ContextMenuController.Root />
        </>
    );
};
