import { t } from 'i18next';
import isElectron from 'is-electron';
import { memo, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useMpvInitialized } from '/@/renderer/store';
import {
    usePlaybackSettings,
    usePlaybackType,
    useSettingsStoreActions,
} from '/@/renderer/store/settings.store';
import { logger } from '/@/renderer/utils/logger';
import { Select } from '/@/shared/components/select/select';
import { Switch } from '/@/shared/components/switch/switch';
import { toast } from '/@/shared/components/toast/toast';
import { PlayerType } from '/@/shared/types/types';

const mpvPlayer = isElectron() ? window.api.mpvPlayer : null;

const getAudioDevices = async () => {
    if (!navigator.mediaDevices?.enumerateDevices) {
        return [];
    }
    const devices = await navigator.mediaDevices.enumerateDevices();
    return (devices || []).filter((dev: MediaDeviceInfo) => dev.kind === 'audiooutput');
};

const getMpvAudioDevices = async () => {
    if (!mpvPlayer) {
        return [];
    }

    try {
        return await mpvPlayer.getAudioDevices();
    } catch (error) {
        logger.error('Failed to get MPV audio devices:', error);
        return [];
    }
};

export type AudioDeviceOption = { label: string; value: string };

function formatWebDeviceLabel(device: MediaDeviceInfo, index: number): string {
    const rawLabel = device.label?.trim();
    if (!rawLabel) {
        if (device.deviceId === 'default') return 'System default';
        if (device.deviceId === 'communications') return 'Communications';
        return `Audio output ${index + 1}`;
    }

    if (device.deviceId === 'default' && rawLabel.toLowerCase().startsWith('default - ')) {
        return `Default (${rawLabel.slice('default - '.length).trim()})`;
    }

    return rawLabel;
}

export const getDefaultAudioDevice = (
    devices: AudioDeviceOption[],
    playbackType: PlayerType,
): null | string => {
    const defaultId = playbackType === PlayerType.LOCAL ? 'auto' : 'default';
    return devices.find((d) => d.value === defaultId)?.value ?? devices[0]?.value ?? null;
};

export const useAudioDevices = (playbackType: PlayerType) => {
    const [audioDevices, setAudioDevices] = useState<AudioDeviceOption[]>([]);
    const mpvInitialized = useMpvInitialized();

    useEffect(() => {
        if (!isElectron()) {
            return;
        }

        let cancelled = false;

        const fetchAudioDevices = async () => {
            if (playbackType === PlayerType.WEB) {
                try {
                    const dev = await getAudioDevices();
                    if (cancelled) return;
                    const uniqueDevices = dev.filter(
                        (d, index, self) =>
                            index === self.findIndex((item) => item.deviceId === d.deviceId),
                    );
                    setAudioDevices(
                        uniqueDevices.map((d, index) => ({
                            label: formatWebDeviceLabel(d, index),
                            value: d.deviceId,
                        })),
                    );
                } catch {
                    if (!cancelled) {
                        toast.error({
                            message: t('error.audioDeviceFetchError'),
                        });
                    }
                }
            } else if (playbackType === PlayerType.LOCAL && mpvPlayer && mpvInitialized) {
                try {
                    const devices = await getMpvAudioDevices();
                    if (cancelled) return;
                    const uniqueDevices = devices.filter(
                        (d, index, self) =>
                            index === self.findIndex((item) => item.value === d.value),
                    );
                    setAudioDevices(uniqueDevices);
                } catch {
                    if (!cancelled) {
                        toast.error({
                            message: t('error.audioDeviceFetchError'),
                        });
                    }
                }
            }
        };

        void fetchAudioDevices();

        const mediaDevices = navigator.mediaDevices;
        if (playbackType === PlayerType.WEB && mediaDevices?.addEventListener) {
            const onDeviceChange = () => {
                void fetchAudioDevices();
            };
            mediaDevices.addEventListener('devicechange', onDeviceChange);
            return () => {
                cancelled = true;
                mediaDevices.removeEventListener('devicechange', onDeviceChange);
            };
        }

        return () => {
            cancelled = true;
        };
    }, [mpvInitialized, playbackType]);

    return audioDevices;
};

export const AudioSettings = memo(() => {
    const { t } = useTranslation();
    const settings = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();
    const playbackType = usePlaybackType();

    const audioDevices = useAudioDevices(playbackType);
    const savedDeviceId =
        playbackType === PlayerType.LOCAL ? settings.mpvAudioDeviceId : settings.audioDeviceId;
    const hasSavedDevice =
        Boolean(savedDeviceId) && audioDevices.some((device) => device.value === savedDeviceId);
    const activeDeviceId = hasSavedDevice
        ? savedDeviceId
        : getDefaultAudioDevice(audioDevices, playbackType);

    const audioOptions: SettingOption[] = [
        {
            control: (
                <Select
                    allowDeselect={false}
                    clearable={false}
                    data={audioDevices}
                    disabled={!isElectron() || audioDevices.length === 0}
                    onChange={(deviceId) => {
                        if (!deviceId) return;
                        setSettings({
                            playback:
                                playbackType === PlayerType.LOCAL
                                    ? { mpvAudioDeviceId: deviceId }
                                    : { audioDeviceId: deviceId },
                        });
                    }}
                    placeholder="No output devices found"
                    value={activeDeviceId}
                    width={260}
                />
            ),
            description: t('setting.audioDevice', { context: 'description' }),
            isHidden: !isElectron(),
            title: t('setting.audioDevice'),
        },
        {
            control: (
                <Switch
                    checked={settings.audioFadeOnStatusChange}
                    onChange={(e) => {
                        setSettings({
                            playback: { audioFadeOnStatusChange: e.currentTarget.checked },
                        });
                    }}
                />
            ),
            description: t('setting.audioFadeOnStatusChange', { context: 'description' }),
            title: t('setting.audioFadeOnStatusChange'),
        },
    ];

    return <SettingsSection options={audioOptions} title={t('page.setting.audio')} />;
});

AudioSettings.displayName = 'AudioSettings';
