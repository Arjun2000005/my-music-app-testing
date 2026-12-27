export interface GlobalShortcutEntry {
    allowGlobal: boolean;
    hotkey: string;
    isGlobal: boolean;
}

const VALID_PLAYER_STATUS = new Set<string>(['paused', 'playing', 'stopped']);
const VALID_PLAYER_REPEAT = new Set<string>(['all', 'none', 'one']);
const MAX_SHORTCUT_ENTRIES = 128;
const MAX_HOTKEY_LENGTH = 128;
const MAX_DEVICE_ID_LENGTH = 256;

export function isValidPlayerRepeat(value: unknown): value is 'all' | 'none' | 'one' {
    return typeof value === 'string' && VALID_PLAYER_REPEAT.has(value);
}

export function isValidPlayerStatus(value: unknown): value is 'paused' | 'playing' | 'stopped' {
    return typeof value === 'string' && VALID_PLAYER_STATUS.has(value);
}

export function validateDlnaGroupMutePayload(
    payload: unknown,
): null | { deviceId: string; muted: boolean } {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
        return null;
    }
    const { deviceId, muted } = payload as Record<string, unknown>;
    if (
        typeof deviceId !== 'string' ||
        !deviceId.trim() ||
        deviceId.length > MAX_DEVICE_ID_LENGTH ||
        deviceId.includes('\0') ||
        typeof muted !== 'boolean'
    ) {
        return null;
    }
    return { deviceId, muted };
}

export function validateGlobalShortcutsPayload(
    raw: unknown,
    allowedKeys: ReadonlySet<string>,
): null | Record<string, GlobalShortcutEntry> {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return null;
    }
    const keys = Object.keys(raw);
    if (keys.length > MAX_SHORTCUT_ENTRIES) {
        return null;
    }

    const sanitized: Record<string, GlobalShortcutEntry> = {};
    for (const key of keys) {
        if (!allowedKeys.has(key)) {
            continue;
        }
        const entry = (raw as Record<string, unknown>)[key];
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
            continue;
        }
        const { allowGlobal, hotkey, isGlobal } = entry as Record<string, unknown>;
        if (
            typeof hotkey !== 'string' ||
            hotkey.length > MAX_HOTKEY_LENGTH ||
            hotkey.includes('\0') ||
            hotkey.includes('\n') ||
            hotkey.includes('\r')
        ) {
            continue;
        }
        sanitized[key] = {
            allowGlobal: Boolean(allowGlobal),
            hotkey,
            isGlobal: Boolean(isGlobal),
        };
    }

    return sanitized;
}
