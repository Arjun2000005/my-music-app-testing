import { openContextModal } from '@mantine/modals';

import i18n from '/@/i18n/i18n';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { useAuthStore } from '/@/renderer/store';
import { hasFeature } from '/@/shared/api/utils';
import { Playlist } from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';

export const openUpdatePlaylistModal = async (args: { playlist: Playlist }) => {
    const { playlist } = args;

    const server = useAuthStore.getState().currentServer;
    const hasImageUpload =
        hasFeature(server, ServerFeature.PLAYLIST_IMAGE_UPLOAD) || server?.id === SERVER_ID_ECHO;

    openContextModal({
        innerProps: {
            body: {
                comment: playlist?.description || undefined,
                genres: playlist?.genres,
                name: playlist?.name,
                ownerId: playlist?.ownerId || undefined,
                public: playlist?.public || false,
                queryBuilderRules: playlist?.rules || undefined,
                sync: playlist?.sync || undefined,
            },
            playlistImage: {
                blurHash: playlist.blurHash,
                dominantColor: playlist.dominantColor,
                imageId: playlist.imageId,
                imageUrl: playlist.imageUrl,
                thumbHash: playlist.thumbHash,
                uploadedImage: playlist.uploadedImage,
            },
            query: { id: playlist?.id },
        },
        modal: 'updatePlaylist',
        size: hasImageUpload ? 'lg' : 'md',
        title: i18n.t('form.editPlaylist.title') as string,
    });
};
