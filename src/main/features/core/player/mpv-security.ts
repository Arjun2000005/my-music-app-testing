import fsSync from 'node:fs';
import path from 'node:path';

const ALLOWED_MPV_PREFIXES = [
    '--af=',
    '--ad=',
    '--ao=',
    '--audio-buffer=',
    '--audio-channels=',
    '--audio-delay=',
    '--audio-device=',
    '--audio-exclusive=',
    '--audio-format=',
    '--audio-normalize-downmix=',
    '--audio-pitch-correction=',
    '--audio-samplerate=',
    '--audio-spdif=',
    '--cache=',
    '--cache-secs=',
    '--demuxer-max-back-bytes=',
    '--demuxer-max-bytes=',
    '--demuxer-readahead-secs=',
    '--gapless-audio=',
    '--hr-seek=',
    '--mute=',
    '--network-timeout=',
    '--prefetch-playlist=',
    '--replaygain=',
    '--replaygain-clip=',
    '--replaygain-fallback=',
    '--replaygain-preamp=',
    '--stream-lavf-o=',
    '--volume=',
    '--volume-max=',
];

const ALLOWED_MPV_EXACT_FLAGS = new Set([
    '--audio-exclusive',
    '--audio-normalize-downmix',
    '--audio-pitch-correction',
    '--cache',
    '--gapless-audio',
    '--hr-seek',
    '--mute',
    '--prefetch-playlist',
    '--replaygain-clip',
]);

const BLOCKED_MPV_PREFIXES = [
    '--ao-pcm-file',
    '--config',
    '--dump-stats',
    '--include',
    '--input-',
    '--load-scripts',
    '--log-file',
    '--run-command',
    '--screenshot-',
    '--script',
    '--scripts',
    '--vo',
    '--ytdl',
];

const MPV_BINARY_NAME_RE = /^mpv(\.exe)?$/i;

export function isValidMpvBinaryPath(candidate: unknown): candidate is string {
    if (typeof candidate !== 'string' || !candidate.trim() || candidate.includes('\0')) {
        return false;
    }
    const trimmed = candidate.trim();
    const baseName = path.basename(trimmed);
    if (!MPV_BINARY_NAME_RE.test(baseName)) {
        return false;
    }
    try {
        const real = fsSync.realpathSync(trimmed);
        const realBase = path.basename(real);
        if (!MPV_BINARY_NAME_RE.test(realBase)) {
            return false;
        }
        return fsSync.statSync(real).isFile();
    } catch {
        return false;
    }
}

export function sanitizeMpvExtraParameters(rawParameters: unknown): {
    dropped: string[];
    params: string[];
} {
    if (!Array.isArray(rawParameters)) {
        return { dropped: [], params: [] };
    }

    const params: string[] = [];
    const dropped: string[] = [];

    for (const raw of rawParameters) {
        if (typeof raw !== 'string') {
            dropped.push(String(raw));
            continue;
        }
        const trimmed = raw.trim();
        if (!trimmed) {
            continue;
        }
        if (
            trimmed.includes('\0') ||
            trimmed.includes('\n') ||
            trimmed.includes('\r') ||
            !trimmed.startsWith('--')
        ) {
            dropped.push(trimmed);
            continue;
        }

        const lower = trimmed.toLowerCase();
        if (BLOCKED_MPV_PREFIXES.some((prefix) => lower.startsWith(prefix))) {
            dropped.push(trimmed);
            continue;
        }

        if (
            ALLOWED_MPV_EXACT_FLAGS.has(lower) ||
            ALLOWED_MPV_PREFIXES.some((prefix) => lower.startsWith(prefix))
        ) {
            params.push(trimmed);
        } else {
            dropped.push(trimmed);
        }
    }

    return { dropped, params };
}
