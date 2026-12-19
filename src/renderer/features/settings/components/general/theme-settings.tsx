import { memo } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import {
    PROFILE_AVATAR_PRESETS,
    ProfileAvatarPresetId,
    useProfileStore,
} from '/@/renderer/store/profile.store';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { Group } from '/@/shared/components/group/group';

function normalizeColor(value?: string): string {
    return (value || '').replace(/\s+/g, '').toLowerCase();
}

export const ThemeSettings = memo(() => {
    const { t } = useTranslation();
    const settings = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();
    const avatarPreset = useProfileStore((state) => state.avatarPreset);
    const { setAvatarPreset } = useProfileStore((state) => state.actions);

    const activeAccentNormalized = normalizeColor(settings.accent);

    const handleSelectColor = (presetId: ProfileAvatarPresetId, accent: string) => {
        setSettings({
            general: {
                accent,
                useThemeAccentColor: false,
            },
        });
        setAvatarPreset(presetId);
    };

    const themeOptions: SettingOption[] = [
        {
            control: (
                <Group gap={10} wrap="wrap">
                    {PROFILE_AVATAR_PRESETS.map((preset) => {
                        const isActive = settings.useThemeAccentColor
                            ? avatarPreset === preset.id
                            : activeAccentNormalized === normalizeColor(preset.accent);

                        return (
                            <button
                                aria-label={`Accent color ${preset.label}`}
                                aria-pressed={isActive}
                                key={preset.id}
                                onClick={() => handleSelectColor(preset.id, preset.accent)}
                                style={{
                                    background: preset.value,
                                    border: isActive
                                        ? '2px solid var(--theme-colors-foreground, #fff)'
                                        : '2px solid transparent',
                                    borderRadius: '999px',
                                    boxShadow: isActive
                                        ? `0 0 0 2px color-mix(in srgb, ${preset.accent} 45%, transparent)`
                                        : 'none',
                                    cursor: 'pointer',
                                    height: '28px',
                                    padding: 0,
                                    transform: isActive ? 'scale(1.08)' : 'none',
                                    transition: 'transform 120ms ease, border-color 120ms ease',
                                    width: '28px',
                                }}
                                title={preset.label}
                                type="button"
                            />
                        );
                    })}
                </Group>
            ),
            description: 'Changes the highlight color across the entire app.',
            title: t('setting.accentColor'),
        },
    ];

    return <SettingsSection options={themeOptions} title={t('page.setting.theme')} />;
});

ThemeSettings.displayName = 'ThemeSettings';
