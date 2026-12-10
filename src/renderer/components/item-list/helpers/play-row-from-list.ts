import { ItemListStateActions } from '/@/renderer/components/item-list/helpers/item-list-state';
import { PlaybackContextInput } from '/@/renderer/features/player/engine/playback-context';
import {
    Album,
    AlbumArtist,
    Artist,
    LibraryItem,
    Playlist,
    Song,
} from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

type PlayableArtistItem = AlbumArtist | Artist;

interface PlayerQueueByDataActions {
    addToQueueByData: (
        data: Song[],
        type: Play,
        playSongId?: string,
        contextPlaylistId?: null | string,
        skipConfirmation?: boolean,
        playbackContext?: PlaybackContextInput,
    ) => void;
}

interface PlayerQueueByFetchActions {
    addToQueueByFetch: (
        serverId: string,
        ids: string[],
        itemType: LibraryItem,
        playType: Play,
    ) => void;
}

export const playSongFromItemListControl = ({
    index,
    internalState,
    item,
    meta,
    playbackContext,
    player,
}: {
    index?: number;
    internalState?: ItemListStateActions;
    item: Song;
    meta?: Record<string, unknown>;
    playbackContext?: PlaybackContextInput;
    player: PlayerQueueByDataActions;
}) => {
    const playType = (meta?.playType as Play) || Play.NOW;
    const singleSongOnly = meta?.singleSongOnly === true;
    const isOrderedCollectionContext =
        playbackContext?.type === 'album' || playbackContext?.type === 'playlist';
    const shouldQueueCollection =
        isOrderedCollectionContext && (playType === Play.NOW || playType === Play.SHUFFLE);

    if (singleSongOnly && !shouldQueueCollection) {
        const resolvedContext: PlaybackContextInput | undefined = playbackContext ?? {
            contextId: item.id,
            contextName: item.name,
            seedSongId: item.id,
            type: 'song',
        };
        player.addToQueueByData([item], playType, item.id, undefined, undefined, resolvedContext);
        return;
    }

    const items = internalState?.getData() as Song[];

    if (index !== undefined && items) {
        player.addToQueueByData(items, playType, item.id, undefined, undefined, playbackContext);
        return;
    }

    if (shouldQueueCollection) {
        player.addToQueueByData([item], playType, item.id, undefined, undefined, playbackContext);
    }
};

export const playAlbumFromItemListControl = ({
    album,
    meta,
    player,
}: {
    album: Album;
    meta?: Record<string, unknown>;
    player: PlayerQueueByFetchActions;
}) => {
    const playType = (meta?.playType as Play) || Play.NOW;
    player.addToQueueByFetch(album._serverId, [album.id], LibraryItem.ALBUM, playType);
};

export const playArtistFromItemListControl = ({
    artist,
    itemType,
    meta,
    player,
}: {
    artist: PlayableArtistItem;
    itemType: LibraryItem.ALBUM_ARTIST | LibraryItem.ARTIST;
    meta?: Record<string, unknown>;
    player: PlayerQueueByFetchActions;
}) => {
    const playType = (meta?.playType as Play) || Play.NOW;
    player.addToQueueByFetch(artist._serverId, [artist.id], itemType, playType);
};

export const playPlaylistFromItemListControl = ({
    meta,
    player,
    playlist,
}: {
    meta?: Record<string, unknown>;
    player: PlayerQueueByFetchActions;
    playlist: Playlist;
}) => {
    const playType = (meta?.playType as Play) || Play.NOW;
    player.addToQueueByFetch(playlist._serverId, [playlist.id], LibraryItem.PLAYLIST, playType);
};
