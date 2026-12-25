import { useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useNavigate } from 'react-router';

import { AppRoute } from '/@/renderer/router/routes';
import { ContextMenu } from '/@/shared/components/context-menu/context-menu';
import { Album, LibraryItem, QueueSong, Song } from '/@/shared/types/domain-types';

interface GoToActionProps {
    items: Album[] | QueueSong[] | Song[];
}

const PLACEHOLDER_ARTIST_ID_RE = /^artist_(?:album|artist|unknown artist|various artists)$/i;

const isNavigableArtistId = (id?: null | string): id is string =>
    Boolean(id) && !id!.startsWith('local_artist_') && !PLACEHOLDER_ARTIST_ID_RE.test(id!.trim());

export const GoToAction = ({ items }: GoToActionProps) => {
    const { t } = useTranslation();
    const navigate = useNavigate();

    const { albumId, artists } = useMemo(() => {
        const firstItem = items[0];
        if (!firstItem) {
            return { albumId: null, artists: [] };
        }

        if (firstItem._itemType === LibraryItem.ALBUM) {
            return {
                albumId:
                    firstItem.id && !firstItem.id.startsWith('local_album_') ? firstItem.id : null,
                artists: (firstItem.albumArtists || []).filter((a) => isNavigableArtistId(a.id)),
            };
        }

        const itemType = firstItem._itemType as LibraryItem;
        if (
            itemType === LibraryItem.SONG ||
            itemType === LibraryItem.PLAYLIST_SONG ||
            itemType === LibraryItem.QUEUE_SONG
        ) {
            const songItem = firstItem as QueueSong | Song;
            return {
                albumId:
                    songItem.albumId && !songItem.albumId.startsWith('local_album_')
                        ? songItem.albumId
                        : null,
                artists: (
                    (songItem.artists?.length ? songItem.artists : songItem.albumArtists) || []
                ).filter((a) => isNavigableArtistId(a.id)),
            };
        }

        return {
            albumId: null,
            artists: [],
        };
    }, [items]);

    const handleGoToAlbum = useCallback(() => {
        if (!albumId) return;
        navigate(generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, { albumId }));
    }, [albumId, navigate]);

    const handleGoToArtist = useCallback(
        (albumArtistId: string) => {
            navigate(generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, { albumArtistId }));
        },
        [navigate],
    );

    const hasAlbum = !!albumId;

    return (
        <ContextMenu.Submenu disabled={items.length !== 1 || (!hasAlbum && artists.length === 0)}>
            <ContextMenu.SubmenuTarget>
                <ContextMenu.Item
                    leftIcon="externalLink"
                    onSelect={(e) => e.preventDefault()}
                    rightIcon="arrowRightS"
                >
                    {t('page.contextMenu.goTo')}
                </ContextMenu.Item>
            </ContextMenu.SubmenuTarget>
            <ContextMenu.SubmenuContent>
                {hasAlbum && (
                    <ContextMenu.Item leftIcon="album" onSelect={handleGoToAlbum}>
                        {t('page.contextMenu.goToAlbum')}
                    </ContextMenu.Item>
                )}
                {artists.map((artist) => (
                    <ContextMenu.Item
                        key={artist.id}
                        leftIcon="artist"
                        onSelect={() => handleGoToArtist(artist.id)}
                    >
                        {`${t('page.contextMenu.goTo')} ${artist.name}`}
                    </ContextMenu.Item>
                ))}
            </ContextMenu.SubmenuContent>
        </ContextMenu.Submenu>
    );
};
