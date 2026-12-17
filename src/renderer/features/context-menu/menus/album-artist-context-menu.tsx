import { useMemo } from 'react';

import { isEchoArtistFavorite } from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { GetInfoAction } from '/@/renderer/features/context-menu/actions/get-info-action';
import { PlayAction } from '/@/renderer/features/context-menu/actions/play-action';
import { SetFavoriteAction } from '/@/renderer/features/context-menu/actions/set-favorite-action';
import { useCurrentServerId, useShowFavorites } from '/@/renderer/store';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { AlbumArtist, Artist, LibraryItem } from '/@/shared/types/domain-types';

interface AlbumArtistContextMenuProps {
    items: (AlbumArtist | Artist)[];
    type: LibraryItem.ALBUM_ARTIST | LibraryItem.ARTIST;
}

export const AlbumArtistContextMenu = ({ items, type }: AlbumArtistContextMenuProps) => {
    const serverId = useCurrentServerId();
    const showFavorites = useShowFavorites();
    const isEcho = !serverId || serverId === SERVER_ID_ECHO;

    const { ids, isFavorite } = useMemo(() => {
        const ids = items.map((item) => item.id);
        const isFavorite =
            items.length > 0 &&
            items.every((item) =>
                isEcho ? isEchoArtistFavorite(item.id) : Boolean(item.userFavorite),
            );
        return { ids, isFavorite };
    }, [isEcho, items]);

    return (
        <ContextMenu.Content>
            <PlayAction ids={ids} itemType={type} />
            {showFavorites && (
                <>
                    <ContextMenu.Divider />
                    <SetFavoriteAction ids={ids} isFavorite={isFavorite} itemType={type} />
                </>
            )}
            <ContextMenu.Divider />
            <GetInfoAction disabled={items.length === 0} items={items} />
        </ContextMenu.Content>
    );
};
