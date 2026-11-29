import { describe, expect, it } from 'vitest';

import { innertubeService } from '../../innertube/innertube.service';
import { normalizeTrackQuery } from '../normalize';
import { YouTubeProvider, YouTubeSubtitleProvider } from './youtube.provider';

describe('YouTube Lyrics Live Test', () => {
    it('fetches YouTube timed lyrics and subtitle transcripts using InnerTube', async () => {
        const videoId = 'JGwWNGJdvx8';

        const nextRes = await innertubeService.next(videoId);
        const tabs =
            nextRes?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
                ?.watchNextTabbedResultsRenderer?.tabs ?? [];
        const lyricsTab = tabs[1] || tabs.find((t: any) => t?.tabRenderer?.title === 'Lyrics');
        const endpoint = lyricsTab?.tabRenderer?.endpoint?.browseEndpoint;

        if (endpoint?.browseId) {
            const timedLines = await innertubeService.getTimedLyrics(
                endpoint.browseId,
                endpoint.params,
            );
            expect(Array.isArray(timedLines)).toBe(true);
        }

        const nq = normalizeTrackQuery({
            artist: 'Ed Sheeran',
            durationSec: 234,
            title: 'Shape of You',
            videoId,
        });

        const ctrl = new AbortController();
        const ytRes = await YouTubeProvider.fetch(nq, ctrl.signal);
        expect(ytRes.kind).toBe('found');
        if (ytRes.kind === 'found') {
            expect(ytRes.candidate.lyrics.lines.length).toBeGreaterThan(0);
        }

        const subRes = await YouTubeSubtitleProvider.fetch(nq, ctrl.signal);
        expect(subRes.kind).toBe('found');
        if (subRes.kind === 'found') {
            expect(subRes.candidate.lyrics.lines.length).toBeGreaterThan(10);
            expect(subRes.candidate.lyrics.language).toBe('en');
        }
    }, 30_000);
});
