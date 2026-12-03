import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';

import { api } from '/@/renderer/api';
import { getEchoStreamUrl } from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { TranscodingConfig } from '/@/renderer/store';
import { QueueSong } from '/@/shared/types/domain-types';

export function useSongUrl(
    song: QueueSong | undefined,
    current: boolean,
    transcode: Partial<TranscodingConfig>,
    enabled = true,
): string | undefined {
    const prior = useRef(['', '']);
    const shouldReusePrior = Boolean(
        enabled &&
        song?._serverId &&
        current &&
        prior.current[0] === song._uniqueId &&
        prior.current[1],
    );
    const syncEchoUrl =
        enabled && song?._serverId === SERVER_ID_ECHO && song.id
            ? getEchoStreamUrl(song.id)
            : undefined;

    const { data: queryStreamUrl } = useQuery({
        enabled: enabled && Boolean(song?._serverId) && !shouldReusePrior && !syncEchoUrl,
        queryFn: () =>
            api.controller.getStreamUrl({
                apiClientProps: { serverId: song!._serverId },
                query: {
                    bitrate: transcode.bitrate,
                    format: transcode.format,
                    id: song!.id,
                    maxSampleRate: transcode.maxSampleRate,
                    transcode: transcode.enabled ?? false,
                },
            }),
        queryKey: [
            song?._serverId,
            'stream-url',
            song?.id,
            shouldReusePrior ? 'reuse-prior' : transcode.bitrate,
            shouldReusePrior ? 'reuse-prior' : transcode.format,
            shouldReusePrior ? 'reuse-prior' : transcode.maxSampleRate,
            shouldReusePrior ? 'reuse-prior' : transcode.enabled,
        ] as const,
        staleTime: 60 * 1000,
    });

    const resolvedUrl = syncEchoUrl ?? queryStreamUrl;

    useEffect(() => {
        if (!song?._serverId) {
            prior.current = ['', ''];
            return;
        }

        if (!resolvedUrl) {
            return;
        }

        // Save resolved URL to avoid restarting current track on transcode setting changes.
        prior.current = [song._uniqueId, resolvedUrl];
    }, [song?._serverId, song?._uniqueId, resolvedUrl]);

    useEffect(() => {
        if (!song?._serverId) {
            prior.current = ['', ''];
        }
    }, [song?._serverId]);

    if (!enabled) {
        return undefined;
    }

    return shouldReusePrior ? prior.current[1] : resolvedUrl;
}

export const getSongUrl = async (
    song: QueueSong,
    transcode: Partial<TranscodingConfig>,
    skipAutoTranscode?: boolean,
    forRenderer?: boolean,
    startTime?: number,
) => {
    const url = await api.controller.getStreamUrl({
        apiClientProps: { serverId: song._serverId },
        query: {
            bitrate: transcode.bitrate,
            container: song.container,
            format: transcode.format,
            forRenderer,
            id: song.id,
            maxSampleRate: transcode.maxSampleRate,
            sampleRate: song.sampleRate,
            skipAutoTranscode,
            startTime,
            transcode: transcode.enabled ?? false,
        },
    });

    return url;
};
