import type {
    Candidate,
    Lyrics,
    NormalizedTrackQuery,
    ProviderResult,
    ProviderTrust,
} from '../types';

import { InnerTubeHttpError } from '../../innertube/innertube.service';
import { classifyProviderError, ProviderHttpError } from '../http';
import { hasUsableLyrics, stripCandidateLeadingMetadata } from '../parsers/model-utils';
import { evaluateCandidate } from '../scoring';

export function buildRawCandidate(params: {
    lyrics: Lyrics;
    matched?: {
        artists?: string[];
        durationMs?: number;
        isrc?: string;
        title?: string;
    };
    provider: string;
    query: NormalizedTrackQuery;
    topPriority?: boolean;
    trust: ProviderTrust;
}): Candidate {
    const matched = {
        artists: params.matched?.artists?.length ? params.matched.artists : params.query.artists,
        durationMs: params.matched?.durationMs,
        isrc: params.matched?.isrc ?? params.query.isrc,
        title: params.matched?.title || params.query.title,
    };

    return {
        lyrics: stripCandidateLeadingMetadata(params.lyrics, matched, params.provider),
        matched,
        provider: params.provider,
        provisional: params.trust === 'provisional',
        score: {
            artistSim: 0,
            content: 0,
            match: 0,
            reasons: [],
            source: 0,
            sync: 0,
            titleSim: 0,
            total: 0,
        },
        topPriority: params.topPriority,
    };
}

export function foundOrNotFound(candidate: Candidate | null): ProviderResult {
    if (!candidate) return { kind: 'not_found' };
    if (
        (candidate.lyrics.syncLevel as string) === 'plain' ||
        !hasUsableLyrics(
            candidate.lyrics.lines,
            candidate.lyrics.plainText,
            candidate.lyrics.isInstrumental,
        )
    ) {
        return { kind: 'not_found' };
    }
    return { candidate, kind: 'found' };
}

/**
 * Validates both content usability and match/duration gates so multi-hit providers
 * can skip a wrong #1 hit and continue trying subsequent search candidates.
 */
export function foundValidOrNotFound(
    query: NormalizedTrackQuery,
    candidate: Candidate | null,
    trust: ProviderTrust,
): ProviderResult {
    const res = foundOrNotFound(candidate);
    if (res.kind !== 'found') return res;
    const gate = evaluateCandidate(query, res.candidate, { trust });
    if (!gate.pass) return { kind: 'not_found' };
    return res;
}

export async function safeProviderCall(fn: () => Promise<ProviderResult>): Promise<ProviderResult> {
    try {
        return await fn();
    } catch (err) {
        if (err instanceof ProviderHttpError && (err.status === 404 || err.status === 400)) {
            return { kind: 'not_found' };
        }
        if (err instanceof InnerTubeHttpError) {
            if (err.status === 404 || err.status === 400) {
                return { kind: 'not_found' };
            }
            if (err.status === 429 || err.status >= 500) {
                return {
                    kind: 'error',
                    reason: err.message,
                    retryable: true,
                };
            }
        }
        const axiosStatus = (err as { response?: { status?: number } })?.response?.status;
        if (axiosStatus === 404 || axiosStatus === 400) {
            return { kind: 'not_found' };
        }
        return classifyProviderError(err);
    }
}
