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

import { Icon } from '/@/shared/components/icon/icon';

interface NotificationProps extends Omit<NotificationData, 'message'> {
    message?: string;
    onClose?: () => void;
    type?: 'error' | 'info' | 'success' | 'warning';
}

const getToastIcon = (type: NotificationProps['type']) => {
    if (type === 'success') return <Icon icon="check" size={14} />;
    if (type === 'warning') return <Icon icon="warn" size={14} />;
    if (type === 'error') return <Icon icon="warn" size={14} />;
    return <Icon icon="info" size={14} />;
};

const normalizeText = (value: any): string => {
    if (value instanceof Error) {
        return value.message || String(value);
    }
    if (typeof value === 'object' && value !== null && !('$$typeof' in value)) {
        return (value as any).message || JSON.stringify(value);
    }
    return value ?? '';
};

const showToast = (rawProps: any) => {
    const { message, onClose, title, type, ...props } = rawProps || {};

    const safeMessage = normalizeText(message);
    const safeTitle = normalizeText(title);
    const singleMessage = safeMessage || safeTitle;

    return notifications.show({
        ...props,
        classNames: {
            body: styles.body,
            closeButton: styles.closeButton,
            description: styles.description,
            icon: styles.icon,
            loader: styles.loader,
            root: clsx(styles.root, {
                [styles.error]: type === 'error',
                [styles.info]: !type || type === 'info',
                [styles.success]: type === 'success',
                [styles.warning]: type === 'warning',
            }),
            title: styles.title,
        },
        icon: props.loading ? undefined : getToastIcon(type),
        message: singleMessage,
        onClose,
        title: undefined,
        withBorder: false,
        withCloseButton: props.withCloseButton ?? true,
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
