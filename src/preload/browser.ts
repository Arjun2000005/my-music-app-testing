import { ipcRenderer } from 'electron';

const exit = () => {
    ipcRenderer.send('window-close');
};

const maximize = () => {
    ipcRenderer.send('window-maximize');
};

const minimize = () => {
    ipcRenderer.send('window-minimize');
};

const unmaximize = () => {
    ipcRenderer.send('window-unmaximize');
};

const isFullScreen = (): Promise<boolean> => {
    return ipcRenderer.invoke('window-is-fullscreen');
};

const setFullScreen = (fullScreen: boolean) => {
    ipcRenderer.send('window-set-fullscreen', fullScreen);
};

const setFullScreenAsync = (fullScreen: boolean): Promise<boolean> => {
    return ipcRenderer.invoke('window-set-fullscreen-sync', fullScreen);
};

const quit = () => {
    ipcRenderer.send('window-quit');
};

const devtools = () => {
    ipcRenderer.send('window-dev-tools');
};

const clearCache = (): Promise<void> => {
    return ipcRenderer.invoke('window-clear-cache');
};

const onExternalExitFullScreen = (callback: () => void): (() => void) => {
    const listener = () => callback();
    ipcRenderer.on('window-external-exit-fullscreen', listener);
    return () => {
        ipcRenderer.removeListener('window-external-exit-fullscreen', listener);
    };
};

export const browser = {
    clearCache,
    devtools,
    exit,
    isFullScreen,
    maximize,
    minimize,
    onExternalExitFullScreen,
    quit,
    setFullScreen,
    setFullScreenAsync,
    unmaximize,
};

export type Browser = typeof browser;
