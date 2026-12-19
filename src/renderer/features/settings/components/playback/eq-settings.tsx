import { useMove } from '@mantine/hooks';
import isElectron from 'is-electron';
import { memo, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import {
    buildMpvAudioFilters,
    type CompressorSettings,
    type EqSettings as EqSettingsType,
} from './mpv-audio-filters';

import { WebAudioContext } from '/@/renderer/features/player/context/webaudio-context';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { usePlaybackSettings, useSettingsStoreActions } from '/@/renderer/store/settings.store';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { NumberInput } from '/@/shared/components/number-input/number-input';
import { Select } from '/@/shared/components/select/select';
import { Slider } from '/@/shared/components/slider/slider';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { Text } from '/@/shared/components/text/text';
import { PlayerType } from '/@/shared/types/types';

const mpvPlayer = isElectron() ? window.api.mpvPlayer : null;

const BAND_LABELS = [
    '31.5',
    '63',
    '125',
    '250',
    '500',
    '1k',
    '2k',
    '3k',
    '4k',
    '6.3k',
    '10k',
    '16k',
];

const EQ_MIN = -12;
const EQ_MAX = 12;
const EQ_STEP = 0.5;

const EQ_PRESETS: Record<string, number[]> = {
    Acoustic: [2, 2, 3, 2, 1, 0, 1, 2, 2, 2, 2, 1],
    'Bass Boost': [6, 5, 4, 2, 1, 0, 0, 0, 0, 0, 0, 0],
    'Bass Cut': [-6, -5, -4, -2, -1, 0, 0, 0, 0, 0, 0, 0],
    Classical: [0, 0, 0, 0, 0, 0, -1, -1, 0, 0, 0, -3],
    Electronic: [4, 3, 1, 0, -1, 0, 1, 0, 0, 2, 3, 4],
    Flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    'Hip-Hop': [5, 4, 2, 1, 0, -1, 0, 1, 0, 1, 2, 3],
    Jazz: [2, 1, 0, 1, 2, 2, 1, 0, 0, 1, 2, 2],
    Loudness: [5, 3, 1, 0, -1, -2, -2, -1, 0, 1, 3, 6],
    Pop: [-1, 0, 2, 3, 3, 2, 0, -1, -1, 0, 0, 0],
    Rock: [3, 2, 1, 0, -1, 0, 1, 2, 2, 2, 3, 3],
    'Treble Boost': [0, 0, 0, 0, 0, 0, 1, 2, 3, 4, 5, 6],
    'Treble Cut': [0, 0, 0, 0, 0, 0, -1, -2, -3, -4, -5, -6],
    'V-Shape': [5, 3, 1, 0, -1, -2, -2, -1, 0, 1, 3, 5],
    'Vocal Boost': [-1, 0, 1, 2, 3, 4, 4, 3, 2, 1, 0, -1],
};

const DISABLED_COMPRESSOR: CompressorSettings = {
    attack: 20,
    enabled: false,
    knee: 0,
    makeup: 0,
    ratio: 1,
    release: 250,
    threshold: 0,
};

const TRACK_H = 120;
const THUMB_R = 6;

function EqBandSlider({
    gain,
    label,
    onChangeEnd,
    onLiveChange,
}: {
    freq: number;
    gain: number;
    label: string;
    onChangeEnd: (v: number) => void;
    onLiveChange: (v: number) => void;
}) {
    const [currentGain, setCurrentGain] = useState(gain);
    const currentGainRef = useRef(currentGain);
    const onChangeEndRef = useRef(onChangeEnd);
    const onLiveChangeRef = useRef(onLiveChange);

    useEffect(() => {
        setCurrentGain(gain);
        currentGainRef.current = gain;
    }, [gain]);

    useEffect(() => {
        onChangeEndRef.current = onChangeEnd;
    }, [onChangeEnd]);

    useEffect(() => {
        onLiveChangeRef.current = onLiveChange;
    }, [onLiveChange]);

    const handleMove = useCallback(({ y }: { x: number; y: number }) => {
        const raw = EQ_MAX - y * (EQ_MAX - EQ_MIN);
        const stepped = Math.round(raw / EQ_STEP) * EQ_STEP;
        const clamped = Math.max(EQ_MIN, Math.min(EQ_MAX, stepped));
        setCurrentGain(clamped);
        currentGainRef.current = clamped;
        onLiveChangeRef.current(clamped);
    }, []);

    const { active, ref } = useMove(handleMove, {
        onScrubEnd: () => {
            onChangeEndRef.current(currentGainRef.current);
        },
    });

    const thumbPct = ((currentGain - EQ_MIN) / (EQ_MAX - EQ_MIN)) * 100;
    const zeroPct = ((0 - EQ_MIN) / (EQ_MAX - EQ_MIN)) * 100;
    const fillBottomPct = Math.min(thumbPct, zeroPct);
    const fillTopPct = 100 - Math.max(thumbPct, zeroPct);

    return (
        <Stack align="center" gap={4}>
            <NumberInput
                defaultValue={gain}
                hideControls
                key={gain}
                max={EQ_MAX}
                min={EQ_MIN}
                onBlur={(e) => {
                    const val = parseFloat(e.currentTarget.value);
                    if (!isNaN(val)) {
                        const clamped = Math.max(EQ_MIN, Math.min(EQ_MAX, val));
                        setCurrentGain(clamped);
                        currentGainRef.current = clamped;
                        onChangeEndRef.current(clamped);
                    }
                }}
                onKeyDown={(e) => {
                    if (e.key === 'Enter') e.currentTarget.blur();
                }}
                size="xs"
                step={EQ_STEP}
                w={52}
            />

            <div
                ref={ref}
                style={{
                    background: 'var(--mantine-color-default-border)',
                    borderRadius: 4,
                    cursor: active ? 'grabbing' : 'grab',
                    height: TRACK_H,
                    position: 'relative',
                    userSelect: 'none',
                    width: 8,
                }}
            >
                <div
                    style={{
                        background: 'var(--theme-colors-primary, var(--mantine-color-blue-filled))',
                        borderRadius: 2,
                        bottom: `${fillBottomPct}%`,
                        left: 1,
                        position: 'absolute',
                        right: 1,
                        top: `${fillTopPct}%`,
                    }}
                />
                <div
                    style={{
                        background: 'var(--mantine-color-gray-5)',
                        bottom: `${zeroPct}%`,
                        height: 1,
                        left: -2,
                        position: 'absolute',
                        right: -2,
                    }}
                />
                <div
                    style={{
                        background: 'var(--theme-colors-foreground)',
                        border: '2px solid var(--mantine-color-default-border)',
                        borderRadius: '50%',
                        bottom: `calc(${thumbPct}% - ${THUMB_R}px)`,
                        height: THUMB_R * 2,
                        left: '50%',
                        pointerEvents: 'none',
                        position: 'absolute',
                        transform: 'translateX(-50%)',
                        width: THUMB_R * 2,
                    }}
                />
            </div>

            <Text isMuted size="xs" style={{ textAlign: 'center' }}>
                {label}
            </Text>
        </Stack>
    );
}

export const EqSettings = memo(() => {
    const { t } = useTranslation();
    const settings = usePlaybackSettings();
    const { setSettings } = useSettingsStoreActions();

    const webAudioContext = useContext(WebAudioContext);
    const webAudioContextRef = useRef(webAudioContext);
    useEffect(() => {
        webAudioContextRef.current = webAudioContext;
    }, [webAudioContext]);

    const applyFilters = useCallback(
        (eq: EqSettingsType) => {
            if (settings.type === PlayerType.LOCAL) {
                const filterStr = buildMpvAudioFilters(eq, DISABLED_COMPRESSOR);
                mpvPlayer?.setProperties({ af: filterStr });
                return;
            }

            const dsp = webAudioContextRef.current.webAudio?.dsp;
            if (!dsp) return;

            // eslint-disable-next-line react-hooks/immutability
            dsp.preampGain.gain.value = eq.enabled ? Math.pow(10, eq.preamp / 20) : 1;

            dsp.eqFilters.forEach((filter, i) => {
                const band = eq.bands[i];
                if (band) {
                    filter.gain.value = eq.enabled ? band.gain : 0;
                }
            });

            // Keep compressor strictly bypassed since its UI was removed
            dsp.compressor.threshold.value = 0;
            dsp.compressor.ratio.value = 1;
            dsp.compressor.attack.value = 0;
            dsp.compressor.release.value = 0.25;
            dsp.compressor.knee.value = 0;
        },
        [settings.type],
    );

    useEffect(() => {
        if (settings.type === PlayerType.WEB) {
            applyFilters(settings.equalizer);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [settings.type]);

    const handleEqToggle = (enabled: boolean) => {
        const newEq = { ...settings.equalizer, enabled };
        setSettings({ playback: { equalizer: newEq } });
        applyFilters(newEq);
    };

    const handlePreampLiveChange = (preamp: number) => {
        applyFilters({ ...settings.equalizer, preamp });
    };

    const handlePreampChangeEnd = (preamp: number) => {
        const newEq = { ...settings.equalizer, preamp };
        setSettings({ playback: { equalizer: newEq } });
        applyFilters(newEq);
    };

    const handleBandLiveChange = (index: number, gain: number) => {
        const newBands = settings.equalizer.bands.map((b, i) => (i === index ? { ...b, gain } : b));
        applyFilters({ ...settings.equalizer, bands: newBands });
    };

    const handleBandChangeEnd = (index: number, gain: number) => {
        const newBands = settings.equalizer.bands.map((b, i) => (i === index ? { ...b, gain } : b));
        const newEq = { ...settings.equalizer, bands: newBands };
        setSettings({ playback: { equalizer: newEq } });
        applyFilters(newEq);
    };

    const applyEqPreset = (gains: number[]) => {
        const newBands = settings.equalizer.bands.map((b, i) => ({ ...b, gain: gains[i] ?? 0 }));
        const newEq = { ...settings.equalizer, bands: newBands, preamp: 0 };
        setSettings({ playback: { equalizer: newEq } });
        applyFilters(newEq);
    };

    const handleResetEq = () => {
        const newEq = {
            ...settings.equalizer,
            bands: settings.equalizer.bands.map((b) => ({ ...b, gain: 0 })),
            preamp: 0,
        };
        setSettings({ playback: { equalizer: newEq } });
        applyFilters(newEq);
    };

    const matchedPreset = useMemo(() => {
        if (settings.equalizer.preamp !== 0) {
            return null;
        }
        const entry = Object.entries(EQ_PRESETS).find(([, gains]) =>
            settings.equalizer.bands.every((band, i) => band.gain === (gains[i] ?? 0)),
        );
        return entry ? entry[0] : null;
    }, [settings.equalizer.bands, settings.equalizer.preamp]);

    const eqPresetSelectData = useMemo(
        () => Object.keys(EQ_PRESETS).map((name) => ({ label: name, value: name })),
        [],
    );

    const eqOptions: SettingOption[] = [
        {
            control: (
                <Switch
                    checked={settings.equalizer.enabled}
                    onChange={(e) => handleEqToggle(e.currentTarget.checked)}
                />
            ),
            description:
                settings.type === PlayerType.LOCAL
                    ? t('setting.equalizer', { context: 'descriptionMpv' })
                    : t('setting.equalizer', { context: 'descriptionWebAudio' }),
            title: t('setting.equalizer'),
        },
        ...(settings.equalizer.enabled
            ? ([
                  {
                      control: (
                          <Select
                              clearable
                              data={eqPresetSelectData}
                              onChange={(name) => {
                                  if (!name) {
                                      handleResetEq();
                                      return;
                                  }
                                  const preset = EQ_PRESETS[name];
                                  if (preset) applyEqPreset(preset);
                              }}
                              placeholder={t('setting.equalizerPresetSelectPlaceholder')}
                              searchable
                              value={matchedPreset}
                              w={180}
                          />
                      ),
                      description: t('setting.equalizerPreset', { context: 'description' }),
                      title: t('setting.equalizerPreset'),
                  },
                  {
                      control: (
                          <Group gap="xs">
                              <Slider
                                  label={(v) => `${v > 0 ? '+' : ''}${v} dB`}
                                  max={EQ_MAX}
                                  min={EQ_MIN}
                                  onChange={(v) => {
                                      setSettings({
                                          playback: {
                                              equalizer: { ...settings.equalizer, preamp: v },
                                          },
                                      });
                                      handlePreampLiveChange(v);
                                  }}
                                  onChangeEnd={handlePreampChangeEnd}
                                  step={EQ_STEP}
                                  value={settings.equalizer.preamp}
                                  w={200}
                              />
                              <NumberInput
                                  hideControls
                                  max={EQ_MAX}
                                  min={EQ_MIN}
                                  onBlur={(e) => {
                                      const val = parseFloat(e.currentTarget.value);
                                      if (!isNaN(val)) {
                                          const clamped = Math.max(EQ_MIN, Math.min(EQ_MAX, val));
                                          handlePreampChangeEnd(clamped);
                                      }
                                  }}
                                  onKeyDown={(e) => {
                                      if (e.key === 'Enter') e.currentTarget.blur();
                                  }}
                                  rightSection={
                                      <Text isMuted size="xs">
                                          dB
                                      </Text>
                                  }
                                  size="sm"
                                  step={EQ_STEP}
                                  value={settings.equalizer.preamp}
                                  w={70}
                              />
                              <Button onClick={handleResetEq} variant="subtle">
                                  {t('common.reset')}
                              </Button>
                          </Group>
                      ),
                      description: t('setting.equalizerPreamp', { context: 'description' }),
                      title: t('setting.equalizerPreamp'),
                  },
                  {
                      control: (
                          <Group
                              align="flex-end"
                              gap={2}
                              style={{ maxWidth: '100%', overflowX: 'auto', paddingBottom: '4px' }}
                              wrap="nowrap"
                          >
                              {settings.equalizer.bands.map((band, i) => (
                                  <EqBandSlider
                                      freq={band.freq}
                                      gain={band.gain}
                                      key={band.freq}
                                      label={BAND_LABELS[i] ?? String(band.freq)}
                                      onChangeEnd={(v) => handleBandChangeEnd(i, v)}
                                      onLiveChange={(v) => handleBandLiveChange(i, v)}
                                  />
                              ))}
                          </Group>
                      ),
                      description: t('setting.equalizerBands', { context: 'description' }),
                      title: t('setting.equalizerBands'),
                  },
              ] as SettingOption[])
            : []),
    ];

    return <SettingsSection options={eqOptions} title={t('setting.equalizer')} />;
});

EqSettings.displayName = 'EqSettings';
