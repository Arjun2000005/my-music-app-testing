import { openContextModal } from '@mantine/modals';
import i18next from 'i18next';

export const openFeedbackModal = () => {
    openContextModal({
        centered: true,
        closeOnClickOutside: false,
        innerProps: {},
        modal: 'feedback',
        size: '650px',
        styles: {
            body: {
                padding: '6px 26px 24px',
            },
            content: {
                border: '1px solid color-mix(in srgb, var(--theme-colors-foreground) 12%, transparent)',
                borderRadius: '22px',
                boxShadow: '0 28px 72px rgb(0 0 0 / 58%)',
                maxWidth: 'min(650px, calc(100vw - 32px))',
                width: '100%',
            },
            header: {
                padding: '20px 26px 10px',
            },
            title: {
                fontSize: '22px',
                fontWeight: 700,
                letterSpacing: '-0.015em',
                textAlign: 'left',
            },
        },
        title: i18next.t('feedback.title'),
        transitionProps: {
            transition: 'pop',
        },
    });
};
