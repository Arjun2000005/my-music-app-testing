import isElectron from 'is-electron';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { SegmentedControl } from '/@/shared/components/segmented-control/segmented-control';
import { Switch } from '/@/shared/components/switch/switch';

const localSettings = isElectron() ? window.api.localSettings : null;

export const DisplaySettingsCard = memo(() => {
    const { t } = useTranslation();
    const settings = useGeneralSettings();
    const { setSettings } = useSettingsStoreActions();
    const [draftZoom, setDraftZoom] = useState<number | string>(settings.zoomFactor);
    const skipBlurCommitRef = useRef(false);

    useEffect(() => {
        setDraftZoom(settings.zoomFactor);
    }, [settings.zoomFactor]);

    const commitZoom = useCallback(
        (rawInput: number | string) => {
            const raw = typeof rawInput === 'string' ? rawInput.trim() : rawInput;
            if (raw === '') {
                setDraftZoom(settings.zoomFactor);
                return;
            }
            const parsed = Number(raw);
            if (!Number.isFinite(parsed)) {
                setDraftZoom(settings.zoomFactor);
                return;
            }
            const newVal = Math.min(Math.max(parsed, 50), 300);
            setDraftZoom(newVal);
            if (newVal !== settings.zoomFactor) {
                setSettings({ general: { ...settings, zoomFactor: newVal } });
                localSettings?.setZoomFactor(newVal);
            }
        },
        [setSettings, settings],
    );

    const options: SettingOption[] = [
        {
            control: (
                <NumberInput
                    clampBehavior="none"
                    max={300}
                    min={50}
                    onBlur={(e) => {
                        if (skipBlurCommitRef.current) {
                            skipBlurCommitRef.current = false;
                            return;
                        }
                        commitZoom(e.currentTarget.value);
                    }}
                    onChange={setDraftZoom}
                    onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                            e.preventDefault();
                            commitZoom(e.currentTarget.value);
                            skipBlurCommitRef.current = true;
                            e.currentTarget.blur();
                        } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setDraftZoom(settings.zoomFactor);
                            skipBlurCommitRef.current = true;
                            e.currentTarget.blur();
                        }
                    }}
                    rightSection="%"
                    step={5}
                    value={draftZoom}
                    width={105}
                />
            ),
            description: t('setting.zoom', { context: 'description' }),
            isHidden: !isElectron(),
            title: t('setting.zoom'),
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.savePlayQueue')}
                    defaultChecked={settings.resume}
                    onChange={(e) => {
                        localSettings?.set('resume', e.currentTarget.checked);
                        setSettings({
                            general: { ...settings, resume: e.currentTarget.checked },
                        });
                    }}
                />
            ),
            description: t('setting.savePlayQueue', { context: 'description' }),
            isHidden: !isElectron(),
            title: t('setting.savePlayQueue'),
        },
        {
            control: (
                <SegmentedControl
                    aria-label="Right panel curve"
                    data={[
                        { label: 'Split', value: 'split' },
                        { label: 'Joined', value: 'joined' },
                    ]}
                    onChange={(value) => {
                        setSettings({
                            general: {
                                ...settings,
                                rightPanelCurveStyle: value === 'joined' ? 'joined' : 'split',
                            },
                        });
                    }}
                    value={settings.rightPanelCurveStyle ?? 'split'}
                />
            ),
            description:
                'Keep the left corner curved and choose a split gap or straight joined right side.',
            title: 'Right panel curve',
        },
        {
            control: (
                <Switch
                    aria-label="Visual effects"
                    checked={settings.visualEffects ?? true}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                ...settings,
                                visualEffects: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description:
                'Turn off the animated blob, blur overlays, dynamic backgrounds, sidebar backdrop, animated covers, and lyrics blur to reduce CPU and GPU usage.',
            title: 'Visual effects',
        },
        {
            control: (
                <Switch
                    aria-label={t('setting.confirmQueueChanges')}
                    checked={settings.confirmQueueChanges}
                    onChange={(e) => {
                        setSettings({
                            general: {
                                ...settings,
                                confirmQueueChanges: e.currentTarget.checked,
                            },
                        });
                    }}
                />
            ),
            description: t('setting.confirmQueueChanges', { context: 'description' }),
            title: t('setting.confirmQueueChanges'),
        },
    ];

    return <SettingsSection options={options} title="Display & Behavior" />;
});

DisplaySettingsCard.displayName = 'DisplaySettingsCard';
