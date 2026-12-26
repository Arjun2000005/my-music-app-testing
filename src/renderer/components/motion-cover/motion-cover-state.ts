export interface MotionCoverSongScope {
    album?: null | string;
    albumArtistName?: null | string;
    albumId?: null | string;
    artistName?: null | string;
    id?: null | string;
    name?: null | string;
}

const SINGLE_ALBUM_RE =
    /^(?:single|singles)$|(?:\(\s*single(?:\s+version)?\s*\)|\[\s*single(?:\s+version)?\s*\]|-\s*single(?:\s*[([][^)\]]*[)\]])?\s*$)/i;

let motionCoversEnabled = false;

export function getMotionCoversEnabled(): boolean {
    return motionCoversEnabled;
}

export function isSingleReleaseAlbum(album?: null | string): boolean {
    const normalized = normalizeScopeText(album);
    return Boolean(normalized) && SINGLE_ALBUM_RE.test(normalized);
}

export function resetMotionCoversForTests(): void {
    motionCoversEnabled = false;
}

export function setMotionCoversEnabledState(next: boolean): boolean {
    if (motionCoversEnabled === next) {
        return false;
    }
    motionCoversEnabled = next;
    return true;
}

/**
 * Keep Animated Cover enabled only while staying on the same song (metadata updates)
 * or advancing to another track inside the same real album. Moving to a different album,
 * standalone track, or single resets Animated Cover back to off.
 */
export function shouldKeepMotionCoverOnTrackChange(
    prevSong?: MotionCoverSongScope | null,
    nextSong?: MotionCoverSongScope | null,
): boolean {
    if (!prevSong || !nextSong) return false;

    const prevTrackId = prevSong.id?.trim() ?? '';
    const nextTrackId = nextSong.id?.trim() ?? '';
    if (prevTrackId && nextTrackId && prevTrackId === nextTrackId) {
        return true;
    }

    if (!isRealAlbumScope(prevSong.album) || !isRealAlbumScope(nextSong.album)) {
        return false;
    }

    const prevAlbumId = getRealAlbumId(prevSong);
    const nextAlbumId = getRealAlbumId(nextSong);
    if (prevAlbumId && nextAlbumId) {
        return prevAlbumId === nextAlbumId;
    }

    if (prevAlbumId || nextAlbumId || prevSong.albumId?.trim() || nextSong.albumId?.trim()) {
        return false;
    }

    const prevAlbum = normalizeScopeText(prevSong.album);
    const nextAlbum = normalizeScopeText(nextSong.album);
    if (!prevAlbum || prevAlbum !== nextAlbum) {
        return false;
    }

    const prevArtist = normalizeScopeText(prevSong.albumArtistName || prevSong.artistName);
    const nextArtist = normalizeScopeText(nextSong.albumArtistName || nextSong.artistName);
    return Boolean(prevArtist) && prevArtist === nextArtist;
}

export function shouldSkipMotionCover(scope: {
    album?: null | string;
    albumId?: null | string;
}): boolean {
    const id = scope.albumId?.trim() ?? '';
    if (id.startsWith('album_')) {
        return true;
    }
    return !isRealAlbumScope(scope.album);
}

function getRealAlbumId(song?: MotionCoverSongScope | null): string {
    const id = song?.albumId?.trim() ?? '';
    if (!id || id.startsWith('album_')) return '';
    return id;
}

function isRealAlbumScope(album?: null | string): boolean {
    const normalized = normalizeScopeText(album);
    if (!normalized || normalized === 'album') return false;
    return !isSingleReleaseAlbum(normalized);
}

function normalizeScopeText(value?: null | string): string {
    return value?.trim().toLowerCase() ?? '';
}
