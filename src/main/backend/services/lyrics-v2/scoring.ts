import { cleanSearchTitle, normalizeCompareString, splitArtists } from './normalize';
import { calibrateLyricsSyncLevel, hasUsableLyrics } from './parsers/model-utils';
import {
    type Candidate,
    type CandidateScore,
    type NormalizedTrackQuery,
    type ProviderTrust,
    SYNC_LEVEL_RANK,
    type SyncLevel,
} from './types';

export const HARD_GATE_MIN_TITLE_SIM = 0.8;
export const HARD_GATE_MIN_ARTIST_SIM = 0.8;
export const HARD_GATE_MAX_DURATION_DIFF_MS = 10_000;
const HIGH_CONFIDENCE_DURATION_DIFF_MS = 15_000;

const VERSION_TAG_WORDS = [
    'remix',
    'live',
    'acoustic',
    'instrumental',
    'karaoke',
    'sped up',
    'slowed',
];

export interface GateAndScoreContext {
    bypassGates?: boolean;
    providerOrderCount?: number;
    providerOrderIndex?: number;
    providerSuccessRate?: number;
    trust?: ProviderTrust;
}

export interface GateCheckResult {
    pass: boolean;
    reasons: string[];
    score: CandidateScore;
}

/**
 * Pure ranking comparator:
 * 1. topPriority always wins (e.g., local file)
 * 2. Higher sync level wins (word > syllable > line)
 * 3. Within equal sync level, verified beats provisional (provisional can win only
 *    when no verified provider has an equal or better sync level)
 * 4. Higher total score wins
 * 5. User order tie-break (score.source)
 */
export function compareCandidates(a: Candidate, b: Candidate): number {
    if (Boolean(a.topPriority) !== Boolean(b.topPriority)) {
        return a.topPriority ? -1 : 1;
    }

    const syncDiff = SYNC_LEVEL_RANK[b.lyrics.syncLevel] - SYNC_LEVEL_RANK[a.lyrics.syncLevel];
    if (syncDiff !== 0) return syncDiff;

    if (Boolean(a.provisional) !== Boolean(b.provisional)) {
        return a.provisional ? 1 : -1;
    }

    const totalDiff = b.score.total - a.score.total;
    if (Math.abs(totalDiff) > 0.01) return totalDiff;

    return b.score.source - a.score.source;
}

export function computeArtistSimilarity(
    query: NormalizedTrackQuery,
    matchedArtists: string[],
): number {
    if (!query.artists.length && !query.primaryArtist) return 1;
    const expandedMatched = splitArtists(matchedArtists);
    if (!expandedMatched.length) return 0;

    const queryJoined = query.artists.join(' ');
    const matchedJoined = expandedMatched.join(' ');
    let best = Math.max(
        stringSimilarity(queryJoined, matchedJoined),
        artistPrefixSubsetSimilarity(queryJoined, matchedJoined),
    );

    for (const qArtist of query.artists) {
        for (const mArtist of expandedMatched) {
            const sim = Math.max(
                stringSimilarity(qArtist, mArtist),
                artistPrefixSubsetSimilarity(qArtist, mArtist),
            );
            if (sim > best) best = sim;
        }
    }

    // If single primary artist matches one of multiple credits, preserve high pass (~0.88)
    const primarySim = Math.max(
        ...expandedMatched.map((m) =>
            Math.max(
                stringSimilarity(query.primaryArtist, m),
                artistPrefixSubsetSimilarity(query.primaryArtist, m),
            ),
        ),
    );
    return Math.min(1, Math.max(best, primarySim * 0.95));
}

export function computeTitleSimilarity(query: NormalizedTrackQuery, matchedTitle: string): number {
    const cleanMatched = cleanSearchTitle(matchedTitle);
    const rawSim = stringSimilarity(query.title, matchedTitle);
    const cleanSim = stringSimilarity(query.searchTitle, cleanMatched);
    const crossSim = Math.max(
        stringSimilarity(query.searchTitle, matchedTitle),
        stringSimilarity(query.title, cleanMatched),
    );
    const qBase = splitSubtitleBase(query.searchTitle);
    const mBase = splitSubtitleBase(cleanMatched);
    const baseSim = Math.max(
        qBase ? stringSimilarity(qBase, cleanMatched) * 0.9 : 0,
        mBase ? stringSimilarity(query.searchTitle, mBase) * 0.9 : 0,
        qBase && mBase ? stringSimilarity(qBase, mBase) * 0.9 : 0,
    );
    const penalty = versionMismatchPenalty(query.title, matchedTitle);
    return Math.max(0, Math.min(1, Math.max(rawSim, cleanSim, crossSim, baseSim) - penalty));
}

export function evaluateCandidate(
    query: NormalizedTrackQuery,
    candidate: Candidate,
    ctx: GateAndScoreContext = {},
): GateCheckResult {
    const reasons: string[] = [];

    if (
        (candidate.lyrics.syncLevel as string) === 'plain' ||
        !hasUsableLyrics(
            candidate.lyrics.lines,
            candidate.lyrics.plainText,
            candidate.lyrics.isInstrumental,
        )
    ) {
        return {
            pass: false,
            reasons: ['Rejected: unusable, empty, metadata-only, or unsynced plain lyrics'],
            score: {
                artistSim: 0,
                content: 0,
                match: 0,
                reasons: ['Rejected: unusable lyrics'],
                source: 0,
                sync: 0,
                titleSim: 0,
                total: 0,
            },
        };
    }

    const isTopPriority = candidate.topPriority === true;
    const exactIdMatch = Boolean(
        query.isrc &&
        candidate.matched.isrc &&
        query.isrc.trim().toUpperCase() === candidate.matched.isrc.trim().toUpperCase(),
    );

    const matchedTitle = candidate.matched.title || query.title;
    const matchedArtists = candidate.matched.artists?.length
        ? candidate.matched.artists
        : query.artists;

    const titleSim =
        isTopPriority || exactIdMatch ? 1 : computeTitleSimilarity(query, matchedTitle);
    const artistSim =
        isTopPriority || exactIdMatch ? 1 : computeArtistSimilarity(query, matchedArtists);

    // Hard gates (skipped for topPriority local files, exact ISRC matches, and explicit manual picks)
    if (!isTopPriority && !exactIdMatch && !ctx.bypassGates) {
        if (titleSim < HARD_GATE_MIN_TITLE_SIM) {
            reasons.push(
                `Rejected: title similarity ${titleSim.toFixed(2)} < ${HARD_GATE_MIN_TITLE_SIM}`,
            );
            return {
                pass: false,
                reasons,
                score: {
                    artistSim,
                    content: 0,
                    match: 0,
                    reasons,
                    source: 0,
                    sync: 0,
                    titleSim,
                    total: 0,
                },
            };
        }
        if (artistSim < HARD_GATE_MIN_ARTIST_SIM) {
            reasons.push(
                `Rejected: artist similarity ${artistSim.toFixed(2)} < ${HARD_GATE_MIN_ARTIST_SIM}`,
            );
            return {
                pass: false,
                reasons,
                score: {
                    artistSim,
                    content: 0,
                    match: 0,
                    reasons,
                    source: 0,
                    sync: 0,
                    titleSim,
                    total: 0,
                },
            };
        }
        const maxDurationDiffMs =
            Math.min(titleSim, artistSim) >= 0.9
                ? HIGH_CONFIDENCE_DURATION_DIFF_MS
                : HARD_GATE_MAX_DURATION_DIFF_MS;
        if (
            query.durationMs &&
            candidate.matched.durationMs &&
            Math.abs(query.durationMs - candidate.matched.durationMs) > maxDurationDiffMs
        ) {
            const diffSec =
                Math.round(Math.abs(query.durationMs - candidate.matched.durationMs) / 100) / 10;
            const limitSec = Math.round(maxDurationDiffMs / 1000);
            reasons.push(`Rejected: duration delta ${diffSec}s > ${limitSec}s`);
            return {
                pass: false,
                reasons,
                score: {
                    artistSim,
                    content: 0,
                    match: 0,
                    reasons,
                    source: 0,
                    sync: 0,
                    titleSim,
                    total: 0,
                },
            };
        }

        if (!candidate.lyrics.isInstrumental && query.durationMs && query.durationMs >= 30_000) {
            const maxStartMs = Math.max(
                0,
                ...candidate.lyrics.lines
                    .filter((l) => !l.isGap && l.text.trim().length > 0)
                    .map((l) => l.startMs),
            );
            const overrunLimitMs = query.durationMs + Math.max(30_000, query.durationMs * 0.25);
            if (maxStartMs > overrunLimitMs) {
                reasons.push('Rejected: lyrics timeline exceeds track duration');
                return {
                    pass: false,
                    reasons,
                    score: {
                        artistSim,
                        content: 0,
                        match: 0,
                        reasons,
                        source: 0,
                        sync: 0,
                        titleSim,
                        total: 0,
                    },
                };
            }
        }
    }

    const calibratedLyrics = calibrateLyricsSyncLevel(candidate.lyrics);
    const sungLines = calibratedLyrics.lines.filter((l) => !l.isGap && l.text.trim().length > 0);
    const maxLineStartMs = sungLines.length ? Math.max(...sungLines.map((l) => l.startMs)) : 0;

    // 1. Match score (0..40): title 15 + artist 15 + duration 10
    const titlePts = round1(titleSim * 15);
    const artistPts = round1(artistSim * 15);
    let durationPts = 6; // neutral when matched duration unavailable
    if (query.durationMs && candidate.matched.durationMs) {
        const diffMs = Math.abs(query.durationMs - candidate.matched.durationMs);
        if (diffMs <= 2000) {
            durationPts = 10;
            reasons.push(`Duration within ${(diffMs / 1000).toFixed(1)}s (+10)`);
        } else {
            durationPts = round1(Math.max(0, 10 * (1 - (diffMs - 2000) / 8000)));
            reasons.push(`Duration delta ${(diffMs / 1000).toFixed(1)}s (+${durationPts})`);
        }
    } else if (isTopPriority) {
        durationPts = 10;
    }

    if (isTopPriority) {
        reasons.push('Local source top priority');
    } else if (exactIdMatch) {
        reasons.push('Exact ISRC match (+40)');
    } else {
        reasons.push(`Title match ${Math.round(titleSim * 100)}% (+${titlePts})`);
        reasons.push(`Artist match ${Math.round(artistSim * 100)}% (+${artistPts})`);
    }

    const match = round1(Math.min(40, titlePts + artistPts + durationPts));

    // 2. Sync score (0..35)
    const sync = syncScorePoints(calibratedLyrics.syncLevel, calibratedLyrics.isInstrumental);
    reasons.push(
        calibratedLyrics.isInstrumental
            ? `Instrumental marker (+${sync})`
            : `Sync level ${calibratedLyrics.syncLevel} (+${sync})`,
    );

    // 3. Content score (0..15)
    let content = 15;
    if (!calibratedLyrics.isInstrumental) {
        if (
            query.durationMs &&
            query.durationMs >= 90_000 &&
            sungLines.length > 0 &&
            sungLines.length < 4
        ) {
            content -= 8;
            reasons.push(`Sparse lines (${sungLines.length}) for track length (-8)`);
        } else if (
            query.durationMs &&
            query.durationMs >= 90_000 &&
            sungLines.length >= 5 &&
            maxLineStartMs < query.durationMs * 0.25
        ) {
            content -= 8;
            reasons.push('Low timeline coverage for track duration (-8)');
        }

        if (sungLines.length >= 4) {
            const counts = new Map<string, number>();
            let allCapsLines = 0;
            let asciiLetterLines = 0;
            for (const l of sungLines) {
                const norm = l.text.trim().toLowerCase();
                counts.set(norm, (counts.get(norm) ?? 0) + 1);
                if (/[a-zA-Z]/.test(l.text)) {
                    asciiLetterLines++;
                    if (l.text === l.text.toUpperCase()) allCapsLines++;
                }
            }
            const maxRepeat = Math.max(...counts.values());
            if (maxRepeat / sungLines.length > 0.75) {
                content -= 6;
                reasons.push('High repetition ratio (-6)');
            }
            if (asciiLetterLines >= 4 && allCapsLines / asciiLetterLines > 0.75) {
                content -= 4;
                reasons.push('Mostly all-caps text (-4)');
            }
        }
    }
    content = Math.max(0, content);

    // 4. Source score (0..10): trust (verified 5 vs provisional 2) + health (0..3) + user order (0..2)
    const trust = ctx.trust ?? (candidate.provisional ? 'provisional' : 'verified');
    const trustPts = trust === 'verified' ? 5 : 2;
    const rate = ctx.providerSuccessRate ?? 0.7;
    const healthPts = round1(Math.max(0, Math.min(3, rate * 3)));
    const orderCount = Math.max(1, ctx.providerOrderCount ?? 10);
    const orderIdx = Math.max(
        0,
        Math.min(orderCount - 1, ctx.providerOrderIndex ?? orderCount - 1),
    );
    const orderPts = orderCount === 1 ? 2 : round1(2 * (1 - orderIdx / (orderCount - 1)));
    const source = round1(Math.min(10, trustPts + healthPts + orderPts));
    reasons.push(`Source ${trust} (+${source})`);

    const total = round1(Math.min(100, match + sync + content + source));

    return {
        pass: true,
        reasons,
        score: {
            artistSim,
            content,
            match,
            reasons,
            source,
            sync,
            titleSim,
            total,
        },
    };
}

export function sortCandidates(candidates: Candidate[]): Candidate[] {
    return [...candidates].sort(compareCandidates);
}

export function stringSimilarity(rawA: string, rawB: string): number {
    const a = normalizeCompareString(rawA);
    const b = normalizeCompareString(rawB);
    if (!a || !b) return 0;
    if (a === b) return 1;

    const maxLen = Math.max(a.length, b.length);
    const lev = 1 - levenshteinDistance(a, b) / maxLen;

    // Token overlap protects against word reordering (e.g. "Artist - Title" / "Featured")
    const tokA = new Set(a.split(' ').filter(Boolean));
    const tokB = new Set(b.split(' ').filter(Boolean));
    let inter = 0;
    for (const t of tokA) {
        if (tokB.has(t)) inter++;
    }
    const jaccard = inter / Math.max(1, tokA.size + tokB.size - inter);

    // Strip common leading "the " mismatch carefully without allowing short false matches
    const aNoThe = a.replace(/^the\s+/, '');
    const bNoThe = b.replace(/^the\s+/, '');
    const noTheExact = aNoThe && aNoThe === bNoThe ? 0.96 : 0;

    return Math.max(lev, jaccard, noTheExact);
}

function artistPrefixSubsetSimilarity(rawA: string, rawB: string): number {
    const a = normalizeCompareString(rawA);
    const b = normalizeCompareString(rawB);
    if (!a || !b) return 0;
    const aToks = a.split(' ').filter(Boolean);
    const bToks = b.split(' ').filter(Boolean);
    const shorter = aToks.length <= bToks.length ? aToks : bToks;
    const longer = aToks.length <= bToks.length ? bToks : aToks;
    if (!shorter.length || shorter.length === longer.length) return 0;
    const shorterJoined = shorter.join(' ');
    if (shorterJoined.length < 6 && shorter.length < 2) return 0;
    if (shorter[0] !== longer[0]) return 0;
    const longerSet = new Set(longer);
    return shorter.every((t) => longerSet.has(t)) ? 0.85 : 0;
}

function levenshteinDistance(a: string, b: string): number {
    const la = a.length;
    const lb = b.length;
    if (la === 0) return lb;
    if (lb === 0) return la;

    let prev = new Array<number>(lb + 1);
    let curr = new Array<number>(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;

    for (let i = 1; i <= la; i++) {
        curr[0] = i;
        const ca = a.charCodeAt(i - 1);
        for (let j = 1; j <= lb; j++) {
            const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
            curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
        }
        const tmp = prev;
        prev = curr;
        curr = tmp;
    }
    return prev[lb];
}

function round1(n: number): number {
    return Math.round(n * 10) / 10;
}

function splitSubtitleBase(raw: string): string {
    const idx = raw.search(/\s+[-\u2013:]\s+/);
    return idx >= 4 ? raw.slice(0, idx).trim() : '';
}

function syncScorePoints(syncLevel: SyncLevel, isInstrumental: boolean): number {
    if (isInstrumental) return 20;
    switch (syncLevel) {
        case 'line':
            return 20;
        case 'syllable':
            return 30;
        case 'word':
            return 35;
        default:
            return 20;
    }
}

function versionMismatchPenalty(queryTitle: string, matchedTitle: string): number {
    const qLower = queryTitle.toLowerCase();
    const mLower = matchedTitle.toLowerCase();
    for (const tag of VERSION_TAG_WORDS) {
        const re = new RegExp(`\\b${tag}\\b`, 'i');
        if (re.test(qLower) !== re.test(mLower)) {
            return 0.15;
        }
    }
    return 0;
}
