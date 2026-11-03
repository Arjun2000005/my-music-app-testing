import type { LyricsLine, LyricsResult } from '../../types/music.types';
import { MetadataCleaner } from '../cleaner/metadata.cleaner';
import { innertubeService } from '../innertube/innertube.service';

interface LrcTrack {
  id: number;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration: number;
  instrumental: boolean;
  plainLyrics?: string;
  syncedLyrics?: string;
}

export class LyricsService {
  private parseLrcText(lrcText: string): LyricsLine[] {
    const lines = lrcText.split('\n');
    const result: LyricsLine[] = [];

    const timeRegex = /\[(\d{2}):(\d{2})\.(\d{2,3})\]/g;

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let match: RegExpExecArray | null;
      timeRegex.lastIndex = 0;

      while ((match = timeRegex.exec(trimmed)) !== null) {
        const min = parseInt(match[1] || '0', 10);
        const sec = parseInt(match[2] || '0', 10);
        const msStr = match[3] || '0';
        const ms = msStr.length === 2 ? parseInt(msStr, 10) * 10 : parseInt(msStr, 10);

        const timeMs = min * 60000 + sec * 1000 + ms;
        const text = trimmed.replace(/\[\d{2}:\d{2}\.\d{2,3}\]/g, '').trim();

        result.push({
          timeMs,
          timestamp: `[${match[1]}:${match[2]}.${match[3]}]`,
          text
        });
      }
    }

    result.sort((a, b) => a.timeMs - b.timeMs);
    return result;
  }

  private async queryLrcLib(params: Record<string, string>): Promise<LrcTrack[]> {
    try {
      const url = new URL('https://lrclib.net/api/search');
      for (const [k, v] of Object.entries(params)) {
        if (v) url.searchParams.append(k, v);
      }

      const res = await fetch(url.toString(), {
        headers: {
          'User-Agent': 'FeishinEcho/1.0 (https://github.com/jeffvli/feishin)'
        }
      });

      if (!res.ok) return [];
      const data = await res.json();
      if (Array.isArray(data)) {
        return data as LrcTrack[];
      }
    } catch {
      // Ignore network errors and continue to next strategy
    }
    return [];
  }

  async getLyrics(
    title: string,
    artist = '',
    duration?: number,
    videoId?: string
  ): Promise<LyricsResult> {
    const cleaned = MetadataCleaner.clean(title, artist);
    let tracks: LrcTrack[] = [];

    // Strategy 1: Cleaned title + primary artist
    if (cleaned.cleanTitle && cleaned.primaryArtist) {
      tracks = await this.queryLrcLib({
        track_name: cleaned.cleanTitle,
        artist_name: cleaned.primaryArtist
      });
    }

    // Strategy 2: Cleaned title only
    if (tracks.length === 0 && cleaned.cleanTitle) {
      tracks = await this.queryLrcLib({
        track_name: cleaned.cleanTitle
      });
    }

    // Strategy 3: Query string combined
    if (tracks.length === 0 && (cleaned.primaryArtist || cleaned.cleanTitle)) {
      tracks = await this.queryLrcLib({
        q: `${cleaned.primaryArtist} ${cleaned.cleanTitle}`.trim()
      });
    }

    // Strategy 4: Raw title
    if (tracks.length === 0 && title !== cleaned.cleanTitle) {
      tracks = await this.queryLrcLib({
        track_name: title.trim(),
        artist_name: artist.trim()
      });
    }

    // Filter tracks with lyrics
    const withLyrics = tracks.filter((t) => t.syncedLyrics || t.plainLyrics);

    if (withLyrics.length > 0) {
      // Pick best matching track based on duration if provided
      let bestTrack = withLyrics[0];
      if (duration && duration > 0) {
        bestTrack = withLyrics.reduce((prev, curr) => {
          const prevDiff = Math.abs((prev?.duration || 0) - duration);
          const currDiff = Math.abs((curr?.duration || 0) - duration);
          return currDiff < prevDiff ? curr : prev;
        }, withLyrics[0]);
      }

      const rawLrc = bestTrack?.syncedLyrics || null;
      const plainLyrics = bestTrack?.plainLyrics || (rawLrc ? rawLrc.replace(/\[\d{2}:\d{2}\.\d{2,3}\]/g, '').trim() : null);
      const syncedLyrics = rawLrc ? this.parseLrcText(rawLrc) : null;

      return {
        source: 'lrclib',
        synced: Boolean(syncedLyrics && syncedLyrics.length > 0),
        plainLyrics,
        syncedLyrics,
        rawLrc
      };
    }

    // Fallback: YouTube Transcript if videoId provided
    if (videoId) {
      try {
        const transcriptData = await innertubeService.getTranscript(videoId);
        const cues =
          transcriptData?.actions?.[0]?.updateEngagementPanelAction?.content
            ?.transcriptRenderer?.content?.transcriptSearchPanelRenderer
            ?.body?.transcriptSegmentListRenderer?.initialSegments;

        if (Array.isArray(cues) && cues.length > 0) {
          const lines: LyricsLine[] = [];
          const plainTextList: string[] = [];

          for (const cue of cues) {
            const segment = cue.transcriptSegmentRenderer;
            if (!segment) continue;

            const text = segment.snippet?.runs?.map((r: any) => r.text).join('') || '';
            const startMs = parseInt(segment.startMs || '0', 10);
            const totalSec = Math.floor(startMs / 1000);
            const min = Math.floor(totalSec / 60);
            const sec = totalSec % 60;
            const ms = Math.floor((startMs % 1000) / 10);

            const timestamp = `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}]`;

            lines.push({
              timeMs: startMs,
              timestamp,
              text
            });
            plainTextList.push(text);
          }

          if (lines.length > 0) {
            return {
              source: 'youtube_transcript',
              synced: true,
              plainLyrics: plainTextList.join('\n'),
              syncedLyrics: lines,
              rawLrc: lines.map((l) => `${l.timestamp}${l.text}`).join('\n')
            };
          }
        }
      } catch {
        // Transcript failed or unavailable
      }
    }

    return {
      source: 'none',
      synced: false,
      plainLyrics: null,
      syncedLyrics: null,
      rawLrc: null
    };
  }
}

export const lyricsService = new LyricsService();
