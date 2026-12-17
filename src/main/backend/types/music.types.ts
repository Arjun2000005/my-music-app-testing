export interface Album {
    id: null | string;
    name: string;
}

export interface AlbumItem {
    artists?: Artist[];
    browseId: string;
    description?: null | string;
    explicit: boolean;
    id: string; // browseId
    playlistId: string;
    releaseType?: null | string;
    shareLink?: string;
    songCount?: null | number;
    thumbnail: null | string;
    title: string;
    type?: 'album';
    year?: null | number;
}

export interface AlbumPageResult {
    album: AlbumItem;
    description?: null | string;
    otherVersions?: AlbumItem[];
    releasesForYou?: AlbumItem[];
    songs: SongItem[];
}

export interface ApiErrorResponse {
    error: string;
    message?: string;
    upstreamStatus?: number;
}

export interface Artist {
    id: null | string;
    name: string;
}

export interface ArtistItem {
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

export interface ArtistItemsPageResult {
    continuation?: null | string;
    items: YTItem[];
    title: string;
}

export interface ArtistPageResult {
    artist: ArtistItem;
    description?: null | string;
    monthlyListenerCount?: null | string;
    sections: ArtistSection[];
    subscriberCountText?: null | string;
}

export interface ArtistSection {
    items: YTItem[];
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

export interface AudioStreamFormat {
    audioChannels?: number;
    audioQuality?: string;
    audioSampleRate?: string;
    bitrate: number;
    codec: string;
    container: 'm4a' | 'mp4' | 'other' | 'webm';
    contentLength?: string;
    hasDirectUrl: boolean;
    itag: number;
    mimeType: string;
    url: string;
}

export interface ChartSection {
    chartType: 'GENRE' | 'NEW_RELEASES' | 'TOP' | 'TRENDING';
    items: YTItem[];
    title: string;
}

export interface ChartsPageResult {
    sections: ChartSection[];
}

export interface ExplorePageResult {
    moodAndGenres: MoodGenreCategory[];
    newReleaseAlbums: AlbumItem[];
}

export interface HealthResponse {
    status: 'ok';
    timestamp: string;
    uptime: number;
}

export interface HomeChip {
    browseId?: null | string;
    params?: null | string;
    title: string;
}

export interface HomePageResult {
    chips?: HomeChip[];
    continuation?: null | string;
    sections: HomeSection[];
}

export interface HomeSection {
    items: YTItem[];
    label?: null | string;
    thumbnail?: null | string;
    title: string;
}

export interface LyricsLine {
    romanized?: string;
    romanizedWords?: LyricsWord[];
    text: string;
    timeMs: number;
    timestamp: string; // [mm:ss.xx]
    translation?: string;
    words?: LyricsWord[];
}

export interface LyricsResult {
    attempts?: Record<string, string>;
    instrumental?: boolean;
    offsetMs?: number;
    pinned?: boolean;
    plainLyrics?: null | string;
    provider?: string;
    rawLrc?: null | string;
    source: string;
    synced: boolean;
    syncedLyrics?: LyricsLine[] | null;
    wordSynced?: boolean;
}

export interface LyricsWord {
    endMs?: number;
    timeMs: number;
    word: string;
}

export interface MoodGenreCategory {
    items: MoodGenreItem[];
    title: string;
}

export interface MoodGenreItem {
    browseId?: null | string;
    color?: null | string;
    params?: null | string;
    title: string;
}

export interface NextResult {
    automixParams?: null | string;
    automixPlaylistId?: null | string;
    continuation?: null | string;
    currentIndex?: null | number;
    items: SongItem[];
    playlistId?: null | string;
    relatedBrowseId?: null | string;
    title?: null | string;
}

export interface PlaylistItem {
    author?: Artist | null;
    id: string;
    isEditable?: boolean;
    shareLink?: string;
    songCountText?: null | string;
    thumbnail?: null | string;
    title: string;
    type?: 'playlist';
}

export interface PlaylistPageResult {
    continuation?: null | string;
    playlist: PlaylistItem;
    songs: SongItem[];
}

export type SearchFilter = 'albums' | 'artists' | 'playlists' | 'songs' | 'videos';

export interface SearchResult {
    continuation?: null | string;
    items: YTItem[];
}

export interface SearchSuggestionsResult {
    queries: string[];
    recommendedItems: YTItem[];
}

export interface SearchSummary {
    items: YTItem[];
    title: string;
}

export interface SearchSummaryResult {
    summaries: SearchSummary[];
    topResult?: null | YTItem;
}

export interface SongDetailsResult {
    album?: Album | null;
    artists: Artist[];
    bestFormat?: AudioStreamFormat | null;
    duration?: null | number;
    explicit?: boolean;
    formats: AudioStreamFormat[];
    id: string;
    playabilityReason?: string;
    playabilityStatus?: string;
    streamUrl?: string; // Direct /api/stream/:id proxy URL
    thumbnail: string;
    title: string;
    videoFormats?: VideoStreamFormat[];
}

export interface SongItem {
    album?: Album | null;
    artists: Artist[];
    duration?: null | number; // in seconds
    durationText?: null | string;
    explicit: boolean;
    id: string;
    isVideoSong?: boolean;
    shareLink?: string;
    thumbnail: null | string;
    title: string;
    type?: 'song';
}

export interface StreamInfoResult {
    artists: Artist[];
    bestFormat: AudioStreamFormat | null;
    duration?: null | number;
    formats: AudioStreamFormat[];
    id: string;
    streamUrl: string;
    thumbnail?: null | string;
    title: string;
    videoFormats?: VideoStreamFormat[];
}

export interface VideoStreamFormat {
    bitrate: number;
    codec: string;
    container: 'mp4' | 'other' | 'webm';
    contentLength?: string;
    fps?: number;
    hasDirectUrl: boolean;
    height: number;
    isMuxed?: boolean;
    itag: number;
    mimeType: string;
    qualityLabel: string;
    url: string;
    width: number;
}

export type YTItem = AlbumItem | ArtistItem | PlaylistItem | SongItem;
