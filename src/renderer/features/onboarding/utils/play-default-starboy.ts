import type { PlayerContext } from '/@/renderer/features/player/context/player-context';

import { EchoController } from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { usePlayerStoreBase } from '/@/renderer/store/player.store';
import { Song } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

export const DEFAULT_ONBOARDING_SONG_QUERY = 'The Weeknd Starboy';

const VARIANT_EXCLUDE_RE =
    /\b(live|instrumental|karaoke|slowed|reverb|remix|sped|cover|8d|clean)\b/i;

let cachedStarboyTrack: null | Song = null;
let pendingStarboyPromise: null | Promise<null | Song> = null;

export function pickBestStarboySong(songs: Song[]): null | Song {
    if (!songs.length) return null;

    const nonVideo = songs.filter((song) => !song._isVideo);
    const pool = nonVideo.length > 0 ? nonVideo : songs;

    const exactOriginal = pool.find(
        (song) =>
            /starboy/i.test(song.name) &&
            /weeknd/i.test(song.artistName || '') &&
            !VARIANT_EXCLUDE_RE.test(song.name),
    );
    if (exactOriginal) return exactOriginal;

    const anyArtistStarboy = pool.find(
        (song) => /starboy/i.test(song.name) && /weeknd/i.test(song.artistName || ''),
    );
    if (anyArtistStarboy) return anyArtistStarboy;

    const anyStarboy = pool.find((song) => /starboy/i.test(song.name));
    return anyStarboy ?? pool[0] ?? null;
}

export async function playDefaultStarboySong(
    addToQueueByData: PlayerContext['addToQueueByData'],
): Promise<boolean> {
    // Never interrupt if the user already started playing something
    if (usePlayerStoreBase.getState().getCurrentSong()) {
        return false;
    }

    const track = await resolveDefaultStarboySong();
    if (!track) return false;
    if (usePlayerStoreBase.getState().getCurrentSong()) {
        return false;
    }

    addToQueueByData([track], Play.NOW, track.id, undefined, true, {
        contextId: track.albumId || 'welcome-starboy',
        contextName: track.album || 'Starboy',
        type: 'album',
    });
    return true;
}

export function prefetchDefaultStarboySong(): void {
    if (cachedStarboyTrack || pendingStarboyPromise) return;
    void resolveDefaultStarboySong();
}

export async function resolveDefaultStarboySong(): Promise<null | Song> {
    if (cachedStarboyTrack) return cachedStarboyTrack;
    if (pendingStarboyPromise) return pendingStarboyPromise;

    pendingStarboyPromise = (async () => {
        try {
            const searchFn = EchoController.search;
            if (!searchFn) return null;
            const res = await searchFn({
                apiClientProps: { server: null, serverId: SERVER_ID_ECHO },
                query: {
                    albumArtistLimit: 0,
                    albumLimit: 0,
                    query: DEFAULT_ONBOARDING_SONG_QUERY,
                    songLimit: 10,
                },
            });
            const picked = pickBestStarboySong(res.songs || []);
            if (picked) {
                cachedStarboyTrack = picked;
            }
            return picked;
        } catch {
            return null;
        } finally {
            pendingStarboyPromise = null;
        }
    })();

    return pendingStarboyPromise;
}
