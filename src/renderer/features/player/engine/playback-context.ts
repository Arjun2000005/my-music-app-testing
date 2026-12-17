import { Song } from '/@/shared/types/domain-types';
import { PlayerRepeat } from '/@/shared/types/types';

export interface PlaybackContextInput {
    contextId?: null | string;
    contextName?: null | string;
    seedSongId?: null | string;
    type: PlaybackContextType;
}

export interface PlaybackContextState {
    contextId: null | string;
    contextName: null | string;
    continuation: null | string;
    generation: number;
    seedSongId: null | string;
    type: PlaybackContextType;
}

export type PlaybackContextType = 'album' | 'artist' | 'collection' | 'playlist' | 'song';

export const SONG_RADIO_PREFETCH_THRESHOLD = 2;

export const createInitialPlaybackContext = (generation = 0): PlaybackContextState => ({
    contextId: null,
    contextName: null,
    continuation: null,
    generation,
    seedSongId: null,
    type: 'collection',
});

export const advancePlaybackContextGeneration = (
    prev: PlaybackContextState | undefined,
    input: PlaybackContextInput,
): PlaybackContextState => ({
    contextId: input.contextId ?? null,
    contextName: input.contextName ?? null,
    continuation: null,
    generation: (prev?.generation ?? 0) + 1,
    seedSongId: input.seedSongId ?? null,
    type: input.type,
});

const isRealAlbumId = (albumId?: null | string): albumId is string => {
    if (!albumId || typeof albumId !== 'string') return false;
    const trimmed = albumId.trim();
    return Boolean(trimmed) && !trimmed.startsWith('album_');
};

const inferContextFromRouteHash = (routeHash?: string): null | PlaybackContextInput => {
    if (!routeHash) return null;
    const cleaned = routeHash.replace(/^#/, '');

    const albumMatch = cleaned.match(/^\/library\/albums\/([^/?#]+)/);
    if (albumMatch?.[1]) {
        return {
            contextId: decodeURIComponent(albumMatch[1]),
            type: 'album',
        };
    }

    const playlistMatch = cleaned.match(/^\/playlists\/([^/?#]+)/);
    if (playlistMatch?.[1]) {
        return {
            contextId: decodeURIComponent(playlistMatch[1]),
            type: 'playlist',
        };
    }

    return null;
};

export const resolvePlaybackContext = (args: {
    explicit?: PlaybackContextInput;
    items: Song[];
    playSongId?: string;
    routeHash?: string;
}): PlaybackContextInput => {
    const { explicit, items, playSongId, routeHash } = args;

    if (explicit) {
        const seedId =
            explicit.type === 'song'
                ? (explicit.seedSongId ?? playSongId ?? items[0]?.id ?? null)
                : (explicit.seedSongId ?? null);
        return {
            contextId: explicit.contextId ?? (explicit.type === 'song' ? seedId : null),
            contextName: explicit.contextName ?? null,
            seedSongId: seedId,
            type: explicit.type,
        };
    }

    const targetSong = playSongId ? (items.find((s) => s.id === playSongId) ?? items[0]) : items[0];
    const playlistContextId = (targetSong as undefined | { _contextPlaylistId?: null | string })
        ?._contextPlaylistId;
    if (playlistContextId) {
        return {
            contextId: playlistContextId,
            contextName: null,
            seedSongId: null,
            type: 'playlist',
        };
    }

    const routeContext = inferContextFromRouteHash(routeHash);
    if (routeContext) {
        return {
            ...routeContext,
            contextName: routeContext.type === 'album' ? (targetSong?.album ?? null) : null,
            seedSongId: null,
        };
    }

    if (items.length === 1 && targetSong) {
        return {
            contextId: targetSong.id,
            contextName: targetSong.name ?? null,
            seedSongId: targetSong.id,
            type: 'song',
        };
    }

    if (items.length > 1) {
        const firstAlbumId = items[0]?.albumId;
        if (isRealAlbumId(firstAlbumId) && items.every((item) => item.albumId === firstAlbumId)) {
            return {
                contextId: firstAlbumId,
                contextName: items[0]?.album ?? null,
                seedSongId: null,
                type: 'album',
            };
        }
    }

    return {
        contextId: null,
        contextName: null,
        seedSongId: null,
        type: 'collection',
    };
};

export const shouldAutoExtendQueue = (args: {
    autoDjEnabled: boolean;
    autoDjTiming: number;
    context: PlaybackContextState;
    queueLength: number;
    remainingInOrder: number;
    repeat: PlayerRepeat;
}): boolean => {
    const { autoDjEnabled, autoDjTiming, context, queueLength, remainingInOrder, repeat } = args;

    if (queueLength <= 0) {
        return false;
    }

    // Loop modes replay the active track or collection instead of expanding past the end.
    if (repeat === PlayerRepeat.ONE || repeat === PlayerRepeat.ALL) {
        return false;
    }

    // Individually started songs always continue via recommendations, regardless of legacy AutoDJ toggle.
    if (context.type === 'song') {
        return remainingInOrder <= SONG_RADIO_PREFETCH_THRESHOLD;
    }

    // Albums preserve exact track order from start to finish and never inject tracks mid-album.
    // Once on the final track (remainingInOrder === 0) with Repeat off, extend with next tracks
    // (mirroring Echo Music's AutoLoadMore + YouTubeAlbumRadio / LocalAlbumRadio), and keep
    // prefetching subsequent continuation batches once radio continuation is active.
    if (context.type === 'album') {
        if (remainingInOrder === 0) {
            return true;
        }
        return Boolean(context.continuation) && remainingInOrder <= SONG_RADIO_PREFETCH_THRESHOLD;
    }

    if (!autoDjEnabled) {
        return false;
    }

    return remainingInOrder < Math.max(1, autoDjTiming);
};

export const canFallbackResolveOnEnd = (args: {
    context: PlaybackContextState;
    pauseOnNextSongEnd: boolean;
    repeat: PlayerRepeat;
}): boolean => {
    const { context, pauseOnNextSongEnd, repeat } = args;

    if (pauseOnNextSongEnd || repeat !== PlayerRepeat.NONE) {
        return false;
    }

    return context.type === 'song' || context.type === 'album';
};
