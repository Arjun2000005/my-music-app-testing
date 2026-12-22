import { useMemo } from 'react';

import { isEchoSongFavorite } from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { AddToPlaylistAction } from '/@/renderer/features/context-menu/actions/add-to-playlist-action';
import { DownloadAction } from '/@/renderer/features/context-menu/actions/download-action';
import { GetInfoAction } from '/@/renderer/features/context-menu/actions/get-info-action';
import { GoToAction } from '/@/renderer/features/context-menu/actions/go-to-action';
import { MoveQueueItemsAction } from '/@/renderer/features/context-menu/actions/move-queue-items-action';
import { PlayAction } from '/@/renderer/features/context-menu/actions/play-action';
import { RemoveFromQueueAction } from '/@/renderer/features/context-menu/actions/remove-from-queue-action';
import { SetFavoriteAction } from '/@/renderer/features/context-menu/actions/set-favorite-action';
import { ShuffleItemsAction } from '/@/renderer/features/context-menu/actions/shuffle-items-action';
import { useCurrentServerId } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { LibraryItem, QueueSong } from '/@/shared/types/domain-types';

interface QueueContextMenuProps {
    items: QueueSong[];
}

export const QueueContextMenu = ({ items }: QueueContextMenuProps) => {
    const serverId = useCurrentServerId();
    const isEcho = !serverId || serverId === SERVER_ID_ECHO;

    const { ids, isFavorite } = useMemo(() => {
        const ids = items.map((item) => item.id);
        const isFavorite =
            items.length > 0 &&
            items.every((item) =>
                isEcho ? isEchoSongFavorite(item.id) : Boolean(item.userFavorite),
            );
        return { ids, isFavorite };
    }, [isEcho, items]);

    return (
        <ContextMenu.Content>
            <RemoveFromQueueAction items={items} />
            <ContextMenu.Divider />
            <PlayAction ids={ids} itemType={LibraryItem.SONG} songs={items} />
            <MoveQueueItemsAction items={items} />
            <ShuffleItemsAction items={items} />
            <ContextMenu.Divider />
            <AddToPlaylistAction items={ids} itemType={LibraryItem.SONG} />
            <ContextMenu.Divider />
            <SetFavoriteAction ids={ids} isFavorite={isFavorite} itemType={LibraryItem.SONG} />
            <ContextMenu.Divider />
            <DownloadAction ids={ids} />
            <ContextMenu.Divider />
            <GoToAction items={items} />
            <GetInfoAction disabled={items.length === 0} items={items} />
        </ContextMenu.Content>
    );
};
