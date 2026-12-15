import { closeAllModals } from '@mantine/modals';
import { useQuery } from '@tanstack/react-query';
import { TFunction } from 'i18next';
import { ReactNode, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, Link } from 'react-router';

import {
    EchoController,
    fetchEchoAlbumMeta,
    getEchoAlbumHistory,
    getEchoPlayHistory,
    isEchoAlbumFavorite,
    isEchoArtistFavorite,
    isEchoSongFavorite,
    isRealEchoAlbumMeta,
} from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { SongPath } from '/@/renderer/features/item-details/components/song-path';
import { songsQueries } from '/@/renderer/features/songs/api/songs-api';
import { AppRoute } from '/@/renderer/router/routes';
import { formatDurationString, formatSizeString } from '/@/renderer/utils';
import {
    formatDateRelative,
    formatPartialIsoDateUTC,
    formatRating,
} from '/@/renderer/utils/format';
import { replaceURLWithHTMLLinks } from '/@/renderer/utils/linkify';
import { normalizeReleaseTypes } from '/@/renderer/utils/normalize-release-types';
import { sanitize } from '/@/renderer/utils/sanitize';
import { SEPARATOR_STRING } from '/@/shared/api/utils';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Select } from '/@/shared/components/select/select';
import { Separator } from '/@/shared/components/separator/separator';
import { Spinner } from '/@/shared/components/spinner/spinner';
import { Spoiler } from '/@/shared/components/spoiler/spoiler';
import { Stack } from '/@/shared/components/stack/stack';
import { Table } from '/@/shared/components/table/table';
import { Text } from '/@/shared/components/text/text';
import {
    Album,
    AlbumArtist,
    AnyLibraryItem,
    Artist,
    ExplicitStatus,
    Genre,
    LibraryItem,
    Playlist,
    RelatedArtist,
    ServerType,
    Song,
} from '/@/shared/types/domain-types';
import { resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

export type ItemDetailsModalProps = {
    item?: Album | AlbumArtist | Artist | Playlist | Song;
    items?: (Album | AlbumArtist | Artist | Playlist | Song)[];
};

type DetailedAlbum = Album & {
    _copyright?: null | string;
};

type DetailedSong = Song & {
    _copyright?: null | string;
    _recordLabel?: null | string;
};

type ItemDetailRow<T> = {
    count?: number;
    defaultValue?: string;
    key?: keyof T;
    label: string;
    postprocess?: string[];
    render?: (item: T, t: TFunction<'translation'>) => ReactNode;
};

const CREDIT_ROLE_PRIORITY: Record<string, number> = {
    arranger: 10,
    'co-producer': 7,
    composer: 2,
    'composer & lyricist': 1,
    'executive producer': 8,
    lyricist: 4,
    'mastering engineer': 13,
    'mixing engineer': 12,
    'music director': 5,
    'music publisher': 15,
    performer: 9,
    producer: 6,
    programmer: 11,
    'recording engineer': 14,
    songwriter: 3,
    vocals: 16,
    writer: 2,
};

function formatCreditRole(rawRole: string): string {
    const cleaned = rawRole
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .replace(/[_-]+/g, ' ')
        .trim();
    if (!cleaned) return '';
    if (cleaned.toLowerCase() === 'djmixer') return 'DJ Mixer';
    return cleaned.replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function getEffectiveItemType(item?: null | { _itemType?: LibraryItem }): LibraryItem | undefined {
    if (!item?._itemType) return undefined;
    if (item._itemType === LibraryItem.PLAYLIST_SONG || item._itemType === LibraryItem.QUEUE_SONG) {
        return LibraryItem.SONG;
    }
    if (item._itemType === LibraryItem.ARTIST) {
        return LibraryItem.ALBUM_ARTIST;
    }
    return item._itemType;
}

const isLocalEntityId = (id?: null | string): boolean => {
    if (!id) return false;
    return (
        id.startsWith('local_') ||
        id.startsWith('local_album_') ||
        id.startsWith('local_artist_') ||
        id.startsWith('local_genre_')
    );
};

const formatAudioCodec = (codec?: null | string, container?: null | string): null | string => {
    const cleanCodec = codec?.trim();
    const cleanContainer = container?.trim();
    if (!cleanCodec && !cleanContainer) return null;
    if (cleanCodec && cleanContainer && cleanCodec.toLowerCase() !== cleanContainer.toLowerCase()) {
        return `${cleanCodec.toUpperCase()} (${cleanContainer.toUpperCase()})`;
    }
    return (cleanCodec || cleanContainer)!.toUpperCase();
};

const formatSampleRate = (sampleRate?: null | number): null | string => {
    if (!sampleRate || sampleRate <= 0) return null;
    if (sampleRate >= 1000) {
        return `${Number((sampleRate / 1000).toFixed(1))} kHz`;
    }
    return `${sampleRate} Hz`;
};

const formatChannels = (channels?: null | number): null | string => {
    if (!channels || channels <= 0) return null;
    if (channels === 1) return '1 (Mono)';
    if (channels === 2) return '2 (Stereo)';
    return String(channels);
};

const formatReleaseDateValue = (value?: null | string): null | string => {
    if (!value) return null;
    const trimmed = value.trim();
    if (!trimmed) return null;
    const formatted = formatPartialIsoDateUTC(trimmed);
    if (!formatted || formatted === 'Invalid Date') {
        return trimmed;
    }
    return formatted;
};

const handleRow = <T extends AnyLibraryItem>(
    t: TFunction<'translation'>,
    item: T,
    rule: ItemDetailRow<T>,
) => {
    let value: ReactNode;

    if (rule.render) {
        value = rule.render(item, t);
    } else {
        const prop = item[rule.key!];
        value = prop !== undefined && prop !== null && prop !== '' ? String(prop) : null;
    }

    if (value === null || value === undefined || value === '' || value === false) return null;

    return (
        <Table.Tr key={rule.label}>
            <Table.Th>
                {t(rule.label, {
                    ...(rule.count !== undefined && { count: rule.count }),
                    ...(rule.defaultValue !== undefined && { defaultValue: rule.defaultValue }),
                    postProcess: rule.postprocess || 'sentenceCase',
                })}
            </Table.Th>
            <Table.Td>{value}</Table.Td>
        </Table.Tr>
    );
};

const formatArtists = (artists: null | RelatedArtist[] | undefined) => {
    const valid = artists?.filter((artist) => Boolean(artist.name || artist.id)) || [];
    if (!valid.length) return null;

    return valid.map((artist, index) => (
        <span key={`${artist.id || artist.name}-${index}`}>
            {index > 0 && <Separator />}
            {artist.id && !isLocalEntityId(artist.id) ? (
                <Text
                    component={Link}
                    fw={600}
                    isLink
                    onClick={() => closeAllModals()}
                    overflow="visible"
                    size="md"
                    to={generatePath(AppRoute.LIBRARY_ALBUM_ARTISTS_DETAIL, {
                        albumArtistId: artist.id,
                    })}
                >
                    {artist.name || '-'}
                </Text>
            ) : (
                <Text component="span" overflow="visible" size="md">
                    {artist.name || '-'}
                </Text>
            )}
        </span>
    ));
};

const formatComment = (item: Album | Song) =>
    item.comment ? (
        <Spoiler maxHeight={50}>
            <Text>{replaceURLWithHTMLLinks(item.comment)}</Text>
        </Spoiler>
    ) : null;

const FormatGenre = (item: Album | AlbumArtist | Artist | Playlist | Song) => {
    const valid =
        item.genres?.filter((g) => Boolean(g.name) && g.name.trim().toLowerCase() !== 'music') ||
        [];
    if (!valid.length) {
        return null;
    }

    return valid.map((genre, index) => (
        <span key={`${genre.id || genre.name}-${index}`}>
            {index > 0 && <Separator />}
            {genre.id && !isLocalEntityId(genre.id) ? (
                <Text
                    component={Link}
                    fw={600}
                    isLink
                    onClick={() => closeAllModals()}
                    overflow="visible"
                    size="md"
                    to={generatePath(AppRoute.LIBRARY_GENRES_DETAIL, { genreId: genre.id })}
                >
                    {genre.name || '-'}
                </Text>
            ) : (
                <Text component="span" overflow="visible" size="md">
                    {genre.name || '-'}
                </Text>
            )}
        </span>
    ));
};

const BoolField = (key: boolean) =>
    key ? <Icon color="success" icon="check" /> : <Icon color="error" icon="x" />;

const AlbumPropertyMapping: ItemDetailRow<DetailedAlbum>[] = [
    { key: 'name', label: 'common.title' },
    { count: 1, label: 'entity.albumArtist', render: (item) => formatArtists(item.albumArtists) },
    {
        label: 'common.releaseType',
        render: (item, t) => normalizeReleaseTypes(item.releaseTypes, t).join(SEPARATOR_STRING),
    },
    { count: 2, label: 'entity.genre', render: FormatGenre },
    {
        label: 'common.duration',
        render: (album) =>
            album.duration && album.duration > 0 ? formatDurationString(album.duration) : null,
    },
    {
        label: 'filter.releaseDate',
        render: (album) => formatReleaseDateValue(album.releaseDate),
    },
    {
        label: 'filter.releaseYear',
        render: (album) => (!album.releaseDate && album.releaseYear ? album.releaseYear : null),
    },
    {
        label: 'filter.songCount',
        render: (album) => (album.songCount && album.songCount > 0 ? album.songCount : null),
    },
    {
        label: 'filter.explicitStatus',
        render: (album, t) =>
            album.explicitStatus === ExplicitStatus.EXPLICIT
                ? t('common.explicit')
                : album.explicitStatus === ExplicitStatus.CLEAN
                  ? t('common.clean')
                  : null,
    },
    {
        label: 'filter.isCompilation',
        render: (album) => (album.isCompilation ? BoolField(true) : null),
    },
    {
        key: 'size',
        label: 'common.size',
        render: (album) => (album.size && album.size > 0 ? formatSizeString(album.size) : null),
    },
    {
        label: 'common.favorite',
        render: (album) => BoolField(album.userFavorite),
    },
    { label: 'common.rating', render: formatRating },
    {
        label: 'filter.playCount',
        render: (album) => (album.playCount && album.playCount > 0 ? album.playCount : null),
    },
    {
        label: 'filter.lastPlayed',
        render: (album) => formatDateRelative(album.lastPlayedAt),
    },
    {
        label: 'common.modified',
        render: (album) =>
            album._serverId !== SERVER_ID_ECHO ? formatDateRelative(album.updatedAt) : null,
    },
    { label: 'common.recordLabel', render: (item) => item.recordLabels?.join(SEPARATOR_STRING) },
    {
        defaultValue: 'Copyright',
        label: 'common.copyright',
        render: (album) => album._copyright || null,
    },
    { label: 'filter.comment', render: formatComment },
    {
        label: 'common.mbid',
        postprocess: [],
        render: (album) =>
            album.mbzId ? (
                <Link
                    rel="noopener noreferrer"
                    target="_blank"
                    to={`https://musicbrainz.org/release/${album.mbzId}`}
                >
                    {album.mbzId}
                </Link>
            ) : null,
    },
    { key: 'version', label: 'common.version' },
    { key: 'id', label: 'filter.id' },
];

const AlbumArtistPropertyMapping: ItemDetailRow<AlbumArtist | Artist>[] = [
    { key: 'name', label: 'common.name' },
    { count: 2, label: 'entity.genre', render: FormatGenre },
    {
        label: 'common.duration',
        render: (artist) =>
            artist.duration && artist.duration > 0 ? formatDurationString(artist.duration) : null,
    },
    {
        label: 'filter.songCount',
        render: (artist) => (artist.songCount && artist.songCount > 0 ? artist.songCount : null),
    },
    {
        label: 'common.favorite',
        render: (artist) => BoolField(artist.userFavorite),
    },
    { label: 'common.rating', render: formatRating },
    {
        label: 'filter.playCount',
        render: (artist) => (artist.playCount && artist.playCount > 0 ? artist.playCount : null),
    },
    {
        label: 'filter.lastPlayed',
        render: (artist) => formatDateRelative(artist.lastPlayedAt),
    },
    {
        label: 'common.mbid',
        postprocess: [],
        render: (artist) =>
            artist.mbz ? (
                <Link
                    rel="noopener noreferrer"
                    target="_blank"
                    to={`https://musicbrainz.org/artist/${artist.mbz}`}
                >
                    {artist.mbz}
                </Link>
            ) : null,
    },
    {
        label: 'common.biography',
        render: (artist) =>
            artist.biography ? (
                <Spoiler>
                    <Text dangerouslySetInnerHTML={{ __html: sanitize(artist.biography) }} />
                </Spoiler>
            ) : null,
    },
    { key: 'id', label: 'filter.id' },
];

const PlaylistPropertyMapping: ItemDetailRow<Playlist>[] = [
    { key: 'name', label: 'common.title' },
    { key: 'description', label: 'common.description' },
    { count: 2, label: 'entity.genre', render: FormatGenre },
    {
        label: 'common.duration',
        render: (playlist) =>
            playlist.duration && playlist.duration > 0
                ? formatDurationString(playlist.duration)
                : null,
    },
    {
        label: 'filter.songCount',
        render: (playlist) =>
            playlist.songCount && playlist.songCount > 0 ? playlist.songCount : null,
    },
    {
        key: 'size',
        label: 'common.size',
        render: (playlist) =>
            playlist.size && playlist.size > 0 ? formatSizeString(playlist.size) : null,
    },
    { key: 'owner', label: 'common.owner' },
    {
        label: 'form.createPlaylist.input_public',
        render: (playlist) =>
            typeof playlist.public === 'boolean' ? BoolField(playlist.public) : null,
    },
    {
        label: 'entity.smartPlaylist',
        render: (playlist) => (playlist.rules ? BoolField(true) : null),
    },
    { key: 'id', label: 'filter.id' },
];

const SongPropertyMapping: ItemDetailRow<DetailedSong>[] = [
    { key: 'name', label: 'common.title' },
    { key: 'path', label: 'common.path', render: SongPath },
    { count: 1, label: 'entity.albumArtist', render: (item) => formatArtists(item.albumArtists) },
    {
        count: 2,
        key: 'artists',
        label: 'entity.artist',
        render: (item) => formatArtists(item.artists),
    },
    {
        count: 1,
        key: 'album',
        label: 'entity.album',
        render: (song) => {
            if (!song.album) return null;
            if (song.albumId && !isLocalEntityId(song.albumId)) {
                return (
                    <Text
                        component={Link}
                        fw={600}
                        isLink
                        onClick={() => closeAllModals()}
                        overflow="visible"
                        size="md"
                        to={generatePath(AppRoute.LIBRARY_ALBUMS_DETAIL, {
                            albumId: song.albumId,
                        })}
                    >
                        {song.album}
                    </Text>
                );
            }
            return (
                <Text component="span" overflow="visible" size="md">
                    {song.album}
                </Text>
            );
        },
    },
    {
        label: 'common.disc',
        render: (song) => {
            if (!song.discNumber || song.discNumber <= 0) return null;
            if (
                song._serverId === SERVER_ID_ECHO &&
                !song.path &&
                !isRealEchoAlbumMeta(song.albumId, song.album) &&
                song.discNumber <= 1
            ) {
                return null;
            }
            return song.discNumber;
        },
    },
    {
        label: 'common.trackNumber',
        render: (song) => {
            if (!song.trackNumber || song.trackNumber <= 0) return null;
            if (
                song._serverId === SERVER_ID_ECHO &&
                !song.path &&
                !isRealEchoAlbumMeta(song.albumId, song.album)
            ) {
                return null;
            }
            return song.trackNumber;
        },
    },
    {
        key: 'date',
        label: 'filter.date',
        render: (song) => formatReleaseDateValue(song.date),
    },
    {
        label: 'filter.year',
        render: (song) => (!song.date && song.year ? song.year : null),
    },
    {
        key: 'releaseDate',
        label: 'filter.releaseDate',
        render: (song) => formatReleaseDateValue(song.releaseDate),
    },
    {
        label: 'filter.releaseYear',
        render: (song) => (!song.releaseDate && song.releaseYear ? song.releaseYear : null),
    },
    {
        label: 'filter.explicitStatus',
        render: (song, t) =>
            song.explicitStatus === ExplicitStatus.EXPLICIT
                ? t('common.explicit')
                : song.explicitStatus === ExplicitStatus.CLEAN
                  ? t('common.clean')
                  : null,
    },
    { count: 2, label: 'entity.genre', render: FormatGenre },
    {
        label: 'common.duration',
        render: (song) => (song.duration > 0 ? formatDurationString(song.duration) : null),
    },
    {
        label: 'filter.isCompilation',
        render: (song) => (song.compilation ? BoolField(true) : null),
    },
    { label: 'common.codec', render: (song) => formatAudioCodec(song.codec, song.container) },
    {
        key: 'bitRate',
        label: 'common.bitrate',
        render: (song) => (song.bitRate > 0 ? `${song.bitRate} kbps` : null),
    },
    {
        key: 'sampleRate',
        label: 'common.sampleRate',
        render: (song) => formatSampleRate(song.sampleRate),
    },
    {
        key: 'bitDepth',
        label: 'common.bitDepth',
        render: (song) => (song.bitDepth && song.bitDepth > 0 ? `${song.bitDepth}-bit` : null),
    },
    {
        count: 2,
        key: 'channels',
        label: 'common.channel',
        render: (song) => formatChannels(song.channels),
    },
    {
        key: 'size',
        label: 'common.size',
        render: (song) => (song.size > 0 ? formatSizeString(song.size) : null),
    },
    {
        label: 'common.favorite',
        render: (song) => BoolField(song.userFavorite),
    },
    { label: 'common.rating', render: formatRating },
    {
        key: 'playCount',
        label: 'filter.playCount',
        render: (song) => (song.playCount > 0 ? song.playCount : null),
    },
    {
        label: 'filter.lastPlayed',
        render: (song) => formatDateRelative(song.lastPlayedAt),
    },
    {
        label: 'common.modified',
        render: (song) =>
            song._serverId !== SERVER_ID_ECHO || Boolean(song.path)
                ? formatDateRelative(song.updatedAt)
                : null,
    },
    { label: 'common.recordLabel', render: (song) => song._recordLabel || null },
    {
        defaultValue: 'Copyright',
        label: 'common.copyright',
        render: (song) => song._copyright || null,
    },
    {
        label: 'common.albumGain',
        render: (song) => (song.gain?.album !== undefined ? `${song.gain.album} dB` : null),
    },
    {
        label: 'common.trackGain',
        render: (song) => (song.gain?.track !== undefined ? `${song.gain.track} dB` : null),
    },
    {
        label: 'common.albumPeak',
        render: (song) => (song.peak?.album !== undefined ? `${song.peak.album}` : null),
    },
    {
        label: 'common.trackPeak',
        render: (song) => (song.peak?.track !== undefined ? `${song.peak.track}` : null),
    },
    { label: 'filter.comment', render: formatComment },
    { key: 'id', label: 'filter.id' },
];

const handleTags = (item: Album | Song, t: TFunction) => {
    if (item.tags) {
        const tags = Object.entries(item.tags).map(([tag, fields]) => {
            return (
                <Table.Tr key={tag}>
                    <Table.Th>
                        {tag.slice(0, 1).toLocaleUpperCase()}
                        {tag.slice(1)}
                    </Table.Th>
                    <Table.Td>
                        {fields.length === 0 ? BoolField(true) : fields.join(SEPARATOR_STRING)}
                    </Table.Td>
                </Table.Tr>
            );
        });

        if (tags.length) {
            return [
                <Table.Tr key="tags">
                    <Table.Th>{t('common.tags')}</Table.Th>
                    <Table.Td>{tags.length}</Table.Td>
                </Table.Tr>,
            ].concat(tags);
        }
    }

    return [];
};

const handleParticipants = (item: Album | Song, t: TFunction) => {
    if (item.participants) {
        const sortedEntries = Object.entries(item.participants)
            .filter(([, people]) => Boolean(people?.length))
            .map(([rawRole, people]) => {
                const roleLabel = formatCreditRole(rawRole) || rawRole;
                return {
                    people,
                    priority: CREDIT_ROLE_PRIORITY[roleLabel.toLowerCase()] ?? 20,
                    roleLabel,
                };
            })
            .sort((a, b) => a.priority - b.priority);

        const participants = sortedEntries.map(({ people, roleLabel }) => {
            return (
                <Table.Tr key={roleLabel}>
                    <Table.Th>{roleLabel}</Table.Th>
                    <Table.Td>{formatArtists(people)}</Table.Td>
                </Table.Tr>
            );
        });

        if (participants.length) {
            return [
                <Table.Tr key="participants">
                    <Table.Th>{t('common.additionalParticipants')}</Table.Th>
                    <Table.Td>{participants.length}</Table.Td>
                </Table.Tr>,
            ].concat(participants);
        }
    }

    return [];
};

export const ItemDetailsModal = ({ item, items }: ItemDetailsModalProps) => {
    const { t } = useTranslation();
    const allItems = useMemo(() => items || (item ? [item] : []), [item, items]);
    const [selectedIndex, setSelectedIndex] = useState(0);

    const selectedItem = useMemo(() => {
        return allItems[selectedIndex] || null;
    }, [allItems, selectedIndex]);

    const effectiveType = getEffectiveItemType(selectedItem);
    const isEchoServer = selectedItem?._serverId === SERVER_ID_ECHO;
    const isEchoSong = Boolean(selectedItem && isEchoServer && effectiveType === LibraryItem.SONG);
    const baseSong = isEchoSong ? (selectedItem as Song) : null;
    const isLocalSong = Boolean(baseSong?.path || baseSong?.id?.startsWith('local_'));
    const songVideoId = baseSong && !isLocalSong ? resolveSongVideoId(baseSong) : undefined;
    const isEchoStreamingSong = Boolean(baseSong && !isLocalSong);
    const songLookupId = songVideoId || baseSong?.id || '';

    const songDetailQuery = useQuery({
        enabled: Boolean(isEchoStreamingSong && songVideoId),
        gcTime: 1000 * 60 * 30,
        queryFn: () =>
            EchoController.getSongDetail({
                apiClientProps: { server: null, serverId: SERVER_ID_ECHO },
                query: { id: songVideoId! },
            }),
        queryKey: ['item-details', 'song-detail', songVideoId],
        retry: false,
        staleTime: 1000 * 60 * 30,
    });

    const resolvedSongArtistName =
        songDetailQuery.data?.artistName && songDetailQuery.data.artistName !== 'Unknown Artist'
            ? songDetailQuery.data.artistName
            : baseSong?.artistName || baseSong?.artists?.[0]?.name || '';

    const creditsQuery = useQuery(
        songsQueries.credits({
            artist: resolvedSongArtistName,
            enabled: Boolean(isEchoStreamingSong && baseSong?.name),
            id: songVideoId,
            serverId: SERVER_ID_ECHO,
            title: baseSong?.name || '',
        }),
    );

    const resolvedAlbumTitleForMeta =
        effectiveType === LibraryItem.ALBUM && isEchoServer
            ? (selectedItem as Album).name
            : isEchoStreamingSong
              ? isRealEchoAlbumMeta(baseSong?.albumId, baseSong?.album)
                  ? baseSong?.album
                  : songDetailQuery.data?.album && songDetailQuery.data.album !== 'Album'
                    ? songDetailQuery.data.album
                    : baseSong?.album && baseSong.album !== 'Album'
                      ? baseSong.album
                      : null
              : null;

    const resolvedArtistForMeta =
        effectiveType === LibraryItem.ALBUM && isEchoServer
            ? (selectedItem as Album).albumArtistName
            : resolvedSongArtistName;

    const resolvedYearForMeta =
        effectiveType === LibraryItem.ALBUM && isEchoServer
            ? (selectedItem as Album).releaseYear || (selectedItem as Album).originalYear || null
            : baseSong?.releaseYear || baseSong?.year || null;

    const shouldFetchAlbumMeta = Boolean(
        resolvedAlbumTitleForMeta &&
        resolvedAlbumTitleForMeta !== 'Local Files' &&
        ((effectiveType === LibraryItem.ALBUM &&
            isEchoServer &&
            !(selectedItem as Album).genres?.length) ||
            (isEchoStreamingSong &&
                (!creditsQuery.data?.releaseDate ||
                    !creditsQuery.data?.copyright ||
                    !baseSong?.genres?.length))),
    );

    const albumMetaQuery = useQuery({
        enabled: shouldFetchAlbumMeta,
        gcTime: 1000 * 60 * 30,
        queryFn: () =>
            fetchEchoAlbumMeta(
                resolvedAlbumTitleForMeta,
                resolvedArtistForMeta,
                resolvedYearForMeta,
            ),
        queryKey: [
            'item-details',
            'album-meta',
            resolvedAlbumTitleForMeta,
            resolvedArtistForMeta,
            resolvedYearForMeta,
        ],
        retry: false,
        staleTime: 1000 * 60 * 30,
    });

    const displaySong = useMemo<DetailedSong | null>(() => {
        if (!selectedItem || effectiveType !== LibraryItem.SONG) return null;
        const song = selectedItem as Song;
        if (!isEchoServer) return song;

        const detail = songDetailQuery.data;
        const credits = creditsQuery.data;
        const albumMeta = albumMetaQuery.data;
        const historyEntry = getEchoPlayHistory().find(
            (entry) =>
                entry.song.id === song.id ||
                (songVideoId && resolveSongVideoId(entry.song) === songVideoId),
        );

        const knownArtists = new Map<string, RelatedArtist>();
        for (const artist of [
            ...(song.artists || []),
            ...(song.albumArtists || []),
            ...(detail?.artists || []),
        ]) {
            if (artist.name && artist.id && !knownArtists.has(artist.name.toLowerCase())) {
                knownArtists.set(artist.name.toLowerCase(), artist);
            }
        }

        const mergedParticipants: Record<string, RelatedArtist[]> = {
            ...(song.participants || {}),
        };

        if (credits?.participants) {
            const primaryArtistsLower = new Set(
                [song.artistName, ...(song.artists || []).map((a) => a.name)]
                    .filter(Boolean)
                    .map((n) => n.toLowerCase()),
            );

            for (const [rawRole, names] of Object.entries(credits.participants)) {
                if (!names?.length) continue;
                const lowerRole = rawRole.toLowerCase();
                if (
                    (lowerRole === 'vocals' || lowerRole === 'performer') &&
                    names.every((n) => primaryArtistsLower.has(n.toLowerCase()))
                ) {
                    continue;
                }
                const people: RelatedArtist[] = names.map((personName) => {
                    return (
                        knownArtists.get(personName.toLowerCase()) || {
                            id: '',
                            imageId: null,
                            imageUrl: null,
                            name: personName,
                            userFavorite: false,
                            userRating: null,
                        }
                    );
                });
                mergedParticipants[rawRole] = people;
            }
        }

        const preferDetailArtists =
            Boolean(detail?.artists?.length) &&
            (!song.artists?.length ||
                (song.artists.length === 1 && song.artists[0].name === 'Unknown Artist') ||
                (detail!.artists.some((a) => a.id && !a.id.startsWith('artist_')) &&
                    !song.artists.some((a) => a.id && !a.id.startsWith('artist_'))));

        const preferDetailAlbum =
            Boolean(detail && isRealEchoAlbumMeta(detail.albumId, detail.album)) &&
            !isRealEchoAlbumMeta(song.albumId, song.album);

        const releaseDate =
            song.releaseDate || credits?.releaseDate || albumMeta?.releaseDate || null;
        const releaseYearMatch = releaseDate?.match(/\b(19|20)\d{2}\b/);
        const parsedReleaseYear = releaseYearMatch
            ? Number.parseInt(releaseYearMatch[0], 10) || null
            : null;
        const releaseYear = song.releaseYear || song.year || parsedReleaseYear || null;

        const genres: Genre[] = song.genres?.length
            ? song.genres
            : albumMeta?.genre
              ? [
                    {
                        _itemType: LibraryItem.GENRE,
                        _serverId: SERVER_ID_ECHO,
                        _serverType: ServerType.SUBSONIC,
                        albumCount: null,
                        id: '',
                        imageId: null,
                        imageUrl: null,
                        name: albumMeta.genre,
                        songCount: null,
                    },
                ]
              : [];

        return {
            ...song,
            _copyright: credits?.copyright || albumMeta?.copyright || null,
            _recordLabel: credits?.label || null,
            album: preferDetailAlbum ? detail!.album : song.album || detail?.album || null,
            albumArtistName:
                preferDetailArtists && detail?.albumArtistName
                    ? detail.albumArtistName
                    : song.albumArtistName,
            albumArtists:
                preferDetailArtists && detail?.albumArtists?.length
                    ? detail.albumArtists
                    : song.albumArtists,
            albumId: preferDetailAlbum ? detail!.albumId : song.albumId,
            artistName:
                preferDetailArtists && detail?.artistName ? detail.artistName : song.artistName,
            artists: preferDetailArtists ? detail!.artists : song.artists,
            bitRate: !isLocalSong && detail?.bitRate ? detail.bitRate : song.bitRate,
            channels: !isLocalSong && detail?.channels ? detail.channels : song.channels,
            codec: !isLocalSong && detail?.codec ? detail.codec : song.codec,
            container: !isLocalSong && detail?.container ? detail.container : song.container,
            duration: song.duration > 0 ? song.duration : detail?.duration || 0,
            genres,
            id: song.id || songLookupId,
            lastPlayedAt: historyEntry
                ? new Date(historyEntry.lastPlayedAt).toISOString()
                : song.lastPlayedAt,
            participants: Object.keys(mergedParticipants).length ? mergedParticipants : null,
            playCount: historyEntry ? historyEntry.playCount : isLocalSong ? song.playCount : 0,
            releaseDate,
            releaseYear,
            sampleRate: !isLocalSong && detail?.sampleRate ? detail.sampleRate : song.sampleRate,
            size: !isLocalSong && detail?.size ? detail.size : song.size,
            userFavorite: isEchoSongFavorite(song.id) || song.userFavorite,
        };
    }, [
        albumMetaQuery.data,
        creditsQuery.data,
        effectiveType,
        isEchoServer,
        isLocalSong,
        selectedItem,
        songDetailQuery.data,
        songLookupId,
        songVideoId,
    ]);

    const displayAlbum = useMemo<DetailedAlbum | null>(() => {
        if (!selectedItem || effectiveType !== LibraryItem.ALBUM) return null;
        const album = selectedItem as Album;
        if (!isEchoServer) return album;

        const historyEntry = getEchoAlbumHistory().find((entry) => entry.albumId === album.id);
        const albumMeta = albumMetaQuery.data;
        const releaseDate = album.releaseDate || albumMeta?.releaseDate || null;
        const genres: Genre[] = album.genres?.length
            ? album.genres
            : albumMeta?.genre
              ? [
                    {
                        _itemType: LibraryItem.GENRE,
                        _serverId: SERVER_ID_ECHO,
                        _serverType: ServerType.SUBSONIC,
                        albumCount: null,
                        id: '',
                        imageId: null,
                        imageUrl: null,
                        name: albumMeta.genre,
                        songCount: null,
                    },
                ]
              : [];

        return {
            ...album,
            _copyright: albumMeta?.copyright || null,
            genres,
            lastPlayedAt: historyEntry
                ? new Date(historyEntry.lastPlayedAt).toISOString()
                : album.lastPlayedAt,
            playCount: historyEntry ? historyEntry.playCount : null,
            releaseDate,
            userFavorite: isEchoAlbumFavorite(album.id) || album.userFavorite,
        };
    }, [albumMetaQuery.data, effectiveType, isEchoServer, selectedItem]);

    const selectData = useMemo(() => {
        return allItems.map((it, index) => ({
            label: it.name || `${t('common.item', { defaultValue: 'Item' })} ${index + 1}`,
            value: String(index),
        }));
    }, [allItems, t]);

    if (!selectedItem) {
        return null;
    }

    let body: ReactNode[] = [];
    const isLoadingExtra =
        (isEchoStreamingSong &&
            (songDetailQuery.isFetching || creditsQuery.isFetching || albumMetaQuery.isFetching)) ||
        (effectiveType === LibraryItem.ALBUM && isEchoServer && albumMetaQuery.isFetching);

    switch (effectiveType) {
        case LibraryItem.ALBUM: {
            const target = displayAlbum || (selectedItem as DetailedAlbum);
            body = AlbumPropertyMapping.map((rule) => handleRow(t, target, rule));
            body.push(...handleParticipants(target, t));
            body.push(...handleTags(target, t));
            break;
        }
        case LibraryItem.ALBUM_ARTIST: {
            const artist = selectedItem as AlbumArtist | Artist;
            const target = isEchoServer
                ? {
                      ...artist,
                      userFavorite: isEchoArtistFavorite(artist.id) || artist.userFavorite,
                  }
                : artist;
            body = AlbumArtistPropertyMapping.map((rule) => handleRow(t, target, rule));
            break;
        }
        case LibraryItem.PLAYLIST:
            body = PlaylistPropertyMapping.map((rule) =>
                handleRow(t, selectedItem as Playlist, rule),
            );
            break;
        case LibraryItem.SONG: {
            const target = displaySong || (selectedItem as DetailedSong);
            body = SongPropertyMapping.map((rule) => handleRow(t, target, rule));
            body.push(...handleParticipants(target, t));
            body.push(...handleTags(target, t));
            break;
        }
        default:
            body = [];
    }

    return (
        <Stack gap="md">
            {allItems.length > 1 && (
                <Select
                    data={selectData}
                    onChange={(value) => {
                        if (value) {
                            setSelectedIndex(Number(value));
                        }
                    }}
                    value={String(selectedIndex)}
                />
            )}
            <Table
                highlightOnHover={false}
                styles={{
                    th: {
                        color: 'var(--theme-colors-foreground-muted)',
                        fontWeight: 500,
                        padding: 'var(--theme-spacing-sm)',
                        verticalAlign: 'top',
                        whiteSpace: 'nowrap',
                        width: '1%',
                    },
                    tr: {
                        color: 'var(--theme-colors-foreground-muted)',
                        padding: 'var(--theme-spacing-xl)',
                    },
                }}
                withRowBorders={true}
            >
                <Table.Tbody>
                    {body}
                    {isLoadingExtra && (
                        <Table.Tr key="__loading-extra">
                            <Table.Th>{t('common.loading', 'Loading')}</Table.Th>
                            <Table.Td>
                                <Group gap="xs">
                                    <Spinner size={14} />
                                    <Text isMuted size="sm">
                                        {t('page.itemDetail.loadingDetails', 'Fetching details...')}
                                    </Text>
                                </Group>
                            </Table.Td>
                        </Table.Tr>
                    )}
                </Table.Tbody>
            </Table>
        </Stack>
    );
};
