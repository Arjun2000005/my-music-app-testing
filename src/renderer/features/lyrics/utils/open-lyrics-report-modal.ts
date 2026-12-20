import { openContextModal } from '@mantine/modals';

export const openLyricsReportModal = () => {
    openContextModal({
        centered: true,
        closeOnClickOutside: false,
        innerProps: {},
        modal: 'lyricsReport',
        size: '540px',
        styles: {
            body: {
                padding: '6px 24px 22px',
            },
            content: {
                border: '1px solid color-mix(in srgb, var(--theme-colors-foreground) 12%, transparent)',
                borderRadius: '22px',
                boxShadow: '0 28px 72px rgb(0 0 0 / 58%)',
                maxWidth: 'min(540px, calc(100vw - 32px))',
                width: '100%',
            },
            header: {
                padding: '18px 24px 8px',
            },
            title: {
                fontSize: '20px',
                fontWeight: 700,
                letterSpacing: '-0.015em',
                textAlign: 'left',
            },
        },
        title: 'Report lyrics issue',
        transitionProps: {
            transition: 'pop',
        },
    });
};
