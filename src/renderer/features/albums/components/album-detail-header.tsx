import { useQuery } from '@tanstack/react-query';
import { forwardRef, Fragment, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import styles from './album-detail-header.module.css';

import { albumQueries } from '/@/renderer/features/albums/api/album-api';
import { JoinedArtists } from '/@/renderer/features/albums/components/joined-artists';
import { ContextMenuController } from '/@/renderer/features/context-menu/context-menu-controller';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    LibraryHeader,
    LibraryHeaderMenu,
} from '/@/renderer/features/shared/components/library-header';
import { useSetFavorite } from '/@/renderer/features/shared/hooks/use-set-favorite';
import { AppRoute } from '/@/renderer/router/routes';
import { useCurrentServer, useShowFavorites } from '/@/renderer/store';
import { usePlayButtonBehavior } from '/@/renderer/store/settings.store';
import { formatDurationString } from '/@/renderer/utils';
import { replaceURLWithHTMLLinks } from '/@/renderer/utils/linkify';
import { normalizeReleaseTypes } from '/@/renderer/utils/normalize-release-types';
import { Group } from '/@/shared/components/group/group';
import { Separator } from '/@/shared/components/separator/separator';
import { Spoiler } from '/@/shared/components/spoiler/spoiler';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { LibraryItem } from '/@/shared/types/domain-types';
import { Play } from '/@/shared/types/types';

export const AlbumDetailHeader = forwardRef<HTMLDivElement>((_props, ref) => {
    const { albumId } = useParams() as { albumId: string };
    const { t } = useTranslation();
    const server = useCurrentServer();
    const showFavorites = useShowFavorites();
    const detailQuery = useQuery(
        albumQueries.detail({ query: { id: albumId }, serverId: server?.id }),
    );

    const { addToQueueByFetch } = usePlayer();
    const playButtonBehavior = usePlayButtonBehavior();

    const setFavorite = useSetFavorite();

    const handleFavorite = showFavorites
        ? () => {
              if (!detailQuery?.data) return;
              setFavorite(
                  detailQuery.data._serverId,
                  [detailQuery.data.id],
                  LibraryItem.ALBUM,
                  !detailQuery.data.userFavorite,
              );
          }
        : undefined;

    const handlePlay = (type?: Play) => {
        if (!server?.id || !albumId) return;
        addToQueueByFetch(server.id, [albumId], LibraryItem.ALBUM, type || playButtonBehavior);
    };

    const handleMoreOptions = (e: React.MouseEvent<HTMLButtonElement>) => {
        if (!detailQuery?.data) return;
        ContextMenuController.call({
            cmd: { items: [detailQuery.data], type: LibraryItem.ALBUM },
            event: e,
        });
    };

    const metadataItems = useMemo(() => {
        const items: Array<{ id: string; value: React.ReactNode | string | undefined }> = [];
        const album = detailQuery?.data;

        if (!album) return [];

        // 1. Year only (e.g. 2020)
        const year =
            album.releaseYear ||
            album.originalYear ||
            (album.releaseDate ? new Date(album.releaseDate).getFullYear() : null);

        if (year && !isNaN(year) && year > 0) {
            items.push({
                id: 'year',
                value: String(year),
            });
        }

        // 2. Track count
        const count = album.songCount || album.songs?.length || 0;
        items.push({
            id: 'songCount',
            value: t('entity.trackWithCount', { count }),
        });

        // 3. Time (total duration)
        const duration =
            (album.duration && album.duration > 0)
                ? album.duration
                : album.songs?.reduce((acc, s) => acc + (s.duration || 0), 0) || 0;

        if (duration > 0) {
            items.push({
                id: 'duration',
                value: formatDurationString(duration),
            });
        }

        return items;
    }, [detailQuery?.data, t]);

    const headerItem = useMemo(() => {
        const album = detailQuery?.data;

        if (!album) return null;

        const releaseTypes = album.releaseType
            ? normalizeReleaseTypes([album.releaseType], t)
            : null;

        const releaseTypeText = releaseTypes?.length ? releaseTypes[0] : t('entity.album', { count: 1 });

        return (
            <Group gap="sm">
                <Text
                    fw={600}
                    size="md"
                    style={{ letterSpacing: '0.05em' }}
                    tt="uppercase"
                >
                    {releaseTypeText}
                </Text>
                {album.version && (
                    <>
                        <Text fw={600} isMuted>
                            <Separator />
                        </Text>
                        <Text>{album.version}</Text>
                    </>
                )}
            </Group>
        );
    }, [detailQuery?.data, t]);

    return (
        <Stack ref={ref}>
            <LibraryHeader
                imageUrl={detailQuery?.data?.imageUrl}
                item={{
                    children: headerItem,
                    dominantColor: detailQuery?.data?.dominantColor,
                    explicitStatus: detailQuery?.data?.explicitStatus ?? null,
                    imageId: detailQuery?.data?.imageId,
                    imageUrl: detailQuery?.data?.imageUrl,
                    route: AppRoute.LIBRARY_ALBUMS,
                    type: LibraryItem.ALBUM,
                }}
                title={detailQuery?.data?.name || ''}
            >
                <Stack gap="md" w="100%">
                    <Group className={styles.metadataGroup} gap="xs">
                        {metadataItems.map((item, index) => (
                            <Fragment key={item.id}>
                                {index > 0 && (
                                    <Text isMuted isNoSelect>
                                        <Separator />
                                    </Text>
                                )}
                                <Text fw={400}>{item.value}</Text>
                            </Fragment>
                        ))}
                    </Group>
                    <Group className={styles.metadataGroup}>
                        <JoinedArtists
                            artistName={detailQuery?.data?.albumArtistName || ''}
                            artists={detailQuery?.data?.albumArtists || []}
                            linkProps={{
                                fw: 700,
                                size: 'xl',
                                style: { color: '#fc3c44' },
                            }}
                            rootTextProps={{
                                size: 'xl',
                            }}
                        />
                    </Group>
                    {detailQuery?.data?.comment && (
                        <Spoiler
                            hideLabel={t('common.showLess', 'Show less')}
                            maxHeight={56}
                            showLabel={t('common.showMore', 'Show more')}
                            style={{ maxWidth: '800px' }}
                        >
                            <Text
                                c="dimmed"
                                size="sm"
                                style={{ lineHeight: 1.6, whiteSpace: 'pre-wrap' }}
                            >
                                {replaceURLWithHTMLLinks(detailQuery.data.comment)}
                            </Text>
                        </Spoiler>
                    )}
                    <LibraryHeaderMenu
                        favorite={detailQuery?.data?.userFavorite}
                        onFavorite={handleFavorite}
                        onMore={handleMoreOptions}
                        onPlay={(type) => handlePlay(type)}
                        onShuffle={() => handlePlay(Play.SHUFFLE)}
                    />
                </Stack>
            </LibraryHeader>
        </Stack>
    );
});
