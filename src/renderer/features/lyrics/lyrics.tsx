import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import isElectron from 'is-electron';
import { AnimatePresence, motion } from 'motion/react';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './lyrics.module.css';

import { queryKeys } from '/@/renderer/api/query-keys';
import { eventEmitter } from '/@/renderer/events/event-emitter';
import { PlayerLyricsFetchedEventPayload } from '/@/renderer/events/events';
import { translateLyrics } from '/@/renderer/features/lyrics/api/lyric-translate';
import {
    alternateToMetadata,
    computeSelectedFromResult,
    ensureBackgroundUpgradeListener,
    fetchLyricsFromSource,
    getDisplayOffset,
    isInstrumentalTitle,
    lyricsQueries,
    type LyricsQueryResult,
    prefetchQueueLyrics,
    songToV2Query,
} from '/@/renderer/features/lyrics/api/lyrics-api';
import {
    formatStructuredLyricLabel,
    getLyricLineText,
    getLyricsLayers,
    getOverlayLayerKey,
    hasSingableLyrics,
    lyricsHasWordCues,
    synthesizeWordCuesForSyncedLyrics,
} from '/@/renderer/features/lyrics/api/lyrics-utils';
import { CanvasLyricsView } from '/@/renderer/features/lyrics/canvas/canvas-lyrics-view';
import { EmptyLyricsLottie } from '/@/renderer/features/lyrics/components/empty-lyrics-lottie';
import { openLyricsExportModal } from '/@/renderer/features/lyrics/components/lyrics-export-form';
import { LyricsSearchingIndicator } from '/@/renderer/features/lyrics/components/lyrics-searching';
import {
    useRomajiLyrics,
    useSyncedRomajiLyrics,
} from '/@/renderer/features/lyrics/hooks/use-furigana-lyrics';
import { LyricsActions } from '/@/renderer/features/lyrics/lyrics-actions';
import { SynchronizedLyricsProps } from '/@/renderer/features/lyrics/synchronized-lyrics';
import {
    createLyricsChordTrackerState,
    resetLyricsChordTrackerState,
    stepLyricsChordKeyDown,
    stepLyricsChordKeyUp,
} from '/@/renderer/features/lyrics/utils/lyrics-actions-shortcut';
import { openLyricsSettingsModal } from '/@/renderer/features/lyrics/utils/open-lyrics-settings-modal';
import { usePlayerEvents } from '/@/renderer/features/player/audio-player/hooks/use-player-events';
import { useIsRadioActive } from '/@/renderer/features/radio/hooks/use-radio-player';
import { ComponentErrorBoundary } from '/@/renderer/features/shared/components/component-error-boundary';
import { queryClient } from '/@/renderer/lib/react-query';
import { useLyricsSettings, usePlayerSong, usePlayerStore } from '/@/renderer/store';
import { useIsOnline } from '/@/renderer/store/network.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Center } from '/@/shared/components/center/center';
import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { useLocalStorage } from '/@/shared/hooks/use-local-storage';
import { FullLyricsMetadata, LyricSource, LyricsOverride } from '/@/shared/types/domain-types';

export type LyricsAvailabilityStatus = 'available' | 'loading' | 'none';

type LyricsProps = {
    compact?: boolean;
    fadeOutNoLyricsMessage?: boolean;
    onAvailabilityChange?: (status: LyricsAvailabilityStatus) => void;
    paused?: boolean;
    settingsKey?: string;
    showSettings?: boolean;
    suspended?: boolean;
};

export const Lyrics = ({
    compact = false,
    fadeOutNoLyricsMessage = true,
    onAvailabilityChange,
    paused = false,
    settingsKey = 'default',
    showSettings = true,
    suspended = false,
}: LyricsProps) => {
    const currentSong = usePlayerSong();
    const isRadioActive = useIsRadioActive();

    const isLyricsDisabled = isRadioActive;

    const {
        delayMs,
        enableAutoTranslation,
        enableRomaji,
        preferLocalLyrics,
        translationApiKey,
        translationApiProvider,
        translationTargetLanguage,
    } = useLyricsSettings();
    const { t } = useTranslation();
    const isOnline = useIsOnline();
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
        clearTimeout(lyricsFetchTimeoutRef.current);

        if (!currentSongId) {
            setPendingSongId(undefined);
            return;
        }

        const serverId = currentSong?._serverId;
        if (serverId) {
            const cached = queryClient.getQueryData(
                queryKeys.songs.lyrics(serverId, { songId: currentSongId }),
            );
            if (cached) {
                setPendingSongId(currentSongId);
                return undefined;
            }
        }

        setPendingSongId(undefined);
        lyricsFetchTimeoutRef.current = setTimeout(() => {
            setPendingSongId(currentSongId);
        }, 150);

        return () => {
            clearTimeout(lyricsFetchTimeoutRef.current);
        };
    }, [currentSong?._serverId, currentSong?.id]);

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

    const { data: romajiConvertedLyrics, isFetching: isFetchingRomaji } = useRomajiLyrics(
        lyrics?.lyrics,
        !!enableRomaji,
    );

    const displayLyrics = useMemo(() => {
        if (isLyricsDisabled || !lyrics) return null;
        const instrumental =
            ('isInstrumental' in lyrics && Boolean(lyrics.isInstrumental)) ||
            isInstrumentalTitle(currentSong?.name, currentSong?.album);
        if (!synced || instrumental) return null;
        let activeLyrics = lyrics;
        // Echo-Music architecture: Every synced lyric line is word-by-word syncable
        if ('lyrics' in activeLyrics && Array.isArray(activeLyrics.lyrics)) {
            if (!hasSingableLyrics(activeLyrics.lyrics)) {
                return null;
            }
            activeLyrics = {
                ...activeLyrics,
                lyrics: synthesizeWordCuesForSyncedLyrics(activeLyrics.lyrics),
            };
        }
        return activeLyrics;
    }, [currentSong?.album, currentSong?.name, isLyricsDisabled, lyrics, synced]);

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

    const isInstrumental = useMemo(() => {
        return Boolean(
            isInstrumentalTitle(currentSong?.name, currentSong?.album) ||
            (lyrics && 'isInstrumental' in lyrics && lyrics.isInstrumental),
        );
    }, [currentSong?.album, currentSong?.name, lyrics]);

    const sourceMeta = displayLyrics ?? (isInstrumental ? lyrics : null);

    const currentSource = useMemo(() => {
        if (!sourceMeta) return undefined;
        if ('source' in sourceMeta && sourceMeta.source) {
            return sourceMeta.source;
        }
        return undefined;
    }, [sourceMeta]);

    const attempts = useMemo(() => {
        if (!sourceMeta) return undefined;
        if ('attempts' in sourceMeta && (sourceMeta as any).attempts) {
            return (sourceMeta as any).attempts as Record<string, string>;
        }
        return undefined;
    }, [sourceMeta]);

    const selectedScore = useMemo(() => {
        if (sourceMeta && 'score' in sourceMeta) {
            return sourceMeta.score ?? null;
        }
        return null;
    }, [sourceMeta]);

    const alternates = useMemo(() => {
        if (data?.remoteAuto?.alternates?.length) {
            return data.remoteAuto.alternates;
        }
        if (sourceMeta && 'alternates' in sourceMeta && sourceMeta.alternates?.length) {
            return sourceMeta.alternates;
        }
        return [];
    }, [data, sourceMeta]);

    const syncLevel = useMemo(() => {
        if (displayLyrics && 'syncLevel' in displayLyrics) {
            return displayLyrics.syncLevel;
        }
        return undefined;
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

    const handleRefreshSources = useCallback(async () => {
        if (!lyricsKey) return;
        if (currentSong && isElectron()) {
            try {
                await window.api.lyrics.clearCacheV2?.(songToV2Query(currentSong));
            } catch {
                // Continue invalidating React Query even if cache clear failed
            }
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
        await queryClient.invalidateQueries({ queryKey: lyricsKey });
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

    useEffect(() => {
        ensureBackgroundUpgradeListener();
    }, []);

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
    const isFullLyricsPage = !compact && settingsKey !== 'sidebar';
    const [showFullActions, setShowFullActions] = useState(false);

    useEffect(() => {
        if (!isFullLyricsPage || paused) {
            setShowFullActions(false);
            return undefined;
        }

        const chordState = createLyricsChordTrackerState();

        const handleKeyDown = (event: KeyboardEvent) => {
            if (stepLyricsChordKeyDown(chordState, event, performance.now())) {
                event.preventDefault();
                event.stopPropagation();
                setShowFullActions((prev) => !prev);
            }
        };

        const handleKeyUp = (event: KeyboardEvent) => {
            stepLyricsChordKeyUp(chordState, event);
        };

        const handleBlur = () => {
            resetLyricsChordTrackerState(chordState);
        };

        window.addEventListener('keydown', handleKeyDown, true);
        window.addEventListener('keyup', handleKeyUp, true);
        window.addEventListener('blur', handleBlur);

        return () => {
            window.removeEventListener('keydown', handleKeyDown, true);
            window.removeEventListener('keyup', handleKeyUp, true);
            window.removeEventListener('blur', handleBlur);
        };
    }, [isFullLyricsPage, paused]);

    useLayoutEffect(() => {
        if (!onAvailabilityChange) return;
        if (isLoadingLyrics) {
            onAvailabilityChange('loading');
        } else {
            onAvailabilityChange(hasNoLyrics ? 'none' : 'available');
        }
    }, [hasNoLyrics, isLoadingLyrics, onAvailabilityChange]);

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
                {!compact && showSettings && (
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
                <AnimatePresence mode="wait">
                    {isLoadingLyrics ? (
                        <motion.div
                            animate={{ opacity: 1 }}
                            className={styles.searchingOverlay}
                            exit={{
                                opacity: 0,
                                transition: { duration: 0.24, ease: [0.4, 0, 1, 1] },
                            }}
                            initial={{ opacity: 0 }}
                            key="lyrics-searching"
                            transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
                        >
                            <LyricsSearchingIndicator compact={compact} paused={paused} />
                        </motion.div>
                    ) : hasNoLyrics ? (
                        <motion.div
                            animate={{ opacity: shouldFadeOut ? 0 : 1 }}
                            className={styles.emptyCenter}
                            exit={{
                                opacity: 0,
                                transition: { duration: 0.24, ease: [0.4, 0, 1, 1] },
                            }}
                            initial={{ opacity: 0 }}
                            key={`lyrics-empty-${currentSong?.id || 'none'}`}
                            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                        >
                            <Center flex={1} h="100%" w="100%">
                                {compact ? (
                                    <Stack align="center" gap={2}>
                                        <EmptyLyricsLottie
                                            className={styles.compactEmptyLottie}
                                            paused={paused}
                                        />
                                        {!isInstrumental && (
                                            <Text
                                                className={styles.compactEmptyLabel}
                                                fw={500}
                                                isNoSelect
                                                size="xs"
                                            >
                                                {isOnline
                                                    ? t('page.fullscreenPlayer.noLyrics')
                                                    : 'Lyrics unavailable offline'}
                                            </Text>
                                        )}
                                    </Stack>
                                ) : (
                                    <Group>
                                        <Text fw={500} isMuted isNoSelect>
                                            {isOnline
                                                ? t('page.fullscreenPlayer.noLyrics')
                                                : 'Lyrics unavailable offline'}
                                        </Text>
                                    </Group>
                                )}
                            </Center>
                        </motion.div>
                    ) : synced && syncedLyricsProps ? (
                        <motion.div
                            animate={{ opacity: 1 }}
                            className={clsx(styles.scrollContainer, styles.scrollContainerCanvas)}
                            exit={{
                                opacity: 0,
                                transition: { duration: 0.24, ease: [0.4, 0, 1, 1] },
                            }}
                            initial={{ opacity: 0 }}
                            key={`lyrics-canvas-${currentSong?.id || 'none'}`}
                            transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                        >
                            <CanvasLyricsView
                                {...syncedLyricsProps}
                                agents={selectedAgents}
                                compact={compact}
                                isRealWordSynced={isRealWordSynced}
                                paused={paused}
                                suspended={suspended}
                            />
                        </motion.div>
                    ) : null}
                </AnimatePresence>
                {!compact && (!isFullLyricsPage || showFullActions) && (
                    <div
                        className={clsx(styles.actionsContainer, {
                            [styles.actionsContainerSidebar]: settingsKey === 'sidebar',
                        })}
                    >
                        <LyricsActions
                            alternates={alternates}
                            attempts={attempts}
                            currentSource={currentSource}
                            hasLyrics={!!displayLyrics}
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
