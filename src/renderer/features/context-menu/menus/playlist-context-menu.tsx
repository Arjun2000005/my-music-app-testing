import { useMemo } from 'react';

import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { DeletePlaylistAction } from '/@/renderer/features/context-menu/actions/delete-playlist-action';
import { EditPlaylistAction } from '/@/renderer/features/context-menu/actions/edit-playlist-action';
import { GetInfoAction } from '/@/renderer/features/context-menu/actions/get-info-action';
import { PlayAction } from '/@/renderer/features/context-menu/actions/play-action';
import { usePermissions } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { LibraryItem, Playlist } from '/@/shared/types/domain-types';

interface PlaylistContextMenuProps {
    context?: 'home';
    items: Playlist[];
    type: LibraryItem.PLAYLIST;
}

export const PlaylistContextMenu = ({ context, items }: PlaylistContextMenuProps) => {
    const { ids } = useMemo(() => {
        const ids = items.map((item) => item.id);
        return { ids };
    }, [items]);

    const { userId, ...permissions } = usePermissions();

    if (context === 'home') {
        return (
            <ContextMenu.Content>
                <PlayAction ids={ids} itemType={LibraryItem.PLAYLIST} />
                <GetInfoAction disabled={items.length === 0} items={items} />
            </ContextMenu.Content>
        );
    }

    const canEditPublic = permissions.playlists.editPublic;

    const includesNonOwnedPublic = items.some((item) => item.public && item.ownerId !== userId);
    const includesRemoteEchoPlaylist = items.some(
        (item) => item._serverId === SERVER_ID_ECHO && !item.id.startsWith('pl_'),
    );

    const canEditPlaylist =
        !includesRemoteEchoPlaylist && (canEditPublic || !includesNonOwnedPublic);
    const canDeletePlaylist =
        !includesRemoteEchoPlaylist && (canEditPublic || !includesNonOwnedPublic);

    return (
        <ContextMenu.Content>
            <PlayAction ids={ids} itemType={LibraryItem.PLAYLIST} />
            <ContextMenu.Divider />
            <EditPlaylistAction disabled={!canEditPlaylist} items={items} />
            <DeletePlaylistAction disabled={!canDeletePlaylist} items={items} />
            <ContextMenu.Divider />
            <GetInfoAction disabled={items.length === 0} items={items} />
        </ContextMenu.Content>
    );
};
