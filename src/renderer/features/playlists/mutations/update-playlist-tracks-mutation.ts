import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AxiosError } from 'axios';

import { api } from '/@/renderer/api';
import { invalidatePlaylistQueries } from '/@/renderer/features/playlists/mutations/playlist-optimistic-updates';
import { MutationHookArgs } from '/@/renderer/lib/react-query';
import { SetPlaylistSongsArgs } from '/@/shared/types/domain-types';

export const useUpdatePlaylistTracks = (args: MutationHookArgs) => {
    const { options } = args || {};
    const queryClient = useQueryClient();

    return useMutation<null, AxiosError, SetPlaylistSongsArgs, null>({
        mutationFn: (args) =>
            api.controller.setPlaylistSongs({
                ...args,
                apiClientProps: { serverId: args.apiClientProps.serverId },
            }),
        onSuccess: (_data, variables) => {
            invalidatePlaylistQueries(
                queryClient,
                variables.apiClientProps.serverId,
                variables.body?.id,
            );
        },
        ...options,
    });
};
