import { ipcRenderer } from 'electron';

export const ALLOWED_SEND_CHANNELS = new Set<string>([
    'logger-set-level',
    'set-global-shortcuts',
    'update-playback',
    'update-private-mode',
    'update-repeat',
    'update-shuffle',
    'update-sidebar-collapsed',
]);

export const ALLOWED_RECEIVE_CHANNELS = new Set<string>([
    'custom-font-error',
    'mpris-request-toggle-repeat',
    'mpris-request-toggle-shuffle',
    'renderer-mpv-reconnect',
    'renderer-open-command-palette',
    'renderer-open-create-playlist',
    'renderer-open-manage-servers',
    'renderer-open-release-notes',
    'renderer-open-settings',
    'renderer-player-auto-next',
    'renderer-player-error',
    'renderer-player-next',
    'renderer-player-pause',
    'renderer-player-play',
    'renderer-player-play-pause',
    'renderer-player-previous',
    'renderer-player-skip-backward',
    'renderer-player-skip-forward',
    'renderer-player-stop',
    'renderer-player-toggle-repeat',
    'renderer-player-toggle-shuffle',
    'renderer-player-track-ended',
    'renderer-player-volume-down',
    'renderer-player-volume-mute',
    'renderer-player-volume-up',
    'renderer-toggle-private-mode',
    'renderer-toggle-sidebar',
    'request-add-to-playlist',
    'request-albums',
    'request-clear-queue',
    'request-favorite',
    'request-play-album',
    'request-play-playlist',
    'request-play-radio',
    'request-play-track',
    'request-play-track-radio',
    'request-playlists',
    'request-position',
    'request-queue-jump',
    'request-radio',
    'request-rating',
    'request-remove-from-queue',
    'request-reorder-queue',
    'request-seek',
    'request-tracks',
    'request-volume',
]);

const removeAllListeners = (channel: string) => {
    if (!ALLOWED_RECEIVE_CHANNELS.has(channel)) {
        console.warn(`Blocked ipc.removeAllListeners on disallowed channel: ${channel}`);
        return;
    }
    ipcRenderer.removeAllListeners(channel);
};

const send = (channel: string, ...args: any[]) => {
    if (!ALLOWED_SEND_CHANNELS.has(channel)) {
        console.warn(`Blocked ipc.send on disallowed channel: ${channel}`);
        return;
    }
    ipcRenderer.send(channel, ...args);
};

const removeListener = (channel: string, listener: (event: any, ...args: any[]) => void) => {
    if (!ALLOWED_RECEIVE_CHANNELS.has(channel)) {
        console.warn(`Blocked ipc.removeListener on disallowed channel: ${channel}`);
        return;
    }
    ipcRenderer.removeListener(channel, listener);
};

export const ipc = {
    removeAllListeners,
    removeListener,
    send,
};

export type Ipc = typeof ipc;
