import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { usePlayer } from '/@/renderer/features/player/context/player-context';
import { useCurrentServerId, usePlayButtonBehavior } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { LibraryItem, Song } from '/@/shared/types/domain-types';

interface PlayActionProps {
    ids: string[];
    itemType: LibraryItem;
    songs?: Song[];
}

export const PlayAction = ({ ids, itemType, songs }: PlayActionProps) => {
    const { t } = useTranslation();
    const player = usePlayer();
    const serverId = useCurrentServerId();
    const playButtonBehavior = usePlayButtonBehavior();

    const handlePlay = useCallback(() => {
        if (ids.length === 0 || !serverId) return;

        if (
            itemType === LibraryItem.SONG ||
            itemType === LibraryItem.PLAYLIST_SONG ||
            itemType === LibraryItem.QUEUE_SONG
        ) {
            player.addToQueueByData(songs || [], playButtonBehavior);
        } else {
            player.addToQueueByFetch(serverId, ids, itemType, playButtonBehavior);
        }
    }, [ids, itemType, playButtonBehavior, player, serverId, songs]);

    if (ids.length === 0) return null;

    return (
        <ContextMenu.Item leftIcon="mediaPlay" onSelect={handlePlay}>
            {t('player.play')}
        </ContextMenu.Item>
    );
};
