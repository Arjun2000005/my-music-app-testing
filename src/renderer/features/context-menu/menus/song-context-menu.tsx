import { useMemo } from 'react';

import { isEchoSongFavorite } from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { AddToPlaylistAction } from '/@/renderer/features/context-menu/actions/add-to-playlist-action';
import { DownloadAction } from '/@/renderer/features/context-menu/actions/download-action';
import { GetInfoAction } from '/@/renderer/features/context-menu/actions/get-info-action';
import { GoToAction } from '/@/renderer/features/context-menu/actions/go-to-action';
import { PlayAction } from '/@/renderer/features/context-menu/actions/play-action';
import { SetFavoriteAction } from '/@/renderer/features/context-menu/actions/set-favorite-action';
import { useCurrentServerId } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { LibraryItem, Song } from '/@/shared/types/domain-types';

interface SongContextMenuProps {
    context?: 'local';
    items: Song[];
    onRemove?: (song: Song) => void;
    type: LibraryItem.SONG;
}

export const SongContextMenu = ({ context, items, onRemove }: SongContextMenuProps) => {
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

    if (context === 'local') {
        return (
            <ContextMenu.Content>
                <PlayAction ids={ids} itemType={LibraryItem.SONG} songs={items} />
                <GetInfoAction disabled={items.length === 0} items={items} />
                <ContextMenu.Item
                    leftIcon="delete"
                    onSelect={() => {
                        if (items[0]) {
                            onRemove?.(items[0]);
                        }
                    }}
                >
                    Remove
                </ContextMenu.Item>
            </ContextMenu.Content>
        );
    }

    return (
        <ContextMenu.Content>
            <PlayAction ids={ids} itemType={LibraryItem.SONG} songs={items} />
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
