import formatDuration from 'format-duration';
import { useTranslation } from 'react-i18next';

import {
    useAppStore,
    useFullScreenPlayerStore,
    usePlayerWholeSeconds,
    useScrobbleDebugSnapshot,
    useSettingsStore,
} from '/@/renderer/store';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Text } from '/@/shared/components/text/text';
import { PlaybackSelectors } from '/@/shared/constants/playback-selectors';

export const ScrobbleStatus = () => {
    const { t } = useTranslation();
    const scrobbleEnabled = useSettingsStore((state) => state.playback.scrobble.enabled);
    const privateMode = useAppStore((state) => state.privateMode);
    const snapshot = useScrobbleDebugSnapshot();
    const isPlayerBarHidden = useFullScreenPlayerStore(
        (state) => state.videoExpanded || (state.expanded && state.activeTab === 'lyrics'),
    );
    const formattedTime = formatDuration(usePlayerWholeSeconds(!isPlayerBarHidden) * 1000 || 0);

    const isScrobbleSubmitted = scrobbleEnabled && !privateMode && snapshot.submitted;

    return (
        <Group
            align="center"
            aria-label={`${t('player.scrobble')}, ${formattedTime}`}
            fz="xs"
            gap="sm"
            justify="center"
            onClick={(e) => e.stopPropagation()}
            style={{ userSelect: 'none' }}
            wrap="nowrap"
        >
            <Icon
                aria-hidden
                color={isScrobbleSubmitted ? 'primary' : 'transparent'}
                fill={isScrobbleSubmitted ? 'primary' : 'transparent'}
                icon="circle"
                size="0.375rem"
            />
            <Text
                className={PlaybackSelectors.elapsedTime}
                fw={600}
                fz="inherit"
                isMuted
                isNoSelect
                style={{ userSelect: 'none' }}
            >
                {formattedTime}
            </Text>
        </Group>
    );
};
