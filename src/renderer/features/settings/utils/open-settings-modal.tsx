import { openContextModal } from '@mantine/modals';

import { SettingsHeader } from '/@/renderer/features/settings/components/settings-header';

export const openSettingsModal = () => {
    openContextModal({
        innerProps: {},
        modal: 'settings',
        overlayProps: {
            opacity: 1,
        },
        size: '60rem',
        styles: {
            content: {
                height: 'min(760px, calc(100dvh - 48px))',
                maxHeight: 'calc(100dvh - 48px)',
                maxWidth: 'min(60rem, calc(100vw - 24px))',
                width: '100%',
            },
        },
        title: <SettingsHeader showUpdateAvailable />,
        transitionProps: {
            transition: 'pop',
        },
    });
};
