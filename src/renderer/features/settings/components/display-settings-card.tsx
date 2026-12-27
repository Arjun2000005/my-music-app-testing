import clsx from 'clsx';
import isElectron from 'is-electron';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './display-settings-card.module.css';

import { setMotionCoversEnabled } from '/@/renderer/components/motion-cover/motion-cover';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useGeneralSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { NumberInput } from '/@/shared/components/number-input/number-input';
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
                <div aria-label="Right panel curve" className={styles.segmentGroup} role="group">
                    {(
                        [
                            { label: 'Split', value: 'split' },
                            { label: 'Joined', value: 'joined' },
                        ] as const
                    ).map((item) => {
                        const isActive = (settings.rightPanelCurveStyle ?? 'split') === item.value;
                        return (
                            <button
                                aria-pressed={isActive}
                                className={clsx(styles.segmentBtn, {
                                    [styles.segmentBtnActive]: isActive,
                                })}
                                key={item.value}
                                onClick={() => {
                                    setSettings({
                                        general: {
                                            ...settings,
                                            rightPanelCurveStyle: item.value,
                                        },
                                    });
                                }}
                                type="button"
                            >
                                {item.label}
                            </button>
                        );
                    })}
                </div>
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
                        const nextEnabled = e.currentTarget.checked;
                        if (!nextEnabled) {
                            setMotionCoversEnabled(false);
                        }
                        setSettings({
                            general: {
                                ...settings,
                                visualEffects: nextEnabled,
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
                <div
                    aria-label="Animated cover quality"
                    className={styles.segmentGroup}
                    role="group"
                >
                    {(
                        [
                            { label: 'Low', value: 'low' },
                            { label: 'Medium', value: 'medium' },
                            { label: 'High', value: 'high' },
                        ] as const
                    ).map((item) => {
                        const isActive = (settings.motionCoverQuality ?? 'medium') === item.value;
                        return (
                            <button
                                aria-pressed={isActive}
                                className={clsx(styles.segmentBtn, {
                                    [styles.segmentBtnActive]: isActive,
                                })}
                                key={item.value}
                                onClick={() => {
                                    setSettings({
                                        general: {
                                            ...settings,
                                            motionCoverQuality: item.value,
                                        },
                                    });
                                }}
                                type="button"
                            >
                                {item.label}
                            </button>
                        );
                    })}
                </div>
            ),
            description:
                'Choose Low (486p), Medium (768p), or High (1080p) for Apple Music and m8tec HLS animated covers. Tidal and community clips use their fixed file.',
            isHidden: !isElectron() || !(settings.visualEffects ?? true),
            title: 'Animated cover quality',
        },
    ];

    return <SettingsSection options={options} title="Display & Behavior" />;
});

DisplaySettingsCard.displayName = 'DisplaySettingsCard';
