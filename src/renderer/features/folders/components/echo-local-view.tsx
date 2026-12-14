import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router';

import localStyles from './echo-local-view.module.css';

import {
    EchoLocalFolderNode,
    EchoLocalTrackEntry,
    fetchEchoLocalLibrary,
    isEchoAlbumFavorite,
    isEchoArtistFavorite,
    toggleEchoFavoriteAlbum,
    toggleEchoFavoriteArtist,
    toggleEchoFavoriteSong,
} from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    EchoArtistCard,
    EchoEmptyState,
    EchoMediaCard,
    EchoSongRow,
    formatEchoTotalDuration,
    useEchoFavoriteSongIds,
} from '/@/renderer/features/shared/components/echo-library-items';
import styles from '/@/renderer/features/shared/components/echo-library-items.module.css';
import { usePlayerSong, usePlayerStatus } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { toast } from '/@/shared/components/toast/toast';
import {
    Album,
    AlbumArtist,
    ExplicitStatus,
    LibraryItem,
    Song,
} from '/@/shared/types/domain-types';
import { Play, PlayerStatus, ServerType } from '/@/shared/types/types';

interface GroupedLocalAlbum {
    album: Album;
    songs: Song[];
}
interface GroupedLocalArtist {
    albumCount: number;
    artist: AlbumArtist;
    songs: Song[];
}

type LocalSort = 'album' | 'artist' | 'duration' | 'name' | 'recent';

type LocalTab = 'albums' | 'artists' | 'tracks';

function flattenSubfolders(nodes: EchoLocalFolderNode[]): EchoLocalFolderNode[] {
    const out: EchoLocalFolderNode[] = [];
    for (const node of nodes) {
        out.push(node);
        if (node.subfolders?.length) {
            out.push(...flattenSubfolders(node.subfolders));
        }
    }
    return out;
}

function getPathDisplayName(rawPath: string): string {
    const cleaned = rawPath.replace(/[\\/]+$/, '');
    const parts = cleaned.split(/[\\/]/).filter(Boolean);
    return parts.length > 0 ? parts[parts.length - 1] : rawPath;
}

export const EchoLocalView = () => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const [searchParams, setSearchParams] = useSearchParams();
    const player = usePlayer();
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const isPlaybackPaused = playerStatus !== PlayerStatus.PLAYING;
    const favSongIds = useEchoFavoriteSongIds();

    const [activeTab, setActiveTab] = useState<LocalTab>('tracks');
    const [selectedRoot, setSelectedRoot] = useState<string>('all');
    const [selectedSubfolder, setSelectedSubfolder] = useState<string>('all');
    const [searchQuery, setSearchQuery] = useState('');
    const [sortMode, setSortMode] = useState<LocalSort>('name');
    const [sortDesc, setSortDesc] = useState(false);
    const [isMutatingSources, setIsMutatingSources] = useState(false);

    const [selectedAlbumKey, setSelectedAlbumKey] = useState<null | string>(() =>
        searchParams.get('album'),
    );
    const [selectedArtistKey, setSelectedArtistKey] = useState<null | string>(() =>
        searchParams.get('artist'),
    );
    const [, setFavRevision] = useState(0);

    useEffect(() => {
        const albumParam = searchParams.get('album');
        const artistParam = searchParams.get('artist');
        if (albumParam) {
            setSelectedAlbumKey(albumParam);
            setSelectedArtistKey(null);
            setActiveTab('albums');
        } else if (artistParam) {
            setSelectedArtistKey(artistParam);
            setSelectedAlbumKey(null);
            setActiveTab('artists');
        }
    }, [searchParams]);

    useEffect(() => {
        const bump = () => setFavRevision((r) => r + 1);
        window.addEventListener('echo:favorites-updated', bump);
        return () => window.removeEventListener('echo:favorites-updated', bump);
    }, []);

    const { data, isFetching, isLoading, refetch } = useQuery({
        queryFn: fetchEchoLocalLibrary,
        queryKey: ['echo-local-library'],
        refetchOnWindowFocus: false,
        staleTime: 1000 * 30,
    });

    const entries: EchoLocalTrackEntry[] = useMemo(() => data?.entries || [], [data?.entries]);
    const roots: string[] = useMemo(() => data?.roots || [], [data?.roots]);
    const folderNodes: EchoLocalFolderNode[] = useMemo(() => data?.folders || [], [data?.folders]);

    const refreshLibrary = useCallback(async () => {
        await queryClient.invalidateQueries({ queryKey: ['echo-local-library'] });
        await refetch();
    }, [queryClient, refetch]);

    const handleAddFolder = useCallback(async () => {
        if (!window.api?.utils?.localSelectFolders) {
            toast.error({ message: 'Local folder picker is only available in the desktop app.' });
            return;
        }
        setIsMutatingSources(true);
        try {
            const result = await window.api.utils.localSelectFolders();
            if (!result.canceled && result.added.length > 0) {
                toast.success({
                    message: `Added ${result.added.length} ${
                        result.added.length === 1 ? 'folder' : 'folders'
                    } to Local Music`,
                });
                await refreshLibrary();
            }
        } catch (err: any) {
            toast.error({ message: err?.message || 'Could not add folder' });
        } finally {
            setIsMutatingSources(false);
        }
    }, [refreshLibrary]);

    const handleAddFiles = useCallback(async () => {
        if (!window.api?.utils?.localSelectFiles) {
            toast.error({ message: 'Local file picker is only available in the desktop app.' });
            return;
        }
        setIsMutatingSources(true);
        try {
            const result = await window.api.utils.localSelectFiles();
            if (!result.canceled && result.added.length > 0) {
                toast.success({
                    message: `Added ${result.added.length} audio ${
                        result.added.length === 1 ? 'file' : 'files'
                    }`,
                });
                await refreshLibrary();
            }
        } catch (err: any) {
            toast.error({ message: err?.message || 'Could not add files' });
        } finally {
            setIsMutatingSources(false);
        }
    }, [refreshLibrary]);

    const handleAddDefaultMusic = useCallback(async () => {
        if (!window.api?.utils?.localAddDefaultMusic) {
            toast.error({ message: 'Default Music scan is only available in the desktop app.' });
            return;
        }
        setIsMutatingSources(true);
        try {
            await window.api.utils.localAddDefaultMusic();
            await refreshLibrary();
        } catch (err: any) {
            toast.error({ message: err?.message || 'Could not add Music folder' });
        } finally {
            setIsMutatingSources(false);
        }
    }, [refreshLibrary]);

    const handleRemoveSource = useCallback(
        async (sourcePath: string) => {
            if (!window.api?.utils?.localRemoveSource) return;
            setIsMutatingSources(true);
            try {
                await window.api.utils.localRemoveSource(sourcePath);
                if (selectedRoot === sourcePath) {
                    setSelectedRoot('all');
                    setSelectedSubfolder('all');
                }
                await refreshLibrary();
            } catch (err: any) {
                toast.error({ message: err?.message || 'Could not remove source' });
            } finally {
                setIsMutatingSources(false);
            }
        },
        [refreshLibrary, selectedRoot],
    );

    // Filter entries by selected root & subfolder
    const sourceFilteredEntries = useMemo(() => {
        return entries.filter(({ raw }) => {
            if (selectedRoot !== 'all' && raw.rootPath !== selectedRoot) {
                return false;
            }
            if (selectedSubfolder !== 'all' && raw.folderPath !== selectedSubfolder) {
                return false;
            }
            return true;
        });
    }, [entries, selectedRoot, selectedSubfolder]);

    const rootSongCounts = useMemo(() => {
        const counts = new Map<string, number>();
        for (const { raw } of entries) {
            counts.set(raw.rootPath, (counts.get(raw.rootPath) || 0) + 1);
        }
        return counts;
    }, [entries]);

    const availableSubfolders = useMemo(() => {
        if (selectedRoot === 'all') return [];
        const rootNode = folderNodes.find((n) => n.path === selectedRoot);
        if (!rootNode) return [];
        const flat = flattenSubfolders(rootNode.subfolders || []);
        return flat.filter((f) => f.fileCount > 0);
    }, [folderNodes, selectedRoot]);

    const normalizedQuery = searchQuery.trim().toLowerCase();

    const filteredSongs = useMemo(() => {
        const list = sourceFilteredEntries
            .map((e) => e.song)
            .filter((song) => {
                if (!normalizedQuery) return true;
                return Boolean(
                    song.name?.toLowerCase().includes(normalizedQuery) ||
                    song.artistName?.toLowerCase().includes(normalizedQuery) ||
                    song.album?.toLowerCase().includes(normalizedQuery) ||
                    song.path?.toLowerCase().includes(normalizedQuery),
                );
            });

        const dir = sortDesc ? -1 : 1;
        return list.sort((a, b) => {
            switch (sortMode) {
                case 'album':
                    return (a.album || '').localeCompare(b.album || '') * dir;
                case 'artist':
                    return (a.artistName || '').localeCompare(b.artistName || '') * dir;
                case 'duration':
                    return ((a.duration || 0) - (b.duration || 0)) * dir;
                case 'recent':
                    return (a.createdAt || '').localeCompare(b.createdAt || '') * -dir;
                case 'name':
                default:
                    return (a.name || '').localeCompare(b.name || '') * dir;
            }
        });
    }, [normalizedQuery, sortDesc, sortMode, sourceFilteredEntries]);

    const groupedAlbums = useMemo<GroupedLocalAlbum[]>(() => {
        const map = new Map<string, { songs: Song[] }>();
        for (const { song } of sourceFilteredEntries) {
            const key = song.albumId || `local_album_${song.album || 'unknown'}`;
            let bucket = map.get(key);
            if (!bucket) {
                bucket = { songs: [] };
                map.set(key, bucket);
            }
            bucket.songs.push(song);
        }

        const groups: GroupedLocalAlbum[] = [];
        for (const [id, bucket] of map.entries()) {
            const sortedSongs = [...bucket.songs].sort((a, b) => {
                const discDiff = (a.discNumber || 1) - (b.discNumber || 1);
                if (discDiff !== 0) return discDiff;
                const trackDiff = (a.trackNumber || 0) - (b.trackNumber || 0);
                if (trackDiff !== 0) return trackDiff;
                return (a.name || '').localeCompare(b.name || '');
            });
            const rep = sortedSongs.find((s) => Boolean(s.imageUrl)) || sortedSongs[0];
            const albumName = rep.album || 'Local Files';
            const artistName = rep.albumArtistName || rep.artistName || 'Unknown Artist';
            const totalDuration = sortedSongs.reduce((acc, s) => acc + (s.duration || 0), 0);
            const album: Album = {
                _itemType: LibraryItem.ALBUM,
                _serverId: SERVER_ID_ECHO,
                _serverType: ServerType.SUBSONIC,
                albumArtistName: artistName,
                albumArtists: rep.artists,
                artists: rep.artists,
                blurHash: null,
                comment: null,
                createdAt: rep.createdAt,
                discs: null,
                dominantColor: null,
                duration: totalDuration,
                explicitStatus: ExplicitStatus.CLEAN,
                gain: null,
                genres: rep.genres,
                id,
                imageId: rep.imageUrl ? id : null,
                imageUrl: rep.imageUrl,
                isCompilation: false,
                lastPlayedAt: null,
                mbzId: null,
                mbzReleaseGroupId: null,
                missing: false,
                name: albumName,
                originalDate: rep.originalDate,
                originalYear: rep.originalYear,
                participants: null,
                peak: null,
                playCount: 0,
                ratedAt: null,
                recordLabels: [],
                releaseDate: rep.releaseDate,
                releaseType: null,
                releaseTypes: [],
                releaseYear: rep.releaseYear,
                size: sortedSongs.reduce((acc, s) => acc + (s.size || 0), 0),
                songCount: sortedSongs.length,
                songs: sortedSongs,
                sortName: albumName,
                starredAt: null,
                tags: null,
                thumbHash: null,
                trackYearRange: null,
                updatedAt: rep.updatedAt,
                userFavorite: isEchoAlbumFavorite(id),
                userRating: null,
                version: null,
            };
            groups.push({ album, songs: sortedSongs });
        }

        const filtered = normalizedQuery
            ? groups.filter(
                  ({ album }) =>
                      album.name.toLowerCase().includes(normalizedQuery) ||
                      album.albumArtistName.toLowerCase().includes(normalizedQuery),
              )
            : groups;

        const dir = sortDesc ? -1 : 1;
        return filtered.sort((a, b) => a.album.name.localeCompare(b.album.name) * dir);
    }, [normalizedQuery, sortDesc, sourceFilteredEntries]);

    const groupedArtists = useMemo<GroupedLocalArtist[]>(() => {
        const map = new Map<string, { albumKeys: Set<string>; songs: Song[] }>();
        for (const { song } of sourceFilteredEntries) {
            const artistName = song.albumArtistName || song.artistName || 'Unknown Artist';
            const id = `local_artist_${artistName.trim().toLowerCase()}`;
            let bucket = map.get(id);
            if (!bucket) {
                bucket = { albumKeys: new Set(), songs: [] };
                map.set(id, bucket);
            }
            bucket.songs.push(song);
            if (song.album) bucket.albumKeys.add(song.album);
        }

        const groups: GroupedLocalArtist[] = [];
        for (const [id, bucket] of map.entries()) {
            const rep = bucket.songs.find((s) => Boolean(s.imageUrl)) || bucket.songs[0];
            const name = rep.albumArtistName || rep.artistName || 'Unknown Artist';
            const artist: AlbumArtist = {
                _itemType: LibraryItem.ALBUM_ARTIST,
                _serverId: SERVER_ID_ECHO,
                _serverType: ServerType.SUBSONIC,
                albumCount: bucket.albumKeys.size,
                biography: null,
                blurHash: null,
                dominantColor: null,
                duration: bucket.songs.reduce((acc, s) => acc + (s.duration || 0), 0),
                genres: rep.genres,
                id,
                imageId: rep.imageUrl ? id : null,
                imageUrl: rep.imageUrl,
                lastPlayedAt: null,
                mbz: null,
                missing: false,
                name,
                playCount: 0,
                ratedAt: null,
                similarArtists: null,
                songCount: bucket.songs.length,
                starredAt: null,
                thumbHash: null,
                userFavorite: isEchoArtistFavorite(id),
                userRating: null,
            };
            groups.push({ albumCount: bucket.albumKeys.size, artist, songs: bucket.songs });
        }

        const filtered = normalizedQuery
            ? groups.filter(({ artist }) => artist.name.toLowerCase().includes(normalizedQuery))
            : groups;

        const dir = sortDesc ? -1 : 1;
        return filtered.sort((a, b) => a.artist.name.localeCompare(b.artist.name) * dir);
    }, [normalizedQuery, sortDesc, sourceFilteredEntries]);

    const activeAlbumGroup = useMemo(() => {
        if (!selectedAlbumKey) return null;
        const lower = selectedAlbumKey.toLowerCase();
        return (
            groupedAlbums.find(
                (g) => g.album.id === selectedAlbumKey || g.album.name.toLowerCase() === lower,
            ) || null
        );
    }, [groupedAlbums, selectedAlbumKey]);

    const activeArtistGroup = useMemo(() => {
        if (!selectedArtistKey) return null;
        const lower = selectedArtistKey.toLowerCase();
        return (
            groupedArtists.find(
                (g) => g.artist.id === selectedArtistKey || g.artist.name.toLowerCase() === lower,
            ) || null
        );
    }, [groupedArtists, selectedArtistKey]);

    const handleClearDrilldown = useCallback(() => {
        setSelectedAlbumKey(null);
        setSelectedArtistKey(null);
        if (searchParams.has('album') || searchParams.has('artist')) {
            const next = new URLSearchParams(searchParams);
            next.delete('album');
            next.delete('artist');
            setSearchParams(next, { replace: true });
        }
    }, [searchParams, setSearchParams]);

    const handlePlayQueue = useCallback(
        (songsToPlay: Song[], playMode: Play, startSong?: Song, metaName = 'Local Music') => {
            if (!songsToPlay.length) return;
            const target = startSong || songsToPlay[0];
            if (startSong && currentSong?.id === startSong.id) {
                player.mediaTogglePlayPause();
                return;
            }
            player.addToQueueByData(songsToPlay, playMode, target.id, undefined, undefined, {
                contextId: 'local-library',
                contextName: metaName,
                type: 'collection',
            });
        },
        [currentSong?.id, player],
    );

    const totalDurationMs = useMemo(
        () => filteredSongs.reduce((acc, s) => acc + (s.duration || 0), 0),
        [filteredSongs],
    );

    const subtitleText = useMemo(() => {
        const songText = `${entries.length} local ${entries.length === 1 ? 'track' : 'tracks'}`;
        const rootText = `${roots.length} ${roots.length === 1 ? 'source' : 'sources'}`;
        const dur = formatEchoTotalDuration(totalDurationMs);
        if (entries.length === 0) return rootText;
        return dur ? `${songText} · ${rootText} · ${dur}` : `${songText} · ${rootText}`;
    }, [entries.length, roots.length, totalDurationMs]);

    const activeTracksToRender = activeAlbumGroup
        ? activeAlbumGroup.songs
        : activeArtistGroup
          ? activeArtistGroup.songs
          : filteredSongs;

    return (
        <div className={styles.pageContainer}>
            <header className={styles.pageHeader}>
                <div className={styles.pageHeading}>
                    <h1 className={styles.pageTitle}>{t('page.folderList.title', 'Local')}</h1>
                    <div className={styles.pageSubtitle}>{subtitleText}</div>
                </div>

                <div className={styles.headerActions}>
                    {filteredSongs.length > 0 && (
                        <>
                            <button
                                className={styles.primaryPillBtn}
                                onClick={() => handlePlayQueue(filteredSongs, Play.NOW)}
                                type="button"
                            >
                                <Icon icon="mediaPlay" size={14} />
                                <span>{t('player.play', 'Play')}</span>
                            </button>
                            <button
                                className={styles.secondaryPillBtn}
                                onClick={() => handlePlayQueue(filteredSongs, Play.SHUFFLE)}
                                type="button"
                            >
                                <Icon icon="mediaShuffle" size={14} />
                                <span>{t('player.shuffle', 'Shuffle')}</span>
                            </button>
                        </>
                    )}
                    <button
                        className={styles.secondaryPillBtn}
                        disabled={isMutatingSources}
                        onClick={() => void handleAddFolder()}
                        type="button"
                    >
                        <Icon icon="folder" size={14} />
                        <span>Add folder</span>
                    </button>
                    <button
                        className={styles.secondaryPillBtn}
                        disabled={isMutatingSources}
                        onClick={() => void handleAddFiles()}
                        type="button"
                    >
                        <Icon icon="add" size={14} />
                        <span>Add files</span>
                    </button>
                    <button
                        aria-label="Rescan local library"
                        className={styles.secondaryPillBtn}
                        disabled={isFetching}
                        onClick={() => void refreshLibrary()}
                        title="Rescan local folders"
                        type="button"
                    >
                        <Icon icon="refresh" size={14} />
                        <span>{isFetching ? 'Scanning...' : 'Rescan'}</span>
                    </button>
                </div>
            </header>

            {roots.length > 0 && (
                <div className={localStyles.sourceStrip}>
                    <button
                        className={`${localStyles.sourceChip} ${
                            selectedRoot === 'all' ? localStyles.sourceChipActive : ''
                        }`}
                        onClick={() => {
                            setSelectedRoot('all');
                            setSelectedSubfolder('all');
                            handleClearDrilldown();
                        }}
                        type="button"
                    >
                        <span>All sources</span>
                        <span className={styles.filterCount}>{entries.length}</span>
                    </button>

                    {roots.map((rootPath) => (
                        <div
                            className={`${localStyles.sourceChip} ${
                                selectedRoot === rootPath ? localStyles.sourceChipActive : ''
                            }`}
                            key={rootPath}
                            title={rootPath}
                        >
                            <button
                                className={localStyles.sourceChipBtn}
                                onClick={() => {
                                    setSelectedRoot(rootPath);
                                    setSelectedSubfolder('all');
                                    handleClearDrilldown();
                                }}
                                type="button"
                            >
                                <Icon icon="folder" size={13} />
                                <span>{getPathDisplayName(rootPath)}</span>
                                <span className={styles.filterCount}>
                                    {rootSongCounts.get(rootPath) || 0}
                                </span>
                            </button>
                            <button
                                aria-label={`Remove ${getPathDisplayName(rootPath)}`}
                                className={localStyles.sourceChipRemove}
                                disabled={isMutatingSources}
                                onClick={() => void handleRemoveSource(rootPath)}
                                title={`Remove ${rootPath}`}
                                type="button"
                            >
                                <Icon icon="x" size={11} />
                            </button>
                        </div>
                    ))}
                </div>
            )}

            {availableSubfolders.length > 0 && (
                <div className={localStyles.sourceStrip}>
                    <button
                        className={`${localStyles.sourceChip} ${
                            selectedSubfolder === 'all' ? localStyles.sourceChipActive : ''
                        }`}
                        onClick={() => setSelectedSubfolder('all')}
                        type="button"
                    >
                        All subfolders
                    </button>
                    {availableSubfolders.map((sub) => (
                        <button
                            className={`${localStyles.sourceChip} ${
                                selectedSubfolder === sub.path ? localStyles.sourceChipActive : ''
                            }`}
                            key={sub.id}
                            onClick={() => setSelectedSubfolder(sub.path)}
                            title={sub.path}
                            type="button"
                        >
                            <span>{sub.name}</span>
                            <span className={styles.filterCount}>{sub.fileCount}</span>
                        </button>
                    ))}
                </div>
            )}

            {entries.length > 0 && (
                <div className={styles.controlsRow}>
                    <div
                        aria-label="Local library views"
                        className={styles.filterBar}
                        role="tablist"
                    >
                        <button
                            aria-selected={
                                activeTab === 'tracks' && !activeAlbumGroup && !activeArtistGroup
                            }
                            className={`${styles.filterTab} ${
                                activeTab === 'tracks' && !activeAlbumGroup && !activeArtistGroup
                                    ? styles.filterTabActive
                                    : ''
                            }`}
                            onClick={() => {
                                setActiveTab('tracks');
                                handleClearDrilldown();
                            }}
                            role="tab"
                            type="button"
                        >
                            <span>Tracks</span>
                            <span className={styles.filterCount}>{filteredSongs.length}</span>
                        </button>
                        <button
                            aria-selected={activeTab === 'albums'}
                            className={`${styles.filterTab} ${
                                activeTab === 'albums' ? styles.filterTabActive : ''
                            }`}
                            onClick={() => {
                                setActiveTab('albums');
                                handleClearDrilldown();
                            }}
                            role="tab"
                            type="button"
                        >
                            <span>Albums</span>
                            <span className={styles.filterCount}>{groupedAlbums.length}</span>
                        </button>
                        <button
                            aria-selected={activeTab === 'artists'}
                            className={`${styles.filterTab} ${
                                activeTab === 'artists' ? styles.filterTabActive : ''
                            }`}
                            onClick={() => {
                                setActiveTab('artists');
                                handleClearDrilldown();
                            }}
                            role="tab"
                            type="button"
                        >
                            <span>Artists</span>
                            <span className={styles.filterCount}>{groupedArtists.length}</span>
                        </button>
                    </div>

                    <div className={styles.toolbarTools}>
                        <div className={styles.searchBox}>
                            <Icon icon="search" size={14} />
                            <input
                                aria-label="Filter local music"
                                className={styles.searchInput}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search local files, artists, albums"
                                type="text"
                                value={searchQuery}
                            />
                            {searchQuery && (
                                <button
                                    aria-label="Clear filter"
                                    className={styles.searchClearBtn}
                                    onClick={() => setSearchQuery('')}
                                    type="button"
                                >
                                    <Icon icon="x" size={12} />
                                </button>
                            )}
                        </div>

                        {activeTab === 'tracks' && !activeAlbumGroup && !activeArtistGroup && (
                            <select
                                aria-label="Sort local tracks"
                                className={styles.sortSelect}
                                onChange={(e) => setSortMode(e.target.value as LocalSort)}
                                value={sortMode}
                            >
                                <option value="name">Title</option>
                                <option value="artist">Artist</option>
                                <option value="album">Album</option>
                                <option value="duration">Duration</option>
                                <option value="recent">Date modified</option>
                            </select>
                        )}

                        <button
                            aria-label={sortDesc ? 'Sort ascending' : 'Sort descending'}
                            className={styles.secondaryPillBtn}
                            onClick={() => setSortDesc((prev) => !prev)}
                            type="button"
                        >
                            <Icon icon={sortDesc ? 'sortDesc' : 'sortAsc'} size={14} />
                        </button>
                    </div>
                </div>
            )}

            {isLoading ? (
                <div className={localStyles.statusNote}>Scanning your local music sources...</div>
            ) : roots.length === 0 ? (
                <EchoEmptyState
                    actions={
                        <>
                            <button
                                className={styles.primaryPillBtn}
                                disabled={isMutatingSources}
                                onClick={() => void handleAddDefaultMusic()}
                                type="button"
                            >
                                <Icon icon="folder" size={14} />
                                <span>Scan My Music folder</span>
                            </button>
                            <button
                                className={styles.secondaryPillBtn}
                                disabled={isMutatingSources}
                                onClick={() => void handleAddFolder()}
                                type="button"
                            >
                                <Icon icon="add" size={14} />
                                <span>Choose folder</span>
                            </button>
                            <button
                                className={styles.secondaryPillBtn}
                                disabled={isMutatingSources}
                                onClick={() => void handleAddFiles()}
                                type="button"
                            >
                                <Icon icon="emptySongImage" size={14} />
                                <span>Select audio files</span>
                            </button>
                        </>
                    }
                    description="Add a local folder or individual MP3, FLAC, WAV, M4A, AAC, OGG, or OPUS files. Echo keeps your files right where they are and extracts embedded cover art and track tags automatically."
                    icon="folder"
                    title="Your local music library is empty"
                />
            ) : entries.length === 0 ? (
                <EchoEmptyState
                    actions={
                        <>
                            <button
                                className={styles.primaryPillBtn}
                                disabled={isMutatingSources}
                                onClick={() => void handleAddFolder()}
                                type="button"
                            >
                                <Icon icon="folder" size={14} />
                                <span>Add another folder</span>
                            </button>
                            <button
                                className={styles.secondaryPillBtn}
                                disabled={isFetching}
                                onClick={() => void refreshLibrary()}
                                type="button"
                            >
                                <Icon icon="refresh" size={14} />
                                <span>Rescan</span>
                            </button>
                        </>
                    }
                    description="No supported audio files (.mp3, .flac, .m4a, .wav, .aac, .ogg, .opus, .alac) were found in your added folders yet."
                    icon="emptySongImage"
                    title="No playable audio files found"
                />
            ) : activeAlbumGroup ? (
                <>
                    <div className={localStyles.drilldownBanner}>
                        <div className={localStyles.drilldownCover}>
                            {activeAlbumGroup.album.imageUrl ? (
                                <img
                                    alt={activeAlbumGroup.album.name}
                                    className={localStyles.drilldownImg}
                                    src={activeAlbumGroup.album.imageUrl}
                                />
                            ) : (
                                <Icon icon="emptyAlbumImage" size="lg" />
                            )}
                        </div>
                        <div className={localStyles.drilldownMeta}>
                            <span className={localStyles.drilldownKicker}>Local Album</span>
                            <h2 className={localStyles.drilldownTitle}>
                                {activeAlbumGroup.album.name}
                            </h2>
                            <div className={localStyles.drilldownSub}>
                                {activeAlbumGroup.album.albumArtistName} ·{' '}
                                {activeAlbumGroup.songs.length}{' '}
                                {activeAlbumGroup.songs.length === 1 ? 'track' : 'tracks'}
                                {activeAlbumGroup.album.releaseYear
                                    ? ` · ${activeAlbumGroup.album.releaseYear}`
                                    : ''}
                            </div>
                            <div className={localStyles.drilldownActions}>
                                <button
                                    className={styles.secondaryPillBtn}
                                    onClick={handleClearDrilldown}
                                    type="button"
                                >
                                    <span>All Albums</span>
                                </button>
                                <button
                                    className={styles.primaryPillBtn}
                                    onClick={() =>
                                        handlePlayQueue(
                                            activeAlbumGroup.songs,
                                            Play.NOW,
                                            activeAlbumGroup.songs[0],
                                            activeAlbumGroup.album.name,
                                        )
                                    }
                                    type="button"
                                >
                                    <Icon icon="mediaPlay" size={14} />
                                    <span>Play</span>
                                </button>
                                <button
                                    className={styles.secondaryPillBtn}
                                    onClick={() =>
                                        handlePlayQueue(
                                            activeAlbumGroup.songs,
                                            Play.SHUFFLE,
                                            undefined,
                                            activeAlbumGroup.album.name,
                                        )
                                    }
                                    type="button"
                                >
                                    <Icon icon="mediaShuffle" size={14} />
                                    <span>Shuffle</span>
                                </button>
                                <button
                                    className={styles.secondaryPillBtn}
                                    onClick={() => {
                                        toggleEchoFavoriteAlbum(activeAlbumGroup.album);
                                        setFavRevision((r) => r + 1);
                                    }}
                                    type="button"
                                >
                                    <Icon
                                        fill={
                                            isEchoAlbumFavorite(activeAlbumGroup.album.id)
                                                ? 'primary'
                                                : undefined
                                        }
                                        icon="favorite"
                                        size={14}
                                    />
                                    <span>
                                        {isEchoAlbumFavorite(activeAlbumGroup.album.id)
                                            ? 'Liked'
                                            : 'Like'}
                                    </span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <div className={styles.songList}>
                        {activeAlbumGroup.songs.map((song, idx) => (
                            <EchoSongRow
                                isFavorite={favSongIds.has(song.id)}
                                isPaused={isPlaybackPaused}
                                isPlaying={currentSong?.id === song.id}
                                key={`${song.id}_${idx}`}
                                onContextMenu={(e) => {
                                    e.preventDefault();
                                    ContextMenuController.call({
                                        cmd: { items: [song], type: LibraryItem.SONG },
                                        event: e,
                                    });
                                }}
                                onOpenArtist={(_id, name) => {
                                    if (!name) return;
                                    setSelectedAlbumKey(null);
                                    setSelectedArtistKey(name);
                                    setActiveTab('artists');
                                }}
                                onPlay={() =>
                                    handlePlayQueue(
                                        activeAlbumGroup.songs,
                                        Play.NOW,
                                        song,
                                        activeAlbumGroup.album.name,
                                    )
                                }
                                onToggleFavorite={() => toggleEchoFavoriteSong(song)}
                                secondaryColumnText={
                                    song.codec ? song.codec.toUpperCase() : song.container || ''
                                }
                                song={song}
                            />
                        ))}
                    </div>
                </>
            ) : activeArtistGroup ? (
                <>
                    <div className={localStyles.drilldownBanner}>
                        <div
                            className={`${localStyles.drilldownCover} ${localStyles.drilldownCoverCircle}`}
                        >
                            {activeArtistGroup.artist.imageUrl ? (
                                <img
                                    alt={activeArtistGroup.artist.name}
                                    className={localStyles.drilldownImg}
                                    src={activeArtistGroup.artist.imageUrl}
                                />
                            ) : (
                                <Icon icon="emptyArtistImage" size="lg" />
                            )}
                        </div>
                        <div className={localStyles.drilldownMeta}>
                            <span className={localStyles.drilldownKicker}>Local Artist</span>
                            <h2 className={localStyles.drilldownTitle}>
                                {activeArtistGroup.artist.name}
                            </h2>
                            <div className={localStyles.drilldownSub}>
                                {activeArtistGroup.songs.length}{' '}
                                {activeArtistGroup.songs.length === 1 ? 'track' : 'tracks'} ·{' '}
                                {activeArtistGroup.albumCount}{' '}
                                {activeArtistGroup.albumCount === 1 ? 'album' : 'albums'}
                            </div>
                            <div className={localStyles.drilldownActions}>
                                <button
                                    className={styles.secondaryPillBtn}
                                    onClick={handleClearDrilldown}
                                    type="button"
                                >
                                    <span>All Artists</span>
                                </button>
                                <button
                                    className={styles.primaryPillBtn}
                                    onClick={() =>
                                        handlePlayQueue(
                                            activeArtistGroup.songs,
                                            Play.NOW,
                                            activeArtistGroup.songs[0],
                                            activeArtistGroup.artist.name,
                                        )
                                    }
                                    type="button"
                                >
                                    <Icon icon="mediaPlay" size={14} />
                                    <span>Play</span>
                                </button>
                                <button
                                    className={styles.secondaryPillBtn}
                                    onClick={() => {
                                        toggleEchoFavoriteArtist(activeArtistGroup.artist);
                                        setFavRevision((r) => r + 1);
                                    }}
                                    type="button"
                                >
                                    <Icon
                                        fill={
                                            isEchoArtistFavorite(activeArtistGroup.artist.id)
                                                ? 'primary'
                                                : undefined
                                        }
                                        icon="favorite"
                                        size={14}
                                    />
                                    <span>
                                        {isEchoArtistFavorite(activeArtistGroup.artist.id)
                                            ? 'Liked'
                                            : 'Like'}
                                    </span>
                                </button>
                            </div>
                        </div>
                    </div>

                    <div className={styles.songList}>
                        {activeArtistGroup.songs.map((song, idx) => (
                            <EchoSongRow
                                isFavorite={favSongIds.has(song.id)}
                                isPaused={isPlaybackPaused}
                                isPlaying={currentSong?.id === song.id}
                                key={`${song.id}_${idx}`}
                                onContextMenu={(e) => {
                                    e.preventDefault();
                                    ContextMenuController.call({
                                        cmd: { items: [song], type: LibraryItem.SONG },
                                        event: e,
                                    });
                                }}
                                onOpenAlbum={(albId) => {
                                    setSelectedArtistKey(null);
                                    setSelectedAlbumKey(albId);
                                    setActiveTab('albums');
                                }}
                                onPlay={() =>
                                    handlePlayQueue(
                                        activeArtistGroup.songs,
                                        Play.NOW,
                                        song,
                                        activeArtistGroup.artist.name,
                                    )
                                }
                                onToggleFavorite={() => toggleEchoFavoriteSong(song)}
                                song={song}
                            />
                        ))}
                    </div>
                </>
            ) : activeTab === 'tracks' ? (
                activeTracksToRender.length > 0 ? (
                    <div className={styles.songList}>
                        {activeTracksToRender.map((song, idx) => (
                            <EchoSongRow
                                isFavorite={favSongIds.has(song.id)}
                                isPaused={isPlaybackPaused}
                                isPlaying={currentSong?.id === song.id}
                                key={`${song.id}_${idx}`}
                                onContextMenu={(e) => {
                                    e.preventDefault();
                                    ContextMenuController.call({
                                        cmd: { items: [song], type: LibraryItem.SONG },
                                        event: e,
                                    });
                                }}
                                onOpenAlbum={(albId) => {
                                    setSelectedArtistKey(null);
                                    setSelectedAlbumKey(albId);
                                    setActiveTab('albums');
                                }}
                                onOpenArtist={(_artistId, name) => {
                                    if (!name) return;
                                    setSelectedAlbumKey(null);
                                    setSelectedArtistKey(name);
                                    setActiveTab('artists');
                                }}
                                onPlay={() => handlePlayQueue(activeTracksToRender, Play.NOW, song)}
                                onToggleFavorite={() => toggleEchoFavoriteSong(song)}
                                song={song}
                            />
                        ))}
                    </div>
                ) : (
                    <EchoEmptyState
                        description="No local tracks match your current filter."
                        icon="search"
                        title="No matching tracks"
                    />
                )
            ) : activeTab === 'albums' ? (
                groupedAlbums.length > 0 ? (
                    <div className={styles.mediaGrid}>
                        {groupedAlbums.map(({ album, songs }) => (
                            <EchoMediaCard
                                fallbackIcon="emptyAlbumImage"
                                imageUrl={album.imageUrl}
                                key={album.id}
                                onClick={() => setSelectedAlbumKey(album.id)}
                                onContextMenu={(e) => {
                                    e.preventDefault();
                                    ContextMenuController.call({
                                        cmd: { items: [album], type: LibraryItem.ALBUM },
                                        event: e,
                                    });
                                }}
                                onPlay={() =>
                                    handlePlayQueue(songs, Play.NOW, songs[0], album.name)
                                }
                                subtitle={`${album.albumArtistName} · ${songs.length} ${
                                    songs.length === 1 ? 'track' : 'tracks'
                                }`}
                                title={album.name}
                            />
                        ))}
                    </div>
                ) : (
                    <EchoEmptyState
                        description="No local albums match your current filter."
                        icon="emptyAlbumImage"
                        title="No matching albums"
                    />
                )
            ) : groupedArtists.length > 0 ? (
                <div className={styles.mediaGrid}>
                    {groupedArtists.map(({ albumCount, artist, songs }) => (
                        <EchoArtistCard
                            artist={artist}
                            key={artist.id}
                            onClick={() => setSelectedArtistKey(artist.id)}
                            onContextMenu={(e) => {
                                e.preventDefault();
                                ContextMenuController.call({
                                    cmd: { items: [artist], type: LibraryItem.ALBUM_ARTIST },
                                    event: e,
                                });
                            }}
                            subtitle={`${songs.length} ${songs.length === 1 ? 'track' : 'tracks'} · ${albumCount} ${
                                albumCount === 1 ? 'album' : 'albums'
                            }`}
                        />
                    ))}
                </div>
            ) : (
                <EchoEmptyState
                    description="No local artists match your current filter."
                    icon="emptyArtistImage"
                    title="No matching artists"
                />
            )}
        </div>
    );
};
