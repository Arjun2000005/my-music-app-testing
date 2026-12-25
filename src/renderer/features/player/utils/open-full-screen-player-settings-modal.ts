import { closeModal, openContextModal } from '@mantine/modals';

import { useSettingsStore } from '/@/renderer/store/settings.store';

export const FULLSCREEN_PLAYER_SETTINGS_MODAL_ID = 'full-screen-player-settings';

export const closeFullScreenPlayerSettingsModal = () => {
    closeModal(FULLSCREEN_PLAYER_SETTINGS_MODAL_ID);
};

export const openFullScreenPlayerSettingsModal = () => {
    const visualEffects = useSettingsStore.getState().general.visualEffects ?? true;

    openContextModal({
        centered: true,
        innerProps: {},
        modal: 'fullScreenPlayerSettings',
        modalId: FULLSCREEN_PLAYER_SETTINGS_MODAL_ID,
        overlayProps: {
            backgroundOpacity: 0.45,
            blur: visualEffects ? 6 : 0,
        },
        size: 'min(420px, calc(100vw - 32px))',
        styles: {
            body: {
                padding: 0,
            },
            content: {
                border: '1px solid color-mix(in srgb, var(--theme-colors-foreground) 12%, transparent)',
                borderRadius: '20px',
                boxShadow: '0 24px 64px rgb(0 0 0 / 56%)',
                overflow: 'hidden',
            },
            header: {
                display: 'none',
            },
        },
        transitionProps: {
            transition: 'pop',
        },
        withCloseButton: false,
    });
};
