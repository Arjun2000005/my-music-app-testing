import { closeAllModals, openModal } from '@mantine/modals';
import clsx from 'clsx';
import isElectron from 'is-electron';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './settings-content.module.css';

import { AboutSettingsCard } from '/@/renderer/features/settings/components/about-settings-card';
import { AnalyticsSettings } from '/@/renderer/features/settings/components/advanced/analytics-settings';
import { DisplaySettingsCard } from '/@/renderer/features/settings/components/display-settings-card';
import { ThemeSettings } from '/@/renderer/features/settings/components/general/theme-settings';
import { HotkeyManagerSettings } from '/@/renderer/features/settings/components/hotkeys/hotkey-manager-settings';
import { MediaSessionSettings } from '/@/renderer/features/settings/components/hotkeys/media-session-settings';
import { WindowHotkeySettings } from '/@/renderer/features/settings/components/hotkeys/window-hotkey-settings';
import { AudioSettings } from '/@/renderer/features/settings/components/playback/audio-settings';
import { PlayerControlsCard } from '/@/renderer/features/settings/components/player-controls-card';
import { UpdateAvailableButton } from '/@/renderer/features/settings/components/update-available-button';
import { CacheSettings } from '/@/renderer/features/settings/components/window/cache-settngs';
import { UpdateSettings } from '/@/renderer/features/settings/components/window/update-settings';
import { WindowSettings } from '/@/renderer/features/settings/components/window/window-settings';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';
import { openSystemMonitorModal } from '/@/renderer/features/system-monitor/components/system-monitor-modal';
import { useLatestVersion } from '/@/renderer/store';
import {
    useSettingsStore,
    useSettingsStoreActions,
    useVisualEffects,
} from '/@/renderer/store/settings.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Icon } from '/@/shared/components/icon/icon';
import { ConfirmModal } from '/@/shared/components/modal/modal';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';

type SettingsCategoryId = 'about' | 'general' | 'playback' | 'shortcuts' | 'system';

const CATEGORY_META: Array<{
    icon: 'appWindow' | 'info' | 'keyboard' | 'settings2' | 'volumeMax';
    id: SettingsCategoryId;
    label: string;
    subtitle: string;
    title: string;
}> = [
    {
        icon: 'settings2',
        id: 'general',
        label: 'General',
        subtitle: 'Accent color, zoom, and queue preferences.',
        title: 'General',
    },
    {
        icon: 'volumeMax',
        id: 'playback',
        label: 'Playback',
        subtitle: 'Audio output device, fade, and player controls.',
        title: 'Playback & Audio',
    },
    {
        icon: 'keyboard',
        id: 'shortcuts',
        label: 'Shortcuts',
        subtitle: 'Media keys and keyboard shortcuts for playback, lyrics, and window controls.',
        title: 'Controls & Shortcuts',
    },
    {
        icon: 'appWindow',
        id: 'system',
        label: 'System',
        subtitle: 'Window behavior, tray, automatic updates, cache, and diagnostics.',
        title: 'App & System',
    },
    {
        icon: 'info',
        id: 'about',
        label: 'About',
        subtitle: 'Version details, software updates, and project links.',
        title: 'About',
    },
];

export interface SettingsContentProps {
    onClose?: () => void;
}

interface SearchIndexEntry {
    description: string;
    keywords: string;
    tab: SettingsCategoryId;
    tabLabel: string;
    title: string;
}

function buildSearchIndex(): SearchIndexEntry[] {
    const desktop = isElectron();
    const isLinux = Boolean(desktop && window.api.utils?.isLinux());
    const canAutoUpdate = Boolean(desktop && !window.api.utils?.disableAutoUpdates());

    return [
        {
            description: 'Change the app accent color across buttons, highlights, and controls.',
            keywords: 'accent color theme crimson violet ocean emerald amber appearance',
            tab: 'general',
            tabLabel: 'General',
            title: 'Accent color',
        },
        ...(desktop
            ? [
                  {
                      description: 'Set the zoom percentage for the application window.',
                      keywords: 'zoom scale size percentage display ui',
                      tab: 'general' as const,
                      tabLabel: 'General',
                      title: 'Zoom percentage',
                  },
                  {
                      description: 'Restore your play queue when reopening the app.',
                      keywords: 'save play queue resume restore startup',
                      tab: 'general' as const,
                      tabLabel: 'General',
                      title: 'Save play queue',
                  },
              ]
            : []),
        {
            description:
                'Keep the left corner curved and choose a split gap or straight joined right side.',
            keywords: 'curve corner radius right sidebar split joined gap layout panel',
            tab: 'general',
            tabLabel: 'General',
            title: 'Right panel curve',
        },
        {
            description:
                'Turn off the animated blob, blur overlays, dynamic backgrounds, sidebar backdrop, animated covers, and lyrics blur to reduce CPU and GPU usage.',
            keywords:
                'visual effects performance low cpu gpu battery blob blur dynamic background lyrics animated covers',
            tab: 'general',
            tabLabel: 'General',
            title: 'Visual effects',
        },
        ...(desktop
            ? [
                  {
                      description:
                          'Choose Low (486p), Medium (768p), or High (1080p) for Apple Music and m8tec HLS animated covers.',
                      keywords:
                          'animated cover motion cover quality resolution low medium high 486 768 1080',
                      tab: 'general' as const,
                      tabLabel: 'General',
                      title: 'Animated cover quality',
                  },
              ]
            : []),
        ...(desktop
            ? [
                  {
                      description: 'Choose headphones, speakers, or another output device.',
                      keywords: 'audio output device speaker headphone bluetooth sink sound',
                      tab: 'playback' as const,
                      tabLabel: 'Playback',
                      title: 'Audio device',
                  },
              ]
            : []),
        {
            description: 'Smoothly fade audio when pausing or resuming playback.',
            keywords: 'fade pause play status transition smooth audio',
            tab: 'playback',
            tabLabel: 'Playback',
            title: 'Audio fade on status change',
        },
        {
            description: 'Show skip backward and forward buttons in the player bar.',
            keywords: 'skip buttons rewind forward player controls',
            tab: 'playback',
            tabLabel: 'Playback',
            title: 'Skip buttons',
        },
        {
            description: 'Set how many seconds skip backward and forward jump.',
            keywords: 'skip duration seconds backward forward seek',
            tab: 'playback',
            tabLabel: 'Playback',
            title: 'Skip duration',
        },
        {
            description: 'Set how fast the mouse wheel adjusts volume.',
            keywords: 'volume wheel scroll step mouse',
            tab: 'playback',
            tabLabel: 'Playback',
            title: 'Volume wheel step',
        },
        ...(desktop && !isLinux
            ? [
                  {
                      description: 'Allow media keys to control playback when unfocused.',
                      keywords: 'global media hotkeys keys play pause next previous',
                      tab: 'shortcuts' as const,
                      tabLabel: 'Shortcuts',
                      title: 'Global media hotkeys',
                  },
                  {
                      description: 'Show track info and controls in the OS media overlay.',
                      keywords: 'media session overlay notification controls',
                      tab: 'shortcuts' as const,
                      tabLabel: 'Shortcuts',
                      title: 'Media session',
                  },
              ]
            : []),
        {
            description:
                'Play/Pause (Space), Next/Prev (Ctrl+Arrows), Skip, Shuffle (S), Repeat (R), Volume, Mute (M), Fullscreen (F), Queue (Q), Favorite (L), Search (Ctrl+K), Zoom.',
            keywords:
                'shortcut hotkey keyboard keybind space play pause next previous skip shuffle repeat volume up down mute fullscreen lyrics queue favorite like search zoom',
            tab: 'shortcuts',
            tabLabel: 'Shortcuts',
            title: 'Application hotkeys',
        },
        ...(desktop
            ? [
                  {
                      description: 'Inspect cache sizes, memory usage, and runtime status.',
                      keywords: 'system monitor memory cpu cache diagnostics status',
                      tab: 'system' as const,
                      tabLabel: 'System',
                      title: 'System Monitor',
                  },
                  {
                      description:
                          'Enable tray icon, minimize to tray, exit to tray, and start minimized.',
                      keywords: 'tray minimize exit start minimized window close background',
                      tab: 'system' as const,
                      tabLabel: 'System',
                      title: 'System tray',
                  },
                  {
                      description: 'Prevent the screen or computer from sleeping during playback.',
                      keywords: 'prevent sleep suspend wake screen playback',
                      tab: 'system' as const,
                      tabLabel: 'System',
                      title: 'Prevent sleep & suspend',
                  },
              ]
            : []),
        ...(canAutoUpdate
            ? [
                  {
                      description: 'Automatically check for and download app updates.',
                      keywords: 'automatic updates auto update release download',
                      tab: 'system' as const,
                      tabLabel: 'System',
                      title: 'Automatic updates',
                  },
              ]
            : []),
        {
            description: 'Clear cached query data or full browser/application cache.',
            keywords: 'clear cache query storage reset data cleanup',
            tab: 'system',
            tabLabel: 'System',
            title: 'Cache',
        },
        ...(desktop
            ? [
                  {
                      description:
                          'Choose whether to share anonymous app usage, version, OS, optional display name, and play/pause state.',
                      keywords: 'analytics privacy telemetry usage opt out disable tracking',
                      tab: 'system' as const,
                      tabLabel: 'System',
                      title: 'Analytics',
                  },
                  {
                      description: 'Open the app configuration and logs folder.',
                      keywords: 'open application directory folder logs files path',
                      tab: 'system' as const,
                      tabLabel: 'System',
                      title: 'Open application directory',
                  },
              ]
            : []),
        {
            description: 'Check for a newer version of Echo and view current build info.',
            keywords: 'about version check updates beta release notes github feedback report',
            tab: 'about',
            tabLabel: 'About',
            title: 'Updates, Version & Links',
        },
    ];
}

function normalizeTabId(rawTab?: string): SettingsCategoryId {
    switch (rawTab) {
        case 'about':
            return 'about';
        case 'advanced':
        case 'system':
        case 'window':
            return 'system';
        case 'hotkeys':
        case 'shortcuts':
            return 'shortcuts';
        case 'playback':
            return 'playback';
        default:
            return 'general';
    }
}

export const SettingsContent = ({ onClose }: SettingsContentProps) => {
    const { t } = useTranslation();
    const rawTab = useSettingsStore((state) => state.tab);
    const { reset, setSettings } = useSettingsStoreActions();
    const { search, setSearch } = useSettingSearchStore();
    const { currentVersion } = useLatestVersion();

    const activeTab = normalizeTabId(rawTab);
    const activeMeta = CATEGORY_META.find((item) => item.id === activeTab) ?? CATEGORY_META[0];
    const query = search.trim().toLocaleLowerCase();

    useEffect(() => {
        return () => {
            setSearch('');
            setSettings({ tab: 'general' });
        };
    }, [setSearch, setSettings]);

    const searchIndex = useMemo(() => buildSearchIndex(), []);
    const visualEffects = useVisualEffects();
    const searchResults = useMemo(() => {
        if (!query) return [];
        const terms = query.split(/\s+/).filter(Boolean);
        return searchIndex.filter((entry) => {
            if (!visualEffects && entry.title === 'Animated cover quality') return false;
            const haystack =
                `${entry.title} ${entry.description} ${entry.keywords} ${entry.tabLabel}`.toLocaleLowerCase();
            return terms.every((term) => haystack.includes(term));
        });
    }, [query, searchIndex, visualEffects]);

    const handleSelectSearchResult = (tab: SettingsCategoryId) => {
        setSettings({ tab });
        setSearch('');
    };

    const handleResetToDefault = () => {
        reset();
        closeAllModals();
    };

    const openResetConfirmModal = () => {
        openModal({
            children: (
                <ConfirmModal onConfirm={handleResetToDefault}>
                    <Text>{t('common.areYouSure')}</Text>
                </ConfirmModal>
            ),
            title: t('common.resetToDefault'),
        });
    };

    return (
        <div className={styles.shell}>
            <aside className={styles.sidebar}>
                <div className={styles.brandRow}>
                    <h2 className={styles.title}>{t('common.setting', { count: 2 })}</h2>
                    <span className={styles.versionPill}>v{currentVersion}</span>
                </div>

                <div className={styles.searchWrap}>
                    <TextInput
                        aria-label="Search settings"
                        leftSection={<Icon color="muted" icon="search" size="sm" />}
                        onChange={(event) => setSearch(event.target.value.toLocaleLowerCase())}
                        placeholder="Search settings..."
                        rightSection={
                            search ? (
                                <ActionIcon
                                    aria-label="Clear search"
                                    icon="x"
                                    onClick={() => setSearch('')}
                                    size="xs"
                                    variant="transparent"
                                />
                            ) : null
                        }
                        size="sm"
                        value={search}
                        w="100%"
                    />
                </div>

                <nav aria-label="Settings categories" className={styles.navList}>
                    {CATEGORY_META.map((cat) => {
                        const isActive = cat.id === activeTab;
                        return (
                            <button
                                aria-current={isActive ? 'page' : undefined}
                                className={clsx(styles.navItem, {
                                    [styles.navItemActive]: isActive,
                                })}
                                key={cat.id}
                                onClick={() => setSettings({ tab: cat.id })}
                                type="button"
                            >
                                <Icon
                                    className={clsx({ [styles.navIconActive]: isActive })}
                                    icon={cat.icon}
                                    size="sm"
                                />
                                <span>{cat.label}</span>
                            </button>
                        );
                    })}
                </nav>

                <div className={styles.sidebarFooter}>
                    <UpdateAvailableButton />
                    <button
                        className={styles.resetButton}
                        onClick={openResetConfirmModal}
                        type="button"
                    >
                        <Icon color="inherit" icon="undo" size="sm" />
                        <span>{t('common.resetToDefault')}</span>
                    </button>
                </div>
            </aside>

            <div className={styles.contentScroll}>
                <div
                    className={clsx(styles.contentInner, {
                        [styles.contentInnerModal]: Boolean(onClose),
                    })}
                >
                    <div className={styles.sectionHeader}>
                        <h3 className={styles.sectionTitle}>
                            {query ? 'Search results' : activeMeta.title}
                        </h3>
                        <p className={styles.sectionSubtitle}>
                            {query
                                ? `${searchResults.length} matching setting${searchResults.length === 1 ? '' : 's'} for "${search.trim()}"`
                                : activeMeta.subtitle}
                        </p>
                    </div>

                    {query ? (
                        searchResults.length > 0 ? (
                            <div className={styles.searchResultsList}>
                                {searchResults.map((entry) => (
                                    <button
                                        className={styles.searchResultItem}
                                        key={`${entry.tab}-${entry.title}`}
                                        onClick={() => handleSelectSearchResult(entry.tab)}
                                        type="button"
                                    >
                                        <div className={styles.searchResultTop}>
                                            <span className={styles.searchResultTitle}>
                                                {entry.title}
                                            </span>
                                            <span className={styles.searchResultBadge}>
                                                {entry.tabLabel}
                                            </span>
                                        </div>
                                        <p className={styles.searchResultDesc}>
                                            {entry.description}
                                        </p>
                                    </button>
                                ))}
                            </div>
                        ) : (
                            <div className={styles.searchEmptyState}>
                                <p className={styles.searchEmptyTitle}>
                                    No settings matched &ldquo;{search.trim()}&rdquo;
                                </p>
                                <button
                                    className={styles.searchClearButton}
                                    onClick={() => setSearch('')}
                                    type="button"
                                >
                                    Clear search
                                </button>
                            </div>
                        )
                    ) : (
                        <>
                            {activeTab === 'general' && (
                                <>
                                    <div className={styles.card}>
                                        <ThemeSettings />
                                    </div>
                                    <div className={styles.card}>
                                        <DisplaySettingsCard />
                                    </div>
                                </>
                            )}

                            {activeTab === 'playback' && (
                                <>
                                    <div className={styles.card}>
                                        <AudioSettings />
                                    </div>
                                    <div className={styles.card}>
                                        <PlayerControlsCard />
                                    </div>
                                </>
                            )}

                            {activeTab === 'shortcuts' && (
                                <>
                                    {isElectron() && !window.api.utils?.isLinux() && (
                                        <div className={styles.card}>
                                            <WindowHotkeySettings />
                                            <MediaSessionSettings />
                                        </div>
                                    )}
                                    <div className={styles.card}>
                                        <HotkeyManagerSettings />
                                    </div>
                                </>
                            )}

                            {activeTab === 'system' && (
                                <>
                                    {isElectron() && (
                                        <div className={styles.quickActionsGrid}>
                                            <button
                                                className={styles.quickActionCard}
                                                onClick={openSystemMonitorModal}
                                                type="button"
                                            >
                                                <span className={styles.quickActionIcon}>
                                                    <Icon icon="activity" size="sm" />
                                                </span>
                                                <span>
                                                    <div className={styles.quickActionTitle}>
                                                        System Monitor
                                                    </div>
                                                    <div className={styles.quickActionSub}>
                                                        Cache, memory, and status
                                                    </div>
                                                </span>
                                            </button>
                                        </div>
                                    )}

                                    {isElectron() && (
                                        <div className={styles.card}>
                                            <WindowSettings />
                                        </div>
                                    )}

                                    {isElectron() && !window.api.utils?.disableAutoUpdates() && (
                                        <div className={styles.card}>
                                            <UpdateSettings />
                                        </div>
                                    )}

                                    {isElectron() && (
                                        <div className={styles.card}>
                                            <AnalyticsSettings />
                                        </div>
                                    )}

                                    <div className={styles.card}>
                                        <CacheSettings />
                                    </div>
                                </>
                            )}

                            {activeTab === 'about' && <AboutSettingsCard />}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
};
