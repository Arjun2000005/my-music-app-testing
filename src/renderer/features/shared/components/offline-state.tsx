import { memo } from 'react';
import { useNavigate } from 'react-router';

import { EchoEmptyState } from './echo-library-items';
import styles from './echo-library-items.module.css';

import { AppRoute } from '/@/renderer/router/routes';
import { useNetworkStore } from '/@/renderer/store/network.store';
import { Icon } from '/@/shared/components/icon/icon';

interface OfflineStateProps {
    description?: string;
    onBack?: () => void;
    onRetry?: () => void;
    title?: string;
}

/**
 * Shared calm empty state shown when an online-only view has no cached data offline.
 */
export const OfflineState = memo(
    ({
        description = 'Only local music can play right now.',
        onBack,
        onRetry,
        title = 'No internet connection',
    }: OfflineStateProps) => {
        const navigate = useNavigate();
        const isChecking = useNetworkStore((state) => state.isChecking);
        const checkConnection = useNetworkStore((state) => state.actions.checkConnection);

        const handleRetry = () => {
            void checkConnection().then((online) => {
                if (online) {
                    onRetry?.();
                }
            });
        };

        return (
            <EchoEmptyState
                actions={
                    <>
                        <button
                            className={styles.primaryPillBtn}
                            onClick={() => navigate(AppRoute.LIBRARY_FOLDERS)}
                            type="button"
                        >
                            <Icon icon="folder" size={14} />
                            <span>Open Local Music</span>
                        </button>
                        <button
                            className={styles.secondaryPillBtn}
                            disabled={isChecking}
                            onClick={handleRetry}
                            type="button"
                        >
                            <Icon icon="refresh" size={14} />
                            <span>{isChecking ? 'Checking...' : 'Retry'}</span>
                        </button>
                        {onBack && (
                            <button
                                className={styles.secondaryPillBtn}
                                onClick={onBack}
                                type="button"
                            >
                                <Icon icon="arrowLeft" size={14} />
                                <span>Back</span>
                            </button>
                        )}
                    </>
                }
                description={description}
                icon="wifiOff"
                title={title}
            />
        );
    },
);

OfflineState.displayName = 'OfflineState';
