import { z } from 'zod';

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

export const WRITABLE_SETTINGS_SCHEMA: Record<string, z.ZodTypeAny> = {
    betterLyricsApiKey: z.string().max(1024),
    customYouLyPlusUrl: z.string().max(2048),
    disable_auto_updates: z.boolean(),
    enableNeteaseTranslation: z.boolean(),
    global_media_hotkeys: z.boolean(),
    local_font_path: z.string().max(4096),
    lyrics: z.array(z.string().max(128)).max(64),
    lyricsLocalOnly: z.boolean(),
    mediaSession: z.boolean(),
    motionCoverCacheMaxMb: z.number().finite().min(0).max(100_000),
    mpv_path: z.string().max(4096),
    password_store: z.enum([
        'gnome-libsecret',
        'gnome_libsecret',
        'kwallet',
        'kwallet5',
        'kwallet6',
    ]),
    paxsenixApiKey: z.string().max(1024),
    playbackType: z.enum(['dlna', 'jukebox', 'local', 'web']),
    resume: z.boolean(),
    spicyLyricsApiKey: z.string().max(1024),
    visualizer_system_audio_consent_granted: z.boolean(),
    window_enable_tray: z.boolean(),
    window_exit_to_tray: z.boolean(),
    window_minimize_to_tray: z.boolean(),
    window_prevent_sleep_on_playback: z.boolean(),
    window_prevent_suspend_on_playback: z.boolean(),
    window_start_minimized: z.boolean(),
    window_window_bar_style: z.enum(['linux', 'macos', 'web', 'windows']),
};

export const READABLE_SETTINGS_KEYS = new Set<string>([
    'maximized',
    ...Object.keys(WRITABLE_SETTINGS_SCHEMA),
]);

export function isReadableSettingsKey(key: unknown): key is string {
    return isSafeSettingsKey(key) && READABLE_SETTINGS_KEYS.has(key);
}

export function isSafeServerId(serverId: unknown): serverId is string {
    if (typeof serverId !== 'string' || !serverId || serverId.length > 256) {
        return false;
    }
    return !DANGEROUS_KEYS.has(serverId) && !serverId.includes('\0');
}

export function isSafeSettingsKey(key: unknown): key is string {
    if (typeof key !== 'string' || !key || key.includes('.') || key.includes('\0')) {
        return false;
    }
    return !DANGEROUS_KEYS.has(key);
}

export function validateWritableSetting(
    key: unknown,
    value: unknown,
): { ok: false; reason: string } | { ok: true; value: unknown } {
    if (!isSafeSettingsKey(key)) {
        return { ok: false, reason: 'Unsafe or invalid settings key' };
    }
    const schema = Object.prototype.hasOwnProperty.call(WRITABLE_SETTINGS_SCHEMA, key)
        ? WRITABLE_SETTINGS_SCHEMA[key]
        : undefined;
    if (!schema) {
        return { ok: false, reason: `Settings key is not writable from renderer: ${key}` };
    }
    if (value === undefined || value === null) {
        return { ok: true, value: undefined };
    }
    const parsed = schema.safeParse(value);
    if (!parsed.success) {
        return { ok: false, reason: `Invalid value for settings key: ${key}` };
    }
    return { ok: true, value: parsed.data };
}
