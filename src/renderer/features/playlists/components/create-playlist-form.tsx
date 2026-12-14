import { t } from 'i18next';
import { MouseEvent, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { cacheEchoSongs } from '/@/renderer/api/echo/echo-controller';
import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import {
    PlaylistQueryBuilder,
    PlaylistQueryBuilderRef,
} from '/@/renderer/features/playlists/components/playlist-query-builder';
import { PlaylistCoverField } from '/@/renderer/features/playlists/components/update-playlist-form';
import { useAddToPlaylist } from '/@/renderer/features/playlists/mutations/add-to-playlist-mutation';
import { useCreatePlaylist } from '/@/renderer/features/playlists/mutations/create-playlist-mutation';
import { useUploadPlaylistImage } from '/@/renderer/features/playlists/mutations/upload-playlist-image-mutation';
import { convertQueryGroupToNDQuery } from '/@/renderer/features/playlists/utils';
import { useCurrentServer } from '/@/renderer/store';
import { hasFeature } from '/@/shared/api/utils';
import { Flex } from '/@/shared/components/flex/flex';
import { Group } from '/@/shared/components/group/group';
import { closeAllModals, openModal } from '/@/shared/components/modal/modal';
import { ModalButton } from '/@/shared/components/modal/model-shared';
import { Stack } from '/@/shared/components/stack/stack';
import { Switch } from '/@/shared/components/switch/switch';
import { TextInput } from '/@/shared/components/text-input/text-input';
import { Text } from '/@/shared/components/text/text';
import { Textarea } from '/@/shared/components/textarea/textarea';
import { toast } from '/@/shared/components/toast/toast';
import { useForm } from '/@/shared/hooks/use-form';
import {
    CreatePlaylistBody,
    ServerListItem,
    ServerType,
    Song,
    SongListSort,
} from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';

interface CreatePlaylistFormProps {
    onCancel: () => void;
    songs?: Song[];
}

export const CreatePlaylistForm = ({ onCancel, songs }: CreatePlaylistFormProps) => {
    const { t } = useTranslation();

    const createPlaylistMutation = useCreatePlaylist({});
    const addToPlaylistMutation = useAddToPlaylist({});
    const uploadImageMutation = useUploadPlaylistImage({});

    const server = useCurrentServer();
    const queryBuilderRef = useRef<PlaylistQueryBuilderRef>(null);

    const form = useForm<CreatePlaylistBody>({
        initialValues: {
            comment: '',
            name: '',
            public: false,
            queryBuilderRules: undefined,
        },
    });
    const [isSmartPlaylist, setIsSmartPlaylist] = useState(false);
    const [step, setStep] = useState<1 | 2>(1);
    const [pendingFile, setPendingFile] = useState<File | null>(null);
    const [pendingPreviewUrl, setPendingPreviewUrl] = useState<null | string>(null);
    const [isSaving, setIsSaving] = useState(false);

    useEffect(() => {
        if (!pendingFile) {
            setPendingPreviewUrl(null);
            return;
        }
        const url = URL.createObjectURL(pendingFile);
        setPendingPreviewUrl(url);
        return () => URL.revokeObjectURL(url);
    }, [pendingFile]);

    const isPrefilledPlaylist = !!songs && songs.length > 0;

    const handleSubmit = form.onSubmit(async (values) => {
        if (!server) return;

        // If creating a smart playlist and we're on the first step, advance to step 2
        // to configure the query instead of submitting immediately.
        if (isSmartPlaylist && step === 1) {
            setStep(2);
            return;
        }

        const smartPlaylist = queryBuilderRef.current?.getFilters();

        // New syntax: sortBy is now a single string with comma-separated fields and +/- prefix
        // e.g., "+album,-year" means sort by album ascending, then year descending
        const sortValue =
            isSmartPlaylist && smartPlaylist?.extraFilters?.sortBy?.[0]
                ? smartPlaylist.extraFilters.sortBy[0]
                : undefined;

        const rules =
            isSmartPlaylist && smartPlaylist?.filters
                ? {
                      ...convertQueryGroupToNDQuery(smartPlaylist.filters),
                      limit: smartPlaylist.extraFilters.limit,
                      limitPercent: smartPlaylist.extraFilters.limitPercent,
                      // order field is now optional - sort direction is embedded in sort field
                      sort: sortValue || '+dateAdded',
                  }
                : undefined;

        setIsSaving(true);
        try {
            const data = await createPlaylistMutation.mutateAsync({
                apiClientProps: { serverId: server.id },
                body: {
                    ...values,
                    comment: values.comment?.trim() || undefined,
                    name: values.name.trim(),
                    ...(rules ? { queryBuilderRules: rules } : {}),
                },
            });

            if (pendingFile && data?.id) {
                try {
                    const buffer = await pendingFile.arrayBuffer();
                    await uploadImageMutation.mutateAsync({
                        apiClientProps: { serverId: server.id },
                        body: { image: new Uint8Array(buffer) },
                        query: { id: data.id },
                    });
                } catch (uploadErr: any) {
                    toast.error({
                        message: uploadErr?.message,
                        title: t('error.genericError'),
                    });
                }
            }

            if (songs && songs.length > 0 && data?.id) {
                cacheEchoSongs(songs);
                await addToPlaylistMutation.mutateAsync({
                    apiClientProps: { serverId: server.id },
                    body: { songId: songs.map((song) => song.id) },
                    query: { id: data.id },
                });
            }

            toast.success({
                message: t('form.createPlaylist.success'),
            });

            onCancel();
        } catch (err: any) {
            toast.error({
                message: err?.message,
                title: t('error.genericError'),
            });
        } finally {
            setIsSaving(false);
        }
    });

    const isPublicDisplayed = hasFeature(server, ServerFeature.PUBLIC_PLAYLIST);
    const isCoverImageDisplayed =
        hasFeature(server, ServerFeature.PLAYLIST_IMAGE_UPLOAD) || server?.id === SERVER_ID_ECHO;
    const isDescriptionDisplayed =
        !server?.type ||
        server.type === ServerType.NAVIDROME ||
        server.type === ServerType.SUBSONIC ||
        server.id === SERVER_ID_ECHO;
    const isSubmitDisabled = !form.values.name.trim() || isSaving;

    const mainFields = (
        <>
            <TextInput
                data-autofocus
                label={t('form.createPlaylist.input', {
                    context: 'name',
                })}
                required
                {...form.getInputProps('name')}
            />
            {isDescriptionDisplayed && (
                <Textarea
                    autosize
                    label={t('form.createPlaylist.input', {
                        context: 'description',
                    })}
                    minRows={3}
                    placeholder={t('common.optional', 'Optional')}
                    {...form.getInputProps('comment')}
                />
            )}
            <Group>
                {isPublicDisplayed && (
                    <Switch
                        label={t('form.createPlaylist.input', {
                            context: 'public',
                        })}
                        {...form.getInputProps('public', {
                            type: 'checkbox',
                        })}
                    />
                )}
                {server?.type === ServerType.NAVIDROME &&
                    hasFeature(server, ServerFeature.PLAYLISTS_SMART) &&
                    !isPrefilledPlaylist && (
                        <Switch
                            checked={isSmartPlaylist}
                            label="Is smart playlist?"
                            onChange={(e) => {
                                const next = e.currentTarget.checked;
                                setIsSmartPlaylist(next);
                                if (!next) {
                                    setStep(1);
                                }
                            }}
                        />
                    )}
            </Group>
        </>
    );

    return (
        <form onSubmit={handleSubmit}>
            <Stack>
                {step === 1 &&
                    (isCoverImageDisplayed ? (
                        <Flex align="flex-start" gap="lg" wrap="wrap">
                            <PlaylistCoverField
                                onClearPending={() => setPendingFile(null)}
                                onFileSelect={(file) => {
                                    if (!file) return;
                                    setPendingFile(file);
                                }}
                                pendingFile={pendingFile}
                                pendingPreviewUrl={pendingPreviewUrl}
                                size={172}
                            />
                            <Stack gap="sm" style={{ flex: '1 1 220px', minWidth: 0 }}>
                                {mainFields}
                            </Stack>
                        </Flex>
                    ) : (
                        mainFields
                    ))}

                {isSmartPlaylist && step === 2 && (
                    <Stack pt="1rem">
                        <Text>Query Editor</Text>
                        <PlaylistQueryBuilder
                            limit={undefined}
                            query={undefined}
                            ref={queryBuilderRef}
                            sortBy={[SongListSort.ALBUM]}
                            sortOrder="asc"
                        />
                    </Stack>
                )}

                <Group justify="flex-end">
                    {isSmartPlaylist && step === 2 && (
                        <ModalButton onClick={() => setStep(1)} px="2xl" uppercase variant="subtle">
                            Back
                        </ModalButton>
                    )}
                    <ModalButton
                        disabled={isSaving}
                        onClick={onCancel}
                        px="2xl"
                        uppercase
                        variant="subtle"
                    >
                        {t('common.cancel')}
                    </ModalButton>
                    <ModalButton
                        disabled={isSubmitDisabled}
                        loading={isSaving}
                        type="submit"
                        variant="filled"
                    >
                        {isSmartPlaylist && step === 1 ? t('common.confirm') : t('common.create')}
                    </ModalButton>
                </Group>
            </Stack>
        </form>
    );
};

const getCreateModalSize = (server?: ServerListItem) => {
    if (server?.type === ServerType.NAVIDROME) return 'xl';
    if (
        hasFeature(server ?? null, ServerFeature.PLAYLIST_IMAGE_UPLOAD) ||
        !server ||
        server.id === SERVER_ID_ECHO
    ) {
        return 'lg';
    }
    return 'sm';
};

export const openCreatePlaylistModal = (
    server?: ServerListItem,
    e?: MouseEvent<HTMLButtonElement>,
) => {
    e?.stopPropagation();

    openModal({
        children: <CreatePlaylistForm onCancel={() => closeAllModals()} />,
        size: getCreateModalSize(server),
        title: t('form.createPlaylist.title'),
    });
};

export const openCreatePrefilledPlaylistModal = (
    server?: ServerListItem,
    songs?: Song[],
    e?: MouseEvent<HTMLButtonElement>,
) => {
    e?.stopPropagation();

    openModal({
        children: <CreatePlaylistForm onCancel={() => closeAllModals()} songs={songs} />,
        size: getCreateModalSize(server),
        title: t('form.createPrefilledPlaylist.title'),
    });
};
