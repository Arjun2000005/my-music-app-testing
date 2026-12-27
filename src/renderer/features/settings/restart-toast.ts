import { t } from 'i18next';
import isElectron from 'is-electron';

import { toast } from '/@/shared/components/toast/toast';

const localSettings = isElectron() ? window.api.localSettings : null;

export const openRestartRequiredToast = (message?: string) => {
    return toast.warn({
        autoClose: false,
        id: 'restart-toast',
        message: message || t('common.forceRestartRequired'),
        onClose: () => {
            localSettings?.restart();
        },
        title: t('common.restartRequired'),
    });
};
