export const ECHO_SERVER_ID = 'echo-music';

const YOUTUBE_VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const YOUTUBE_HOSTS = new Set([
    'm.youtube.com',
    'music.youtube.com',
    'www.youtube.com',
    'youtu.be',
    'youtube.com',
]);

export interface VideoIdCandidate {
    _serverId?: null | string;
    id?: null | string;
    shareLink?: null | string;
    videoId?: null | string;
}

export function extractYouTubeVideoIdFromShareLink(shareLink: unknown): string | undefined {
    if (typeof shareLink !== 'string') return undefined;
    const raw = shareLink.trim();
    if (!raw) return undefined;

    try {
        const url = new URL(raw);
        const host = url.hostname.toLowerCase();
        if (!YOUTUBE_HOSTS.has(host)) return undefined;

        if (host === 'youtu.be') {
            const seg = url.pathname.split('/').filter(Boolean)[0];
            return isValidYouTubeVideoId(seg) ? seg : undefined;
        }

        const v = url.searchParams.get('v')?.trim();
        if (isValidYouTubeVideoId(v)) return v;

        const parts = url.pathname.split('/').filter(Boolean);
        if (
            parts.length >= 2 &&
            (parts[0] === 'embed' || parts[0] === 'shorts' || parts[0] === 'v')
        ) {
            return isValidYouTubeVideoId(parts[1]) ? parts[1] : undefined;
        }
    } catch {
        return undefined;
    }

    return undefined;
}

export function isValidYouTubeVideoId(value: unknown): value is string {
    return typeof value === 'string' && YOUTUBE_VIDEO_ID_RE.test(value.trim());
}

export function resolveSongVideoId(song: null | undefined | VideoIdCandidate): string | undefined {
    if (!song) return undefined;

    if (isValidYouTubeVideoId(song.videoId)) {
        return song.videoId.trim();
    }

    if (song._serverId === ECHO_SERVER_ID) {
        if (isValidYouTubeVideoId(song.id)) {
            return song.id.trim();
        }
        return extractYouTubeVideoIdFromShareLink(song.shareLink);
    }

    return undefined;
}
