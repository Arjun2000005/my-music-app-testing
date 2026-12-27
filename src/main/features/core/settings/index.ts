import type { FSWatcher } from 'fs';

import {
    app,
    BrowserWindow,
    dialog,
    ipcMain,
    nativeTheme,
    OpenDialogOptions,
    safeStorage,
    shell,
} from 'electron';
import Store from 'electron-store';
import { copyFileSync, existsSync, promises as fs, watch as fsWatch, unlinkSync } from 'fs';
import { randomUUID } from 'node:crypto';
import os from 'node:os';
import path from 'path';

import packageJson from '../../../../../package.json';

import {
    addLocalRoots,
    clearLocalLibrary,
    getSavedLocalRoots,
    removeLocalRoot,
    removeLocalTrack,
} from '/@/main/backend/services/local-library.service';
import { isLinux, isMacOS, isWindows } from '/@/main/env';
import { isValidMpvBinaryPath } from '/@/main/features/core/player/mpv-security';
import {
    isReadableSettingsKey,
    isSafeServerId,
    validateWritableSetting,
} from '/@/main/features/core/settings/settings-allowlist';
import log, { setDiagnosticsSettingsGetter } from '/@/main/logger';
import { grantDialogPaths } from '/@/main/utils/path-guard';
import { type FeedbackClientMeta } from '/@/shared/types/feedback';
import { Platform, type TitleTheme } from '/@/shared/types/types';

const getFrame = () => {
    const isMacOS = process.platform === 'darwin';

    if (isWindows()) {
        return Platform.WINDOWS;
    }

    if (isMacOS) {
        return Platform.MACOS;
    }

    return Platform.LINUX;
};

const isDevelopment = process.env.NODE_ENV === 'development';

const defaultUserDataPath = app.getPath('userData');
const storePath = isDevelopment
    ? path.normalize(`${defaultUserDataPath}-dev`)
    : path.normalize(defaultUserDataPath);

const CUSTOM_CSS_FILENAME = 'custom.css';
const customCssPath = path.join(storePath, CUSTOM_CSS_FILENAME);
let customCssWatcher: FSWatcher | null = null;
let customCssDebounce: NodeJS.Timeout | null = null;

const readCustomCss = async (): Promise<{ content: string; exists: boolean }> => {
    try {
        const content = await fs.readFile(customCssPath, 'utf8');
        return { content, exists: true };
    } catch (error) {
        const fsError = error as NodeJS.ErrnoException;
        if (fsError.code === 'ENOENT') {
            return { content: '', exists: false };
        }

        log.error('Failed to read custom css file', error);
        return { content: '', exists: false };
    }
};

const notifyCustomCssUpdate = async () => {
    const { content, exists } = await readCustomCss();
    BrowserWindow.getAllWindows().forEach((window) => {
        window.webContents.send('custom-css-updated', {
            content,
            exists,
            path: customCssPath,
        });
    });
};

const scheduleCustomCssUpdate = () => {
    if (customCssDebounce) {
        clearTimeout(customCssDebounce);
    }

    customCssDebounce = setTimeout(() => {
        notifyCustomCssUpdate().catch((error) => {
            log.error('Failed to broadcast custom css update', error);
        });
    }, 100);
};

const startCustomCssWatcher = async () => {
    if (customCssWatcher) return;

    try {
        await fs.mkdir(storePath, { recursive: true });
        customCssWatcher = fsWatch(storePath, (eventType, filename) => {
            if (!filename) return;
            if (filename.toString() !== CUSTOM_CSS_FILENAME) return;

            if (eventType === 'change' || eventType === 'rename') {
                scheduleCustomCssUpdate();
            }
        });
    } catch (error) {
        log.error('Failed to watch custom css file', error);
    }
};

const storeOptions: Store.Options<any> = {
    beforeEachMigration: (_store, context) => {
        log.info(`settings migrate from ${context.fromVersion} → ${context.toVersion}`);
    },
    cwd: storePath,
    defaults: {
        analytics_enabled: true,
        betterLyricsApiKey: '',
        customYouLyPlusUrl: '',
        disable_auto_updates: false,
        enableNeteaseTranslation: false,
        global_media_hotkeys: isMacOS(),
        lyrics: [
            'LocalFile',
            'BiniLyrics',
            'YouLyPlus',
            'BetterLyrics',
            'BetterLyricsQQ',
            'Paxsenix',
            'SpicyLyrics',
            'lrclib.net',
            'KuGou',
            'NetEase',
            'QQMusic',
            'Unison',
            'YouTubeMusic',
            'YouTubeSubtitle',
        ],
        lyricsLocalOnly: false,
        mediaSession: isWindows(),
        motionCoverCacheMaxMb: 250,
        paxsenixApiKey: '',
        playbackType: 'web',
        should_prompt_accessibility: true,
        shown_accessibility_warning: false,
        spicyLyricsApiKey: '',
        visualizer_system_audio_consent_granted: false,
        window_enable_tray: true,
        window_exit_to_tray: false,
        window_minimize_to_tray: false,
        window_start_minimized: false,
        window_window_bar_style: getFrame(),
    },
    migrations: {
        '>=0.21.2': (s) => {
            s.set('window_bar_style', 'linux');
        },
        '>=1.0.0': (s) => {
            s.clear();
        },
        '>=2.0.0': (s) => {
            const lyrics = s.get('lyrics', []) as string[];
            if (Array.isArray(lyrics)) {
                const seen = new Set<string>();
                const deduped = lyrics.filter((provider) => {
                    if (seen.has(provider)) return false;
                    seen.add(provider);
                    return true;
                });
                s.set('lyrics', deduped);
            }
        },
    },
};

function createSafeStore(): Store<any> {
    try {
        return new Store<any>(storeOptions);
    } catch (error) {
        const configPath = path.join(storePath, 'config.json');
        const backupPath = path.join(storePath, `config.json.corrupt-${Date.now()}.bak`);
        try {
            if (existsSync(configPath)) {
                copyFileSync(configPath, backupPath);
                unlinkSync(configPath);
                log.warn('Backed up corrupted settings store and reset to defaults', {
                    backupPath,
                    error,
                });
            }
        } catch (backupError) {
            log.error('Failed to back up corrupted settings store', backupError);
        }
        return new Store<any>(storeOptions);
    }
}

export const store = createSafeStore();

const currentAppVersion = app.isPackaged
    ? app.getVersion()
    : packageJson.version || app.getVersion();
const previousRunVersion = store.get('last_run_version') as string | undefined;
if (previousRunVersion && previousRunVersion !== currentAppVersion) {
    log.info('App version updated', { from: previousRunVersion, to: currentAppVersion });
}
if (previousRunVersion !== currentAppVersion) {
    store.set('last_run_version', currentAppVersion);
}

if (isWindows() && !store.get('smtc_default_applied', false)) {
    const currentPlaybackType = store.get('playbackType', 'web');
    const currentMediaSession = store.get('mediaSession', false);
    const currentGlobalHotkeys = store.get('global_media_hotkeys', true);

    if (currentPlaybackType === 'web' && !currentMediaSession && currentGlobalHotkeys) {
        store.set('mediaSession', true);
        store.set('global_media_hotkeys', false);
    }

    store.set('smtc_default_applied', true);
}

if (isLinux() && !store.get('mpris_default_applied', false)) {
    if (store.get('global_media_hotkeys', false)) {
        store.set('global_media_hotkeys', false);
    }
    store.set('mpris_default_applied', true);
}

setDiagnosticsSettingsGetter(() => ({
    path: store.path,
    settings: {
        ignoreCors: store.get('ignore_cors'),
        ignoreSsl: store.get('ignore_ssl'),
        releaseChannel: store.get('release_channel'),
    },
}));

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function formatHostOsMetadata(): { os: string; osVersion: string } {
    const platformLabel =
        process.platform === 'win32'
            ? 'Windows'
            : process.platform === 'darwin'
              ? 'macOS'
              : process.platform === 'linux'
                ? 'Linux'
                : process.platform;
    const osVersion =
        typeof os.version === 'function' ? os.version() || os.release() : os.release();
    return {
        os: `${platformLabel} (${process.platform} ${process.arch})`,
        osVersion: osVersion || os.release(),
    };
}

export function getOrCreateAnonymousInstallId(): string {
    const existing = store.get('anonymous_install_id');
    if (typeof existing === 'string' && UUID_REGEX.test(existing)) {
        return existing;
    }
    const created = randomUUID();
    store.set('anonymous_install_id', created);
    return created;
}

ipcMain.handle('get-feedback-client-meta', (): FeedbackClientMeta => {
    const osMeta = formatHostOsMetadata();
    return {
        appVersion: app.isPackaged ? app.getVersion() : packageJson.version || app.getVersion(),
        installId: getOrCreateAnonymousInstallId(),
        os: osMeta.os,
        osVersion: osMeta.osVersion,
    };
});

ipcMain.handle('settings-get', (_event, data: { property: string }) => {
    if (!isReadableSettingsKey(data?.property)) {
        log.warn('Blocked settings-get for disallowed key', { property: data?.property });
        return undefined;
    }
    return store.get(data.property);
});

const applyValidatedSetting = (property: unknown, value: unknown): boolean => {
    const result = validateWritableSetting(property, value);
    if (!result.ok) {
        log.warn('Blocked settings write', { property, reason: result.reason });
        return false;
    }
    const key = property as string;
    if (result.value === undefined) {
        store.delete(key);
        return true;
    }
    if (key === 'mpv_path' && typeof result.value === 'string' && result.value.trim()) {
        if (!isValidMpvBinaryPath(result.value)) {
            log.warn('Blocked invalid mpv_path setting write');
            return false;
        }
    }
    if (key === 'local_font_path' && typeof result.value === 'string' && result.value.trim()) {
        const fontPath = result.value.trim();
        const ext = path.extname(fontPath).toLowerCase();
        if (
            fontPath.includes('\0') ||
            !['.otf', '.ttf', '.woff', '.woff2'].includes(ext) ||
            !existsSync(fontPath)
        ) {
            log.warn('Blocked invalid local_font_path setting write');
            return false;
        }
    }
    store.set(key, result.value);
    return true;
};

ipcMain.on('settings-set', (__event, data: { property: string; value: any }) => {
    if (!data || typeof data !== 'object') return;
    applyValidatedSetting(data.property, data.value);
});

ipcMain.handle('settings-set-sync', (__event, data: { property: string; value: any }) => {
    if (!data || typeof data !== 'object') return false;
    return applyValidatedSetting(data.property, data.value);
});

ipcMain.handle('settings-set-ignore-cors', (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') return false;
    store.set('ignore_cors', enabled);
    return true;
});

ipcMain.handle('settings-set-ignore-ssl', (_event, enabled: unknown) => {
    if (typeof enabled !== 'boolean') return false;
    store.set('ignore_ssl', enabled);
    return true;
});

ipcMain.handle('password-get', (_event, server: string): null | string => {
    if (!isSafeServerId(server)) {
        return null;
    }
    if (safeStorage.isEncryptionAvailable()) {
        const servers = store.get('server') as Record<string, string> | undefined;

        if (!servers || !Object.prototype.hasOwnProperty.call(servers, server)) {
            return null;
        }

        const encrypted = servers[server];
        if (!encrypted) return null;

        const decrypted = safeStorage.decryptString(Buffer.from(encrypted, 'hex'));
        return decrypted;
    }

    log.warn('Password encryption unavailable', { serverId: server });
    return null;
});

ipcMain.on('password-remove', (_event, server: string) => {
    if (!isSafeServerId(server)) {
        return;
    }
    const passwords = store.get('server', {}) as Record<string, string>;
    if (Object.prototype.hasOwnProperty.call(passwords, server)) {
        delete passwords[server];
    }
    store.set({ server: passwords });
    log.info('Password removed', { serverId: server });
});

ipcMain.handle('password-set', (_event, password: string, server: string) => {
    if (!isSafeServerId(server) || typeof password !== 'string') {
        return false;
    }
    if (safeStorage.isEncryptionAvailable()) {
        const encrypted = safeStorage.encryptString(password);
        const passwords = store.get('server', {}) as Record<string, string>;
        passwords[server] = encrypted.toString('hex');
        store.set({ server: passwords });

        log.info('Password saved', { serverId: server });
        return true;
    }

    log.warn('Password encryption unavailable', { serverId: server });
    return false;
});

const ALLOWED_THEMES = new Set<TitleTheme>(['dark', 'light', 'system']);

ipcMain.on('theme-set', (_event, theme: TitleTheme) => {
    if (!ALLOWED_THEMES.has(theme)) {
        return;
    }
    store.set('theme', theme);
    nativeTheme.themeSource = theme;
});

ipcMain.handle('open-file-selector', async (_event, options: OpenDialogOptions) => {
    const result = await dialog.showOpenDialog({
        ...options,
        properties: ['openFile'],
    });

    if (!result.canceled && result.filePaths.length > 0) {
        grantDialogPaths(result.filePaths);
    }

    return result.filePaths[0] || null;
});

ipcMain.handle('custom-css-get', async () => {
    const { content, exists } = await readCustomCss();
    return {
        content,
        exists,
        path: customCssPath,
    };
});

ipcMain.handle('custom-css-save', async (_event, data: { content: string }) => {
    const content = typeof data?.content === 'string' ? data.content : '';
    await fs.mkdir(storePath, { recursive: true });
    await fs.writeFile(customCssPath, content, 'utf8');
    await notifyCustomCssUpdate();
    return true;
});

ipcMain.handle('custom-css-open-folder', async () => {
    await fs.mkdir(storePath, { recursive: true });
    await shell.openPath(storePath);
    return true;
});

ipcMain.handle('local-get-sources', () => {
    let musicPath = '';
    try {
        musicPath = app.getPath('music');
    } catch {
        musicPath = '';
    }
    return {
        musicPath,
        roots: getSavedLocalRoots(),
    };
});

ipcMain.handle('local-select-folders', async () => {
    const result = await dialog.showOpenDialog({
        properties: ['openDirectory', 'multiSelections'],
    });
    const added = result.canceled ? [] : result.filePaths;
    const roots = added.length > 0 ? await addLocalRoots(added) : getSavedLocalRoots();
    return {
        added,
        canceled: result.canceled,
        roots,
    };
});

ipcMain.handle('local-select-files', async () => {
    const result = await dialog.showOpenDialog({
        filters: [
            {
                extensions: [
                    'mp3',
                    'flac',
                    'wav',
                    'ogg',
                    'm4a',
                    'aac',
                    'opus',
                    'wma',
                    'alac',
                    'aiff',
                    'webm',
                ],
                name: 'Audio Files',
            },
        ],
        properties: ['openFile', 'multiSelections'],
    });
    const added = result.canceled ? [] : result.filePaths;
    const roots = added.length > 0 ? await addLocalRoots(added) : getSavedLocalRoots();
    return {
        added,
        canceled: result.canceled,
        roots,
    };
});

ipcMain.handle('local-add-default-music', async () => {
    let musicPath = '';
    try {
        musicPath = app.getPath('music');
    } catch {
        return { musicPath: '', roots: getSavedLocalRoots() };
    }
    const roots = musicPath ? await addLocalRoots([musicPath]) : getSavedLocalRoots();
    return { musicPath, roots };
});

ipcMain.handle('local-remove-source', async (_event, sourcePath: string) => {
    const roots = sourcePath ? await removeLocalRoot(sourcePath) : getSavedLocalRoots();
    return { roots };
});

ipcMain.handle('local-remove-track', async (_event, pathOrId: string) => {
    return pathOrId ? removeLocalTrack(pathOrId) : { removed: false };
});

ipcMain.handle('local-clear-all', async () => {
    return clearLocalLibrary();
});

app.whenReady()
    .then(() => startCustomCssWatcher())
    .catch((error) => log.error('Failed to start custom css watcher', error));

app.on('before-quit', () => {
    if (customCssWatcher) {
        customCssWatcher.close();
        customCssWatcher = null;
    }

    if (customCssDebounce) {
        clearTimeout(customCssDebounce);
        customCssDebounce = null;
    }
});
