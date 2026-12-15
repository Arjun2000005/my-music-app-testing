import { closeAllModals, openModal } from '@mantine/modals';
import { useQuery, useSuspenseQuery } from '@tanstack/react-query';
import { Suspense, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { generatePath, useLocation, useNavigate, useParams } from 'react-router';

import { getCachedEchoPlaylistDetail } from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import { NativeScrollArea } from '/@/renderer/components/native-scroll-area/native-scroll-area';
import { ListContext, useListContext } from '/@/renderer/context/list-context';
import { playlistsQueries } from '/@/renderer/features/playlists/api/playlists-api';
import { ClientSideSongFilters } from '/@/renderer/features/playlists/components/client-side-song-filters';
import { EchoPlaylistPageView } from '/@/renderer/features/playlists/components/echo-playlist-page-view';
import { PlaylistDetailSongListContent } from '/@/renderer/features/playlists/components/playlist-detail-song-list-content';
import { PlaylistDetailSongListHeader } from '/@/renderer/features/playlists/components/playlist-detail-song-list-header';
import {
    PlaylistQueryEditor,
    PlaylistQueryEditorRef,
} from '/@/renderer/features/playlists/components/playlist-query-editor';
import { SaveAsPlaylistForm } from '/@/renderer/features/playlists/components/save-as-playlist-form';
import { usePlaylistSongListFilters } from '/@/renderer/features/playlists/hooks/use-playlist-song-list-filters';
import { useUpdatePlaylist } from '/@/renderer/features/playlists/mutations/update-playlist-mutation';
import { AnimatedPage } from '/@/renderer/features/shared/components/animated-page';
import { LibraryHeaderBar } from '/@/renderer/features/shared/components/library-header-bar';
import { ListWithSidebarContainer } from '/@/renderer/features/shared/components/list-with-sidebar-container';
import { PageErrorBoundary } from '/@/renderer/features/shared/components/page-error-boundary';
import {
    DetailPageSkeleton,
    FilterSidebarSkeleton,
    MediaRowsSkeleton,
} from '/@/renderer/features/shared/components/page-skeletons';
import { AppRoute } from '/@/renderer/router/routes';
import {
    PlaylistTarget,
    useCurrentServer,
    useCurrentServerId,
    usePageSidebar,
    usePlaylistTarget,
} from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { ConfirmModal } from '/@/shared/components/modal/modal';
import { ScrollArea } from '/@/shared/components/scroll-area/scroll-area';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';
import { toast } from '/@/shared/components/toast/toast';
import { LibraryItem, Playlist, ServerType } from '/@/shared/types/domain-types';
import { ItemListKey } from '/@/shared/types/types';

const EchoPlaylistDetailRouteContent = ({ playlistId }: { playlistId: string }) => {
    const scrollAreaRef = useRef<HTMLDivElement>(null);
    const headerRef = useRef<HTMLDivElement>(null);
    const serverId = useCurrentServerId() || SERVER_ID_ECHO;
    const location = useLocation();
    const locationPlaylist = (location.state as null | { item?: Partial<Playlist> })?.item;
    const seedPlaylist =
        locationPlaylist && locationPlaylist.id === playlistId
            ? (locationPlaylist as Playlist)
            : undefined;

    const detailQuery = useQuery({
        ...playlistsQueries.detail({ query: { id: playlistId }, serverId }),
        initialData: () => getCachedEchoPlaylistDetail(playlistId),
        placeholderData: seedPlaylist,
    });

    const songListQuery = useQuery({
        ...playlistsQueries.songList({ query: { id: playlistId }, serverId }),
    });

    return (
        <AnimatedPage key={`playlist-detail-${playlistId}`}>
            <NativeScrollArea
                pageHeaderProps={{
                    children: (
                        <LibraryHeaderBar>
                            <LibraryHeaderBar.PlayButton
                                ids={[playlistId]}
                                itemType={LibraryItem.PLAYLIST}
                                songs={songListQuery.data?.items}
                                variant="default"
                            />
                            <LibraryHeaderBar.Title>
                                {detailQuery.data?.name}
                            </LibraryHeaderBar.Title>
                        </LibraryHeaderBar>
                    ),
                    offset: 200,
                    target: headerRef,
                }}
                ref={scrollAreaRef}
            >
                <EchoPlaylistPageView
                    headerRef={headerRef as React.Ref<HTMLDivElement>}
                    isLoading={detailQuery.isLoading}
                    isLoadingTracks={songListQuery.isLoading}
                    onRetry={() => {
                        void detailQuery.refetch();
                        void songListQuery.refetch();
                    }}
                    playlist={detailQuery.data}
                    playlistId={playlistId}
                    songs={songListQuery.data?.items || []}
                />
            </NativeScrollArea>
        </AnimatedPage>
    );
};

const PlaylistSongListFiltersSidebar = () => {
    const { t } = useTranslation();
    const { setIsSidebarOpen } = useListContext();
    const { clear } = usePlaylistSongListFilters();

    return (
        <Stack h="100%" style={{ minHeight: 0 }}>
            <Group justify="space-between" pb={0} pl="md" pr="md" pt="md">
                <Text fw={500} size="xl">
                    {t('common.filters')}
                </Text>
                <Group gap="xs">
                    <Button onClick={clear} size="compact-sm" variant="subtle">
                        {t('common.reset')}
                    </Button>
                    {setIsSidebarOpen && (
                        <ActionIcon
                            icon="unpin"
                            onClick={() => setIsSidebarOpen(false)}
                            size="compact-sm"
                            variant="subtle"
                        />
                    )}
                </Group>
            </Group>
            <ScrollArea style={{ flex: 1, minHeight: 0 }}>
                <ClientSideSongFilters />
            </ScrollArea>
        </Stack>
    );
};

const PlaylistDetailSongListRoute = () => {
    const { t } = useTranslation();
    const navigate = useNavigate();
    const { playlistId } = useParams() as { playlistId: string };
    const server = useCurrentServer();

    const detailQuery = useSuspenseQuery({
        ...playlistsQueries.detail({ query: { id: playlistId }, serverId: server?.id }),
    });
    const updatePlaylistMutation = useUpdatePlaylist({});
    const [mode, setMode] = useState<'edit' | 'view'>('view');
    const queryEditorRef = useRef<PlaylistQueryEditorRef>(null);

    const handleSave = (
        filter: Record<string, any>,
        extraFilters: {
            limit?: number;
            limitPercent?: number;
            sortBy?: string[];
            sortOrder?: string;
        },
    ) => {
        if (!detailQuery?.data) return;

        const sortValue =
            extraFilters.sortBy && extraFilters.sortBy.length > 0
                ? extraFilters.sortBy[0]
                : '+dateAdded';

        const rules = {
            ...filter,
            limit: extraFilters.limit ?? undefined,
            limitPercent: extraFilters.limitPercent ?? undefined,
            sort: sortValue,
        };

        updatePlaylistMutation.mutate(
            {
                apiClientProps: { serverId: detailQuery?.data?._serverId },
                body: {
                    comment: detailQuery?.data?.description || '',
                    name: detailQuery?.data?.name,
                    ownerId: detailQuery?.data?.ownerId || '',
                    public: detailQuery?.data?.public || false,
                    queryBuilderRules: rules,
                    sync: detailQuery?.data?.sync || false,
                },
                query: { id: playlistId },
            },
            {
                onSuccess: () => {
                    toast.success({ message: 'Playlist has been saved' });
                    setMode('view');
                },
            },
        );
    };

    const handleSaveAs = (
        filter: Record<string, any>,
        extraFilters: {
            limit?: number;
            limitPercent?: number;
            sortBy?: string[];
            sortOrder?: string;
        },
    ) => {
        if (!detailQuery?.data) return;

        const sortValue =
            extraFilters.sortBy && extraFilters.sortBy.length > 0
                ? extraFilters.sortBy[0]
                : '+dateAdded';

        const rules = {
            ...filter,
            limit: extraFilters.limit ?? undefined,
            limitPercent: extraFilters.limitPercent ?? undefined,
            sort: sortValue,
        };

        openModal({
            children: (
                <SaveAsPlaylistForm
                    body={{
                        comment: detailQuery?.data?.description || '',
                        name: detailQuery?.data?.name,
                        ownerId: detailQuery?.data?.ownerId || '',
                        public: detailQuery?.data?.public || false,
                        queryBuilderRules: rules,
                        sync: detailQuery?.data?.sync || false,
                    }}
                    onCancel={closeAllModals}
                    onSuccess={(data) =>
                        navigate(
                            generatePath(AppRoute.PLAYLISTS_DETAIL_SONGS, {
                                playlistId: data?.id || '',
                            }),
                        )
                    }
                    serverId={detailQuery?.data?._serverId || ''}
                />
            ),
            title: t('common.saveAs'),
        });
    };

    const openSaveAndReplaceModal = () => {
        const payload = queryEditorRef.current?.getFiltersForSave();
        if (!payload) return;

        openModal({
            children: (
                <ConfirmModal
                    onConfirm={() => {
                        handleSave(payload.filter, payload.extraFilters);
                        closeAllModals();
                    }}
                >
                    <Text>{t('common.areYouSure')}</Text>
                </ConfirmModal>
            ),
            title: t('common.saveAndReplace'),
        });
    };

    const isSmartPlaylist = Boolean(
        detailQuery?.data?.rules && server?.type === ServerType.NAVIDROME,
    );

    const playlistTarget = usePlaylistTarget();
    const displayMode: LibraryItem.ALBUM | LibraryItem.SONG =
        playlistTarget === PlaylistTarget.ALBUM ? LibraryItem.ALBUM : LibraryItem.SONG;
    const listKey =
        displayMode === LibraryItem.ALBUM ? ItemListKey.PLAYLIST_ALBUM : ItemListKey.PLAYLIST_SONG;

    const [itemCount, setItemCount] = useState<number | undefined>(undefined);
    const [listData, setListData] = useState<unknown[]>([]);
    const [isSidebarOpen, setIsSidebarOpen] = usePageSidebar(listKey);

    const providerValue = useMemo(() => {
        return {
            customFilters: undefined,
            displayMode,
            id: playlistId,
            isSidebarOpen,
            isSmartPlaylist,
            itemCount,
            listData,
            listKey,
            mode,
            pageKey: listKey,
            setIsSidebarOpen,
            setItemCount,
            setListData,
            setMode,
        };
    }, [
        playlistId,
        isSmartPlaylist,
        displayMode,
        listKey,
        isSidebarOpen,
        itemCount,
        listData,
        mode,
        setIsSidebarOpen,
    ]);

    const isEditingSmartPlaylist = isSmartPlaylist && mode === 'edit';

    const editActions = isEditingSmartPlaylist && (
        <>
            <Button
                leftSection={<Icon icon="save" />}
                onClick={() => {
                    const payload = queryEditorRef.current?.getFiltersForSave();
                    if (payload) handleSaveAs(payload.filter, payload.extraFilters);
                }}
                size="sm"
                variant="subtle"
            >
                {t('common.saveAs')}
            </Button>
            <Button
                leftSection={<Icon color="error" icon="save" />}
                loading={updatePlaylistMutation.isPending}
                onClick={openSaveAndReplaceModal}
                size="sm"
                variant="subtle"
            >
                {t('common.saveAndReplace')}
            </Button>
        </>
    );

    return (
        <AnimatedPage key={`playlist-detail-songList-${playlistId}`}>
            <ListContext.Provider value={providerValue}>
                <PlaylistDetailSongListHeader
                    editActions={editActions}
                    isSmartPlaylist={!!isSmartPlaylist}
                />

                <ListWithSidebarContainer>
                    <ListWithSidebarContainer.SidebarPortal>
                        <Suspense fallback={<FilterSidebarSkeleton />}>
                            <PlaylistSongListFiltersSidebar />
                        </Suspense>
                    </ListWithSidebarContainer.SidebarPortal>
                    <Suspense fallback={<MediaRowsSkeleton count={10} />}>
                        <PlaylistDetailSongListContent />
                    </Suspense>
                </ListWithSidebarContainer>
                {isEditingSmartPlaylist && (
                    <PlaylistQueryEditor
                        detailQuery={detailQuery}
                        playlistId={playlistId}
                        ref={queryEditorRef}
                    />
                )}
            </ListContext.Provider>
        </AnimatedPage>
    );
};

const PlaylistDetailSongListRouteWithBoundary = () => {
    const server = useCurrentServer();
    const { playlistId } = useParams() as { playlistId: string };

    if (!server || server.id === SERVER_ID_ECHO) {
        return (
            <PageErrorBoundary>
                <EchoPlaylistDetailRouteContent
                    key={`echo-playlist-${playlistId}`}
                    playlistId={playlistId}
                />
            </PageErrorBoundary>
        );
    }

    return (
        <PageErrorBoundary>
            <Suspense fallback={<DetailPageSkeleton />} key={`playlist-suspense-${playlistId}`}>
                <PlaylistDetailSongListRoute key={playlistId} />
            </Suspense>
        </PageErrorBoundary>
    );
};

export default PlaylistDetailSongListRouteWithBoundary;
