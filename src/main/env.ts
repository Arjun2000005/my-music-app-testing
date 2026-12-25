export const isWindowsStore = () => {
    return Boolean(process.windowsStore);
};

export const disableAutoUpdates = () => {
    return Boolean(process.env['DISABLE_AUTO_UPDATES'] || isWindowsStore());
};

export const isMacOS = () => {
    return process.platform === 'darwin';
};

export const isWindows = () => {
    return process.platform === 'win32';
};

export const isLinux = () => {
    return process.platform === 'linux';
};
