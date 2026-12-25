import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
    currentPathnameRef,
    currentServerRef,
    favoriteArtistIdsRef,
    navigateMock,
    openContextModalMock,
    openModalMock,
    playlistsQueryResultRef,
    showRatingsRef,
} = vi.hoisted(() => ({
    currentPathnameRef: { current: '/home' },
    currentServerRef: {
        current: {
            id: 'echo-music',
            name: 'Echo Music',
            type: 'SUBSONIC',
            url: 'http://localhost',
        } as any,
    },
    favoriteArtistIdsRef: { current: new Set<string>(['UC_swae_lee']) },
    navigateMock: vi.fn(),
    openContextModalMock: vi.fn(),
    openModalMock: vi.fn(),
    playlistsQueryResultRef: {
        current: [
            { id: 'pl_1', name: 'Source Playlist', songCount: 2 },
            { id: 'pl_2', name: 'Target Playlist', songCount: 5 },
        ] as any[],
    },
    showRatingsRef: { current: true },
}));

vi.mock('@mantine/modals', () => ({
    closeAllModals: vi.fn(),
    openContextModal: openContextModalMock,
    openModal: openModalMock,
}));

vi.mock('@tanstack/react-query', () => ({
    useQuery: () => ({
        data: {
            items: playlistsQueryResultRef.current,
            startIndex: 0,
            totalRecordCount: playlistsQueryResultRef.current.length,
        },
        isLoading: false,
    }),
    useQueryClient: () => ({
        fetchQuery: vi.fn(),
        invalidateQueries: vi.fn(),
        setQueryData: vi.fn(),
    }),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, optsOrDefault?: Record<string, unknown> | string) => {
            if (typeof optsOrDefault === 'string') return optsOrDefault;
            if (optsOrDefault && typeof optsOrDefault.defaultValue === 'string') {
                return optsOrDefault.defaultValue;
            }
            return key.split('.').pop() || key;
        },
    }),
}));

vi.mock('/@/i18n/i18n', () => ({
    default: {
        t: (key: string) => key.split('.').pop() || key,
    },
}));

vi.mock('react-router', () => ({
    generatePath: (pattern: string) => pattern,
    useLocation: () => ({ pathname: currentPathnameRef.current }),
    useNavigate: () => navigateMock,
}));

vi.mock('/@/renderer/router/routes', () => ({
    AppRoute: {
        PLAYLISTS: '/playlists',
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
vi.mock('/@/shared/types/domain-types', async () => import('../src/shared/types/domain-types'));
vi.mock('/@/shared/types/features-types', async () => import('../src/shared/types/features-types'));
vi.mock('/@/shared/types/types', async () => import('../src/shared/types/types'));
vi.mock('/@/shared/api/utils', async () => import('../src/shared/api/utils'));
vi.mock(
    '/@/shared/utils/youtube-video-id',
    async () => import('../src/shared/utils/youtube-video-id'),
);
vi.mock(
    '/@/renderer/features/lyrics/api/lyrics-utils',
    async () => import('../src/renderer/features/lyrics/api/lyrics-utils'),
);
vi.mock(
    '/@/renderer/api/echo/echo-data-adapter',
    async () => import('../src/renderer/api/echo/echo-data-adapter'),
);

vi.mock('/@/renderer/api', () => ({
    api: {
        controller: {
            addToPlaylist: vi.fn(),
            createPlaylist: vi.fn(),
        },
    },
}));

vi.mock('/@/renderer/api/query-keys', () => ({
    queryKeys: {
        playlists: {
            all: () => ['playlists'],
            detail: (id: string) => ['playlists', id],
            detailSongList: (id: string) => ['playlists', id, 'songs'],
            list: () => ['playlists', 'list'],
        },
    },
}));

vi.mock('/@/renderer/api/echo/echo-controller', () => ({
    isEchoArtistFavorite: (id?: null | string) =>
        Boolean(id && favoriteArtistIdsRef.current.has(id)),
    useEchoArtistCover: (artist?: null | { id?: string; imageUrl?: null | string }) =>
        artist?.imageUrl || (artist?.id === 'UC_swae_lee' ? 'https://img.test/swae-lee.jpg' : null),
}));

vi.mock('/@/renderer/components/item-image/item-image', () => ({
    ItemImage: ({ src }: { src?: string }) =>
        React.createElement('img', { 'data-item-image': 'true', src: src || '' }),
    useItemImageUrl: ({ imageUrl }: { imageUrl?: null | string }) => imageUrl || undefined,
}));

vi.mock('/@/renderer/features/shared/components/echo-library-items', () => ({
    EchoPlaylistCollage: ({ urls }: { urls: string[] }) =>
        React.createElement('div', { 'data-collage-count': String(urls.length) }),
}));

vi.mock('/@/renderer/features/player/utils', () => ({
    getAlbumArtistSongsById: vi.fn(async () => []),
    getAlbumSongsById: vi.fn(async () => []),
    getGenreSongsById: vi.fn(async () => []),
    getPlaylistSongsById: vi.fn(async () => []),
    getSongsByAlbum: vi.fn(async () => []),
}));

vi.mock('/@/renderer/features/playlists/api/playlists-api', () => ({
    playlistsQueries: {
        list: () => ({
            queryFn: async () => ({ items: [], startIndex: 0, totalRecordCount: 0 }),
            queryKey: ['playlists', 'list'],
        }),
    },
}));

vi.mock('/@/renderer/features/playlists/components/confirm-duplicate-tracks', () => ({
    openDuplicatePlaylistConfirmModal: vi.fn(),
}));

vi.mock('/@/renderer/features/playlists/hooks/use-recent-playlists', () => ({
    useRecentPlaylists: () => ({
        addRecentPlaylist: vi.fn(),
        recentPlaylists: [],
    }),
}));

vi.mock('/@/renderer/features/playlists/mutations/add-to-playlist-mutation', () => ({
    useAddToPlaylist: () => ({ mutateAsync: vi.fn() }),
}));

vi.mock('/@/renderer/features/playlists/mutations/delete-playlist-mutation', () => ({
    useDeletePlaylist: () => ({
        mutateAsync: vi.fn(async () => ({})),
    }),
}));

vi.mock('/@/renderer/features/playlists/mutations/delete-playlist-image-mutation', () => ({
    useDeletePlaylistImage: () => ({
        mutate: vi.fn(),
        mutateAsync: vi.fn(async () => true),
    }),
}));

vi.mock('/@/renderer/features/playlists/mutations/update-playlist-mutation', () => ({
    useUpdatePlaylist: () => ({
        mutateAsync: vi.fn(async () => null),
    }),
}));

vi.mock('/@/renderer/features/playlists/mutations/upload-playlist-image-mutation', () => ({
    useUploadPlaylistImage: () => ({
        mutateAsync: vi.fn(async () => true),
    }),
}));

vi.mock('/@/renderer/features/shared/api/shared-api', () => ({
    sharedQueries: {
        users: () => ({ queryFn: async () => ({ items: [] }), queryKey: ['users'] }),
    },
}));

vi.mock('/@/renderer/features/shared/hooks/use-set-rating', () => ({
    useSetRating: () => vi.fn(),
}));

vi.mock('/@/renderer/features/shared/mutations/create-favorite-mutation', () => ({
    useCreateFavorite: () => ({ mutate: vi.fn() }),
}));

vi.mock('/@/renderer/features/shared/mutations/delete-favorite-mutation', () => ({
    useDeleteFavorite: () => ({ mutate: vi.fn() }),
}));

vi.mock('/@/renderer/store', () => ({
    useAuthStore: {
        getState: () => ({
            currentServer: currentServerRef.current,
        }),
    },
    useCurrentServer: () => currentServerRef.current,
    useCurrentServerId: () => currentServerRef.current?.id || '',
    useImagePlaceholderPriority: () => [],
    usePermissions: () => ({
        playlists: { editPublic: true },
        userId: 'echo-user',
    }),
    usePlayButtonBehavior: () => 'now',
    useShowFavorites: () => true,
    useShowRatings: () => showRatingsRef.current,
}));

vi.mock('/@/renderer/features/player/context/player-context', () => ({
    usePlayer: () => ({
        addToQueueByData: vi.fn(),
        addToQueueByFetch: vi.fn(),
    }),
}));

vi.mock('/@/shared/hooks/use-image-hash-url', () => ({
    useImageHashUrl: () => undefined,
}));

vi.mock('/@/shared/hooks/use-local-storage', () => ({
    useLocalStorage: () => [false, vi.fn()],
}));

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
    ContextMenu.Item = ({
        children,
        leftIcon,
        onClick,
        rightIcon,
    }: {
        children: React.ReactNode;
        leftIcon?: string;
        onClick?: () => void;
        rightIcon?: string;
    }) =>
        React.createElement(
            'button',
            {
                'data-left-icon': leftIcon,
                'data-right-icon': rightIcon,
                onClick,
                type: 'button',
            },
            children,
        );
    ContextMenu.Submenu = ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', { 'data-role': 'submenu' }, children);
    ContextMenu.SubmenuTarget = ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', { 'data-role': 'submenu-target' }, children);
    ContextMenu.SubmenuContent = ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', { 'data-role': 'submenu-content' }, children);
    return { ContextMenu };
});

vi.mock('/@/shared/components/checkbox/checkbox', () => ({
    Checkbox: () => React.createElement('input', { type: 'checkbox' }),
}));
vi.mock('/@/shared/components/confirm-modal/confirm-modal', () => ({
    ConfirmModal: ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children),
}));
vi.mock('/@/shared/components/icon/icon', () => ({
    Icon: ({ icon }: { icon: string }) => React.createElement('span', { 'data-icon': icon }, icon),
}));
vi.mock('/@/shared/components/action-icon/action-icon', () => ({
    ActionIcon: ({ icon, onClick }: { icon: string; onClick?: () => void }) =>
        React.createElement('button', { 'data-icon-btn': icon, onClick, type: 'button' }, icon),
}));
vi.mock('/@/shared/components/box/box', () => ({
    Box: ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children),
}));
vi.mock('/@/shared/components/drag-drop-zone/drag-drop-zone', () => ({
    DragDropZone: ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children),
}));
vi.mock('/@/shared/components/file-button/file-button', () => ({
    FileButton: ({ children }: { children: (props: { onClick: () => void }) => React.ReactNode }) =>
        React.createElement(React.Fragment, null, children({ onClick: vi.fn() })),
}));
vi.mock('/@/shared/components/flex/flex', () => ({
    Flex: ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children),
}));
vi.mock('/@/shared/components/group/group', () => ({
    Group: ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', { 'data-role': 'group' }, children),
}));
vi.mock('/@/shared/components/modal/model-shared', () => ({
    ModalButton: ({ children }: { children: React.ReactNode }) =>
        React.createElement('button', { type: 'button' }, children),
}));
vi.mock('/@/shared/components/select/select', () => ({
    Select: () => React.createElement('select'),
}));
vi.mock('/@/shared/components/stack/stack', () => ({
    Stack: ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children),
}));
vi.mock('/@/shared/components/switch/switch', () => ({
    Switch: () => React.createElement('input', { type: 'checkbox' }),
}));
vi.mock('/@/shared/components/textarea/textarea', () => ({
    Textarea: () => React.createElement('textarea'),
}));
vi.mock('/@/shared/hooks/use-form', () => ({
    useForm: () => ({ getInputProps: () => ({}), onSubmit: vi.fn(), values: {} }),
}));
vi.mock('/@/shared/components/rating/rating', () => ({
    Rating: () => React.createElement('div', { 'data-widget': 'rating' }),
}));
vi.mock('/@/shared/components/skeleton/skeleton', () => ({
    Skeleton: () => React.createElement('div'),
}));
vi.mock('/@/shared/components/spinner/spinner', () => ({
    Spinner: () => React.createElement('div', { 'data-widget': 'spinner' }),
}));
vi.mock('/@/shared/components/text/text', () => ({
    Text: ({ children }: { children: React.ReactNode }) =>
        React.createElement('span', null, children),
}));
vi.mock('/@/shared/components/text-input/text-input', () => ({
    TextInput: () => React.createElement('input'),
}));
vi.mock('/@/shared/components/toast/toast', () => ({
    toast: {
        error: vi.fn(),
        info: vi.fn(),
        success: vi.fn(),
    },
}));
vi.mock('/@/shared/components/tooltip/tooltip', () => ({
    Tooltip: ({ children }: { children: React.ReactNode }) =>
        React.createElement('div', null, children),
}));

vi.mock(
    '/@/renderer/features/context-menu/actions/play-action',
    async () => import('../src/renderer/features/context-menu/actions/play-action'),
);
vi.mock('/@/renderer/features/context-menu/actions/play-artist-radio-action', () => ({
    PlayArtistRadioAction: () =>
        React.createElement('div', { 'data-action': 'PlayArtistRadioAction' }),
}));
vi.mock(
    '/@/renderer/features/context-menu/actions/set-favorite-action',
    async () => import('../src/renderer/features/context-menu/actions/set-favorite-action'),
);
vi.mock('/@/renderer/features/context-menu/actions/download-action', () => ({
    DownloadAction: () => React.createElement('div', { 'data-action': 'DownloadAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/get-info-action', () => ({
    GetInfoAction: () => React.createElement('div', { 'data-action': 'GetInfoAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/edit-playlist-action', () => ({
    EditPlaylistAction: () => React.createElement('div', { 'data-action': 'EditPlaylistAction' }),
}));
vi.mock('/@/renderer/features/context-menu/actions/delete-playlist-action', () => ({
    DeletePlaylistAction: () =>
        React.createElement('div', { 'data-action': 'DeletePlaylistAction' }),
}));
vi.mock(
    '/@/renderer/features/context-menu/actions/add-to-playlist-action',
    async () => import('../src/renderer/features/context-menu/actions/add-to-playlist-action'),
);
vi.mock(
    '/@/renderer/features/context-menu/actions/set-rating-action',
    async () => import('../src/renderer/features/context-menu/actions/set-rating-action'),
);
vi.mock(
    '/@/renderer/features/context-menu/actions/share-action',
    async () => import('../src/renderer/features/context-menu/actions/share-action'),
);
vi.mock(
    '/@/renderer/features/context-menu/menus/album-artist-context-menu',
    async () => import('../src/renderer/features/context-menu/menus/album-artist-context-menu'),
);
vi.mock(
    '/@/renderer/features/context-menu/components/context-menu-preview',
    async () => import('../src/renderer/features/context-menu/components/context-menu-preview'),
);

import { AddToPlaylistAction } from '../src/renderer/features/context-menu/actions/add-to-playlist-action';
import { SetRatingAction } from '../src/renderer/features/context-menu/actions/set-rating-action';
import { ShareAction } from '../src/renderer/features/context-menu/actions/share-action';
import { ContextMenuPreview } from '../src/renderer/features/context-menu/components/context-menu-preview';
import { AlbumArtistContextMenu } from '../src/renderer/features/context-menu/menus/album-artist-context-menu';
import { ArtistContextMenu } from '../src/renderer/features/context-menu/menus/artist-context-menu';
import { PlaylistContextMenu } from '../src/renderer/features/context-menu/menus/playlist-context-menu';
import { PlaylistCoverField } from '../src/renderer/features/playlists/components/update-playlist-form';
import { openUpdatePlaylistModal } from '../src/renderer/features/playlists/components/update-playlist-modal';
import { LibraryItem, Playlist } from '../src/shared/types/domain-types';
import { ServerType } from '../src/shared/types/types';

describe('Artist & Playlist Context Menu fixes', () => {
    beforeEach(() => {
        currentPathnameRef.current = '/home';
        currentServerRef.current = {
            id: 'echo-music',
            name: 'Echo Music',
            type: ServerType.SUBSONIC,
            url: 'http://localhost',
        };
        favoriteArtistIdsRef.current = new Set(['UC_swae_lee']);
        showRatingsRef.current = true;
        openContextModalMock.mockReset();
        openModalMock.mockReset();
        navigateMock.mockReset();
    });

    it('renders artist context menus with only Play, Like/Unlike toggle, and Get info (no Artist radio, Add to playlist, or cover/name preview)', () => {
        const swaeLee = {
            _itemType: LibraryItem.ALBUM_ARTIST,
            _serverId: 'echo-music',
            _serverType: ServerType.SUBSONIC,
            albumCount: null,
            biography: null,
            duration: null,
            genres: [],
            id: 'UC_swae_lee',
            imageId: null,
            imageUrl: 'https://img.test/swae-lee.jpg',
            mbz: null,
            name: 'Swae Lee',
            similarArtists: [],
            songCount: null,
            userFavorite: true,
            userRating: null,
        } as any;

        const html = renderToStaticMarkup(
            React.createElement(AlbumArtistContextMenu, {
                items: [swaeLee],
                type: LibraryItem.ALBUM_ARTIST,
            }),
        );

        expect(html).toContain('<button data-left-icon="mediaPlay" type="button">play</button>');
        expect(html).toContain(
            '<button data-left-icon="unfavorite" type="button">removeFromFavorites</button>',
        );
        expect(html).toContain('data-action="GetInfoAction"');
        expect(html).toContain('data-has-bottom="false"');
        expect(html).not.toContain('data-role="submenu"');
        expect(html).not.toContain('data-action="PlayArtistRadioAction"');
        expect(html).not.toContain('addToPlaylist');
        expect(html).not.toContain('data-action="DownloadAction"');
        expect(html).not.toContain('setRating');
        expect(html).not.toContain('shareItem');
        expect(html).not.toContain('Swae Lee');
        expect(html).not.toContain('https://img.test/swae-lee.jpg');
        expect(html).not.toContain('<hr/><hr/>');

        favoriteArtistIdsRef.current = new Set();
        const unlikedArtistHtml = renderToStaticMarkup(
            React.createElement(ArtistContextMenu, {
                items: [{ ...swaeLee, _itemType: LibraryItem.ARTIST, userFavorite: false }],
                type: LibraryItem.ARTIST,
            }),
        );
        expect(unlikedArtistHtml).toContain(
            '<button data-left-icon="favorite" type="button">addToFavorites</button>',
        );
        expect(unlikedArtistHtml).not.toContain('data-action="PlayArtistRadioAction"');
        expect(unlikedArtistHtml).not.toContain('addToPlaylist');
        expect(unlikedArtistHtml).toContain('data-has-bottom="false"');
        expect(unlikedArtistHtml).not.toContain('<hr/><hr/>');
    });

    it('hides SetRating and Share actions on Echo server while keeping them for Subsonic', () => {
        currentServerRef.current = {
            id: 'navidrome-1',
            name: 'Navidrome',
            type: ServerType.SUBSONIC,
            url: 'http://localhost:4533',
        };

        const subsonicRating = renderToStaticMarkup(
            React.createElement(SetRatingAction, {
                ids: ['art-1'],
                itemType: LibraryItem.ALBUM_ARTIST,
            }),
        );
        const subsonicShare = renderToStaticMarkup(
            React.createElement(ShareAction, {
                ids: ['art-1'],
                itemType: LibraryItem.ALBUM_ARTIST,
            }),
        );

        expect(subsonicRating).toContain('data-widget="rating"');
        expect(subsonicShare).toContain('shareItem');

        currentServerRef.current = {
            id: 'echo-music',
            name: 'Echo Music',
            type: ServerType.SUBSONIC,
            url: 'http://localhost',
        };

        const echoRating = renderToStaticMarkup(
            React.createElement(SetRatingAction, {
                ids: ['UC_swae_lee'],
                itemType: LibraryItem.ALBUM_ARTIST,
            }),
        );
        const echoShare = renderToStaticMarkup(
            React.createElement(ShareAction, {
                ids: ['UC_swae_lee'],
                itemType: LibraryItem.ALBUM_ARTIST,
            }),
        );

        expect(echoRating).toBe('');
        expect(echoShare).toBe('');
    });

    it('renders circular artist cover and 4-cover Echo playlist collage inside ContextMenuPreview', () => {
        const artistHtml = renderToStaticMarkup(
            React.createElement(ContextMenuPreview, {
                items: [
                    {
                        _itemType: LibraryItem.ALBUM_ARTIST,
                        _serverId: 'echo-music',
                        id: 'UC_swae_lee',
                        imageUrl: null,
                        name: 'Swae Lee',
                    } as any,
                ],
                itemType: LibraryItem.ALBUM_ARTIST,
            }),
        );

        expect(artistHtml).toContain('src="https://img.test/swae-lee.jpg"');
        expect(artistHtml).toContain('Swae Lee');
        expect(artistHtml).toMatch(/class="[^"]*circle[^"]*"/);

        const collagePlaylistHtml = renderToStaticMarkup(
            React.createElement(ContextMenuPreview, {
                items: [
                    {
                        _itemType: LibraryItem.PLAYLIST,
                        _serverId: 'echo-music',
                        coverCollageUrls: ['1', '2', '3', '4'],
                        id: 'pl_weeknd',
                        imageUrl: null,
                        name: 'The Weeknd',
                    } as any,
                ],
                itemType: LibraryItem.PLAYLIST,
            }),
        );

        expect(collagePlaylistHtml).toContain('data-collage-count="4"');
    });

    it('excludes the source playlist from AddToPlaylistAction target options when adding a playlist', () => {
        const html = renderToStaticMarkup(
            React.createElement(AddToPlaylistAction, {
                items: ['pl_1'],
                itemType: LibraryItem.PLAYLIST,
            }),
        );

        expect(html).not.toContain('Source Playlist');
        expect(html).toContain('Target Playlist');
    });

    it('opens Echo update playlist modal with lg size for image upload and guards DeletePlaylistAction route redirect', async () => {
        await openUpdatePlaylistModal({
            playlist: {
                _itemType: LibraryItem.PLAYLIST,
                _serverId: 'echo-music',
                _serverType: ServerType.SUBSONIC,
                comment: null,
                duration: 120000,
                genres: [],
                id: 'pl_1',
                imageId: null,
                imageUrl: null,
                name: 'My Mix',
                owner: null,
                ownerId: null,
                public: false,
                rules: null,
                size: null,
                songCount: 4,
                sync: null,
            } as Playlist,
        });

        expect(openContextModalMock).toHaveBeenCalledWith(
            expect.objectContaining({
                modal: 'updatePlaylist',
                size: 'lg',
            }),
        );

        const deleteSource = readFileSync(
            join(
                process.cwd(),
                'src/renderer/features/context-menu/actions/delete-playlist-action.tsx',
            ),
            'utf8',
        );
        expect(deleteSource).toContain('useLocation()');
        expect(deleteSource).toContain('viewingDeletedPlaylist');
    });

    it('renders PlaylistContextMenu with only Play, Edit, Delete, and Get Info (no Add to Playlist, cover, or name preview)', () => {
        const html = renderToStaticMarkup(
            React.createElement(PlaylistContextMenu, {
                items: [
                    {
                        _itemType: LibraryItem.PLAYLIST,
                        _serverId: 'echo-music',
                        _serverType: ServerType.SUBSONIC,
                        coverCollageUrls: ['1', '2', '3', '4'],
                        description: null,
                        duration: 180000,
                        genres: [],
                        id: 'pl_weeknd',
                        imageId: null,
                        imageUrl: 'https://img.test/cover.jpg',
                        name: 'The Weeknd',
                        owner: 'echo',
                        ownerId: 'echo-user',
                        public: false,
                        rules: null,
                        size: null,
                        songCount: 4,
                        sync: null,
                    } as Playlist,
                ],
                type: LibraryItem.PLAYLIST,
            }),
        );

        expect(html).toContain('data-left-icon="mediaPlay"');
        expect(html).not.toContain('data-right-icon="arrowRightS"');
        expect(html).not.toContain('data-role="submenu"');
        expect(html).not.toContain('data-role="submenu-content"');
        expect(html).not.toContain('addNext');
        expect(html).not.toContain('addLast');
        expect(html).not.toContain('shuffle');
        expect(html).toContain('data-action="EditPlaylistAction"');
        expect(html).toContain('data-action="DeletePlaylistAction"');
        expect(html).toContain('data-action="GetInfoAction"');
        expect(html).toContain('data-has-bottom="false"');
        expect(html).not.toContain('addToPlaylist');
        expect(html).not.toContain('The Weeknd');
        expect(html).not.toContain('https://img.test/cover.jpg');
        expect(html).not.toContain('<hr/><hr/>');

        const menuCss = readFileSync(
            join(process.cwd(), 'src/shared/components/context-menu/context-menu.module.css'),
            'utf8',
        );
        expect(menuCss).toContain('cursor: pointer;');
    });

    it('renders edit and delete cover icons on playlist cover preview, hides small buttons when no image, and updates hero cover hover icons', () => {
        const emptyCoverHtml = renderToStaticMarkup(
            React.createElement(PlaylistCoverField, {
                onClearPending: vi.fn(),
                onFileSelect: vi.fn(),
                pendingFile: null,
                pendingPreviewUrl: null,
            }),
        );

        expect(emptyCoverHtml).toContain('Choose local image');
        expect(emptyCoverHtml).not.toContain('data-icon-btn="edit"');
        expect(emptyCoverHtml).not.toContain('data-icon-btn="delete"');

        const filledCoverHtml = renderToStaticMarkup(
            React.createElement(PlaylistCoverField, {
                hadUploadedCover: true,
                onClearPending: vi.fn(),
                onFileSelect: vi.fn(),
                onToggleRemoveCover: vi.fn(),
                pendingFile: null,
                pendingPreviewUrl: null,
                playlistImage: {
                    imageId: 'pl_1',
                    imageUrl: 'data:image/png;base64,AAA',
                    uploadedImage: 'data:image/png;base64,AAA',
                },
            }),
        );

        expect(filledCoverHtml).toContain('data-icon-btn="edit"');
        expect(filledCoverHtml).toContain('data-icon-btn="delete"');
        expect(filledCoverHtml).not.toContain('data-icon-btn="uploadImage"');
        expect(filledCoverHtml).not.toContain('Choose local image');

        const echoPlaylistView = readFileSync(
            join(
                process.cwd(),
                'src/renderer/features/playlists/components/echo-playlist-page-view.tsx',
            ),
            'utf8',
        );
        expect(echoPlaylistView).toContain('<Icon icon="edit" size={16} />');
        expect(echoPlaylistView).toContain('<Icon icon="delete" size={16} />');
        expect(echoPlaylistView).toContain('handleDirectCoverDelete');
        expect(echoPlaylistView).not.toContain('heroMoreBtn');

        const headerOverlay = readFileSync(
            join(
                process.cwd(),
                'src/renderer/features/playlists/components/playlist-detail-song-list-header.tsx',
            ),
            'utf8',
        );
        expect(headerOverlay).toContain('icon="edit"');
        expect(headerOverlay).toContain('icon="delete"');
    });
});
