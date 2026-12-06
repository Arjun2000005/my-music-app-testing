import isElectron from 'is-electron';
import { memo, useEffect } from 'react';
import { useTranslation } from 'react-i18next';

import { languages } from '/@/i18n/i18n';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useLyricsSettings, useSettingsStore, useSettingsStoreActions } from '/@/renderer/store';
import { MultiSelect } from '/@/shared/components/multi-select/multi-select';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { PasswordInput } from '/@/shared/components/password-input/password-input';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { LyricSource, SYNCED_LYRIC_SOURCES } from '/@/shared/types/domain-types';

const localSettings = isElectron() ? window.api.localSettings : null;

export const LyricSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useLyricsSettings();
    const { setSettings } = useSettingsStoreActions();

    useEffect(() => {
        if (!localSettings) return;
        let cancelled = false;

        void (async () => {
            const current = useSettingsStore.getState().lyrics;
            const updates: Partial<typeof current> = {};
            for (const key of [
                'betterLyricsApiKey',
                'paxsenixApiKey',
                'spicyLyricsApiKey',
            ] as const) {
                const storeVal = typeof current[key] === 'string' ? current[key].trim() : '';
                const mainRaw = await localSettings.get(key);
                if (cancelled) return;
                const mainVal = typeof mainRaw === 'string' ? mainRaw.trim() : '';
                if (!storeVal && mainVal) {
                    updates[key] = mainVal;
                } else if (storeVal && !mainVal) {
                    localSettings.set(key, storeVal);
                }
            }
            if (!cancelled && Object.keys(updates).length > 0) {
                const latest = useSettingsStore.getState().lyrics;
                setSettings({ lyrics: { ...latest, ...updates } });
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [setSettings]);

    const updateSetting = (updates: Partial<typeof settings>) => {
        setSettings({
            lyrics: {
                ...settings,
                ...updates,
            },
        });
    };

    const lyricOptions: SettingOption[] = [
        {
            control: (
                <Switch
                    aria-label="Follow lyrics"
                    defaultChecked={settings.follow}
                    onChange={(e) => updateSetting({ follow: e.currentTarget.checked })}
                />
            ),
            description: t('setting.followLyric', {
                context: 'description',
            }),
            title: t('setting.followLyric'),
        },
        {
            control: (
                <Switch
                    aria-label="Prefer local lyrics"
                    defaultChecked={settings.preferLocalLyrics}
                    onChange={(e) => updateSetting({ preferLocalLyrics: e.currentTarget.checked })}
                />
            ),
            description: t('setting.preferLocalLyrics', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.preferLocalLyrics'),
        },
        {
            control: (
                <Switch
                    aria-label="Enable fetching lyrics"
                    defaultChecked={settings.fetch}
                    onChange={(e) => updateSetting({ fetch: e.currentTarget.checked })}
                />
            ),
            description: t('setting.lyricFetch', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.lyricFetch'),
        },
        {
            control: (
                <Switch
                    aria-label="Local lyrics only"
                    defaultChecked={Boolean(settings.localOnly)}
                    onChange={(e) => {
                        const checked = e.currentTarget.checked;
                        updateSetting({ localOnly: checked });
                        localSettings?.set('lyricsLocalOnly', checked);
                    }}
                />
            ),
            description: t('setting.lyricsLocalOnly_description', {
                defaultValue:
                    'Only use sidecar files and embedded tags; never query online providers',
            }),
            isHidden: !isElectron(),
            title: t('setting.lyricsLocalOnly', {
                defaultValue: 'Local lyrics only',
            }),
        },
        {
            control: (
                <MultiSelect
                    aria-label="Lyric providers"
                    clearable
                    data={SYNCED_LYRIC_SOURCES}
                    defaultValue={settings.sources}
                    onChange={(e: string[]) => {
                        localSettings?.set('lyrics', e);
                        updateSetting({ sources: e.map((source) => source as LyricSource) });
                    }}
                    width={300}
                />
            ),
            description: t('setting.lyricFetchProvider', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.lyricFetchProvider'),
        },
        {
            control: (
                <PasswordInput
                    onChange={(e) => {
                        const val = e.currentTarget.value;
                        updateSetting({ betterLyricsApiKey: val });
                        localSettings?.set('betterLyricsApiKey', val);
                    }}
                    placeholder="Optional X-API-Key"
                    value={settings.betterLyricsApiKey ?? ''}
                />
            ),
            description: t('setting.betterLyricsApiKey_description', {
                defaultValue: 'Optional API key for BetterLyrics uncached tracks',
            }),
            isHidden: !isElectron(),
            title: t('setting.betterLyricsApiKey', {
                defaultValue: 'BetterLyrics API key',
            }),
        },
        {
            control: (
                <PasswordInput
                    onChange={(e) => {
                        const val = e.currentTarget.value;
                        updateSetting({ paxsenixApiKey: val });
                        localSettings?.set('paxsenixApiKey', val);
                    }}
                    placeholder="Optional Bearer token"
                    value={settings.paxsenixApiKey ?? ''}
                />
            ),
            description: t('setting.paxsenixApiKey_description', {
                defaultValue:
                    'Optional Bearer API key required by api.paxsenix.org (https://api.paxsenix.org/dashboard)',
            }),
            isHidden: !isElectron(),
            title: t('setting.paxsenixApiKey', {
                defaultValue: 'Paxsenix API key',
            }),
        },
        {
            control: (
                <PasswordInput
                    onChange={(e) => {
                        const val = e.currentTarget.value;
                        updateSetting({ spicyLyricsApiKey: val });
                        localSettings?.set('spicyLyricsApiKey', val);
                    }}
                    placeholder="Optional Bearer token"
                    value={settings.spicyLyricsApiKey ?? ''}
                />
            ),
            description: t('setting.spicyLyricsApiKey_description', {
                defaultValue: 'Optional Bearer API key required by SpicyLyrics',
            }),
            isHidden: !isElectron(),
            title: t('setting.spicyLyricsApiKey', {
                defaultValue: 'SpicyLyrics API key',
            }),
        },
        {
            control: (
                <Switch
                    aria-label="Enable furigana generation"
                    defaultChecked={settings.enableFurigana}
                    onChange={(e) => updateSetting({ enableFurigana: e.currentTarget.checked })}
                />
            ),
            description: t('setting.enableFurigana', {
                context: 'description',
            }),
            title: t('setting.enableFurigana'),
        },
        {
            control: (
                <Switch
                    aria-label="Enable romaji generation"
                    defaultChecked={settings.enableRomaji}
                    onChange={(e) => updateSetting({ enableRomaji: e.currentTarget.checked })}
                />
            ),
            description: t('setting.enableRomaji', {
                context: 'description',
            }),
            title: t('setting.enableRomaji'),
        },
        {
            control: (
                <Switch
                    aria-label="Enable NetEase translations"
                    defaultChecked={settings.enableNeteaseTranslation}
                    onChange={(e) => {
                        const isChecked = e.currentTarget.checked;
                        updateSetting({ enableNeteaseTranslation: isChecked });
                        localSettings?.set('enableNeteaseTranslation', isChecked);
                    }}
                />
            ),
            description: t('setting.neteaseTranslation', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.neteaseTranslation'),
        },
        {
            control: (
                <NumberInput
                    defaultValue={settings.delayMs}
                    onBlur={(e) => {
                        const value = Number(e.currentTarget.value);
                        updateSetting({ delayMs: value });
                    }}
                    step={10}
                    width={100}
                />
            ),
            description: t('setting.lyricOffset', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.lyricOffset'),
        },
        {
            control: (
                <Select
                    data={languages}
                    onChange={(value) => {
                        updateSetting({ translationTargetLanguage: value });
                    }}
                    value={settings.translationTargetLanguage}
                />
            ),
            description: t('setting.translationTargetLanguage', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.translationTargetLanguage'),
        },
        {
            control: (
                <Select
                    clearable
                    data={['Microsoft Azure', 'Google Cloud']}
                    onChange={(value) => {
                        updateSetting({ translationApiProvider: value });
                    }}
                    value={settings.translationApiProvider}
                />
            ),
            description: t('setting.translationApiProvider', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.translationApiProvider'),
        },
        {
            control: (
                <TextInput
                    onChange={(e) => {
                        updateSetting({ translationApiKey: e.currentTarget.value });
                    }}
                    value={settings.translationApiKey}
                />
            ),
            description: t('setting.translationApiKey', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.translationApiKey'),
        },
        {
            control: (
                <Switch
                    aria-label="Enable auto translation"
                    defaultChecked={settings.enableAutoTranslation}
                    onChange={(e) =>
                        updateSetting({ enableAutoTranslation: e.currentTarget.checked })
                    }
                />
            ),
            description: t('setting.enableAutoTranslation', {
                context: 'description',
            }),
            isHidden: !isElectron(),
            title: t('setting.enableAutoTranslation'),
        },
    ];

    return <SettingsSection options={lyricOptions} title={t('page.setting.lyrics')} />;
});
