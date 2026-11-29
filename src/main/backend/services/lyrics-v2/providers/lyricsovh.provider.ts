import type { LyricsProvider, NormalizedTrackQuery, ProviderResult } from '../types';

import { fetchJson } from '../http';
import { parseLrcToLyrics } from '../parsers/lrc.parser';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

interface LyricsOvhResponse {
    error?: string;
    lyrics?: string;
}

export const LyricsOvhProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'plain',
        needsDuration: false,
        needsIsrc: false,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal, ctx): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            const artist = q.searchArtist || q.primaryArtist;
            const title = q.searchTitle || q.title;
            if (!artist || !title) return { kind: 'not_found' };

            const url = `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
            const res = await fetchJson<LyricsOvhResponse>(url, {
                logger: ctx?.logger,
                signal,
                timeoutMs: 4500,
            });
            const raw = res.data?.lyrics?.trim();
            if (!raw) return { kind: 'not_found' };

            const lyrics = parseLrcToLyrics(raw, {
                provider: this.id,
                syncLevelHint: 'plain',
            });

            return foundOrNotFound(
                buildRawCandidate({
                    lyrics,
                    matched: { artists: [artist], title },
                    provider: this.id,
                    query: q,
                    trust: this.trust,
                }),
            );
        });
    },
    id: 'LyricsOvh',
    name: 'lyrics.ovh',

    trust: 'verified',
};
