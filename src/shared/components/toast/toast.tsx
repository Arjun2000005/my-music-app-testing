import type { NotificationData } from '@mantine/notifications';

import {
    cleanNotifications,
    cleanNotificationsQueue,
    hideNotification,
    notifications,
    updateNotification,
} from '@mantine/notifications';
import clsx from 'clsx';

import styles from './toast.module.css';

interface NotificationProps extends Omit<NotificationData, 'message'> {
    message?: string;
    onClose?: () => void;
    type?: 'error' | 'info' | 'success' | 'warning';
}

const getTitle = (type: NotificationProps['type']) => {
    if (type === 'success') return 'Success';
    if (type === 'warning') return 'Warning';
    if (type === 'error') return 'Error';
    return 'Info';
};

const showToast = (rawProps: any) => {
    const { message, onClose, title, type, ...props } = rawProps || {};

    let safeMessage: any = message;
    if (safeMessage instanceof Error) {
        safeMessage = safeMessage.message || String(safeMessage);
    } else if (typeof safeMessage === 'object' && safeMessage !== null && !('$$typeof' in safeMessage)) {
        safeMessage = (safeMessage as any).message || JSON.stringify(safeMessage);
    }

    let safeTitle: any = title || getTitle(type);
    if (safeTitle instanceof Error) {
        safeTitle = safeTitle.message || String(safeTitle);
    } else if (typeof safeTitle === 'object' && safeTitle !== null && !('$$typeof' in safeTitle)) {
        safeTitle = (safeTitle as any).message || String(safeTitle);
    }

    return notifications.show({
        ...props,
        classNames: {
            body: styles.body,
            closeButton: styles.closeButton,
            description: styles.description,
            loader: styles.loader,
            root: clsx(styles.root, {
                [styles.error]: type === 'error',
                [styles.info]: type === 'info',
                [styles.success]: type === 'success',
                [styles.warning]: type === 'warning',
            }),
            title: styles.title,
        },
        message: safeMessage ?? '',
        onClose,
        title: safeTitle,
        withBorder: true,
        withCloseButton: true,
    });
};

export const toast = {
    clean: cleanNotifications,
    cleanQueue: cleanNotificationsQueue,
    error: (props: NotificationProps) => showToast({ type: 'error', ...props }),
    hide: hideNotification,
    info: (props: NotificationProps) => showToast({ type: 'info', ...props }),
    show: showToast,
    success: (props: NotificationProps) => showToast({ type: 'success', ...props }),
    update: updateNotification,
    warn: (props: NotificationProps) => showToast({ type: 'warning', ...props }),
};
