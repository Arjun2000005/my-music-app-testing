import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './full-screen-player-settings-form.module.css';

import { closeFullScreenPlayerSettingsModal } from '/@/renderer/features/player/utils/open-full-screen-player-settings-modal';
import {
    useFullScreenPlayerStore,
    useFullScreenPlayerStoreActions,
    useLyricsDisplaySettings,
    useSettingsStore,
    useSettingsStoreActions,
    useVisualEffects,
} from '/@/renderer/store';
import { Slider } from '/@/shared/components/slider/slider';
import { Switch } from '/@/shared/components/switch/switch';

const SIZE_MARKS = [
    { label: '8', value: 8 },
    { label: '24', value: 24 },
    { label: '48', value: 48 },
    { label: '72', value: 72 },
];

export const FullScreenPlayerSettingsForm = () => {
    const { t } = useTranslation();
    const dynamicBackground = useFullScreenPlayerStore((state) => state.dynamicBackground);
    const expanded = useFullScreenPlayerStore((state) => state.expanded);
    const visualEffects = useVisualEffects();
    const { setStore } = useFullScreenPlayerStoreActions();
    const displaySettings = useLyricsDisplaySettings('default');
    const allLyricsDisplay = useSettingsStore((state) => state.lyricsDisplay);
    const { setSettings } = useSettingsStoreActions();
    const [draftSize, setDraftSize] = useState(displaySettings.fontSize);

    useEffect(() => {
        setDraftSize(displaySettings.fontSize);
    }, [displaySettings.fontSize]);

    useEffect(() => {
        if (!expanded) {
            closeFullScreenPlayerSettingsModal();
        }
    }, [expanded]);

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            const target = event.target as HTMLElement | null;
            if (
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.isContentEditable)
            ) {
                return;
            }
            if (
                !event.metaKey &&
                !event.ctrlKey &&
                !event.altKey &&
                event.key.toLowerCase() === 'f'
            ) {
                closeFullScreenPlayerSettingsModal();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, []);

    return (
        <div className={styles.root}>
            {visualEffects && (
                <>
                    <div className={styles.toggleRow}>
                        <div className={styles.titleBlock}>
                            <h3 className={styles.title}>
                                {t('page.fullscreenPlayer.config.dynamicBackground')}
                            </h3>
                        </div>
                        <Switch
                            aria-label={t('page.fullscreenPlayer.config.dynamicBackground')}
                            checked={Boolean(dynamicBackground)}
                            onChange={(e) =>
                                setStore({ dynamicBackground: e.currentTarget.checked })
                            }
                        />
                    </div>
                    <div aria-hidden="true" className={styles.divider} />
                </>
            )}

            <div className={styles.section}>
                <div className={styles.titleBlock}>
                    <div className={styles.titleRow}>
                        <h3 className={styles.title}>
                            {t('page.fullscreenPlayer.config.lyricSize')}
                        </h3>
                        <span className={styles.sizeBadge}>{draftSize}px</span>
                    </div>
                    <p className={styles.description}>
                        {t('page.fullscreenPlayer.config.lyricSizeSynchronized', {
                            context: 'description',
                        })}
                    </p>
                </div>

                <div className={styles.sliderWrap}>
                    <Slider
                        label={(value) => `${value}px`}
                        marks={SIZE_MARKS}
                        max={72}
                        min={8}
                        onChange={setDraftSize}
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
                        value={draftSize}
                        w="100%"
                    />
                </div>
            </div>
        </div>
    );
};
