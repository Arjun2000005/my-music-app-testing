import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import isElectron from 'is-electron';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './lyrics.module.css';

import { queryKeys } from '/@/renderer/api/query-keys';
import { eventEmitter } from '/@/renderer/events/event-emitter';
import { PlayerLyricsFetchedEventPayload } from '/@/renderer/events/events';
import { translateLyrics } from '/@/renderer/features/lyrics/api/lyric-translate';
import {
    alternateToMetadata,
    computeSelectedFromResult,
    consumePendingLyricsUpgrade,
    fetchLyricsFromSource,
    getDisplayOffset,
    lyricsQueries,
    type LyricsQueryResult,
    mergeUpgradedRemoteAuto,
    prefetchQueueLyrics,
    recordPendingLyricsUpgrade,
    songToV2Query,
    v2PayloadToMetadata,
} from '/@/renderer/features/lyrics/api/lyrics-api';
import {
    formatStructuredLyricLabel,
    getLyricLineText,
    getLyricsLayers,
    getOverlayLayerKey,
    lyricsHasWordCues,
    synthesizeWordCuesForSyncedLyrics,
} from '/@/renderer/features/lyrics/api/lyrics-utils';
import { CanvasLyricsView } from '/@/renderer/features/lyrics/canvas/canvas-lyrics-view';
import { EmptyLyricsLottie } from '/@/renderer/features/lyrics/components/empty-lyrics-lottie';
import { openLyricsExportModal } from '/@/renderer/features/lyrics/components/lyrics-export-form';
import {
    useFuriganaLyrics,
    useRomajiLyrics,
    useSyncedRomajiLyrics,
} from '/@/renderer/features/lyrics/hooks/use-furigana-lyrics';
import { LyricsActions } from '/@/renderer/features/lyrics/lyrics-actions';
import { SynchronizedLyricsProps } from '/@/renderer/features/lyrics/synchronized-lyrics';
import {
    UnsynchronizedLyrics,
    UnsynchronizedLyricsProps,
} from '/@/renderer/features/lyrics/unsynchronized-lyrics';
import { openLyricsSettingsModal } from '/@/renderer/features/lyrics/utils/open-lyrics-settings-modal';
import { usePlayerEvents } from '/@/renderer/features/player/audio-player/hooks/use-player-events';
import { useIsRadioActive } from '/@/renderer/features/radio/hooks/use-radio-player';
import { ComponentErrorBoundary } from '/@/renderer/features/shared/components/component-error-boundary';
import { queryClient } from '/@/renderer/lib/react-query';
import { useLyricsSettings, usePlayerSong, usePlayerStore } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Center } from '/@/shared/components/center/center';
import { Group } from '/@/shared/components/group/group';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import {
    FullLyricsMetadata,
    LyricSource,
    LyricsOverride,
    QueueSong,
} from '/@/shared/types/domain-types';
import { resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

type LyricsProps = {
    compact?: boolean;
    fadeOutNoLyricsMessage?: boolean;
    paused?: boolean;
    settingsKey?: string;
};

function doesTrackKeyMatchSong(trackKey: string, song: QueueSong): boolean {
    if (!trackKey) return false;
    const rawSong = song as QueueSong & { isrc?: string; shareLink?: string; videoId?: string };
    const cleanIsrc = rawSong.isrc
        ?.trim()
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
    if (cleanIsrc && cleanIsrc.length >= 10) {
        return trackKey === `isrc:${cleanIsrc}`;
    }
    const cleanId = song.id?.toString().trim();
    if (cleanId && trackKey === `id:${cleanId}`) {
        return true;
    }
    const videoId = resolveSongVideoId(rawSong);
    if (videoId && trackKey === `yt:${videoId}`) {
        return true;
    }
    return trackKey.startsWith('hash:');
}

export const Lyrics = ({
    compact = false,
    fadeOutNoLyricsMessage = true,
    paused = false,
    settingsKey = 'default',
}: LyricsProps) => {
    const currentSong = usePlayerSong();
    const isRadioActive = useIsRadioActive();

    const isLyricsDisabled = isRadioActive;

    const {
        delayMs,
        enableAutoTranslation,
        enableFurigana,
        enableRomaji,
        preferLocalLyrics,
        translationApiKey,
        translationApiProvider,
        translationTargetLanguage,
    } = useLyricsSettings();
    const { t } = useTranslation();
    const [index, setIndexState] = useState(0);
    const [translatedLyrics, setTranslatedLyrics] = useState<null | string>(null);
    const [showTranslation, setShowTranslation] = useState(false);
    const [visibleOverlayLayerKeys, setVisibleOverlayLayerKeys] = useLocalStorage<string[]>({
        defaultValue: [],
        key: `lyrics:visible-overlay-layers:${settingsKey}`,
    });
    const [pendingSongId, setPendingSongId] = useState<string | undefined>(currentSong?.id);
    const lyricsFetchTimeoutRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const previousSongIdRef = useRef<string | undefined>(currentSong?.id);

    useEffect(() => {
        const currentSongId = currentSong?.id;
        const previousSongId = previousSongIdRef.current;

        if (currentSongId === previousSongId) {
            return;
        }

        previousSongIdRef.current = currentSongId;
        setPendingSongId(undefined);

        if (!currentSongId) {
            return;
        }

        clearTimeout(lyricsFetchTimeoutRef.current);
        lyricsFetchTimeoutRef.current = setTimeout(() => {
            setPendingSongId(currentSongId);
        }, 150);

        return () => {
            clearTimeout(lyricsFetchTimeoutRef.current);
        };
    }, [currentSong?.id]);

    const lyricsKey = useMemo(() => {
        if (!currentSong?._serverId || !currentSong?.id) return null;
        return queryKeys.songs.lyrics(currentSong._serverId, { songId: currentSong.id });
    }, [currentSong]);

    const shouldFetchLyrics = !isLyricsDisabled && !!currentSong?._serverId && !!currentSong?.id;
    const isWaitingToFetchLyrics = shouldFetchLyrics && pendingSongId !== currentSong?.id;

    const { data, isLoading, isRefetching } = useQuery(
        lyricsQueries.songLyrics(
            {
                options: {
                    enabled:
                        !!pendingSongId && pendingSongId === currentSong?.id && !isLyricsDisabled,
                },
                query: { songId: currentSong?.id || '' },
                serverId: currentSong?._serverId || '',
            },
            currentSong,
        ),
    );

    useEffect(() => {
        const handlePlayerLyricsFetched = (payload: PlayerLyricsFetchedEventPayload) => {
            eventEmitter.emit('PLAYER_LYRICS_FETCHED', payload);
        };

        if (data && data.selected) {
            handlePlayerLyricsFetched({
                lyrics: data.selected,
                offsetMs: data.selectedOffsetMs,
                synced: data.selectedSynced,
            });
        }

        return () => {
            eventEmitter.off('PLAYER_LYRICS_FETCHED', handlePlayerLyricsFetched);
        };
    }, [data]);

    const indexToUse = data?.selectedStructuredIndex ?? index;
    useEffect(() => {
        if (data != null) setIndexState(data.selectedStructuredIndex);
    }, [data]);

    const { selected: lyrics, selectedSynced: synced } = useMemo(() => {
        if (!data) return { selected: null, selectedSynced: false };
        return computeSelectedFromResult(data, preferLocalLyrics, indexToUse);
    }, [data, indexToUse, preferLocalLyrics]);

    const { data: furiganaConvertedLyrics } = useFuriganaLyrics(lyrics?.lyrics, !!enableFurigana);
    const { data: romajiConvertedLyrics, isFetching: isFetchingRomaji } = useRomajiLyrics(
        lyrics?.lyrics,
        !!enableRomaji,
    );

    const displayLyrics = useMemo(() => {
        if (isLyricsDisabled || !lyrics) return null;
        let activeLyrics = lyrics;
        // Furigana only applies to UNSYNCED (plain text) lyrics
        if (enableFurigana && furiganaConvertedLyrics && !synced) {
            activeLyrics = { ...lyrics, lyrics: furiganaConvertedLyrics };
        }
        // Echo-Music architecture: Every synced lyric line is word-by-word syncable
        if (synced && 'lyrics' in activeLyrics && Array.isArray(activeLyrics.lyrics)) {
            activeLyrics = {
                ...activeLyrics,
                lyrics: synthesizeWordCuesForSyncedLyrics(activeLyrics.lyrics),
            };
        }
        return activeLyrics;
    }, [enableFurigana, isLyricsDisabled, lyrics, furiganaConvertedLyrics, synced]);

    const rawSyncedLyrics = useMemo(() => {
        if (
            !synced ||
            !displayLyrics ||
            !('lyrics' in displayLyrics) ||
            !Array.isArray(displayLyrics.lyrics)
        ) {
            return null;
        }

        return displayLyrics.lyrics;
    }, [displayLyrics, synced]);

    const currentOffsetMs = useMemo(() => {
        if (!data) return 0;
        return getDisplayOffset(lyrics, data.selectedOffsetMs, indexToUse, data.local, delayMs);
    }, [data, delayMs, indexToUse, lyrics]);

    const layers = useMemo(() => {
        if (!Array.isArray(data?.local)) {
            return null;
        }

        return getLyricsLayers(data.local);
    }, [data]);

    const overlayLayerToggles = useMemo(() => {
        if (!layers?.overlayLayers.length) {
            return [];
        }

        return layers.overlayLayers.map((layer) => ({
            key: getOverlayLayerKey(layer),
            kind: layer.synced ? (layer.kind ?? 'main') : 'main',
            label: formatStructuredLyricLabel(layer),
        }));
    }, [layers]);

    const visibleOverlayKeys = useMemo(
        () => new Set(visibleOverlayLayerKeys),
        [visibleOverlayLayerKeys],
    );

    const visibleOverlayLayers = useMemo(() => {
        if (!layers?.overlayLayers.length || !visibleOverlayKeys.size) {
            return [];
        }

        return layers.overlayLayers.filter((layer) =>
            visibleOverlayKeys.has(getOverlayLayerKey(layer)),
        );
    }, [layers, visibleOverlayKeys]);

    const pronunciationLyricsOverlay = useMemo(() => {
        const layer = visibleOverlayLayers.find(
            (entry) => entry.synced && entry.kind === 'pronunciation',
        );

        return layer?.synced ? layer.lyrics : null;
    }, [visibleOverlayLayers]);

    const translationLyricsOverlay = useMemo(() => {
        const layer = visibleOverlayLayers.find(
            (entry) => entry.synced && entry.kind === 'translation',
        );

        return layer?.synced ? layer.lyrics : null;
    }, [visibleOverlayLayers]);

    const extraOverlayLyrics = useMemo(() => {
        return visibleOverlayLayers
            .filter(
                (entry) =>
                    entry.synced && entry.kind !== 'pronunciation' && entry.kind !== 'translation',
            )
            .map((entry) => (entry.synced ? entry.lyrics : null))
            .filter((entry): entry is NonNullable<typeof entry> => entry != null);
    }, [visibleOverlayLayers]);

    const selectedAgents = useMemo(() => {
        if (!lyrics || !('synced' in lyrics) || !lyrics.synced) {
            return undefined;
        }

        return lyrics.agents;
    }, [lyrics]);

    const displayOffsetMs = isLyricsDisabled ? 0 : currentOffsetMs;
    const useServerPronunciation = !!pronunciationLyricsOverlay;

    const shouldGenerateSyncedRomaji =
        !!enableRomaji &&
        !!rawSyncedLyrics &&
        lyricsHasWordCues(rawSyncedLyrics) &&
        !useServerPronunciation;

    const { data: syncedRomajiLyrics, isFetching: isFetchingSyncedRomaji } = useSyncedRomajiLyrics(
        rawSyncedLyrics,
        shouldGenerateSyncedRomaji,
    );

    // Detect true word/syllable sync before line-level word synthesis fills fallback cues
    const isRealWordSynced = useMemo(() => {
        if (!synced || !lyrics || !('lyrics' in lyrics) || !Array.isArray(lyrics.lyrics)) {
            return false;
        }
        if ('wordSynced' in lyrics && typeof lyrics.wordSynced === 'boolean') {
            return lyrics.wordSynced;
        }
        return lyricsHasWordCues(lyrics.lyrics);
    }, [lyrics, synced]);

    // Syllable / word karaoke when word cues are available from TTML / enhanced LRC
    const isKaraoke = useMemo(() => {
        return Boolean(rawSyncedLyrics && lyricsHasWordCues(rawSyncedLyrics));
    }, [rawSyncedLyrics]);

    const syncedLyricsProps = useMemo(() => {
        if (!displayLyrics) {
            return null;
        }

        return {
            ...(displayLyrics as SynchronizedLyricsProps),
            extraOverlayLyrics: isKaraoke ? extraOverlayLyrics : undefined,
            offsetMs: displayOffsetMs,
            pronunciationLyrics: pronunciationLyricsOverlay,
            romajiLyrics:
                enableRomaji && !useServerPronunciation && !shouldGenerateSyncedRomaji
                    ? (romajiConvertedLyrics as SynchronizedLyricsProps['romajiLyrics'])
                    : null,
            settingsKey,
            syncedRomajiLyrics: shouldGenerateSyncedRomaji ? (syncedRomajiLyrics ?? null) : null,
            translatedLyrics:
                showTranslation && !translationLyricsOverlay ? translatedLyrics : null,
            translationLyrics: translationLyricsOverlay,
        };
    }, [
        displayLyrics,
        displayOffsetMs,
        enableRomaji,
        extraOverlayLyrics,
        isKaraoke,
        pronunciationLyricsOverlay,
        romajiConvertedLyrics,
        shouldGenerateSyncedRomaji,
        syncedRomajiLyrics,
        settingsKey,
        showTranslation,
        translatedLyrics,
        translationLyricsOverlay,
        useServerPronunciation,
    ]);

    const handleOnSearchOverride = useCallback(
        (params: LyricsOverride, preloadedData?: FullLyricsMetadata | null) => {
            if (!lyricsKey) return;
            if (preloadedData) {
                queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (prev) => {
                    const base: LyricsQueryResult = prev ?? {
                        local: null,
                        overrideData: null,
                        overrideSelection: params,
                        remoteAuto: null,
                        selected: null,
                        selectedOffsetMs: null,
                        selectedStructuredIndex: 0,
                        selectedSynced: false,
                        suppressRemoteAuto: false,
                    };
                    const merged: LyricsQueryResult = {
                        ...base,
                        overrideData: preloadedData,
                        overrideSelection: params,
                        suppressRemoteAuto: false,
                    };
                    const { selected: nextSelected, selectedSynced: nextSynced } =
                        computeSelectedFromResult(
                            merged,
                            preferLocalLyrics,
                            merged.selectedStructuredIndex,
                        );
                    return {
                        ...merged,
                        selected: nextSelected,
                        selectedSynced: nextSynced,
                    };
                });
                return;
            }
            queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (prev) =>
                prev
                    ? {
                          ...prev,
                          overrideData: null,
                          overrideSelection: params,
                          suppressRemoteAuto: false,
                      }
                    : prev,
            );
            queryClient.invalidateQueries({ queryKey: lyricsKey });
        },
        [lyricsKey, preferLocalLyrics],
    );

    const currentSource = useMemo(() => {
        if (!displayLyrics) return undefined;
        if ('source' in displayLyrics && displayLyrics.source) {
            return displayLyrics.source;
        }
        return undefined;
    }, [displayLyrics]);

    const attempts = useMemo(() => {
        if (!displayLyrics) return undefined;
        if ('attempts' in displayLyrics && (displayLyrics as any).attempts) {
            return (displayLyrics as any).attempts as Record<string, string>;
        }
        return undefined;
    }, [displayLyrics]);

    const selectedScore = useMemo(() => {
        if (displayLyrics && 'score' in displayLyrics) {
            return displayLyrics.score ?? null;
        }
        return null;
    }, [displayLyrics]);

    const alternates = useMemo(() => {
        if (data?.remoteAuto?.alternates?.length) {
            return data.remoteAuto.alternates;
        }
        if (displayLyrics && 'alternates' in displayLyrics && displayLyrics.alternates?.length) {
            return displayLyrics.alternates;
        }
        return [];
    }, [data, displayLyrics]);

    const syncLevel = useMemo(() => {
        if (displayLyrics && 'syncLevel' in displayLyrics) {
            return displayLyrics.syncLevel;
        }
        return undefined;
    }, [displayLyrics]);

    const isInstrumental = useMemo(() => {
        return Boolean(
            displayLyrics && 'isInstrumental' in displayLyrics && displayLyrics.isInstrumental,
        );
    }, [displayLyrics]);

    const handlePickSource = useCallback(
        async (sourceId: string) => {
            if (!currentSong || !lyricsKey) return;

            const cachedAlt = alternates.find(
                (a) => a.provider.toLowerCase() === sourceId.toLowerCase(),
            );
            const v2Ipc = isElectron() ? window.api.lyrics : null;

            // Instant switch when candidate is already cached in alternates
            if (cachedAlt) {
                const pickedMeta = alternateToMetadata(cachedAlt, {
                    attempts,
                    offsetMs: data?.selectedOffsetMs ?? currentOffsetMs,
                    song: currentSong,
                    trackKey: data?.remoteAuto?.trackKey,
                });
                pickedMeta.alternates = alternates;

                queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (prev) =>
                    prev
                        ? {
                              ...prev,
                              overrideData: pickedMeta,
                              overrideSelection: {
                                  artist: currentSong.artistName || '',
                                  id: currentSong.id,
                                  name: currentSong.name || '',
                                  remote: sourceId !== 'LocalFile',
                                  source: sourceId as LyricSource,
                              },
                          }
                        : prev,
                );

                void v2Ipc?.pickProviderV2?.({
                    provider: sourceId,
                    query: songToV2Query(currentSong),
                });
                return;
            }

            try {
                const result = await fetchLyricsFromSource(currentSong, sourceId as LyricSource);
                if (result) {
                    queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (prev) =>
                        prev
                            ? {
                                  ...prev,
                                  overrideData: result,
                                  overrideSelection: {
                                      artist: currentSong.artistName || '',
                                      id: currentSong.id,
                                      name: currentSong.name || '',
                                      remote: sourceId !== 'LocalFile',
                                      source: sourceId as LyricSource,
                                  },
                              }
                            : prev,
                    );
                }
            } catch (error) {
                console.error(`Failed to fetch lyrics from ${sourceId}:`, error);
            }
        },
        [
            alternates,
            attempts,
            currentOffsetMs,
            currentSong,
            data?.remoteAuto?.trackKey,
            data?.selectedOffsetMs,
            lyricsKey,
        ],
    );

    const handleRefreshSources = useCallback(() => {
        if (!lyricsKey) return;
        if (currentSong && isElectron()) {
            void window.api.lyrics.clearCacheV2?.(songToV2Query(currentSong));
        }
        queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (prev) =>
            prev
                ? {
                      ...prev,
                      overrideData: null,
                      overrideSelection: null,
                      suppressRemoteAuto: false,
                  }
                : prev,
        );
        queryClient.invalidateQueries({ queryKey: lyricsKey });
    }, [currentSong, lyricsKey]);

    const handleUpdateOffset = useCallback(
        (offsetMs: number) => {
            if (!currentSong || !lyricsKey) return;

            if (isElectron()) {
                void window.api.lyrics.setOffsetV2?.({
                    offsetMs,
                    queryOrKey: songToV2Query(currentSong),
                });
            }

            queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (prev) => {
                if (!prev) return prev;
                const updated = { ...prev, selectedOffsetMs: offsetMs };
                if (Array.isArray(prev.local) && prev.local.length > 0) {
                    const idx = Math.min(indexToUse, prev.local.length - 1);
                    updated.local = [...prev.local];
                    updated.local[idx] = {
                        ...updated.local[idx],
                        offsetMs,
                    };
                }
                return updated;
            });
        },
        [currentSong, indexToUse, lyricsKey],
    );

    const setIndex = useCallback(
        (newIndex: number) => {
            setIndexState(newIndex);
            if (!lyricsKey || !data) return;
            const { selected: nextSelected, selectedSynced: nextSynced } =
                computeSelectedFromResult(data, preferLocalLyrics, newIndex);
            const nextOffset = getDisplayOffset(
                nextSelected,
                data.selectedOffsetMs,
                newIndex,
                data.local,
                delayMs,
            );
            queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (prev) =>
                prev
                    ? {
                          ...prev,
                          selected: nextSelected,
                          selectedOffsetMs: nextOffset,
                          selectedStructuredIndex: newIndex,
                          selectedSynced: nextSynced,
                      }
                    : prev,
            );
        },
        [data, delayMs, lyricsKey, preferLocalLyrics],
    );

    const handleOnRemoveLyric = useCallback(async () => {
        if (!currentSong || !lyricsKey) return;

        queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (prev) =>
            prev
                ? {
                      ...prev,
                      overrideData: null,
                      overrideSelection: null,
                      remoteAuto: null,
                      suppressRemoteAuto: true,
                  }
                : prev,
        );
        await queryClient.invalidateQueries({ queryKey: lyricsKey });
    }, [currentSong, lyricsKey]);

    const fetchTranslation = useCallback(async () => {
        if (!lyrics || isLyricsDisabled) return;
        const originalLyrics = Array.isArray(lyrics.lyrics)
            ? lyrics.lyrics.map((line) => getLyricLineText(line)).join('\n')
            : lyrics.lyrics;
        const TranslatedText: null | string = await translateLyrics(
            originalLyrics,
            translationApiKey,
            translationApiProvider,
            translationTargetLanguage,
        );
        setTranslatedLyrics(TranslatedText);
        setShowTranslation(true);
    }, [
        isLyricsDisabled,
        lyrics,
        translationApiKey,
        translationApiProvider,
        translationTargetLanguage,
    ]);

    const handleOnTranslateLyric = useCallback(async () => {
        if (translatedLyrics) {
            setShowTranslation(!showTranslation);
            return;
        }
        await fetchTranslation();
    }, [translatedLyrics, showTranslation, fetchTranslation]);

    const handleToggleOverlayLayer = useCallback(
        (key: string) => {
            setVisibleOverlayLayerKeys((current) => {
                const next = new Set(current);
                if (next.has(key)) {
                    next.delete(key);
                } else {
                    next.add(key);
                }
                return Array.from(next);
            });
        },
        [setVisibleOverlayLayerKeys],
    );

    usePlayerEvents(
        {
            onCurrentSongChange: () => {
                setIndexState(0);
                setShowTranslation(false);
                setTranslatedLyrics(null);
            },
        },
        [],
    );

    const activeTrackKeyRef = useRef<string | undefined>(data?.remoteAuto?.trackKey);
    activeTrackKeyRef.current = data?.remoteAuto?.trackKey;

    const applyUpgradeToQuery = useCallback(
        (upgraded: FullLyricsMetadata, trackKey?: string) => {
            if (!lyricsKey) return;
            queryClient.setQueryData<LyricsQueryResult>(lyricsKey, (prev) => {
                if (!prev || prev.overrideSelection) return prev;
                if (
                    trackKey &&
                    prev.remoteAuto?.trackKey &&
                    prev.remoteAuto.trackKey !== trackKey
                ) {
                    return prev;
                }

                const nextRemoteAuto = mergeUpgradedRemoteAuto(prev.remoteAuto, upgraded);
                if (!nextRemoteAuto) return prev;

                const { selected: nextSelected, selectedSynced: nextSynced } =
                    computeSelectedFromResult(
                        { ...prev, remoteAuto: nextRemoteAuto },
                        preferLocalLyrics,
                        prev.selectedStructuredIndex,
                    );
                return {
                    ...prev,
                    remoteAuto: nextRemoteAuto,
                    selected: nextSelected,
                    selectedSynced: nextSynced,
                };
            });
        },
        [lyricsKey, preferLocalLyrics],
    );

    useEffect(() => {
        if (!isElectron() || !currentSong || !lyricsKey) return undefined;

        const unsubscribe = window.api.lyrics.onBackgroundUpgradeV2?.(({ payload, trackKey }) => {
            const activeTrackKey = activeTrackKeyRef.current;
            if (
                activeTrackKey
                    ? trackKey !== activeTrackKey
                    : !doesTrackKeyMatchSong(trackKey, currentSong)
            ) {
                return;
            }

            const upgraded = v2PayloadToMetadata(payload, currentSong);
            if (!upgraded) return;

            const existing = queryClient.getQueryData<LyricsQueryResult>(lyricsKey);
            if (!existing) {
                recordPendingLyricsUpgrade(trackKey, upgraded);
                return;
            }

            applyUpgradeToQuery(upgraded, trackKey);
        });

        return () => {
            unsubscribe?.();
        };
    }, [applyUpgradeToQuery, currentSong, lyricsKey]);

    useEffect(() => {
        const trackKey = data?.remoteAuto?.trackKey;
        if (!trackKey || !lyricsKey) return;
        const pending = consumePendingLyricsUpgrade(trackKey);
        if (pending) {
            applyUpgradeToQuery(pending, trackKey);
        }
    }, [applyUpgradeToQuery, data?.remoteAuto?.trackKey, lyricsKey]);

    useEffect(() => {
        if (isLoading || isRefetching || !currentSong || isLyricsDisabled) return;

        const state = usePlayerStore.getState();
        const queue = state.getQueue?.();
        if (!queue?.items?.length) return;
        const currentIdx = queue.items.findIndex((s) => s.id === currentSong.id);
        if (currentIdx >= 0) {
            const upcoming = queue.items.slice(currentIdx + 1, currentIdx + 3);
            if (upcoming.length > 0) {
                prefetchQueueLyrics(upcoming);
            }
        }
    }, [currentSong, isLoading, isLyricsDisabled, isRefetching]);

    useEffect(() => {
        if (displayLyrics && !translatedLyrics && enableAutoTranslation) {
            fetchTranslation();
        }
    }, [displayLyrics, translatedLyrics, enableAutoTranslation, fetchTranslation]);

    const languages = useMemo(() => {
        const local = data?.local;
        if (Array.isArray(local)) {
            return local.map((lyric, idx) => ({
                label: formatStructuredLyricLabel(lyric),
                value: idx.toString(),
            }));
        }
        if (local && !Array.isArray(local) && 'lyrics' in local) {
            return [{ label: 'xxx', value: '0' }];
        }
        return [];
    }, [data?.local]);

    const isWaitingForRomaji =
        !!enableRomaji &&
        !!lyrics &&
        (isFetchingRomaji || (shouldGenerateSyncedRomaji && isFetchingSyncedRomaji));

    const isLoadingLyrics =
        shouldFetchLyrics &&
        (isWaitingToFetchLyrics || isLoading || isRefetching || isWaitingForRomaji);
    const hasNoLyrics = !displayLyrics;
    const [shouldFadeOut, setShouldFadeOut] = useState(false);

    useEffect(() => {
        if (!fadeOutNoLyricsMessage) {
            setShouldFadeOut(false);
            return undefined;
        }

        if (!isLoadingLyrics && hasNoLyrics) {
            const timer = setTimeout(() => {
                setShouldFadeOut(true);
            }, 3000);
            return () => clearTimeout(timer);
        }

        if (!hasNoLyrics) {
            setShouldFadeOut(false);
        }

        return undefined;
    }, [isLoadingLyrics, hasNoLyrics, fadeOutNoLyricsMessage]);

    const handleExportLyrics = useCallback(() => {
        if (lyrics && !isLyricsDisabled) {
            openLyricsExportModal({ lyrics, offsetMs: currentOffsetMs, synced });
        }
    }, [currentOffsetMs, isLyricsDisabled, lyrics, synced]);

    const handleOpenSettings = () => {
        openLyricsSettingsModal(settingsKey);
    };

    if (compact && isLyricsDisabled) {
        return null;
    }

    return (
        <ComponentErrorBoundary>
            <div className={clsx(styles.lyricsContainer, compact && styles.lyricsContainerCompact)}>
                {!compact && (
                    <ActionIcon
                        className={styles.settingsIcon}
                        icon="settings2"
                        iconProps={{ size: 'lg' }}
                        onClick={handleOpenSettings}
                        pos="absolute"
                        right={0}
                        top={0}
                        variant="subtle"
                    />
                )}
                {isLoadingLyrics ? (
                    <Spinner container />
                ) : (
                    <AnimatePresence mode="sync">
                        {hasNoLyrics ? (
                            <Center flex={1} w="100%">
                                <motion.div
                                    animate={{ opacity: shouldFadeOut ? 0 : 1 }}
                                    initial={{ opacity: 1 }}
                                    transition={{ duration: 0.5 }}
                                >
                                    {compact ? (
                                        <Stack align="center" gap={2}>
                                            <EmptyLyricsLottie
                                                className={styles.compactEmptyLottie}
                                                paused={paused}
                                            />
                                            <Text
                                                className={styles.compactEmptyLabel}
                                                fw={500}
                                                isNoSelect
                                                size="xs"
                                            >
                                                {t('page.fullscreenPlayer.noLyrics')}
                                            </Text>
                                        </Stack>
                                    ) : (
                                        <Group>
                                            <Text fw={500} isMuted isNoSelect>
                                                {t('page.fullscreenPlayer.noLyrics')}
                                            </Text>
                                        </Group>
                                    )}
                                </motion.div>
                            </Center>
                        ) : isInstrumental ? (
                            <motion.div
                                animate={{ opacity: 1 }}
                                className={clsx(
                                    styles.scrollContainer,
                                    styles.scrollContainerCanvas,
                                )}
                                initial={{ opacity: 0 }}
                                transition={{ duration: 0.5 }}
                            >
                                <CanvasLyricsView
                                    artist={currentSong?.artistName || ''}
                                    compact={compact}
                                    isRealWordSynced={false}
                                    lyrics={[
                                        {
                                            isGap: true,
                                            startMs: 0,
                                            text: '',
                                        },
                                    ]}
                                    name={currentSong?.name || ''}
                                    offsetMs={displayOffsetMs}
                                    paused={paused}
                                    settingsKey={settingsKey}
                                />
                            </motion.div>
                        ) : (
                            <motion.div
                                animate={{ opacity: 1 }}
                                className={clsx(
                                    styles.scrollContainer,
                                    synced && syncedLyricsProps && styles.scrollContainerCanvas,
                                )}
                                initial={{ opacity: 0 }}
                                transition={{ duration: 0.5 }}
                            >
                                {synced && syncedLyricsProps ? (
                                    <CanvasLyricsView
                                        {...syncedLyricsProps}
                                        agents={selectedAgents}
                                        compact={compact}
                                        isRealWordSynced={isRealWordSynced}
                                        paused={paused}
                                    />
                                ) : (
                                    <UnsynchronizedLyrics
                                        {...(displayLyrics as Omit<
                                            UnsynchronizedLyricsProps,
                                            'lyrics'
                                        >)}
                                        compact={compact}
                                        lyrics={
                                            typeof displayLyrics?.lyrics === 'string'
                                                ? displayLyrics.lyrics
                                                : ''
                                        }
                                        romajiLyrics={
                                            enableRomaji
                                                ? (romajiConvertedLyrics as UnsynchronizedLyricsProps['romajiLyrics'])
                                                : null
                                        }
                                        settingsKey={settingsKey}
                                        translatedLyrics={showTranslation ? translatedLyrics : null}
                                    />
                                )}
                            </motion.div>
                        )}
                    </AnimatePresence>
                )}
                {!compact && (
                    <div
                        className={clsx(styles.actionsContainer, {
                            [styles.actionsContainerSidebar]: settingsKey === 'sidebar',
                        })}
                    >
                        <LyricsActions
                            alternates={alternates}
                            attempts={attempts}
                            currentSource={currentSource}
                            hasLyrics={!!displayLyrics && !isInstrumental}
                            index={indexToUse}
                            isInstrumental={isInstrumental}
                            isKaraoke={isKaraoke}
                            languages={languages}
                            offsetMs={displayOffsetMs}
                            onExportLyrics={handleExportLyrics}
                            onPickSource={handlePickSource}
                            onRefreshSources={handleRefreshSources}
                            onRemoveLyric={handleOnRemoveLyric}
                            onSearchOverride={handleOnSearchOverride}
                            onToggleOverlayLayer={handleToggleOverlayLayer}
                            onTranslateLyric={
                                translationApiProvider && translationApiKey
                                    ? handleOnTranslateLyric
                                    : undefined
                            }
                            onUpdateOffset={handleUpdateOffset}
                            overlayLayers={overlayLayerToggles}
                            selectedScore={selectedScore}
                            setIndex={setIndex}
                            settingsKey={settingsKey}
                            synced={synced}
                            syncLevel={syncLevel}
                            visibleOverlayKeys={visibleOverlayKeys}
                        />
                    </div>
                )}
            </div>
        </ComponentErrorBoundary>
    );
};
