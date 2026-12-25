import { closeModal, openModal } from '@mantine/modals';

import { Button } from '/@/shared/components/button/button';
import { Group } from '/@/shared/components/group/group';
import { Stack } from '/@/shared/components/stack/stack';
import { Text } from '/@/shared/components/text/text';

interface DuplicatePlaylistModalOptions {
    isSingleTrack: boolean;
    onAddAnyway: () => Promise<void> | void;
    onDontAdd?: () => void;
    playlistName?: string;
}

/**
 * Opens a Spotify-style "Already added" confirmation letting the user either
 * keep the playlist unchanged ("Don't add") or add the duplicate tracks anyway.
 */
export function openDuplicatePlaylistConfirmModal({
    isSingleTrack,
    onAddAnyway,
    onDontAdd,
    playlistName,
}: DuplicatePlaylistModalOptions): void {
    const modalId = `duplicate-playlist-confirm-${Date.now()}`;
    const subject = isSingleTrack ? 'This is' : 'Some tracks are';
    const message = playlistName
        ? `${subject} already in your '${playlistName}' playlist.`
        : `${subject} already in the selected playlists.`;

    openModal({
        centered: true,
        children: (
            <Stack gap="lg">
                <Text isMuted size="sm">
                    {message}
                </Text>
                <Group gap="sm" justify="flex-end">
                    <Button
                        onClick={() => {
                            closeModal(modalId);
                            void onAddAnyway();
                        }}
                        radius="xl"
                        variant="subtle"
                    >
                        Add anyway
                    </Button>
                    <Button
                        onClick={() => {
                            closeModal(modalId);
                            onDontAdd?.();
                        }}
                        radius="xl"
                        variant="filled"
                    >
                        Don&apos;t add
                    </Button>
                </Group>
            </Stack>
        ),
        modalId,
        onClose: onDontAdd,
        title: 'Already added',
        withCloseButton: false,
    });
}
