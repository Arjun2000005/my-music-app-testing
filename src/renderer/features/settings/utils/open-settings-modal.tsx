import { openContextModal } from '@mantine/modals';

export const openSettingsModal = () => {
    openContextModal({
        centered: true,
        innerProps: {},
        modal: 'settings',
        overlayProps: {
            backgroundOpacity: 0.65,
            blur: 3,
        },
        scrollAreaComponent: ({ children }) => <>{children}</>,
        size: 'min(1140px, calc(100vw - 32px))',
        styles: {
            body: {
                display: 'flex',
                flex: 1,
                minHeight: 0,
                overflow: 'hidden',
                padding: 0,
            },
            content: {
                border: '1px solid color-mix(in srgb, var(--theme-colors-foreground) 12%, transparent)',
                borderRadius: '16px',
                boxShadow: '0 24px 64px rgb(0 0 0 / 55%)',
                display: 'flex',
                flexDirection: 'column',
                height: 'min(820px, calc(100dvh - 40px))',
                maxHeight: 'calc(100dvh - 40px)',
                maxWidth: 'min(1140px, calc(100vw - 32px))',
                overflow: 'hidden',
                width: '100%',
            },
            header: {
                display: 'none',
            },
        },
        transitionProps: {
            transition: 'pop',
        },
    });
};
