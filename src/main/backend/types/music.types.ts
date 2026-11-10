export interface Artist {
  name: string;
  id: string | null;
}

export interface Album {
  name: string;
  id: string | null;
}

export interface SongItem {
  type?: 'song';
  id: string;
  title: string;
  artists: Artist[];
  album?: Album | null;
  duration?: number | null; // in seconds
  durationText?: string | null;
  thumbnail: string | null;
  explicit: boolean;
  isVideoSong?: boolean;
  shareLink?: string;
}

export interface AlbumItem {
  type?: 'album';
  id: string; // browseId
  browseId: string;
  playlistId: string;
  title: string;
  artists?: Artist[];
  year?: number | null;
  thumbnail: string | null;
  explicit: boolean;
  songCount?: number | null;
  description?: string | null;
  shareLink?: string;
  releaseType?: string | null;
}

export interface PlaylistItem {
  type?: 'playlist';
  id: string;
  title: string;
  author?: Artist | null;
  songCountText?: string | null;
  thumbnail?: string | null;
  isEditable?: boolean;
  shareLink?: string;
}

export interface ArtistItem {
  type?: 'artist';
  id: string;
  title: string;
  thumbnail?: string | null;
  channelId?: string | null;
  subscriberCountText?: string | null;
  shareLink?: string;
}

export type YTItem = SongItem | AlbumItem | PlaylistItem | ArtistItem;

export type SearchFilter = 'songs' | 'videos' | 'albums' | 'artists' | 'playlists';

export interface SearchSummary {
  title: string;
  items: YTItem[];
}

export interface SearchSummaryResult {
  topResult?: YTItem | null;
  summaries: SearchSummary[];
}

export interface SearchResult {
  items: YTItem[];
  continuation?: string | null;
}

export interface SearchSuggestionsResult {
  queries: string[];
  recommendedItems: YTItem[];
}

export interface HomeSection {
  title: string;
  label?: string | null;
  thumbnail?: string | null;
  items: YTItem[];
}

export interface HomeChip {
  title: string;
  browseId?: string | null;
  params?: string | null;
}

export interface HomePageResult {
  chips?: HomeChip[];
  sections: HomeSection[];
  continuation?: string | null;
}

export interface MoodGenreItem {
  title: string;
  color?: string | null;
  browseId?: string | null;
  params?: string | null;
}

export interface MoodGenreCategory {
  title: string;
  items: MoodGenreItem[];
}

export interface ExplorePageResult {
  newReleaseAlbums: AlbumItem[];
  moodAndGenres: MoodGenreCategory[];
}

export interface ChartSection {
  title: string;
  chartType: 'TRENDING' | 'TOP' | 'GENRE' | 'NEW_RELEASES';
  items: YTItem[];
}

export interface ChartsPageResult {
  sections: ChartSection[];
}

export interface AlbumPageResult {
  album: AlbumItem;
  songs: SongItem[];
  otherVersions?: AlbumItem[];
  releasesForYou?: AlbumItem[];
  description?: string | null;
}

export interface ArtistSection {
  title: string;
  type?: 'top_songs' | 'albums' | 'singles' | 'videos' | 'live' | 'featured' | 'playlists' | 'similar' | 'other';
  items: YTItem[];
  moreBrowseId?: string | null;
  moreParams?: string | null;
}

export interface ArtistPageResult {
  artist: ArtistItem;
  sections: ArtistSection[];
  description?: string | null;
  subscriberCountText?: string | null;
  monthlyListenerCount?: string | null;
}

export interface ArtistItemsPageResult {
  title: string;
  items: YTItem[];
  continuation?: string | null;
}

export interface PlaylistPageResult {
  playlist: PlaylistItem;
  songs: SongItem[];
  continuation?: string | null;
}

export interface NextResult {
  title?: string | null;
  currentIndex?: number | null;
  items: SongItem[];
  continuation?: string | null;
}

export interface AudioStreamFormat {
  itag: number;
  mimeType: string;
  bitrate: number;
  audioQuality?: string;
  audioSampleRate?: string;
  audioChannels?: number;
  contentLength?: string;
  url: string;
  hasDirectUrl: boolean;
  container: 'webm' | 'm4a' | 'mp4' | 'other';
  codec: string;
}

export interface SongDetailsResult {
  id: string;
  title: string;
  artists: Artist[];
  album?: Album | null;
  duration?: number | null;
  thumbnail: string;
  formats: AudioStreamFormat[];
  bestFormat?: AudioStreamFormat | null;
  streamUrl?: string; // Direct /api/stream/:id proxy URL
}

export interface StreamInfoResult {
  id: string;
  title: string;
  artists: Artist[];
  duration?: number | null;
  thumbnail?: string | null;
  formats: AudioStreamFormat[];
  bestFormat: AudioStreamFormat | null;
  streamUrl: string;
}

export interface LyricsWord {
  timeMs: number;
  endMs?: number;
  word: string;
}

export interface LyricsLine {
  timeMs: number;
  timestamp: string; // [mm:ss.xx]
  text: string;
  words?: LyricsWord[];
}

export interface LyricsResult {
  attempts?: Record<string, string>;
  plainLyrics?: null | string;
  rawLrc?: null | string;
  source: string;
  synced: boolean;
  syncedLyrics?: LyricsLine[] | null;
  wordSynced?: boolean;
}

export interface HealthResponse {
  status: 'ok';
  uptime: number;
  timestamp: string;
}

export interface ApiErrorResponse {
  error: string;
  message?: string;
  upstreamStatus?: number;
}
