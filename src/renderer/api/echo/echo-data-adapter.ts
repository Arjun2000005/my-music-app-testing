import { parseLrcToSynchronizedLyrics } from '/@/renderer/features/lyrics/api/lyrics-utils';
import {
    Album,
    AlbumArtist,
    Artist,
    ExplicitStatus,
    Genre,
    LibraryItem,
    Playlist,
    RelatedArtist,
    ServerType,
    Song,
    StructuredLyric,
} from '/@/shared/types/domain-types';
import { ECHO_SERVER_ID, resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

export interface EchoAlbum {
    id: null | string;
    name: string;
}

export interface EchoAlbumItem {
    artists?: EchoArtist[];
    browseId: string;
    description?: null | string;
    explicit: boolean;
    id: string;
    playlistId: string;
    shareLink?: string;
    songCount?: null | number;
    thumbnail: null | string;
    title: string;
    type?: 'album';
    year?: null | number;
}

export interface EchoArtist {
    id: null | string;
    name: string;
}

export interface EchoArtistItem {
    channelId?: null | string;
    id: string;
    kawarpThumbnail?: null | string;
    portraitThumbnail?: null | string;
    shareLink?: string;
    subscriberCountText?: null | string;
    thumbnail?: null | string;
    title: string;
    type?: 'artist';
}

export interface EchoArtistPageData {
    artist: EchoArtistItem;
    description?: null | string;
    monthlyListenerCount?: null | string;
    sections: EchoArtistSection[];
    subscriberCountText?: null | string;
}

export interface EchoArtistSection {
    items: EchoYTItem[];
    moreBrowseId?: null | string;
    moreParams?: null | string;
    title: string;
    type?:
        | 'albums'
        | 'featured'
        | 'live'
        | 'other'
        | 'playlists'
        | 'similar'
        | 'singles'
        | 'top_songs'
        | 'videos';
}

export interface EchoLyricsLine {
    endMs?: number;
    isGap?: boolean;
    offsetMs?: number;
    startMs?: number;
    text: string;
    timeMs?: number;
    timestamp?: string;
    words?: EchoLyricsWord[];
}

export interface EchoLyricsResult {
    attempts?: Record<string, string>;
    offsetMs?: number;
    plainLyrics?: null | string;
    rawLrc?: null | string;
    source: string;
    synced: boolean;
    syncedLyrics?: EchoLyricsLine[] | null;
    wordSynced?: boolean;
}

export interface EchoLyricsWord {
    endMs?: number;
    startMs?: number;
    text?: string;
    timeMs?: number;
    word?: string;
}

export interface EchoPlaylistItem {
    author?: EchoArtist | null;
    id: string;
    isEditable?: boolean;
    shareLink?: string;
    songCountText?: null | string;
    thumbnail?: null | string;
    title: string;
    type?: 'playlist';
}

export interface EchoSongItem {
    album?: EchoAlbum | null;
    artists: EchoArtist[];
    bestFormat?: null | {
        audioChannels?: number;
        audioQuality?: string;
        audioSampleRate?: string;
        bitrate?: number;
        codec?: string;
        container?: string;
        contentLength?: string;
    };
    duration?: null | number;
    durationText?: null | string;
    explicit: boolean;
    id: string;
    isVideoSong?: boolean;
    shareLink?: string;
    thumbnail: null | string;
    title: string;
    type?: 'song';
    videoId?: null | string;
}

export type EchoYTItem = EchoAlbumItem | EchoArtistItem | EchoPlaylistItem | EchoSongItem;

export const SERVER_ID_ECHO = 'echo-music';

export type ThumbnailVariant = 'artist' | 'banner' | 'card' | 'square' | 'thumb';

export const upgradeThumbnailUrl = (
    url: null | string | undefined,
    variant: ThumbnailVariant = 'square',
): string => {
    if (!url || typeof url !== 'string') return '';
    let upgraded = url.trim();
    if (!upgraded) return '';

    if (upgraded.startsWith('data:') || upgraded.startsWith('blob:')) {
        return upgraded;
    }

    if (upgraded.startsWith('//')) {
        upgraded = `https:${upgraded}`;
    }

    // Preserve any URL query parameters (e.g. ?sqp=... or &rs=...)
    const queryIndex = upgraded.indexOf('?');
    const queryParams = queryIndex !== -1 ? upgraded.slice(queryIndex) : '';
    const pathWithoutQuery = queryIndex !== -1 ? upgraded.slice(0, queryIndex) : upgraded;

    // Google User Content CDN (YouTube Music album artwork & track covers)
    if (pathWithoutQuery.includes('googleusercontent.com')) {
        // If the URL already has signed HMAC parameters (sqp/rs), changing dimensions invalidates
        // the cryptographic signature and returns 403 Forbidden. Keep signed URLs intact!
        if (queryParams.includes('sqp=') || queryParams.includes('rs=')) {
            return upgraded;
        }

        const isAvatarOrChannel =
            pathWithoutQuery.includes('/a/') ||
            pathWithoutQuery.includes('/a-/') ||
            pathWithoutQuery.includes('/ytc/');
        const baseUrl = pathWithoutQuery.split('=')[0];

        const sizeParam = isAvatarOrChannel
            ? variant === 'banner'
                ? '=s1200-c-k-no'
                : variant === 'artist'
                  ? '=s800-c-k-no'
                  : variant === 'thumb'
                    ? '=s226-c-k-no'
                    : variant === 'card'
                      ? '=s360-c-k-no'
                      : '=s544-c-k-no'
            : variant === 'banner'
              ? '=w1600-l90-rj'
              : variant === 'artist'
                ? '=w1080-h1080-p-l90-rj'
                : variant === 'thumb'
                  ? '=w226-h226-l90-rj'
                  : variant === 'card'
                    ? '=w360-h360-l90-rj'
                    : '=w544-h544-l90-rj';
        return `${baseUrl}${sizeParam}${queryParams}`;
    }

    // GGPHT (YouTube avatars, artist pictures & playlist covers)
    if (pathWithoutQuery.includes('ggpht.com')) {
        if (queryParams.includes('sqp=') || queryParams.includes('rs=')) {
            return upgraded;
        }
        const baseUrl = pathWithoutQuery.split('=')[0];
        const sizeParam =
            variant === 'banner'
                ? '=s1200-c-k-no'
                : variant === 'artist'
                  ? '=s800-c-k-no'
                  : variant === 'thumb'
                    ? '=s226-c-k-no'
                    : variant === 'card'
                      ? '=s360-c-k-no'
                      : '=s544-c-k-no';
        return `${baseUrl}${sizeParam}${queryParams}`;
    }

    // YouTube video thumbnails (ytimg.com)
    if (pathWithoutQuery.includes('ytimg.com')) {
        // Map any variant (default, mqdefault, sddefault, maxresdefault) in .jpg or .webp to hqdefault.jpg
        // because hqdefault.jpg is guaranteed to exist for 100% of YouTube videos without 404s
        const cleaned = pathWithoutQuery.replace(
            /\/(default|mqdefault|sddefault|maxresdefault|hqdefault)\.(jpg|webp)/i,
            '/hqdefault.jpg',
        );
        return `${cleaned}${queryParams}`;
    }

    return upgraded;
};

const echoArtistCoverCache = new Map<string, string>();
const echoArtistCoverListeners = new Map<string, Set<(url: string) => void>>();

function notifyEchoArtistCoverListeners(key: string, coverUrl: string): void {
    const listeners = echoArtistCoverListeners.get(key);
    if (!listeners) return;
    for (const listener of listeners) {
        listener(coverUrl);
    }
}

export const registerEchoArtistCover = (id?: null | string, coverUrl?: null | string): void => {
    if (!id || !coverUrl) return;
    if (echoArtistCoverCache.size > 1500) {
        echoArtistCoverCache.clear();
    }
    const normalizedId = id.startsWith('artist_') ? id.replace(/^artist_/, '') : id;
    if (echoArtistCoverCache.get(id) !== coverUrl) {
        echoArtistCoverCache.set(id, coverUrl);
        notifyEchoArtistCoverListeners(id, coverUrl);
    }
    if (normalizedId !== id && echoArtistCoverCache.get(normalizedId) !== coverUrl) {
        echoArtistCoverCache.set(normalizedId, coverUrl);
        notifyEchoArtistCoverListeners(normalizedId, coverUrl);
    }
};

export const subscribeEchoArtistCover = (
    id: null | string | undefined,
    listener: (url: string) => void,
): (() => void) => {
    if (!id) return () => {};
    const normalizedId = id.startsWith('artist_') ? id.replace(/^artist_/, '') : id;
    let set = echoArtistCoverListeners.get(normalizedId);
    if (!set) {
        set = new Set();
        echoArtistCoverListeners.set(normalizedId, set);
    }
    set.add(listener);
    return () => {
        set.delete(listener);
        if (set.size === 0) {
            echoArtistCoverListeners.delete(normalizedId);
        }
    };
};

export const getEchoArtistCoverOverride = (id?: null | string): null | string => {
    if (!id) return null;
    const normalizedId = id.startsWith('artist_') ? id.replace(/^artist_/, '') : id;
    return echoArtistCoverCache.get(id) || echoArtistCoverCache.get(normalizedId) || null;
};

export const resolveEchoArtistCover = (
    artist?: null | {
        id?: null | string;
        imageUrl?: null | string;
        portraitThumbnail?: null | string;
        thumbnail?: null | string;
    },
): string => {
    if (!artist) return '';
    const resolved =
        artist.portraitThumbnail ||
        getEchoArtistCoverOverride(artist.id) ||
        upgradeThumbnailUrl(artist.thumbnail || artist.imageUrl, 'artist') ||
        '';
    if (artist.id && resolved) {
        registerEchoArtistCover(artist.id, resolved);
    }
    return resolved;
};

let cachedFavRaw: null | string = null;
let cachedFavIds: Set<string> = new Set();

export const isSongFavorite = (songId: string): boolean => {
    try {
        const raw = localStorage.getItem('echo_user_favorites');
        if (!raw) {
            cachedFavRaw = null;
            cachedFavIds = new Set();
            return false;
        }
        if (raw !== cachedFavRaw) {
            const favs = JSON.parse(raw);
            cachedFavIds = Array.isArray(favs)
                ? new Set(favs.map((f: any) => f?.id).filter((id): id is string => Boolean(id)))
                : new Set();
            cachedFavRaw = raw;
        }
        return cachedFavIds.has(songId);
    } catch {
        return false;
    }
};

const parseDurationTextMs = (durationText?: null | string): number => {
    if (!durationText || typeof durationText !== 'string') return 0;
    const parts = durationText
        .trim()
        .split(':')
        .map((part) => Number.parseInt(part, 10));
    if (parts.length === 0 || parts.some((num) => !Number.isFinite(num) || num < 0)) {
        return 0;
    }
    let totalSeconds = 0;
    for (const part of parts) {
        totalSeconds = totalSeconds * 60 + part;
    }
    return totalSeconds > 0 ? totalSeconds * 1000 : 0;
};

export const mapEchoSongToFeishinSong = (song: EchoSongItem, index = 0): Song => {
    const artistName = song.artists?.map((a) => a.name).join(', ') || 'Unknown Artist';
    const albumName = song.album?.name || null;
    const albumId = song.album?.id || `album_${song.id}`;
    const highResThumbnail =
        upgradeThumbnailUrl(song.thumbnail) ||
        (song.id ? `https://i.ytimg.com/vi/${song.id}/hqdefault.jpg` : null);
    const artists: RelatedArtist[] = (
        song.artists?.length ? song.artists : [{ id: null, name: artistName }]
    ).map((a) => {
        const artistId = a.id || `artist_${a.name}`;
        return {
            id: artistId,
            imageId: artistId,
            imageUrl: getEchoArtistCoverOverride(artistId),
            name: a.name,
            userFavorite: false,
            userRating: null,
        };
    });

    const streamBitrateKbps = song.bestFormat?.bitrate
        ? Math.round(song.bestFormat.bitrate / 1000)
        : 256;
    const streamSampleRate = song.bestFormat?.audioSampleRate
        ? Number.parseInt(song.bestFormat.audioSampleRate, 10) || 44100
        : 44100;
    const streamChannels = song.bestFormat?.audioChannels || 2;
    const streamCodec = song.bestFormat?.codec || 'aac';
    const streamContainer = song.bestFormat?.container || 'm4a';
    const streamSize = song.bestFormat?.contentLength
        ? Number.parseInt(song.bestFormat.contentLength, 10) || 0
        : 0;

    return {
        _itemType: LibraryItem.SONG,
        _serverId: SERVER_ID_ECHO,
        _serverType: ServerType.SUBSONIC,
        album: albumName,
        albumArtistName: artistName,
        albumArtists: artists,
        albumId,
        artistName,
        artists,
        bitDepth: 16,
        bitRate: streamBitrateKbps,
        blurHash: null,
        bpm: null,
        channels: streamChannels,
        codec: streamCodec,
        comment: null,
        compilation: false,
        container: streamContainer,
        createdAt: new Date().toISOString(),
        date: null,
        discNumber: 1,
        discSubtitle: null,
        duration: song.duration
            ? song.duration > 10000
                ? song.duration
                : song.duration * 1000
            : parseDurationTextMs(song.durationText),
        explicitStatus: song.explicit ? ExplicitStatus.EXPLICIT : ExplicitStatus.CLEAN,
        folderId: null,
        gain: null,
        genres: [],
        id: song.id,
        imageId: highResThumbnail || song.id,
        imageUrl: highResThumbnail,
        lastPlayedAt: null,
        libraryId: 1,
        libraryName: 'Echo Music',
        lyrics: null,
        mbzAlbumId: null,
        mbzAlbumType: null,
        mbzRecordingId: null,
        mbzReleaseGroupId: null,
        mbzTrackId: null,
        missing: false,
        name: song.title,
        originalDate: null,
        originalYear: null,
        participants: null,
        path: null,
        peak: null,
        playCount: 1,
        playlistItemId: song.id,
        releaseDate: null,
        releaseYear: null,
        sampleRate: streamSampleRate,
        size: streamSize,
        sortName: song.title,
        tags: null,
        thumbHash: null,
        trackNumber: index + 1,
        trackSubtitle: null,
        updatedAt: new Date().toISOString(),
        userFavorite: isSongFavorite(song.id),
        userRating: null,
        videoId: resolveSongVideoId({
            _serverId: ECHO_SERVER_ID,
            id: song.id,
            shareLink: song.shareLink,
            videoId: song.videoId,
        }),
        year: null,
    };
};

export const mapEchoAlbumToFeishinAlbum = (album: EchoAlbumItem): Album => {
    const artistName = album.artists?.map((a) => a.name).join(', ') || 'Various Artists';
    const highResThumbnail = upgradeThumbnailUrl(album.thumbnail) || null;
    const artists: RelatedArtist[] = (
        album.artists?.length ? album.artists : [{ id: null, name: artistName }]
    ).map((a) => {
        const artistId = a.id || `artist_${a.name}`;
        return {
            id: artistId,
            imageId: artistId,
            imageUrl: getEchoArtistCoverOverride(artistId),
            name: a.name,
            userFavorite: false,
            userRating: null,
        };
    });

    return {
        _itemType: LibraryItem.ALBUM,
        _serverId: SERVER_ID_ECHO,
        _serverType: ServerType.SUBSONIC,
        albumArtistName: artistName,
        albumArtists: artists,
        artists,
        blurHash: null,
        comment: null,
        createdAt: new Date().toISOString(),
        discs: null,
        dominantColor: null,
        duration: null,
        explicitStatus: album.explicit ? ExplicitStatus.EXPLICIT : ExplicitStatus.CLEAN,
        gain: null,
        genres: [],
        id: album.browseId || album.id,
        imageId: highResThumbnail || album.browseId || album.id,
        imageUrl: highResThumbnail,
        isCompilation: false,
        lastPlayedAt: null,
        mbzId: null,
        mbzReleaseGroupId: null,
        missing: false,
        name: album.title,
        originalDate: null,
        originalYear: album.year || null,
        participants: null,
        peak: null,
        playCount: 1,
        ratedAt: null,
        recordLabels: [],
        releaseDate: album.year ? `${album.year}-01-01` : null,
        releaseType: 'Album',
        releaseTypes: ['Album'],
        releaseYear: album.year || null,
        size: null,
        songCount: album.songCount || null,
        songs: [],
        sortName: album.title,
        starredAt: null,
        tags: null,
        thumbHash: null,
        trackYearRange: null,
        updatedAt: new Date().toISOString(),
        userFavorite: false,
        userRating: null,
        version: null,
    };
};

export const mapEchoArtistToFeishinAlbumArtist = (artist: EchoArtistItem): AlbumArtist => {
    const highResThumbnail = resolveEchoArtistCover(artist) || null;
    return {
        _itemType: LibraryItem.ALBUM_ARTIST,
        _serverId: SERVER_ID_ECHO,
        _serverType: ServerType.SUBSONIC,
        albumCount: null,
        biography: null,
        blurHash: null,
        dominantColor: null,
        duration: null,
        genres: [],
        id: artist.id,
        imageId: highResThumbnail || artist.id,
        imageUrl: highResThumbnail,
        lastPlayedAt: null,
        mbz: null,
        missing: false,
        name: artist.title,
        playCount: null,
        ratedAt: null,
        similarArtists: null,
        songCount: null,
        starredAt: null,
        thumbHash: null,
        userFavorite: false,
        userRating: null,
    };
};

export const mapEchoArtistToFeishinArtist = (artist: EchoArtistItem): Artist => {
    return {
        ...mapEchoArtistToFeishinAlbumArtist(artist),
        _itemType: LibraryItem.ARTIST,
    };
};

export const mapEchoPlaylistToFeishinPlaylist = (playlist: EchoPlaylistItem): Playlist => {
    const highResThumbnail = upgradeThumbnailUrl(playlist.thumbnail) || null;
    return {
        _itemType: LibraryItem.PLAYLIST,
        _serverId: SERVER_ID_ECHO,
        _serverType: ServerType.SUBSONIC,
        blurHash: null,
        description: null,
        dominantColor: null,
        duration: null,
        evaluatedAt: null,
        genres: [],
        id: playlist.id,
        imageId: highResThumbnail || playlist.id,
        imageUrl: highResThumbnail,
        name: playlist.title,
        owner: playlist.author?.name || null,
        ownerId: playlist.author?.id || 'echo-remote',
        public: true,
        size: null,
        songCount: null,
        thumbHash: null,
    };
};

export const mapEchoGenreToFeishinGenre = (title: string, id: string): Genre => {
    return {
        _itemType: LibraryItem.GENRE,
        _serverId: SERVER_ID_ECHO,
        _serverType: ServerType.SUBSONIC,
        albumCount: null,
        id,
        imageId: null,
        imageUrl: null,
        name: title,
        songCount: null,
    };
};

export const mapEchoLyricsToStructuredLyrics = (
    result: EchoLyricsResult,
    songTitle = '',
    artistName = '',
): StructuredLyric[] => {
    if (result.synced && result.syncedLyrics && result.syncedLyrics.length > 0) {
        return [
            {
                artist: artistName,
                attempts: result.attempts,
                kind: 'main',
                lang: 'en',
                lyrics: result.syncedLyrics.map((line, index) => {
                    const lineStartMs = line.startMs ?? line.timeMs ?? 0;
                    const normalizedWords = (line.words ?? [])
                        .map((w, wIdx, arr) => {
                            const wStart = w.startMs ?? w.timeMs ?? lineStartMs;
                            const nextStart = arr[wIdx + 1]?.startMs ?? arr[wIdx + 1]?.timeMs;
                            const wEnd = w.endMs ?? nextStart ?? wStart + 300;
                            const wText = w.word ?? w.text ?? '';
                            return {
                                endMs: wEnd,
                                startMs: wStart,
                                text: wText,
                            };
                        })
                        .filter((w) => w.text.length > 0);

                    const cueLines =
                        normalizedWords.length > 0
                            ? [
                                  {
                                      endMs: normalizedWords[normalizedWords.length - 1].endMs,
                                      index,
                                      startMs: lineStartMs,
                                      value: line.text,
                                      words: normalizedWords,
                                  },
                              ]
                            : undefined;

                    return {
                        cueLines,
                        startMs: lineStartMs,
                        text: line.text,
                    };
                }),
                name: songTitle,
                offsetMs: result.offsetMs ?? 0,
                remote: false,
                source: result.source || 'Echo Lyrics',
                synced: true,
            },
        ];
    }

    if (result.rawLrc && /\[\d{2}:\d{2}\.\d{2,3}\]/.test(result.rawLrc)) {
        const formatted = parseLrcToSynchronizedLyrics(result.rawLrc);
        if (Array.isArray(formatted) && formatted.length > 0) {
            return [
                {
                    artist: artistName,
                    attempts: result.attempts,
                    kind: 'main',
                    lang: 'en',
                    lyrics: formatted,
                    name: songTitle,
                    offsetMs: 0,
                    remote: false,
                    source: result.source || 'Echo Lyrics',
                    synced: true,
                },
            ];
        }
    }

    if (result.plainLyrics || result.rawLrc) {
        const text = (result.plainLyrics || result.rawLrc || '')
            .replace(/\[\d{2}:\d{2}\.\d{2,3}\]/g, '')
            .trim();
        return [
            {
                artist: artistName,
                attempts: result.attempts,
                lang: 'en',
                lyrics: text,
                name: songTitle,
                offsetMs: 0,
                remote: false,
                source: result.source === 'lrclib' ? 'LRCLIB' : 'YouTube',
                synced: false,
            },
        ];
    }

    return [];
};
