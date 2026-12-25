import isElectron from 'is-electron';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '/@/renderer/api';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { useCurrentServer } from '/@/renderer/store';
import { logger } from '/@/renderer/utils/logger';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { toast } from '/@/shared/components/toast/toast';

interface DownloadActionProps {
    ids: string[];
}

const utils = isElectron() ? window.api.utils : null;

const triggerBrowserDownload = (downloadUrl: string) => {
    try {
        const target = new URL(downloadUrl, window.location.href);
        if (target.origin === window.location.origin) {
            const link = document.createElement('a');
            link.href = target.toString();
            link.download = '';
            link.rel = 'noopener noreferrer';
            link.style.display = 'none';
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            return;
        }
    } catch {
        // Fallback to opening URL below
    }

    window.open(downloadUrl, '_blank', 'noopener,noreferrer');
};

export const startItemDownloads = (ids: string[], serverId?: string) => {
    for (const id of ids) {
        const downloadUrl = api.controller.getDownloadUrl({
            apiClientProps: { serverId: serverId || SERVER_ID_ECHO },
            query: { id },
        });

        if (isElectron()) {
            utils?.download(downloadUrl);
        } else {
            triggerBrowserDownload(downloadUrl);
        }
    }
};

export const DownloadAction = ({ ids }: DownloadActionProps) => {
    const { t } = useTranslation();
    const server = useCurrentServer();

    const onSelect = useCallback(async () => {
        if (!ids.length) {
            return;
        }

        try {
            startItemDownloads(ids, server?.id);

            toast[isElectron() ? 'info' : 'success']({
                message: t('action.downloadStarted', {
                    count: ids.length,
                    postProcess: 'sentenceCase',
                }),
            });
        } catch (error) {
            logger.error('Failed to download items', { error, ids });
            toast.error({
                message: t('error.genericError', { postProcess: 'sentenceCase' }),
            });
        }
    }, [ids, server, t]);

    return (
        <ContextMenu.Item disabled={ids.length > 1} leftIcon="download" onSelect={onSelect}>
            {t('page.contextMenu.download')}
        </ContextMenu.Item>
    );
};
