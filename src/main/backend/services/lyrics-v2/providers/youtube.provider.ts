/**
 * YouTube Music & YouTube Subtitle Providers
 *
 * Uses InnerTube API (same as Echo-Music/limusic) for reliable lyrics extraction.
 * - YouTubeMusic: Uses InnerTube 'next' + 'getTimedLyrics' (IOS_MUSIC client) then falls back to 'getPlainLyrics' (WEB_REMIX)
 * - YouTubeSubtitle: Uses InnerTube 'getTranscript' for captions
 */

import type { TrackQuery, LyricsEntry } from '../types';
import { linesToLrc } from '../index';
import { innertubeService } from '../../innertube/innertube.service';

async function fetchYouTubeMusicLyrics(videoId: string, _signal?: AbortSignal): Promise<string | null> {
  try {
    // Use InnerTube 'next' to get the lyrics endpoint
    const nextData = await innertubeService.next(videoId);
    if (!nextData) return null;

    const tabs =
      nextData?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
        ?.watchNextTabbedResultsRenderer?.tabs;

    if (!tabs) return null;

    // Find lyrics tab (index 1 or by title search)
    let lyricsEndpoint = tabs[1]?.tabRenderer?.endpoint?.browseEndpoint;
    if (!lyricsEndpoint?.browseId && Array.isArray(tabs)) {
      const lyricsTab = tabs.find((tab) =>
        tab?.tabRenderer?.title?.toLowerCase().includes('lyric'),
      );
      lyricsEndpoint = lyricsTab?.tabRenderer?.endpoint?.browseEndpoint;
    }

    if (!lyricsEndpoint?.browseId) return null;

    // 1. Try mobile client (IOS_MUSIC) for real-time timed lyrics (word/line synced)
    try {
      const timedLines = await innertubeService.getTimedLyrics(
        lyricsEndpoint.browseId,
        lyricsEndpoint.params,
      );
      if (timedLines.length > 0) {
        const lyrics: LyricsEntry[] = timedLines.map((l) => ({
          text: l.text,
          timeMs: l.timeMs,
          timestamp: l.timestamp,
          words: l.words?.map((w) => ({
            start: w.timeMs,
            end: w.endMs ?? w.timeMs + 300,
            text: w.word,
          })),
          translation: l.translation,
          romanized: l.romanized,
        }));
        return linesToLrc(lyrics);
      }
    } catch {
      // Fall back to plain lyrics
    }

    // 2. Fall back to WEB_REMIX plain text lyrics
    const plainResult = await innertubeService.getPlainLyrics(
      lyricsEndpoint.browseId,
      lyricsEndpoint.params,
    );

    if (plainResult?.text?.trim()) {
      return plainResult.text.trim();
    }

    return null;
  } catch {
    return null;
  }
}


async function fetchYouTubeTranscript(videoId: string, _signal?: AbortSignal): Promise<string | null> {
  try {
    const transcriptData = await innertubeService.getTranscript(videoId);
    const cues =
      transcriptData?.actions?.[0]?.updateEngagementPanelAction?.content
        ?.transcriptRenderer?.content?.transcriptSearchPanelRenderer?.body
        ?.transcriptSegmentListRenderer?.initialSegments;

    if (!Array.isArray(cues) || cues.length === 0) return null;

    const lines: { text: string; timeMs: number }[] = [];

    for (const cue of cues) {
      const segment = cue.transcriptSegmentRenderer;
      if (!segment) continue;

      const text = segment.snippet?.runs?.map((r: any) => r.text).join('') || '';
      const startMs = parseInt(segment.startMs || '0', 10);

      if (text.trim()) {
        lines.push({
          text: text.trim(),
          timeMs: startMs,
        });
      }
    }

    if (lines.length > 0) {
      return linesToLrc(lines);
    }
  } catch {
    // Transcript unavailable
  }

  return null;
}

export const YouTubeProvider = {
  name: 'YouTubeMusic',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { videoId } = query;
    if (!videoId) return null;
    return fetchYouTubeMusicLyrics(videoId, signal);
  },
};

export const YouTubeSubtitleProvider = {
  name: 'YouTubeSubtitle',

  isEnabled(): boolean {
    return true;
  },

  async getLyrics(query: TrackQuery, signal?: AbortSignal): Promise<string | null> {
    const { videoId } = query;
    if (!videoId) return null;
    return fetchYouTubeTranscript(videoId, signal);
  },
};

export default YouTubeProvider;