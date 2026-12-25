import clsx from 'clsx';
import { memo, useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';

import styles from './offline-banner.module.css';

import { AppRoute } from '/@/renderer/router/routes';
import { useFullScreenPlayerStore } from '/@/renderer/store';
import {
    initNetworkListeners,
    useIsOnline,
    useNetworkStore,
} from '/@/renderer/store/network.store';
import { Icon } from '/@/shared/components/icon/icon';

/**
 * Mounts global online/offline listeners and renders a single non-blocking pill
 * whenever internet access is unavailable.
 */
export const OfflineBanner = memo(() => {
    const isOnline = useIsOnline();
    const isChecking = useNetworkStore((state) => state.isChecking);
    const checkConnection = useNetworkStore((state) => state.actions.checkConnection);
    const isFullScreenExpanded = useFullScreenPlayerStore(
        (state) => state.expanded || state.videoExpanded,
    );
    const location = useLocation();
    const navigate = useNavigate();
    const shouldShow = !isOnline && !isFullScreenExpanded;
    const [mounted, setMounted] = useState(shouldShow);
    const [visible, setVisible] = useState(shouldShow);

    useEffect(() => initNetworkListeners(), []);

    useEffect(() => {
        if (shouldShow) {
            setMounted(true);
            const frame = requestAnimationFrame(() => setVisible(true));
            return () => cancelAnimationFrame(frame);
        }
        setVisible(false);
        const timer = setTimeout(() => setMounted(false), 260);
        return () => clearTimeout(timer);
    }, [shouldShow]);

    if (!mounted) {
        return null;
    }

    const isOnLocalPage = location.pathname.startsWith(AppRoute.LIBRARY_FOLDERS);

    return (
        <div
            aria-live="polite"
            className={clsx(styles.banner, visible && styles.bannerVisible)}
            role="status"
        >
            <Icon className={styles.icon} icon="wifiOff" size={14} />
            <span className={styles.label}>You&apos;re offline - only local music can play</span>
            {!isOnLocalPage && (
                <button
                    className={styles.actionBtn}
                    onClick={() => navigate(AppRoute.LIBRARY_FOLDERS)}
                    type="button"
                >
                    <Icon icon="folder" size={12} />
                    <span>Local</span>
                </button>
            )}
            <button
                aria-label="Retry connection"
                className={styles.retryBtn}
                disabled={isChecking}
                onClick={() => void checkConnection()}
                title="Retry connection"
                type="button"
            >
                <Icon className={clsx(isChecking && styles.spin)} icon="refresh" size={13} />
            </button>
        </div>
    );
});

OfflineBanner.displayName = 'OfflineBanner';
