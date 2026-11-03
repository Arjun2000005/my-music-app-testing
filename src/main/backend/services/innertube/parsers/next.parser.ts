import type { NextResult, SongItem } from '../../../types/music.types';
import {
  cleanText,
  extractAlbum,
  extractArtists,
  extractThumbnail,
  isExplicit,
  parseDurationSeconds,
  runsToText,
  splitRunsBySeparator
} from './helpers';

export const parsePlaylistPanelVideo = (renderer: any): SongItem | null => {
  if (!renderer?.videoId) return null;

  const title = runsToText(renderer.title?.runs);
  if (!title) return null;

  const longBylineRuns = renderer.longBylineText?.runs || [];
  const secondaryGroups = splitRunsBySeparator(longBylineRuns);
  const artists = extractArtists(secondaryGroups[0]);
  const album = extractAlbum(secondaryGroups[1]?.[0]);

  const durationText = runsToText(renderer.lengthText?.runs);
  const duration = parseDurationSeconds(durationText);
  const thumbnail = extractThumbnail(renderer.thumbnail);
  const explicit = isExplicit(renderer.badges);

  return {
    type: 'song',
    id: renderer.videoId,
    title: cleanText(title),
    artists,
    album,
    duration,
    durationText: durationText || null,
    thumbnail,
    explicit,
    shareLink: `https://music.youtube.com/watch?v=${renderer.videoId}`
  };
};

export const parseNextResult = (data: any): NextResult => {
  const panel =
    data?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
      ?.watchNextTabbedResultsRenderer?.tabs?.[0]?.tabRenderer?.content
      ?.musicQueueRenderer?.content?.playlistPanelRenderer ||
    data?.continuationContents?.playlistPanelContinuation;

  const items: SongItem[] = [];
  const contents = panel?.contents || [];

  for (const item of contents) {
    const parsed = parsePlaylistPanelVideo(item.playlistPanelVideoRenderer);
    if (parsed) items.push(parsed);
  }

  const title = runsToText(panel?.title?.runs) || 'Up Next';
  const currentIndex = panel?.currentIndex ?? null;

  const continuation =
    panel?.continuations?.[0]?.nextContinuationData?.continuation || null;

  return {
    title,
    currentIndex,
    items,
    continuation
  };
};
