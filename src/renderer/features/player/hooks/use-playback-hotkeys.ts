import { useEffect, useMemo } from 'react';

import { HotkeyItem, useHotkeys } from '/@/renderer/hooks/use-hotkeys';
import { useAppStore, useHotkeySettings, usePlayerStore } from '/@/renderer/store';

export const isEditableOrMenuTarget = (target: EventTarget | null) => {
    if (!(target instanceof Element)) return false;
    const tag = target.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
    if ((target as HTMLElement).isContentEditable || target.closest('[contenteditable="true"]')) {
        return true;
    }
    return Boolean(target.closest('[role="menu"], [role="listbox"]'));
};

export const createSpacePlayPauseHandler =
    (onTogglePlayPause: () => void) =>
    (
        event: Pick<
            KeyboardEvent,
            | 'altKey'
            | 'code'
            | 'ctrlKey'
            | 'metaKey'
            | 'preventDefault'
            | 'repeat'
            | 'shiftKey'
            | 'stopPropagation'
            | 'target'
            | 'type'
        >,
    ) => {
        if (event.code !== 'Space') return;
        if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
        if (isEditableOrMenuTarget(event.target)) return;

        event.preventDefault();
        event.stopPropagation();

        if (event.type === 'keydown' && !event.repeat) {
            onTogglePlayPause();
        }
    };

export const usePlaybackHotkeys = () => {
    const { bindings } = useHotkeySettings();
    const commandPaletteOpened = useAppStore((state) => state.commandPalette.opened);

    const playPauseBinding = bindings.playPause;
    const isPlainSpacePlayPause =
        !playPauseBinding.isGlobal && playPauseBinding.hotkey.trim().toLowerCase() === 'space';

    const playbackHotkeysItems = useMemo(() => {
        const hotkeyItems: HotkeyItem[] = [];

        const bindingHandlers: Array<{
            binding: (typeof bindings)[keyof typeof bindings];
            handler: () => void;
        }> = [
            { binding: bindings.next, handler: () => usePlayerStore.getState().mediaNext(false) },
            {
                binding: bindings.nextAlbum,
                handler: () => usePlayerStore.getState().mediaNext(true),
            },
            { binding: bindings.pause, handler: () => usePlayerStore.getState().mediaPause() },
            { binding: bindings.play, handler: () => usePlayerStore.getState().mediaPlay() },
            ...(isPlainSpacePlayPause
                ? []
                : [
                      {
                          binding: bindings.playPause,
                          handler: () => usePlayerStore.getState().mediaTogglePlayPause(),
                      },
                  ]),
            {
                binding: bindings.previous,
                handler: () => usePlayerStore.getState().mediaPrevious(false),
            },
            {
                binding: bindings.previousAlbum,
                handler: () => usePlayerStore.getState().mediaPrevious(true),
            },
            {
                binding: bindings.skipBackward,
                handler: () => usePlayerStore.getState().mediaSkipBackward(),
            },
            {
                binding: bindings.skipForward,
                handler: () => usePlayerStore.getState().mediaSkipForward(),
            },
            { binding: bindings.stop, handler: () => usePlayerStore.getState().mediaStop() },
            {
                binding: bindings.toggleRepeat,
                handler: () => usePlayerStore.getState().toggleRepeat(),
            },
            {
                binding: bindings.toggleShuffle,
                handler: () => usePlayerStore.getState().toggleShuffle(),
            },
        ];

        // Filter and map to hotkey items
        bindingHandlers.forEach(({ binding, handler }) => {
            if (!binding.isGlobal && binding.hotkey && binding.hotkey !== '') {
                hotkeyItems.push([binding.hotkey, handler]);
            }
        });

        return hotkeyItems;
    }, [bindings, isPlainSpacePlayPause]);

    useHotkeys(playbackHotkeysItems);

    // Intercept plain Space in capture phase so focused buttons/cards only toggle play/pause
    useEffect(() => {
        if (!isPlainSpacePlayPause || commandPaletteOpened) {
            return undefined;
        }

        const handleSpaceEvent = createSpacePlayPauseHandler(() =>
            usePlayerStore.getState().mediaTogglePlayPause(),
        );

        window.addEventListener('keydown', handleSpaceEvent, true);
        window.addEventListener('keyup', handleSpaceEvent, true);
        return () => {
            window.removeEventListener('keydown', handleSpaceEvent, true);
            window.removeEventListener('keyup', handleSpaceEvent, true);
        };
    }, [commandPaletteOpened, isPlainSpacePlayPause]);
};

export const PlaybackHotkeysHook = () => {
    usePlaybackHotkeys();
    return null;
};
