import type { QueryClient } from '@tanstack/react-query';

import { collectAndRankSongRecommendations } from '/@/renderer/features/player/engine/playback-controller';
import { type AutoDJStrategy } from '/@/renderer/store/settings.store';
import { type QueueSong, type ServerListItem, Song } from '/@/shared/types/domain-types';

export type AutoDjSongCollectArgs = {
    allowDuplicates: boolean;
    currentSong: QueueSong;
    itemCount: number;
    musicFolderId: string | string[] | undefined;
    onlySimilar: boolean;
    queryClient: QueryClient;
    queueSongIdSet?: Set<string>;
    queueSongs?: Song[];
    server: null | ServerListItem | undefined;
    serverId: string;
    songStrategy: AutoDJStrategy;
    trySimilarSongs: boolean;
};

export const runAutoDjSongs = async (args: AutoDjSongCollectArgs): Promise<Song[]> => {
    const queueSongs =
        args.queueSongs ??
        Array.from(args.queueSongIdSet ?? []).map(
            (id) =>
                ({
                    id,
                }) as Song,
        );

    const result = await collectAndRankSongRecommendations({
        allowDuplicates: args.allowDuplicates,
        count: args.itemCount,
        musicFolderId: args.musicFolderId,
        onlySimilar: args.onlySimilar,
        queryClient: args.queryClient,
        queueSongs,
        seedSong: args.currentSong,
        server: args.server,
        serverId: args.serverId,
        songStrategy: args.songStrategy,
        trySimilarSongs: args.trySimilarSongs,
    });

    return result.songs;
};
