import { ipcRenderer } from 'electron';

import { QueueSong } from '/@/shared/types/domain-types';
import { PlayerRepeat, PlayerStatus } from '/@/shared/types/types';

const updatePosition = (timeSec: number) => {
    ipcRenderer.send('update-position', timeSec);
};

const updateSeek = (timeSec: number) => {
    ipcRenderer.send('update-seek', timeSec);
};

const updateVolume = (volume: number) => {
    ipcRenderer.send('update-volume', volume);
};

const updateStatus = (status: PlayerStatus) => {
    ipcRenderer.send('update-playback', status);
};

const updateRepeat = (repeat: PlayerRepeat) => {
    ipcRenderer.send('update-repeat', repeat);
};

const updateShuffle = (shuffle: boolean) => {
    ipcRenderer.send('update-shuffle', shuffle);
};

const updateLyrics = (lyrics: string) => {
    ipcRenderer.send('update-lyrics', lyrics);
};

const updateSong = (song: QueueSong | undefined, imageUrl?: null | string) => {
    ipcRenderer.send('update-song', song, imageUrl);
};

const requestSeek = (cb: (data: { offset: number }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: { offset: number }) => cb(data);
    ipcRenderer.on('request-seek', listener);
    return () => {
        ipcRenderer.removeListener('request-seek', listener);
    };
};

const requestPosition = (cb: (data: { position: number }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: { position: number }) => cb(data);
    ipcRenderer.on('request-position', listener);
    return () => {
        ipcRenderer.removeListener('request-position', listener);
    };
};

const requestToggleRepeat = (cb: (data: { repeat: PlayerRepeat }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: { repeat: PlayerRepeat }) => cb(data);
    ipcRenderer.on('mpris-request-toggle-repeat', listener);
    return () => {
        ipcRenderer.removeListener('mpris-request-toggle-repeat', listener);
    };
};

const requestToggleShuffle = (cb: (data: { shuffle: boolean }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: { shuffle: boolean }) => cb(data);
    ipcRenderer.on('mpris-request-toggle-shuffle', listener);
    return () => {
        ipcRenderer.removeListener('mpris-request-toggle-shuffle', listener);
    };
};

const requestVolume = (cb: (data: { volume: number }) => void) => {
    const listener = (_: Electron.IpcRendererEvent, data: { volume: number }) => cb(data);
    ipcRenderer.on('request-volume', listener);
    return () => {
        ipcRenderer.removeListener('request-volume', listener);
    };
};

export const mpris = {
    requestPosition,
    requestSeek,
    requestToggleRepeat,
    requestToggleShuffle,
    requestVolume,
    updateLyrics,
    updatePosition,
    updateRepeat,
    updateSeek,
    updateShuffle,
    updateSong,
    updateStatus,
    updateVolume,
};

export type Mpris = typeof mpris;
