import { useTranslation } from 'react-i18next';

import styles from './feedback-bar-button.module.css';

import { openFeedbackModal } from '/@/renderer/features/feedback/utils/open-feedback-modal';
import { Icon } from '/@/shared/components/icon/icon';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';

export const FeedbackBarButton = () => {
    const { t } = useTranslation();
    const tooltipLabel = t('page.windowBar.feedbackTooltip', 'Send feedback or report an issue');
    const shortLabel = t('page.windowBar.feedbackButton', 'Report');

    return (
        <Tooltip label={tooltipLabel} openDelay={300} position="bottom" withinPortal>
            <button
                aria-label={tooltipLabel}
                className={styles.feedbackBarButton}
                onClick={() => openFeedbackModal()}
                type="button"
            >
                <Icon icon="feedback" size="sm" />
                <span className={styles.label}>{shortLabel}</span>
            </button>
        </Tooltip>
    );
};
