import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    fetchEchoLocalLibrary,
    toggleEchoFavoriteSong,
} from '/@/renderer/api/echo/echo-controller';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    EchoCollectionHero,
    EchoEmptyState,
    EchoSongRow,
    formatEchoTotalDuration,
    useEchoFavoriteSongIds,
} from '/@/renderer/features/shared/components/echo-library-items';
import styles from '/@/renderer/features/shared/components/echo-library-items.module.css';
import { usePlayerSong, usePlayerStatus } from '/@/renderer/store';
import { Icon } from '/@/shared/components/icon/icon';
import { toast } from '/@/shared/components/toast/toast';
import { LibraryItem, Song } from '/@/shared/types/domain-types';
import { Play, PlayerStatus } from '/@/shared/types/types';

export const EchoLocalView = () => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const player = usePlayer();
    const currentSong = usePlayerSong();
    const playerStatus = usePlayerStatus();
    const isPlaybackPaused = playerStatus !== PlayerStatus.PLAYING;
    const favSongIds = useEchoFavoriteSongIds();
    const [isMutatingSources, setIsMutatingSources] = useState(false);

    const { data, isFetching, isLoading, refetch } = useQuery({
        networkMode: 'always',
        queryFn: fetchEchoLocalLibrary,
        queryKey: ['echo-local-library'],
        refetchOnWindowFocus: false,
        staleTime: 1000 * 30,
    });

    const songs = useMemo(() => (data?.entries || []).map((entry) => entry.song), [data?.entries]);
    const roots = useMemo(() => data?.roots || [], [data?.roots]);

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
                    } to Local`,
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

    const handleRemoveTrack = useCallback(
        async (song: Song) => {
            if (!window.api?.utils?.localRemoveTrack) {
                toast.error({ message: 'Remove is only available in the desktop app.' });
                return;
            }
            setIsMutatingSources(true);
            try {
                await window.api.utils.localRemoveTrack(song.id);
                toast.success({ message: 'Removed from Local' });
                await refreshLibrary();
            } catch (err: any) {
                toast.error({ message: err?.message || 'Could not remove song' });
            } finally {
                setIsMutatingSources(false);
            }
        },
        [refreshLibrary],
    );

    const handleRemoveAll = useCallback(async () => {
        if (!window.api?.utils?.localClearAll) {
            toast.error({ message: 'Remove all is only available in the desktop app.' });
            return;
        }
        setIsMutatingSources(true);
        try {
            await window.api.utils.localClearAll();
            toast.success({ message: 'Removed all local songs' });
            await refreshLibrary();
        } catch (err: any) {
            toast.error({ message: err?.message || 'Could not clear local library' });
        } finally {
            setIsMutatingSources(false);
        }
    }, [refreshLibrary]);

    const handlePlaySongs = useCallback(
        (playMode: Play, startSong?: Song) => {
            if (!songs.length) return;
            const target = startSong || songs[0];
            if (startSong && currentSong?.id === startSong.id) {
                player.mediaSeekToTimestamp(0);
                player.mediaPlay();
                return;
            }
            player.addToQueueByData(songs, playMode, target.id, undefined, undefined, {
                contextId: 'local-library',
                contextName: t('page.folderList.title', 'Local'),
                type: 'collection',
            });
        },
        [currentSong?.id, player, songs, t],
    );

    const totalDurationMs = useMemo(
        () => songs.reduce((acc, s) => acc + (s.duration || 0), 0),
        [songs],
    );

    const subtitleText = useMemo(() => {
        const countText = `${songs.length} ${songs.length === 1 ? 'song' : 'songs'}`;
        const durText = formatEchoTotalDuration(totalDurationMs);
        return durText ? `${countText} · ${durText}` : countText;
    }, [songs.length, totalDurationMs]);

    return (
        <EchoCollectionHero
            actions={
                <>
                    <button
                        className={styles.heroPlayPillBtn}
                        disabled={songs.length === 0}
                        onClick={() => handlePlaySongs(Play.NOW)}
                        type="button"
                    >
                        <Icon icon="mediaPlay" size={14} />
                        <span>{t('player.play', 'Play')}</span>
                    </button>
                    <button
                        className={styles.heroSecondaryPillBtn}
                        disabled={songs.length === 0}
                        onClick={() => handlePlaySongs(Play.SHUFFLE)}
                        type="button"
                    >
                        <Icon icon="mediaShuffle" size={14} />
                        <span>{t('player.shuffle', 'Shuffle')}</span>
                    </button>
                    <button
                        className={styles.heroSecondaryPillBtn}
                        disabled={isMutatingSources}
                        onClick={() => void handleAddFolder()}
                        type="button"
                    >
                        <Icon icon="folder" size={14} />
                        <span>Add folder</span>
                    </button>
                    <button
                        className={styles.heroSecondaryPillBtn}
                        disabled={isMutatingSources}
                        onClick={() => void handleAddFiles()}
                        type="button"
                    >
                        <Icon icon="add" size={14} />
                        <span>Add files</span>
                    </button>
                    <button
                        aria-label="Rescan local library"
                        className={styles.heroSecondaryPillBtn}
                        disabled={isFetching}
                        onClick={() => void refreshLibrary()}
                        title="Rescan local folders"
                        type="button"
                    >
                        <Icon icon="refresh" size={14} />
                        <span>{isFetching ? 'Scanning...' : 'Rescan'}</span>
                    </button>
                    <button
                        aria-label="Remove all local songs"
                        className={styles.heroSecondaryPillBtn}
                        disabled={isMutatingSources || (roots.length === 0 && songs.length === 0)}
                        onClick={() => void handleRemoveAll()}
                        title="Remove all songs from Local (files stay on disk)"
                        type="button"
                    >
                        <Icon icon="delete" size={14} />
                        <span>Remove all</span>
                    </button>
                </>
            }
            coverColor="#009e8e"
            coverIcon="folderFilled"
            kicker={t('entity.playlist', { count: 1 })}
            subtitle={subtitleText}
            title={t('page.folderList.title', 'Local')}
        >
            {isLoading ? (
                <div className={styles.collectionStatusNote}>
                    Scanning your local music sources...
                </div>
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
            ) : songs.length === 0 ? (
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
            ) : (
                <div className={styles.songList}>
                    {songs.map((song, idx) => (
                        <EchoSongRow
                            isFavorite={favSongIds.has(song.id)}
                            isPaused={isPlaybackPaused}
                            isPlaying={currentSong?.id === song.id}
                            key={`${song.id}_${idx}`}
                            onContextMenu={(e) => {
                                e.preventDefault();
                                ContextMenuController.call({
                                    cmd: {
                                        context: 'local',
                                        items: [song],
                                        onRemove: (target) => void handleRemoveTrack(target),
                                        type: LibraryItem.SONG,
                                    },
                                    event: e,
                                });
                            }}
                            onPlay={() => handlePlaySongs(Play.NOW, song)}
                            onToggleFavorite={() => toggleEchoFavoriteSong(song)}
                            song={song}
                        />
                    ))}
                </div>
            )}
        </EchoCollectionHero>
    );
};
