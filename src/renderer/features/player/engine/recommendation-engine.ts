import {
    getPlaybackHistorySnapshot,
    getPrimaryArtistName,
    getSongCanonicalIds,
    getSongTrackKey,
    normalizeTextToken,
    PlaybackHistoryEntry,
    PlaybackHistorySnapshot,
} from './playback-history';

import { Song } from '/@/shared/types/domain-types';

export interface RankedRecommendation {
    score: number;
    song: Song;
    source: RecommendationSource;
}

export interface RankRecommendationsInput {
    allowDuplicates?: boolean;
    candidates: TaggedCandidate[];
    count: number;
    excludedIds?: Set<string>;
    historySnapshot?: PlaybackHistorySnapshot;
    queuedSongs: Song[];
    relatedArtistNames?: string[];
    seedSong: Song;
}

export type RecommendationSource =
    | 'artist'
    | 'genre'
    | 'history'
    | 'library'
    | 'next'
    | 'related'
    | 'similar';

export interface TaggedCandidate {
    rankIndex: number;
    song: Song;
    source: RecommendationSource;
}

const SOURCE_BASE_SCORE: Record<RecommendationSource, number> = {
    artist: 24,
    genre: 20,
    history: 12,
    library: 14,
    next: 42,
    related: 36,
    similar: 40,
};

const SOURCE_RANK_DECAY: Record<RecommendationSource, number> = {
    artist: 0.8,
    genre: 0.8,
    history: 0.4,
    library: 0.5,
    next: 1.1,
    related: 1.1,
    similar: 1.1,
};

const isRealAlbumId = (albumId?: null | string): albumId is string => {
    if (!albumId || typeof albumId !== 'string') return false;
    const trimmed = albumId.trim();
    return Boolean(trimmed) && !trimmed.startsWith('album_');
};

const getArtistIdSet = (song: Partial<Song>): Set<string> => {
    const ids = new Set<string>();
    for (const artist of song.artists || []) {
        if (artist?.id && !artist.id.startsWith('artist_')) {
            ids.add(artist.id);
        }
    }
    for (const artist of song.albumArtists || []) {
        if (artist?.id && !artist.id.startsWith('artist_')) {
            ids.add(artist.id);
        }
    }
    return ids;
};

const getArtistNameSet = (song: Partial<Song>): Set<string> => {
    const names = new Set<string>();
    for (const artist of song.artists || []) {
        const clean = normalizeTextToken(artist?.name);
        if (clean) names.add(clean);
    }
    for (const artist of song.albumArtists || []) {
        const clean = normalizeTextToken(artist?.name);
        if (clean) names.add(clean);
    }
    if (names.size === 0 && song.artistName) {
        for (const part of song.artistName.split(/[,&]/)) {
            const clean = normalizeTextToken(part);
            if (clean) names.add(clean);
        }
    }
    return names;
};

const getGenreTokenSet = (song: Partial<Song>): Set<string> => {
    const tokens = new Set<string>();
    for (const genre of song.genres || []) {
        if (genre?.id) tokens.add(genre.id.toLowerCase());
        const clean = normalizeTextToken(genre?.name);
        if (clean) tokens.add(clean);
    }
    return tokens;
};

const lookupHistoryStats = (
    song: Song,
    history: PlaybackHistorySnapshot,
): PlaybackHistoryEntry | undefined => {
    for (const cid of getSongCanonicalIds(song)) {
        if (history.statsById[cid]) {
            return history.statsById[cid];
        }
    }
    const trackKey = getSongTrackKey(song);
    if (trackKey !== '|' && history.statsByKey[trackKey]) {
        return history.statsByKey[trackKey];
    }
    return undefined;
};

export interface ScoreCandidateContext {
    historySnapshot: PlaybackHistorySnapshot;
    lastQueuedArtistKey: string;
    queuedArtistCounts: Map<string, number>;
    recentPlayedIdSet: Set<string>;
    recentPlayedKeySet: Set<string>;
    recentRecommendedIdSet: Set<string>;
    recentRecommendedKeySet: Set<string>;
    relatedArtistNameSet: Set<string>;
    seedAlbumName: string;
    seedArtistIds: Set<string>;
    seedArtistNames: Set<string>;
    seedDurationMs: number;
    seedGenreTokens: Set<string>;
    seedIsVideo: boolean;
    seedSong: Song;
    seedYear: null | number;
}

export const buildScoreCandidateContext = (args: {
    historySnapshot: PlaybackHistorySnapshot;
    queuedSongs: Song[];
    relatedArtistNames?: string[];
    seedSong: Song;
}): ScoreCandidateContext => {
    const { historySnapshot, queuedSongs, relatedArtistNames, seedSong } = args;

    const queuedArtistCounts = new Map<string, number>();
    const recentTail = queuedSongs.slice(-8);
    for (const song of recentTail) {
        const key = normalizeTextToken(getPrimaryArtistName(song));
        if (key) {
            queuedArtistCounts.set(key, (queuedArtistCounts.get(key) ?? 0) + 1);
        }
    }

    const lastQueuedSong = queuedSongs[queuedSongs.length - 1] ?? seedSong;
    const lastQueuedArtistKey = normalizeTextToken(getPrimaryArtistName(lastQueuedSong));

    const relatedArtistNameSet = new Set<string>();
    for (const name of relatedArtistNames ?? []) {
        const clean = normalizeTextToken(name);
        if (clean) relatedArtistNameSet.add(clean);
    }

    return {
        historySnapshot,
        lastQueuedArtistKey,
        queuedArtistCounts,
        recentPlayedIdSet: new Set(historySnapshot.recentPlayedIds),
        recentPlayedKeySet: new Set(historySnapshot.recentPlayedKeys),
        recentRecommendedIdSet: new Set(historySnapshot.recentRecommendedIds),
        recentRecommendedKeySet: new Set(historySnapshot.recentRecommendedKeys),
        relatedArtistNameSet,
        seedAlbumName: normalizeTextToken(seedSong.album),
        seedArtistIds: getArtistIdSet(seedSong),
        seedArtistNames: getArtistNameSet(seedSong),
        seedDurationMs: seedSong.duration || 0,
        seedGenreTokens: getGenreTokenSet(seedSong),
        seedIsVideo: Boolean(seedSong._isVideo),
        seedSong,
        seedYear: seedSong.releaseYear ?? seedSong.originalYear ?? null,
    };
};

export const isCandidateRecentlyUsed = (
    song: Song,
    ctx: Pick<
        ScoreCandidateContext,
        | 'recentPlayedIdSet'
        | 'recentPlayedKeySet'
        | 'recentRecommendedIdSet'
        | 'recentRecommendedKeySet'
    >,
): { recentlyPlayed: boolean; recentlyRecommended: boolean } => {
    const ids = getSongCanonicalIds(song);
    const key = getSongTrackKey(song);

    const recentlyPlayed =
        ids.some((id) => ctx.recentPlayedIdSet.has(id)) ||
        (key !== '|' && ctx.recentPlayedKeySet.has(key));
    const recentlyRecommended =
        ids.some((id) => ctx.recentRecommendedIdSet.has(id)) ||
        (key !== '|' && ctx.recentRecommendedKeySet.has(key));

    return { recentlyPlayed, recentlyRecommended };
};

export const scoreRecommendationCandidate = (
    candidate: TaggedCandidate,
    ctx: ScoreCandidateContext,
): number => {
    const { rankIndex, song, source } = candidate;
    let score =
        SOURCE_BASE_SCORE[source] -
        Math.min(24, Math.max(0, rankIndex) * SOURCE_RANK_DECAY[source]);

    // 1. Artist and collaborator affinity + diversity control
    const candArtistIds = getArtistIdSet(song);
    const candArtistNames = getArtistNameSet(song);
    const primaryArtistKey = normalizeTextToken(getPrimaryArtistName(song));

    let artistMatched = false;
    for (const id of candArtistIds) {
        if (ctx.seedArtistIds.has(id)) {
            artistMatched = true;
            break;
        }
    }
    if (!artistMatched) {
        for (const name of candArtistNames) {
            if (ctx.seedArtistNames.has(name)) {
                artistMatched = true;
                break;
            }
        }
    }

    if (artistMatched) {
        score += 14;
    } else {
        for (const name of candArtistNames) {
            if (ctx.relatedArtistNameSet.has(name)) {
                score += 12;
                break;
            }
        }
    }

    if (primaryArtistKey) {
        const queuedCount = ctx.queuedArtistCounts.get(primaryArtistKey) ?? 0;
        if (queuedCount > 0) {
            score -= queuedCount * 14;
        }
        if (primaryArtistKey === ctx.lastQueuedArtistKey) {
            score -= 18;
        }
    }

    // 2. Same-album nudge: avoid turning single-song radio into sequential album playback
    const sameAlbumId =
        isRealAlbumId(ctx.seedSong.albumId) &&
        isRealAlbumId(song.albumId) &&
        ctx.seedSong.albumId === song.albumId;
    const candAlbumName = normalizeTextToken(song.album);
    const sameAlbumName = Boolean(
        ctx.seedAlbumName && candAlbumName && candAlbumName === ctx.seedAlbumName,
    );
    if (sameAlbumId || sameAlbumName) {
        score -= 6;
    }

    // 3. Genre overlap
    if (ctx.seedGenreTokens.size > 0) {
        const candGenres = getGenreTokenSet(song);
        let genreOverlap = 0;
        for (const token of candGenres) {
            if (ctx.seedGenreTokens.has(token)) {
                genreOverlap++;
            }
        }
        if (genreOverlap > 0) {
            score += 18 + Math.min(6, (genreOverlap - 1) * 3);
        }
    }

    // 4. Track duration and release era compatibility
    const candDurationMs = song.duration || 0;
    if (ctx.seedDurationMs > 0 && candDurationMs > 0) {
        const diffRatio =
            Math.abs(candDurationMs - ctx.seedDurationMs) / Math.max(ctx.seedDurationMs, 60_000);
        if (diffRatio <= 0.35) {
            score += 7;
        } else if (diffRatio <= 0.7) {
            score += 3;
        } else if (
            ctx.seedDurationMs >= 60_000 &&
            ctx.seedDurationMs <= 420_000 &&
            (candDurationMs < 35_000 || candDurationMs > 900_000)
        ) {
            score -= 25;
        }
    }

    const candYear = song.releaseYear ?? song.originalYear ?? null;
    if (ctx.seedYear && candYear) {
        const yearGap = Math.abs(ctx.seedYear - candYear);
        if (yearGap <= 4) score += 5;
        else if (yearGap <= 10) score += 2;
    }

    // 5. Audio/video format consistency
    const candIsVideo = Boolean(song._isVideo);
    if (!ctx.seedIsVideo && candIsVideo) {
        score -= 14;
    } else if (ctx.seedIsVideo && candIsVideo) {
        score += 6;
    }

    // 6. User favorites and historical play/skip signals
    if (song.userFavorite) {
        score += 10;
    }

    const stats = lookupHistoryStats(song, ctx.historySnapshot);
    if (stats) {
        if (stats.skipCount > 0) {
            score -= stats.skipCount * 22;
        }
        if (stats.skipCount === 0 && stats.playedMs > 30_000) {
            score += Math.min(8, Math.log1p(stats.playedMs / 60_000) * 2.5);
        }
    }

    // 7. Recency & recommendation fatigue suppression
    const recency = isCandidateRecentlyUsed(song, ctx);
    if (recency.recentlyPlayed) {
        score -= 90;
    }
    if (recency.recentlyRecommended) {
        score -= 110;
    }

    return score;
};

const pickWithArtistDiversity = (
    sorted: RankedRecommendation[],
    count: number,
    initialLastArtistKey: string,
): RankedRecommendation[] => {
    const remaining = [...sorted];
    const picked: RankedRecommendation[] = [];
    const batchArtistCounts = new Map<string, number>();
    let lastArtistKey = initialLastArtistKey;

    while (picked.length < count && remaining.length > 0) {
        // Prefer the highest-scoring track whose primary artist was not just picked and hasn't clustered.
        let chosenIndex = remaining.findIndex((entry) => {
            const artistKey = normalizeTextToken(getPrimaryArtistName(entry.song));
            if (!artistKey) return true;
            const seenInBatch = batchArtistCounts.get(artistKey) ?? 0;
            return artistKey !== lastArtistKey && seenInBatch < 2;
        });

        // Relax same-artist cap if all remaining candidates belong to the same artist.
        if (chosenIndex === -1) {
            chosenIndex = remaining.findIndex((entry) => {
                const artistKey = normalizeTextToken(getPrimaryArtistName(entry.song));
                return !artistKey || artistKey !== lastArtistKey;
            });
        }

        if (chosenIndex === -1) {
            chosenIndex = 0;
        }

        const [chosen] = remaining.splice(chosenIndex, 1);
        picked.push(chosen);
        const artistKey = normalizeTextToken(getPrimaryArtistName(chosen.song));
        if (artistKey) {
            lastArtistKey = artistKey;
            batchArtistCounts.set(artistKey, (batchArtistCounts.get(artistKey) ?? 0) + 1);
        }
    }

    return picked;
};

export const rankRecommendationCandidates = (
    input: RankRecommendationsInput,
): RankedRecommendation[] => {
    const {
        allowDuplicates = false,
        candidates,
        count,
        excludedIds,
        historySnapshot = getPlaybackHistorySnapshot(),
        queuedSongs,
        relatedArtistNames,
        seedSong,
    } = input;

    if (count <= 0 || candidates.length === 0) {
        return [];
    }

    const hardExcludedIds = new Set<string>(excludedIds ?? []);
    const hardExcludedKeys = new Set<string>();

    for (const cid of getSongCanonicalIds(seedSong)) {
        hardExcludedIds.add(cid);
    }
    const seedKey = getSongTrackKey(seedSong);
    if (seedKey !== '|') {
        hardExcludedKeys.add(seedKey);
    }

    if (!allowDuplicates) {
        for (const qSong of queuedSongs) {
            for (const cid of getSongCanonicalIds(qSong)) {
                hardExcludedIds.add(cid);
            }
            const qKey = getSongTrackKey(qSong);
            if (qKey !== '|') {
                hardExcludedKeys.add(qKey);
            }
        }
    }

    const scoreCtx = buildScoreCandidateContext({
        historySnapshot,
        queuedSongs,
        relatedArtistNames,
        seedSong,
    });

    const dedupedByKey = new Map<string, RankedRecommendation>();
    const idToDedupeKey = new Map<string, string>();

    for (const candidate of candidates) {
        const song = candidate.song;
        if (!song?.id) continue;

        const canonicalIds = getSongCanonicalIds(song);
        const trackKey = getSongTrackKey(song);

        if (canonicalIds.some((id) => hardExcludedIds.has(id))) {
            continue;
        }
        if (trackKey !== '|' && hardExcludedKeys.has(trackKey)) {
            continue;
        }

        const score = scoreRecommendationCandidate(candidate, scoreCtx);

        let existingKey: string | undefined;
        for (const cid of canonicalIds) {
            const match = idToDedupeKey.get(cid);
            if (match) {
                existingKey = match;
                break;
            }
        }
        if (!existingKey && trackKey !== '|' && dedupedByKey.has(trackKey)) {
            existingKey = trackKey;
        }

        const dedupeKey = existingKey || (trackKey !== '|' ? trackKey : canonicalIds[0] || song.id);
        const existing = dedupedByKey.get(dedupeKey);
        if (!existing || score > existing.score) {
            dedupedByKey.set(dedupeKey, {
                score,
                song,
                source: candidate.source,
            });
            for (const cid of canonicalIds) {
                idToDedupeKey.set(cid, dedupeKey);
            }
        }
    }

    const allScored = Array.from(dedupedByKey.values()).sort((a, b) => b.score - a.score);
    const freshPool: RankedRecommendation[] = [];
    const fallbackPool: RankedRecommendation[] = [];

    for (const item of allScored) {
        const recency = isCandidateRecentlyUsed(item.song, scoreCtx);
        if (recency.recentlyPlayed || recency.recentlyRecommended) {
            fallbackPool.push(item);
        } else {
            freshPool.push(item);
        }
    }

    const selected = pickWithArtistDiversity(freshPool, count, scoreCtx.lastQueuedArtistKey);
    if (selected.length < count && fallbackPool.length > 0) {
        const remainingNeeded = count - selected.length;
        const selectedArtistKey =
            selected.length > 0
                ? normalizeTextToken(getPrimaryArtistName(selected[selected.length - 1].song))
                : scoreCtx.lastQueuedArtistKey;
        const extra = pickWithArtistDiversity(fallbackPool, remainingNeeded, selectedArtistKey);
        selected.push(...extra);
    }

    return selected;
};
