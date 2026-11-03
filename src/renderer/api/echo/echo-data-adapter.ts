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

export interface EchoArtist {
    id: string | null;
    name: string;
}

export interface EchoAlbum {
    id: string | null;
    name: string;
}

export interface EchoSongItem {
    album?: EchoAlbum | null;
    artists: EchoArtist[];
    duration?: null | number;
    durationText?: null | string;
    explicit: boolean;
    id: string;
    isVideoSong?: boolean;
    shareLink?: string;
    thumbnail: null | string;
    title: string;
    type?: 'song';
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

export interface EchoArtistItem {
    channelId?: null | string;
    id: string;
    shareLink?: string;
    subscriberCountText?: null | string;
    thumbnail?: null | string;
    title: string;
    type?: 'artist';
}

export interface EchoLyricsLine {
    text: string;
    timeMs: number;
    timestamp: string;
}

export interface EchoLyricsResult {
    plainLyrics?: null | string;
    rawLrc?: null | string;
    source: 'lrclib' | 'none' | 'youtube_transcript';
    synced: boolean;
    syncedLyrics?: EchoLyricsLine[] | null;
}

export const SERVER_ID_ECHO = 'echo-music';

export const upgradeThumbnailUrl = (url: string | null | undefined): string => {
    if (!url || typeof url !== 'string') return '';
    let upgraded = url.trim();
    if (upgraded.startsWith('//')) {
        upgraded = `https:${upgraded}`;
    }

    // Google User Content & GGPHT (YouTube Music artwork CDN)
    if (upgraded.includes('googleusercontent.com') || upgraded.includes('ggpht.com')) {
        if (/=w\d+(-h\d+)?(-[a-z0-9-]+)*/i.test(upgraded)) {
            upgraded = upgraded.replace(/=w\d+(-h\d+)?(-[a-z0-9-]+)*/i, '=w1200-h1200-l90-rj');
        } else if (/=s\d+(-[a-z0-9-]+)*/i.test(upgraded)) {
            upgraded = upgraded.replace(/=s\d+(-[a-z0-9-]+)*/i, '=s1200-l90-rj');
        } else if (!upgraded.includes('=')) {
            upgraded = `${upgraded}=w1200-h1200-l90-rj`;
        }
    } else if (upgraded.includes('ytimg.com')) {
        if (upgraded.includes('/mqdefault.jpg') || upgraded.includes('/default.jpg')) {
            upgraded = upgraded.replace(/\/(mqdefault|default)\.jpg/, '/hqdefault.jpg');
        }
    }

    return upgraded;
};

export const isSongFavorite = (songId: string): boolean => {
    try {
        const raw = localStorage.getItem('echo_user_favorites');
        if (!raw) return false;
        const favs = JSON.parse(raw);
        return Array.isArray(favs) && favs.some((f: any) => f.id === songId);
    } catch {
        return false;
    }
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
    ).map((a) => ({
        id: a.id || `artist_${a.name}`,
        imageId: null,
        imageUrl: highResThumbnail,
        name: a.name,
        userFavorite: false,
        userRating: null,
    }));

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
        bitRate: 256,
        blurHash: null,
        bpm: null,
        channels: 2,
        codec: 'aac',
        comment: null,
        compilation: false,
        container: 'm4a',
        createdAt: new Date().toISOString(),
        date: null,
        discNumber: 1,
        discSubtitle: null,
        duration: song.duration || 180,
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
        sampleRate: 44100,
        size: 0,
        sortName: song.title,
        tags: null,
        thumbHash: null,
        trackNumber: index + 1,
        trackSubtitle: null,
        updatedAt: new Date().toISOString(),
        userFavorite: isSongFavorite(song.id),
        userRating: null,
        year: null,
    };
};

export const mapEchoAlbumToFeishinAlbum = (album: EchoAlbumItem): Album => {
    const artistName = album.artists?.map((a) => a.name).join(', ') || 'Various Artists';
    const highResThumbnail = upgradeThumbnailUrl(album.thumbnail) || null;
    const artists: RelatedArtist[] = (
        album.artists?.length ? album.artists : [{ id: null, name: artistName }]
    ).map((a) => ({
        id: a.id || `artist_${a.name}`,
        imageId: null,
        imageUrl: highResThumbnail,
        name: a.name,
        userFavorite: false,
        userRating: null,
    }));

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
    const highResThumbnail = upgradeThumbnailUrl(artist.thumbnail) || null;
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
        owner: 'echo',
        ownerId: playlist.author?.id || 'echo-user',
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
                kind: 'main',
                lang: 'en',
                lyrics: result.syncedLyrics.map((line) => ({
                    startMs: line.timeMs,
                    text: line.text,
                })),
                name: songTitle,
                offsetMs: 0,
                remote: false,
                source: result.source === 'lrclib' ? 'LRCLIB' : 'YouTube',
                synced: true,
            },
        ];
    }

    if (result.plainLyrics) {
        return [
            {
                artist: artistName,
                lang: 'en',
                lyrics: result.plainLyrics,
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
