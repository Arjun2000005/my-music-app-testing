import { useQuery } from '@tanstack/react-query';
import isElectron from 'is-electron';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './lyrics-actions.module.css';

import { lyricsQueries } from '/@/renderer/features/lyrics/api/lyrics-api';
import { openLyricSearchModal } from '/@/renderer/features/lyrics/components/lyrics-search-form';
import { useLyricsSettings, usePlayerSong } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Divider } from '/@/shared/components/divider/divider';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Group } from '/@/shared/components/group/group';
import { AppIcon, Icon } from '/@/shared/components/icon/icon';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Popover } from '/@/shared/components/popover/popover';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import {
    LyricsAlternateMetadata,
    LyricsKind,
    LyricSource,
    LyricsOverride,
    LyricsScoreReasonMetadata,
} from '/@/shared/types/domain-types';

export type OverlayLayerToggle = {
    key: string;
    kind: LyricsKind;
    label: string;
};

const SOURCE_PICKER_ITEMS: { id: LyricSource; label: string }[] = [
    { id: LyricSource.LOCAL, label: 'Local File' },
    { id: LyricSource.BINILYRICS, label: 'BiniLyrics' },
    { id: LyricSource.YOULYPLUS, label: 'LyricsPlus' },
    { id: LyricSource.BETTER_LYRICS, label: 'BetterLyrics' },
    { id: LyricSource.BETTER_LYRICS_QQ, label: 'BetterLyrics Portato' },
    { id: LyricSource.PAXSENIX, label: 'Paxsenix' },
    { id: LyricSource.SPICYLYRICS, label: 'Spicy Lyrics' },
    { id: LyricSource.LRCLIB, label: 'LRCLIB' },
    { id: LyricSource.KUGOU, label: 'KuGou' },
    { id: LyricSource.NETEASE, label: 'NetEase' },
    { id: LyricSource.QQ_MUSIC, label: 'QQ Music' },
    { id: LyricSource.UNISON, label: 'Unison' },
    { id: LyricSource.LYRICS_OVH, label: 'lyrics.ovh' },
    { id: LyricSource.YOUTUBE_MUSIC, label: 'YouTube Music' },
    { id: LyricSource.YOUTUBE_SUBTITLE, label: 'YouTube Subtitle' },
];

interface LyricsActionsProps {
    alternates?: LyricsAlternateMetadata[];
    attempts?: Record<string, string>;
    currentSource?: string;
    hasLyrics: boolean;
    index: number;
    isInstrumental?: boolean;
    isKaraoke?: boolean;
    languages: { label: string; value: string }[];
    offsetMs: number;
    onExportLyrics: () => void;
    onPickSource?: (source: string) => void;
    onRefreshSources?: () => void;
    onRemoveLyric: () => void;
    onSearchOverride: (params: LyricsOverride) => void;
    onToggleOverlayLayer?: (key: string) => void;
    onTranslateLyric?: () => void;
    onUpdateOffset: (offsetMs: number) => void;
    overlayLayers?: OverlayLayerToggle[];
    selectedScore?: LyricsScoreReasonMetadata | null;
    setIndex: (idx: number) => void;
    settingsKey?: string;
    synced?: boolean;
    syncLevel?: string;
    visibleOverlayKeys?: Set<string>;
}

const OVERLAY_KIND_ICONS: Partial<Record<LyricsKind, keyof typeof AppIcon>> = {
    pronunciation: 'audioLines',
    translation: 'languages',
};

const getOverlayTooltip = (
    layer: OverlayLayerToggle,
    t: (key: string) => string,
    isActive: boolean,
): string => {
    const action = isActive ? 'Hide' : 'Show';

    if (layer.kind === 'pronunciation') {
        return `${action} ${t('page.fullscreenPlayer.showPronunciation').toLowerCase()}`;
    }

    if (layer.kind === 'translation') {
        return `${action} ${t('page.fullscreenPlayer.showTranslation').toLowerCase()}`;
    }

    return `${action} ${layer.label}`;
};

function formatSyncTag(syncLevel?: string): string {
    switch (syncLevel) {
        case 'line':
            return 'Line';
        case 'plain':
            return 'Plain';
        case 'syllable':
            return 'Syllable';
        case 'word':
            return 'Word';
        default:
            return '';
    }
}

export const LyricsActions = ({
    alternates = [],
    attempts,
    currentSource,
    hasLyrics,
    index,
    isInstrumental,
    isKaraoke,
    languages,
    offsetMs,
    onExportLyrics,
    onPickSource,
    onRefreshSources,
    onRemoveLyric,
    onSearchOverride,
    onToggleOverlayLayer,
    onTranslateLyric,
    onUpdateOffset,
    overlayLayers = [],
    selectedScore,
    setIndex,
    synced,
    syncLevel,
    visibleOverlayKeys = new Set(),
}: LyricsActionsProps) => {
    const { t } = useTranslation();
    const currentSong = usePlayerSong();
    const { sources } = useLyricsSettings();

    const handleLyricOffset = (e: number | string) => {
        onUpdateOffset(Number(e));
    };

    const isActionsDisabled = !currentSong;
    const isDesktop = isElectron();

    const [searchTrigger, setSearchTrigger] = useState(0);
    const searchQuery = useMemo(() => {
        if (!currentSong) return null;
        return {
            album: currentSong.album || undefined,
            artist: currentSong.artistName || '',
            duration: currentSong.duration ? Math.round(currentSong.duration / 1000) : undefined,
            name: currentSong.name || '',
        };
    }, [currentSong]);

    const { data: searchResults } = useQuery(
        lyricsQueries.search({
            options: {
                enabled: !!searchQuery && searchTrigger > 0,
            },
            query: searchQuery!,
        }),
    );

    const alternateByProvider = useMemo(() => {
        const map = new Map<string, LyricsAlternateMetadata>();
        for (const alt of alternates) {
            map.set(alt.provider.toLowerCase(), alt);
            map.set(alt.provider.toLowerCase().replace(/[^a-z0-9]/g, ''), alt);
        }
        return map;
    }, [alternates]);

    const getProviderStatus = useCallback(
        (source: { id: LyricSource; label: string }) => {
            const alt =
                alternateByProvider.get(source.id.toLowerCase()) ||
                alternateByProvider.get(source.label.toLowerCase());
            if (alt) {
                const syncTag = formatSyncTag(alt.lyrics.syncLevel) || 'Found';
                return alt.score?.total ? `${syncTag} · ${Math.round(alt.score.total)}` : syncTag;
            }

            const cleanKey = source.id.toLowerCase().replace(/[^a-z0-9]/g, '');
            const cleanLabel = source.label.toLowerCase().replace(/[^a-z0-9]/g, '');
            const rawStatus =
                attempts?.[source.id] ||
                attempts?.[source.label] ||
                attempts?.[source.id.toLowerCase()] ||
                attempts?.[source.label.toLowerCase()] ||
                attempts?.[cleanKey] ||
                attempts?.[cleanLabel];

            if (rawStatus) {
                return rawStatus;
            }

            if (searchResults?.[source.id]?.length) {
                const result = searchResults[source.id][0];
                if (result.isSync === true) return 'line';
                if (result.isSync === false) return 'none';
            }

            return null;
        },
        [alternateByProvider, attempts, searchResults],
    );

    const hasServerTranslationLayer = overlayLayers.some((layer) => layer.kind === 'translation');
    const hasMultipleLanguages = languages.length > 1;

    const selectedLanguage = useMemo(
        () => languages.find((language) => language.value === index.toString()),
        [index, languages],
    );

    const { extraOverlayLayers, quickOverlayLayers } = useMemo(() => {
        const quick: OverlayLayerToggle[] = [];
        const extra: OverlayLayerToggle[] = [];

        for (const layer of overlayLayers) {
            if (layer.kind === 'pronunciation' || layer.kind === 'translation') {
                quick.push(layer);
                continue;
            }

            extra.push(layer);
        }

        return {
            extraOverlayLayers: extra,
            quickOverlayLayers: quick,
        };
    }, [overlayLayers]);

    const hasActiveExtraOverlay = extraOverlayLayers.some((layer) =>
        visibleOverlayKeys.has(layer.key),
    );

    const languageTooltip = selectedLanguage
        ? `${t('page.fullscreenPlayer.lyricLanguage')}: ${selectedLanguage.label}`
        : t('page.fullscreenPlayer.lyricLanguage');

    const showTopRow =
        hasLyrics ||
        hasMultipleLanguages ||
        quickOverlayLayers.length > 0 ||
        extraOverlayLayers.length > 0;

    const languageMenu = hasMultipleLanguages ? (
        <DropdownMenu position="top">
            <DropdownMenu.Target>
                <ActionIcon
                    aria-label={languageTooltip}
                    disabled={isActionsDisabled}
                    icon="languages"
                    iconProps={{ size: 'lg' }}
                    size="sm"
                    tooltip={{
                        label: languageTooltip,
                        openDelay: 0,
                    }}
                    variant="subtle"
                />
            </DropdownMenu.Target>
            <DropdownMenu.Dropdown>
                {languages.map((language) => (
                    <DropdownMenu.Item
                        isSelected={index.toString() === language.value}
                        key={language.value}
                        onClick={() => setIndex(Number(language.value))}
                    >
                        {language.label}
                    </DropdownMenu.Item>
                ))}
            </DropdownMenu.Dropdown>
        </DropdownMenu>
    ) : null;

    const overlayToggleIcons = quickOverlayLayers.map((layer) => {
        const isActive = visibleOverlayKeys.has(layer.key);
        const iconName = OVERLAY_KIND_ICONS[layer.kind] ?? 'list';
        const tooltipLabel = getOverlayTooltip(layer, t, isActive);

        return (
            <ActionIcon
                aria-label={tooltipLabel}
                className={isActive ? styles.overlayToggleActive : undefined}
                disabled={isActionsDisabled}
                icon={iconName}
                iconProps={isActive ? { color: 'primary', size: 'lg' } : { size: 'lg' }}
                key={layer.key}
                onClick={() => onToggleOverlayLayer?.(layer.key)}
                size="sm"
                tooltip={{
                    label: tooltipLabel,
                    openDelay: 0,
                }}
                variant="subtle"
            />
        );
    });

    const extraLayersPopover =
        extraOverlayLayers.length > 0 ? (
            <Popover position="top">
                <Popover.Target>
                    <ActionIcon
                        aria-label={t('page.fullscreenPlayer.lyricLayers')}
                        className={hasActiveExtraOverlay ? styles.overlayToggleActive : undefined}
                        disabled={isActionsDisabled}
                        icon="list"
                        iconProps={
                            hasActiveExtraOverlay
                                ? { color: 'primary', size: 'lg' }
                                : { size: 'lg' }
                        }
                        size="sm"
                        tooltip={{
                            label: t('page.fullscreenPlayer.lyricLayers'),
                            openDelay: 0,
                        }}
                        variant="subtle"
                    />
                </Popover.Target>
                <Popover.Dropdown maw={280} miw={220} onClick={(e) => e.stopPropagation()} p="sm">
                    <Stack gap="sm">
                        <Text fw={600} isNoSelect size="sm">
                            {t('page.fullscreenPlayer.lyricLayers')}
                        </Text>
                        {extraOverlayLayers.map((layer) => (
                            <div className={styles.layerRow} key={layer.key}>
                                <Text className={styles.layerLabel} isNoSelect size="sm">
                                    {layer.label}
                                </Text>
                                <Switch
                                    aria-label={layer.label}
                                    checked={visibleOverlayKeys.has(layer.key)}
                                    onChange={() => onToggleOverlayLayer?.(layer.key)}
                                />
                            </div>
                        ))}
                    </Stack>
                </Popover.Dropdown>
            </Popover>
        ) : null;

    const currentSourceLabel = useMemo(() => {
        if (!currentSource) return t('common.source', { defaultValue: 'Source' });
        const matched = SOURCE_PICKER_ITEMS.find(
            (s) =>
                s.id.toLowerCase() === currentSource.toLowerCase() ||
                s.label.toLowerCase() === currentSource.toLowerCase(),
        );
        return matched ? matched.label : currentSource;
    }, [currentSource, t]);

    const whyResultPopover =
        isDesktop && (selectedScore || (attempts && Object.keys(attempts).length > 0)) ? (
            <Popover position="top">
                <Popover.Target>
                    <ActionIcon
                        aria-label={t('Why this result', { defaultValue: 'Why this result' })}
                        disabled={isActionsDisabled}
                        icon="info"
                        iconProps={{ size: 'md' }}
                        size="sm"
                        tooltip={{
                            label: t('Why this result', { defaultValue: 'Why this result' }),
                            openDelay: 0,
                        }}
                        variant="subtle"
                    />
                </Popover.Target>
                <Popover.Dropdown maw={340} miw={260} onClick={(e) => e.stopPropagation()} p="sm">
                    <Stack gap="xs">
                        <Group justify="space-between">
                            <Text fw={600} size="sm">
                                {currentSourceLabel}
                            </Text>
                            <Text isMuted size="xs">
                                {isInstrumental
                                    ? 'Instrumental'
                                    : formatSyncTag(syncLevel) || (synced ? 'Line' : 'Plain')}
                                {selectedScore ? ` - ${selectedScore.total}/100` : ''}
                            </Text>
                        </Group>
                        {selectedScore ? (
                            <>
                                <Group gap="xs">
                                    <Text isMuted size="xs">
                                        Match {selectedScore.match ?? 0}/40
                                    </Text>
                                    <Text isMuted size="xs">
                                        Sync {selectedScore.sync ?? 0}/35
                                    </Text>
                                    <Text isMuted size="xs">
                                        Content {selectedScore.content ?? 0}/15
                                    </Text>
                                    <Text isMuted size="xs">
                                        Source {selectedScore.source ?? 0}/10
                                    </Text>
                                </Group>
                                {selectedScore.reasons?.length ? (
                                    <Stack gap={2}>
                                        {selectedScore.reasons.map((reason, idx) => (
                                            <Text key={idx} size="xs">
                                                - {reason}
                                            </Text>
                                        ))}
                                    </Stack>
                                ) : null}
                            </>
                        ) : null}
                        {attempts && Object.keys(attempts).length > 0 ? (
                            <>
                                <Divider />
                                <Text fw={600} isMuted size="xs">
                                    Providers checked
                                </Text>
                                <Stack gap={2}>
                                    {Object.entries(attempts).map(([prov, status]) => (
                                        <Group justify="space-between" key={prov}>
                                            <Text size="xs">{prov}</Text>
                                            <Text isMuted size="xs">
                                                {status}
                                            </Text>
                                        </Group>
                                    ))}
                                </Stack>
                            </>
                        ) : null}
                    </Stack>
                </Popover.Dropdown>
            </Popover>
        ) : null;

    const sourcePickerDropdown = (
        <DropdownMenu
            onOpen={() => {
                if (searchQuery) setSearchTrigger((n) => n + 1);
            }}
            position="top"
        >
            <DropdownMenu.Target>
                <Button
                    className={styles.sourcePickerButton}
                    disabled={isActionsDisabled}
                    rightSection={<Icon icon="arrowDownS" size="sm" />}
                    size="compact-sm"
                    variant="subtle"
                >
                    {currentSourceLabel}
                </Button>
            </DropdownMenu.Target>
            <DropdownMenu.Dropdown maw={290} miw={240}>
                <DropdownMenu.Label>
                    {t('Try another source', { defaultValue: 'TRY ANOTHER SOURCE' })}
                </DropdownMenu.Label>
                {SOURCE_PICKER_ITEMS.map((source) => {
                    const cleanCurrent = currentSource
                        ? currentSource.toLowerCase().replace(/[^a-z0-9]/g, '')
                        : '';
                    const cleanKey = source.id.toLowerCase().replace(/[^a-z0-9]/g, '');
                    const cleanLabel = source.label.toLowerCase().replace(/[^a-z0-9]/g, '');
                    const isSelected = Boolean(
                        cleanCurrent &&
                        (cleanKey === cleanCurrent ||
                            cleanLabel === cleanCurrent ||
                            source.id.toLowerCase() === currentSource!.toLowerCase() ||
                            source.label.toLowerCase() === currentSource!.toLowerCase()),
                    );

                    const rawStatus = getProviderStatus(source);
                    const isMiss =
                        rawStatus === 'miss' ||
                        rawStatus === 'Not found' ||
                        rawStatus === 'Cancelled' ||
                        rawStatus === 'Error: Request timeout' ||
                        rawStatus === 'Request timeout' ||
                        (typeof rawStatus === 'string' && rawStatus.startsWith('Error'));

                    let statusText =
                        rawStatus === 'syllable'
                            ? 'Syllable'
                            : rawStatus === 'line'
                              ? 'Line'
                              : rawStatus === 'none'
                                ? 'Plain'
                                : rawStatus === 'miss'
                                  ? 'Not found'
                                  : rawStatus === 'Error: Request timeout' ||
                                      rawStatus === 'Request timeout'
                                    ? 'Timed out'
                                    : rawStatus || '';

                    if (isSelected && !rawStatus?.includes('·')) {
                        if (isInstrumental) {
                            statusText = 'Instrumental';
                        } else if (isKaraoke) {
                            statusText = 'Word';
                        } else if (synced) {
                            statusText = 'Line';
                        }
                    }

                    const isSearching = searchTrigger > 0 && !searchResults && !rawStatus;

                    return (
                        <DropdownMenu.Item
                            isSelected={isSelected}
                            key={source.id}
                            leftSection={
                                isSelected ? (
                                    <Icon color="primary" icon="check" size="sm" />
                                ) : (
                                    <div style={{ width: 14 }} />
                                )
                            }
                            onClick={() => onPickSource?.(source.id)}
                            rightSection={
                                isSearching ? (
                                    <Spinner size="xs" />
                                ) : statusText ? (
                                    <span
                                        className={
                                            isMiss ? styles.sourceStatusMiss : styles.sourceStatus
                                        }
                                    >
                                        {statusText}
                                    </span>
                                ) : null
                            }
                        >
                            {source.label}
                        </DropdownMenu.Item>
                    );
                })}
                <DropdownMenu.Divider />
                <DropdownMenu.Item
                    leftSection={<Icon icon="refresh" size="sm" />}
                    onClick={onRefreshSources}
                >
                    {t('Search all sources again', { defaultValue: 'Search all sources again' })}
                </DropdownMenu.Item>
                <DropdownMenu.Item
                    leftSection={<Icon icon="search" size="sm" />}
                    onClick={() =>
                        openLyricSearchModal({
                            artist: currentSong?.artistName,
                            name: currentSong?.name,
                            onSearchOverride,
                        })
                    }
                >
                    {t('Search manually...', { defaultValue: 'Search manually...' })}
                </DropdownMenu.Item>
            </DropdownMenu.Dropdown>
        </DropdownMenu>
    );

    return (
        <div className={styles.root}>
            {showTopRow ? (
                <Group className={styles.topRow} gap="xs" justify="center">
                    {hasLyrics ? (
                        <Button
                            onClick={onExportLyrics}
                            size="compact-sm"
                            uppercase
                            variant="subtle"
                        >
                            {t('form.lyricsExport.export')}
                        </Button>
                    ) : null}
                    {whyResultPopover}
                    {languageMenu}
                    {overlayToggleIcons}
                    {extraLayersPopover}
                </Group>
            ) : null}
            <Group className={styles.controlsRow} gap="xs" justify="center">
                {isDesktop && sources.length ? sourcePickerDropdown : null}
                <ActionIcon
                    aria-label="Decrease lyric offset"
                    disabled={isActionsDisabled}
                    icon="minus"
                    onClick={() => handleLyricOffset(offsetMs - 50)}
                    tooltip={{
                        label: t('common.slower'),
                        openDelay: 0,
                    }}
                    variant="subtle"
                />
                <Tooltip label={t('setting.lyricOffset')} openDelay={0}>
                    <NumberInput
                        aria-label="Lyric offset"
                        disabled={isActionsDisabled}
                        onChange={handleLyricOffset}
                        styles={{ input: { textAlign: 'center' } }}
                        value={offsetMs || 0}
                        width={70}
                    />
                </Tooltip>
                <ActionIcon
                    aria-label="Increase lyric offset"
                    disabled={isActionsDisabled}
                    icon="plus"
                    onClick={() => handleLyricOffset(offsetMs + 50)}
                    tooltip={{
                        label: t('common.faster'),
                        openDelay: 0,
                    }}
                    variant="subtle"
                />
                {sources.length ? (
                    <Button
                        disabled={isActionsDisabled}
                        onClick={onRemoveLyric}
                        uppercase
                        variant="subtle"
                    >
                        {hasLyrics && isDesktop ? t('common.clear') : t('common.refresh')}
                    </Button>
                ) : null}
                {isDesktop && sources.length && onTranslateLyric && !hasServerTranslationLayer ? (
                    <Button
                        disabled={isActionsDisabled}
                        onClick={onTranslateLyric}
                        uppercase
                        variant="subtle"
                    >
                        {t('common.translation')}
                    </Button>
                ) : null}
            </Group>
        </div>
    );
};
