import { useTranslation } from 'react-i18next';

import {
    ListConfigBooleanControl,
    ListConfigTable,
} from '/@/renderer/features/shared/components/list-config-menu';
import {
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
    useLyricsDisplaySettings,
    useSettingsStore,
    useSettingsStoreActions,
} from '/@/renderer/store';
import { Fieldset } from '/@/shared/components/fieldset/fieldset';
import { Slider } from '/@/shared/components/slider/slider';
import { Stack } from '/@/shared/components/stack/stack';

export const FullScreenPlayerSettingsForm = () => {
    const { t } = useTranslation();
    const { dynamicBackground } = useFullScreenPlayerStore();
    const { setStore } = useFullScreenPlayerStoreActions();
    const displaySettings = useLyricsDisplaySettings('default');
    const allLyricsDisplay = useSettingsStore((state) => state.lyricsDisplay);
    const { setSettings } = useSettingsStoreActions();

    const playerOptions = [
        {
            component: (
                <ListConfigBooleanControl
                    onChange={(value) => setStore({ dynamicBackground: value })}
                    value={!!dynamicBackground}
                />
            ),
            id: 'dynamicBackground',
            label: t('page.fullscreenPlayer.config.dynamicBackground'),
        },
        {
            component: (
                <Slider
                    defaultValue={displaySettings.fontSize}
                    label={(value) => `${value}px`}
                    marks={[
                        { label: '8', value: 8 },
                        { label: '24', value: 24 },
                        { label: '48', value: 48 },
                        { label: '72', value: 72 },
                    ]}
                    max={72}
                    min={8}
                    onChangeEnd={(value) => {
                        setSettings({
                            lyricsDisplay: {
                                ...allLyricsDisplay,
                                default: {
                                    ...displaySettings,
                                    fontSize: value,
                                },
                            },
                        });
                    }}
                    step={1}
                    w="75%"
                />
            ),
            description: t('page.fullscreenPlayer.config.lyricSizeSynchronized', {
                context: 'description',
            }),
            id: 'fontSize',
            label: t('page.fullscreenPlayer.config.lyricSize'),
        },
    ];

    return (
        <Stack>
            <Fieldset p="md">
                <ListConfigTable options={playerOptions} />
            </Fieldset>
        </Stack>
    );
};
