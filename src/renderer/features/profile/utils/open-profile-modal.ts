import { openContextModal } from '@mantine/modals';

export const openProfileModal = () => {
    openContextModal({
        centered: true,
        innerProps: {},
        modal: 'profile',
        overlayProps: {
            backgroundOpacity: 0.68,
            blur: 5,
        },
        scrollAreaComponent: ({ children }) => children,
        size: 'min(620px, calc(100vw - 32px))',
        styles: {
            body: {
                padding: 0,
            },
            content: {
                border: '1px solid color-mix(in srgb, var(--theme-colors-foreground) 12%, transparent)',
                borderRadius: '22px',
                boxShadow: '0 28px 72px rgb(0 0 0 / 60%)',
                maxHeight: 'calc(100dvh - 40px)',
                maxWidth: 'min(620px, calc(100vw - 32px))',
                overflowX: 'hidden',
                overflowY: 'auto',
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
