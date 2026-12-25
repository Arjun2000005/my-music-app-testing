import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { axiosGetMock, closeAllModalsMock, echoPlayHistoryRef, favoriteSongIdsRef } = vi.hoisted(
    () => ({
        axiosGetMock: vi.fn(),
        closeAllModalsMock: vi.fn(),
        echoPlayHistoryRef: { current: [] as any[] },
        favoriteSongIdsRef: { current: new Set<string>() },
    }),
);

vi.mock('axios', () => ({
    default: {
        get: axiosGetMock,
        isCancel: () => false,
    },
}));

vi.mock('@mantine/modals', () => ({
    closeAllModals: closeAllModalsMock,
    openModal: vi.fn(),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, optsOrDefault?: Record<string, unknown> | string) => {
            if (typeof optsOrDefault === 'string') return optsOrDefault;
            if (optsOrDefault && typeof optsOrDefault.defaultValue === 'string') {
                return optsOrDefault.defaultValue;
            }
            const leaf = key.split('.').pop() || key;
            return leaf;
        },
    }),
}));

vi.mock('react-router', () => ({
    generatePath: (pattern: string, params: Record<string, string>) => {
        let result = pattern;
        for (const [k, v] of Object.entries(params || {})) {
            result = result.replace(`:${k}`, v);
        }
        return result;
    },
    Link: ({
        children,
        onClick,
        to,
    }: {
        children: React.ReactNode;
        onClick?: () => void;
        to: string;
    }) => React.createElement('a', { 'data-to': to, href: to, onClick }, children),
}));

vi.mock('/@/renderer/router/routes', () => ({
    AppRoute: {
        LIBRARY_ALBUM_ARTISTS_DETAIL: '/library/album-artists/:albumArtistId',
        LIBRARY_ALBUMS_DETAIL: '/library/albums/:albumId',
        LIBRARY_GENRES_DETAIL: '/library/genres/:genreId',
    },
}));

vi.mock(
    '/@/shared/api/jellyfin/jellyfin-types',
    async () => import('../src/shared/api/jellyfin/jellyfin-types'),
);
vi.mock(
    '/@/shared/api/navidrome/navidrome-types',
    async () => import('../src/shared/api/navidrome/navidrome-types'),
);
vi.mock('/@/shared/types/features-types', async () => import('../src/shared/types/features-types'));
vi.mock(
    '/@/renderer/features/lyrics/api/lyrics-utils',
    async () => import('../src/renderer/features/lyrics/api/lyrics-utils'),
);
vi.mock('/@/shared/types/domain-types', async () => import('../src/shared/types/domain-types'));
vi.mock('/@/shared/types/types', async () => import('../src/shared/types/types'));
vi.mock('/@/shared/api/utils', async () => import('../src/shared/api/utils'));
vi.mock(
    '/@/shared/utils/youtube-video-id',
    async () => import('../src/shared/utils/youtube-video-id'),
);

vi.mock('/@/shared/components/context-menu/context-menu', () => {
    const ContextMenu = ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', { 'data-role': 'menu-root' }, children);
    ContextMenu.Content = ({
        bottomStickyContent,
        children,
    }: {
        bottomStickyContent?: React.ReactNode;
        children: React.ReactNode;
    }) =>
        React.createElement(
            'div',
            {
                'data-has-bottom': String(Boolean(bottomStickyContent)),
                'data-role': 'menu-content',
            },
            children,
            bottomStickyContent || null,
        );
    ContextMenu.Divider = () => React.createElement('hr');
    ContextMenu.Item = ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children);
    ContextMenu.Submenu = ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children);
    ContextMenu.SubmenuTarget = ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children);
    ContextMenu.SubmenuContent = ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children);
    return { ContextMenu };
});

vi.mock('/@/renderer/features/context-menu/components/context-menu-preview', () => ({
    ContextMenuPreview: () => React.createElement('div', { 'data-removed': 'ContextMenuPreview' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/play-action', () => ({
    PlayAction: () => React.createElement('div', { 'data-action': 'PlayAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/play-track-radio-action', () => ({
    PlayTrackRadioAction: () =>
        React.createElement('div', { 'data-removed': 'PlayTrackRadioAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/add-to-playlist-action', () => ({
    AddToPlaylistAction: () => React.createElement('div', { 'data-action': 'AddToPlaylistAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/remove-from-playlist-action', () => ({
    RemoveFromPlaylistAction: () =>
        React.createElement('div', { 'data-action': 'RemoveFromPlaylistAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/remove-from-queue-action', () => ({
    RemoveFromQueueAction: () =>
        React.createElement('div', { 'data-action': 'RemoveFromQueueAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/move-queue-items-action', () => ({
    MoveQueueItemsAction: () =>
        React.createElement('div', { 'data-action': 'MoveQueueItemsAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/shuffle-items-action', () => ({
    ShuffleItemsAction: () => React.createElement('div', { 'data-action': 'ShuffleItemsAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/set-favorite-action', () => ({
    SetFavoriteAction: () => React.createElement('div', { 'data-action': 'SetFavoriteAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/set-rating-action', () => ({
    SetRatingAction: () => React.createElement('div', { 'data-removed': 'SetRatingAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/download-action', () => ({
    DownloadAction: () => React.createElement('div', { 'data-action': 'DownloadAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/share-action', () => ({
    ShareAction: () => React.createElement('div', { 'data-removed': 'ShareAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/go-to-action', () => ({
    GoToAction: () => React.createElement('div', { 'data-action': 'GoToAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/show-in-file-explorer-action', () => ({
    ShowInFileExplorerAction: () =>
        React.createElement('div', { 'data-removed': 'ShowInFileExplorerAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/edit-metadata-action', () => ({
    EditMetadataAction: () => React.createElement('div', { 'data-removed': 'EditMetadataAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/get-info-action', () => ({
    GetInfoAction: () => React.createElement('div', { 'data-action': 'GetInfoAction' }),
}));

vi.mock('/@/renderer/features/item-details/components/song-path', () => ({
    SongPath: ({ path }: { path: null | string }) =>
        path ? React.createElement('span', { 'data-testid': 'song-path' }, path) : null,
}));

vi.mock('/@/renderer/features/songs/api/songs-api', () => ({
    songsQueries: {
        credits: (args: {
            artist?: string;
            enabled?: boolean;
            id?: string;
            serverId: string;
            title?: string;
        }) => ({
            enabled: args.enabled,
            queryFn: async () => null,
            queryKey: [
                args.serverId,
                'song',
                'credits',
                { artist: args.artist, id: args.id, title: args.title },
            ],
        }),
    },
}));

vi.mock('/@/renderer/utils', () => ({
    formatDurationString: (ms: number) => `${Math.round(ms / 1000)}s`,
    formatSizeString: (size?: number) => `${((size || 0) / (1024 * 1024)).toFixed(2)} MiB`,
}));

vi.mock('/@/renderer/utils/format', () => ({
    formatDateRelative: (iso: null | string) => (iso ? `rel(${iso})` : ''),
    formatPartialIsoDateUTC: (iso: null | string) => (iso ? `date(${iso})` : ''),
    formatRating: () => null,
}));

vi.mock('/@/renderer/utils/linkify', () => ({
    replaceURLWithHTMLLinks: (text: string) => text,
}));
vi.mock('/@/renderer/utils/normalize-release-types', () => ({
    normalizeReleaseTypes: (types: string[]) => types || [],
}));
vi.mock('/@/renderer/utils/sanitize', () => ({
    sanitize: (html: string) => html,
}));
vi.mock('/@/renderer/store', () => ({
    useCurrentServerId: () => 'echo-music',
}));

vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children),
}));
vi.mock('/@/shared/components/icon/icon', () => ({
    Icon: ({ color, icon }: { color?: string; icon: string }) =>
        React.createElement('span', { 'data-color': color, 'data-icon': icon }, icon),
}));
vi.mock('/@/shared/components/select/select', () => ({
    Select: () => React.createElement('select'),
}));
vi.mock('/@/shared/components/separator/separator', () => ({
    Separator: () => React.createElement('span', null, ', '),
}));
vi.mock('/@/shared/components/spinner/spinner', () => ({
    Spinner: () => React.createElement('span', { 'data-spinner': 'true' }),
}));
vi.mock('/@/shared/components/spoiler/spoiler', () => ({
    Spoiler: ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children),
}));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children),
}));
vi.mock('/@/shared/components/table/table', () => {
    const Table = ({ children }: { children: React.ReactNode }) =>
        React.createElement('table', null, children);
    Table.Tbody = ({ children }: { children: React.ReactNode }) =>
        React.createElement('tbody', null, children);
    Table.Tr = ({ children }: { children: React.ReactNode }) =>
        React.createElement('tr', null, children);
    Table.Th = ({ children }: { children: React.ReactNode }) =>
        React.createElement('th', null, children);
    Table.Td = ({ children }: { children: React.ReactNode }) =>
        React.createElement('td', null, children);
    return { Table };
});
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({
        children,
        component,
        dangerouslySetInnerHTML,
        onClick,
        to,
    }: {
        children?: React.ReactNode;
        component?: any;
        dangerouslySetInnerHTML?: { __html: string };
        onClick?: () => void;
        to?: string;
    }) => {
        if (component && to !== undefined) {
            return React.createElement(component, { onClick, to }, children);
        }
        if (dangerouslySetInnerHTML) {
            return React.createElement('span', { dangerouslySetInnerHTML });
        }
        return React.createElement('span', null, children);
    },
}));

vi.mock(
    '/@/renderer/api/echo/echo-data-adapter',
    async () => import('../src/renderer/api/echo/echo-data-adapter'),
);

vi.mock('/@/renderer/api/echo/echo-controller', async () => {
    return {
        EchoController: {
            getAlbumArtistDetail: vi.fn(),
            getPlaylistDetail: vi.fn(),
            getSongDetail: vi.fn(),
        },
        fetchEchoAlbumMeta: vi.fn(async () => null),
        getEchoAlbumHistory: () => [],
        getEchoPlayHistory: () => echoPlayHistoryRef.current,
        isEchoAlbumFavorite: () => false,
        isEchoArtistFavorite: (id?: null | string) => id === 'UC_swae_lee',
        isEchoSongFavorite: (id?: null | string) =>
            Boolean(id && favoriteSongIdsRef.current.has(id)),
        isRealEchoAlbumMeta: (albumId?: null | string, albumName?: null | string) => {
            const id = albumId?.trim();
            const name = albumName?.trim();
            if (!id || !name) return false;
            if (id.startsWith('album_')) return false;
            return name.toLowerCase() !== 'album';
        },
    };
});

import { parseArtistPage } from '../src/main/backend/services/innertube/parsers/browse.parser';
import {
    mapEchoSongToFeishinSong,
    SERVER_ID_ECHO,
} from '../src/renderer/api/echo/echo-data-adapter';
import { PlaylistSongContextMenu } from '../src/renderer/features/context-menu/menus/playlist-song-context-menu';
import { QueueContextMenu } from '../src/renderer/features/context-menu/menus/queue-context-menu';
import { SongContextMenu } from '../src/renderer/features/context-menu/menus/song-context-menu';
import {
    formatCleanBiography,
    ItemDetailsModal,
} from '../src/renderer/features/item-details/components/item-details-modal';
import {
    AlbumArtist,
    ExplicitStatus,
    LibraryItem,
    Playlist,
    QueueSong,
    ServerType,
    Song,
} from '../src/shared/types/domain-types';

const makeSong = (overrides: Partial<Song> = {}): Song => ({
    _itemType: LibraryItem.SONG,
    _serverId: SERVER_ID_ECHO,
    _serverType: ServerType.SUBSONIC,
    album: 'Grand Theft Auto VI',
    albumArtistName: 'Artist One',
    albumArtists: [
        {
            id: 'UC_ARTIST_1',
            imageId: null,
            imageUrl: null,
            name: 'Artist One',
            userFavorite: false,
            userRating: null,
        },
    ],
    albumId: 'MPREb_123',
    artistName: 'Artist One',
    artists: [
        {
            id: 'UC_ARTIST_1',
            imageId: null,
            imageUrl: null,
            name: 'Artist One',
            userFavorite: false,
            userRating: null,
        },
    ],
    bitDepth: 16,
    bitRate: 256,
    blurHash: null,
    bpm: null,
    channels: 2,
    codec: 'aac',
    comment: null,
    compilation: false,
    container: 'm4a',
    createdAt: '2026-12-15T10:00:00.000Z',
    date: null,
    discNumber: 1,
    discSubtitle: null,
    duration: 215000,
    explicitStatus: ExplicitStatus.CLEAN,
    folderId: null,
    gain: null,
    genres: [],
    id: 'dQw4w9WgXcQ',
    imageId: 'dQw4w9WgXcQ',
    imageUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    lastPlayedAt: null,
    libraryId: 1,
    libraryName: 'Echo Music',
    lyrics: null,
    mbzAlbumId: null,
    mbzAlbumType: null,
    mbzRecordingId: null,
    mbzReleaseGroupId: null,
    mbzTrackId: null,
    missing: false,
    name: 'Flower In A Hurricane',
    originalDate: null,
    originalYear: null,
    participants: null,
    path: null,
    peak: null,
    playCount: 1,
    playlistItemId: 'dQw4w9WgXcQ',
    releaseDate: null,
    releaseYear: null,
    sampleRate: 44100,
    size: 0,
    sortName: 'Flower In A Hurricane',
    tags: null,
    thumbHash: null,
    trackNumber: 1,
    trackSubtitle: null,
    updatedAt: '2026-12-15T10:00:00.000Z',
    userFavorite: false,
    userRating: null,
    videoId: 'dQw4w9WgXcQ',
    year: null,
    ...overrides,
});

describe('Track context menus & Get Info modal', () => {
    beforeEach(() => {
        axiosGetMock.mockReset();
        closeAllModalsMock.mockReset();
        echoPlayHistoryRef.current = [];
        favoriteSongIdsRef.current = new Set();
    });

    it('removes Track radio, Set rating, Share item, Show track in file manager, Edit metadata, and bottom preview from all song menus', () => {
        const song = makeSong();
        const queueSong: QueueSong = { ...song, _uniqueId: 'q-1' };

        const songHtml = renderToStaticMarkup(
            React.createElement(SongContextMenu, { items: [song], type: LibraryItem.SONG }),
        );
        const playlistSongHtml = renderToStaticMarkup(
            React.createElement(PlaylistSongContextMenu, {
                items: [song],
                type: LibraryItem.PLAYLIST_SONG,
            }),
        );
        const queueHtml = renderToStaticMarkup(
            React.createElement(QueueContextMenu, { items: [queueSong] }),
        );

        for (const html of [songHtml, playlistSongHtml, queueHtml]) {
            expect(html).toContain('data-has-bottom="false"');
            expect(html).not.toContain('data-removed="PlayTrackRadioAction"');
            expect(html).not.toContain('data-removed="SetRatingAction"');
            expect(html).not.toContain('data-removed="ShareAction"');
            expect(html).not.toContain('data-removed="ShowInFileExplorerAction"');
            expect(html).not.toContain('data-removed="EditMetadataAction"');
            expect(html).not.toContain('data-removed="ContextMenuPreview"');

            expect(html).toContain('data-action="PlayAction"');
            expect(html).toContain('data-action="AddToPlaylistAction"');
            expect(html).toContain('data-action="SetFavoriteAction"');
            expect(html).toContain('data-action="DownloadAction"');
            expect(html).toContain('data-action="GoToAction"');
            expect(html).toContain('data-action="GetInfoAction"');
        }

        expect(playlistSongHtml).toContain('data-action="RemoveFromPlaylistAction"');
        expect(queueHtml).toContain('data-action="RemoveFromQueueAction"');
    });

    it('maps stream bestFormat metadata when present in mapEchoSongToFeishinSong', () => {
        const song = mapEchoSongToFeishinSong({
            artists: [{ id: 'UC_TEST', name: 'Test Artist' }],
            bestFormat: {
                audioChannels: 2,
                audioSampleRate: '48000',
                bitrate: 132000,
                codec: 'opus',
                container: 'webm',
                contentLength: '3145728',
            },
            duration: 200,
            explicit: false,
            id: 'dQw4w9WgXcQ',
            thumbnail: null,
            title: 'Stream Track',
        });

        expect(song.bitRate).toBe(132);
        expect(song.sampleRate).toBe(48000);
        expect(song.channels).toBe(2);
        expect(song.codec).toBe('opus');
        expect(song.container).toBe('webm');
        expect(song.size).toBe(3145728);
    });

    it('renders full enriched Echo details, credits, real play history, and hides bogus zero/modified values in Get Info', () => {
        const song = makeSong({
            name: 'Flower In A Hurricane',
            playCount: 1,
            size: 0,
            trackNumber: 1,
        });

        favoriteSongIdsRef.current = new Set([song.id]);
        echoPlayHistoryRef.current = [
            {
                firstPlayedAt: Date.parse('2026-12-10T08:00:00.000Z'),
                lastPlayedAt: Date.parse('2026-12-15T11:00:00.000Z'),
                playCount: 7,
                song,
                totalPlayMs: 900000,
            },
        ];

        const qc = new QueryClient();
        qc.setQueryData(['item-details', 'song-detail', song.id], {
            ...song,
            bitRate: 134,
            channels: 2,
            codec: 'opus',
            container: 'webm',
            sampleRate: 48000,
            size: 3145728,
        });
        qc.setQueryData(
            [
                SERVER_ID_ECHO,
                'song',
                'credits',
                { artist: 'Artist One', id: song.id, title: 'Flower In A Hurricane' },
            ],
            {
                copyright: '(P) 2026 Rockstar Records',
                label: 'Rockstar Sound',
                participants: {
                    composer: ['Jane Doe'],
                    producer: ['John Producer'],
                },
                releaseDate: '2026-12-01',
                source: 'youtube',
            },
        );

        const html = renderToStaticMarkup(
            React.createElement(
                QueryClientProvider,
                { client: qc },
                React.createElement(ItemDetailsModal, { items: [song] }),
            ),
        );

        expect(html).toContain('Flower In A Hurricane');
        expect(html).toContain('OPUS (WEBM)');
        expect(html).toContain('134 kbps');
        expect(html).toContain('48 kHz');
        expect(html).toContain('16-bit');
        expect(html).toContain('2 (Stereo)');
        expect(html).toContain('3.00 MiB');
        expect(html).toContain('Rockstar Sound');
        expect(html).toContain('(P) 2026 Rockstar Records');
        expect(html).toContain('Jane Doe');
        expect(html).toContain('John Producer');
        expect(html).toContain('Composer');
        expect(html).toContain('Producer');
        expect(html).toContain('date(2026-12-01)');
        expect(html).toContain('<td>7</td>');
        expect(html).toContain('rel(2026-12-15T11:00:00.000Z)');
        expect(html).toContain('data-color="success"');
        // Never leak fake Modified date on streaming Echo tracks
        expect(html).not.toContain('modified');
    });

    it('renders PLAYLIST_SONG and local track details safely without broken local links or 0 kbps', () => {
        const localPlaylistSong = makeSong({
            _itemType: LibraryItem.PLAYLIST_SONG as unknown as LibraryItem.SONG,
            album: 'Local Album',
            albumArtists: [
                {
                    id: 'local_artist_1',
                    imageId: null,
                    imageUrl: null,
                    name: 'Local Artist',
                    userFavorite: false,
                    userRating: null,
                },
            ],
            albumId: 'local_album_1',
            artists: [
                {
                    id: 'local_artist_1',
                    imageId: null,
                    imageUrl: null,
                    name: 'Local Artist',
                    userFavorite: false,
                    userRating: null,
                },
            ],
            bitRate: 0,
            codec: 'flac',
            container: 'flac',
            discNumber: 1,
            id: 'local_track_1',
            path: '/home/arjun/Music/local-track.flac',
            playCount: 0,
            sampleRate: 44100,
            size: 0,
            trackNumber: 0,
            updatedAt: '2026-12-14T09:00:00.000Z',
            videoId: undefined,
        });

        const qc = new QueryClient();
        const html = renderToStaticMarkup(
            React.createElement(
                QueryClientProvider,
                { client: qc },
                React.createElement(ItemDetailsModal, { items: [localPlaylistSong] }),
            ),
        );

        expect(html).toContain('/home/arjun/Music/local-track.flac');
        expect(html).toContain('Local Album');
        expect(html).toContain('Local Artist');
        expect(html).toContain('FLAC');
        expect(html).toContain('44.1 kHz');
        expect(html).toContain('rel(2026-12-14T09:00:00.000Z)');
        // Must NOT create broken links to local_album_1 or local_artist_1
        expect(html).not.toContain('/library/albums/local_album_1');
        expect(html).not.toContain('/library/album-artists/local_artist_1');
        // Must NOT display 0 kbps or 0.00 MiB or trackNumber 0
        expect(html).not.toContain('0 kbps');
        expect(html).not.toContain('0.00 MiB');
        expect(html).not.toContain('trackNumber');
    });

    it('hydrates Echo ALBUM_ARTIST and PLAYLIST details in ItemDetailsModal', () => {
        const stubArtist: AlbumArtist = {
            _itemType: LibraryItem.ALBUM_ARTIST,
            _serverId: SERVER_ID_ECHO,
            _serverType: ServerType.SUBSONIC,
            albumCount: null,
            biography: null,
            duration: null,
            genres: [],
            id: 'UC_swae_lee',
            imageId: null,
            imageUrl: 'https://img.test/swae.jpg',
            mbz: null,
            name: 'Swae Lee',
            similarArtists: [],
            songCount: null,
            userFavorite: true,
            userRating: null,
        };

        const artistQc = new QueryClient();
        artistQc.setQueryData(['item-details', 'artist-detail', 'UC_swae_lee'], {
            ...stubArtist,
            albumCount: 4,
            biography:
                '<p>American rapper &amp; singer [1]. See <a href="https://example.com">his work</a> at https://swaelee.com</p><p>Instagram: https://instagram.com/swaelee</p><a href="https://www.last.fm/music/Swae+Lee">Read more on Last.fm</a>. User-contributed text.',
            duration: 900000,
            genres: [{ _itemType: LibraryItem.GENRE, id: 'g1', name: 'Hip-Hop' }],
            mbz: 'mbid-1234',
            playCount: 15,
            songCount: 18,
        });

        const artistHtml = renderToStaticMarkup(
            React.createElement(
                QueryClientProvider,
                { client: artistQc },
                React.createElement(ItemDetailsModal, { items: [stubArtist] }),
            ),
        );

        expect(artistHtml).toContain('Swae Lee');
        expect(artistHtml).toContain('data-icon="check"');
        expect(artistHtml).toContain('American rapper &amp; singer. See his work at');
        expect(artistHtml).not.toContain('UC_swae_lee');
        expect(artistHtml).not.toContain('mbid-1234');
        expect(artistHtml).not.toContain('<a');
        expect(artistHtml).not.toContain('https://');
        expect(artistHtml).not.toContain('Read more on Last.fm');
        expect(artistHtml).not.toContain('Instagram');
        expect(artistHtml).not.toContain('Hip-Hop');
        expect(artistHtml).not.toContain('900s');
        expect(artistHtml).not.toContain('18');
        expect(artistHtml).not.toContain('[1]');

        expect(
            formatCleanBiography(
                'Canadian singer [2].\n\nWebsite: https://theweeknd.com\n\nFrom Wikipedia, the free encyclopedia',
            ),
        ).toBe('Canadian singer.');

        const parsedShelfBio = parseArtistPage(
            {
                contents: {
                    singleColumnBrowseResultsRenderer: {
                        tabs: [
                            {
                                tabRenderer: {
                                    content: {
                                        sectionListRenderer: {
                                            contents: [
                                                {
                                                    musicDescriptionShelfRenderer: {
                                                        description: {
                                                            runs: [
                                                                {
                                                                    text: 'Bio from description shelf.',
                                                                },
                                                            ],
                                                        },
                                                    },
                                                },
                                            ],
                                        },
                                    },
                                },
                            },
                        ],
                    },
                },
                header: {
                    musicVisualHeaderRenderer: {
                        title: { runs: [{ text: 'Shelf Artist' }] },
                    },
                },
            },
            'UC_shelf_1',
        );
        expect(parsedShelfBio.description).toBe('Bio from description shelf.');

        const stubPlaylist: Playlist = {
            _itemType: LibraryItem.PLAYLIST,
            _serverId: SERVER_ID_ECHO,
            _serverType: ServerType.SUBSONIC,
            blurHash: null,
            description: null,
            dominantColor: null,
            duration: 0,
            evaluatedAt: null,
            genres: [],
            id: 'pl_weeknd',
            imageId: null,
            imageUrl: null,
            name: 'The Weeknd',
            owner: 'echo',
            ownerId: 'echo-user',
            public: false,
            rules: null,
            size: null,
            songCount: 0,
            sync: null,
            thumbHash: null,
        };

        const playlistQc = new QueryClient();
        playlistQc.setQueryData(['item-details', 'playlist-detail', 'pl_weeknd'], {
            ...stubPlaylist,
            description: 'Late night Weeknd cuts',
            duration: 600000,
            genres: [{ _itemType: LibraryItem.GENRE, id: 'g1', name: 'Synthpop' }],
            public: true,
            size: 1024 * 1024 * 42,
            songCount: 12,
        });

        const playlistHtml = renderToStaticMarkup(
            React.createElement(
                QueryClientProvider,
                { client: playlistQc },
                React.createElement(ItemDetailsModal, { items: [stubPlaylist] }),
            ),
        );

        expect(playlistHtml).toContain('The Weeknd');
        expect(playlistHtml).toContain('Late night Weeknd cuts');
        expect(playlistHtml).toContain('12');
        expect(playlistHtml).toContain('600s');
        expect(playlistHtml).not.toContain('owner');
        expect(playlistHtml).not.toContain('echo');
        expect(playlistHtml).not.toContain('input_public');
        expect(playlistHtml).not.toContain('pl_weeknd');
        expect(playlistHtml).not.toContain('Synthpop');
        expect(playlistHtml).not.toContain('42.00 MiB');

        const emptyDescPlaylistHtml = renderToStaticMarkup(
            React.createElement(
                QueryClientProvider,
                { client: new QueryClient() },
                React.createElement(ItemDetailsModal, {
                    items: [{ ...stubPlaylist, description: '   ', duration: 0, songCount: 0 }],
                }),
            ),
        );

        expect(emptyDescPlaylistHtml).toContain('The Weeknd');
        expect(emptyDescPlaylistHtml).toContain('<td>0</td>');
        expect(emptyDescPlaylistHtml).not.toContain('description');
        expect(emptyDescPlaylistHtml).not.toContain('duration');
        expect(emptyDescPlaylistHtml).not.toContain('pl_weeknd');
    });
});
