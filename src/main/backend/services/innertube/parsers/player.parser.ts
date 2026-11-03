import type {
  AudioStreamFormat,
  SongDetailsResult
} from '../../../types/music.types';
import { extractThumbnail } from './helpers';

export const parsePlayerResponse = (data: any, videoId: string): SongDetailsResult => {
  const details = data?.videoDetails || {};
  const streamingData = data?.streamingData || {};
  const adaptiveFormats = streamingData.adaptiveFormats || [];

  const formats: AudioStreamFormat[] = [];

  for (const f of adaptiveFormats) {
    const mimeType = f.mimeType || '';
    if (!mimeType.startsWith('audio/')) continue;

    let container: AudioStreamFormat['container'] = 'other';
    if (mimeType.includes('audio/webm')) container = 'webm';
    else if (mimeType.includes('audio/mp4') || mimeType.includes('m4a')) container = 'm4a';

    const codecMatch = mimeType.match(/codecs="([^"]+)"/);
    const codec = codecMatch?.[1] || (container === 'webm' ? 'opus' : 'aac');

    const url = f.url || '';
    const hasDirectUrl = Boolean(url);

    formats.push({
      itag: f.itag,
      mimeType,
      bitrate: f.bitrate || 0,
      audioQuality: f.audioQuality,
      audioSampleRate: f.audioSampleRate,
      audioChannels: f.audioChannels,
      contentLength: f.contentLength,
      url,
      hasDirectUrl,
      container,
      codec
    });
  }

  // Sort formats: prefer direct URLs first.
  formats.sort((a, b) => {
    if (a.hasDirectUrl && !b.hasDirectUrl) return -1;
    if (!a.hasDirectUrl && b.hasDirectUrl) return 1;

    const aScore = a.bitrate + (a.container === 'm4a' ? 20000 : 0);
    const bScore = b.bitrate + (b.container === 'm4a' ? 20000 : 0);
    return bScore - aScore;
  });

  const bestFormat = formats.find((f) => f.hasDirectUrl) || formats[0] || null;

  const thumbnail =
    extractThumbnail(details.thumbnail) ||
    `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

  return {
    id: videoId,
    title: details.title || 'Unknown Title',
    artists: [
      {
        name: details.author || 'Unknown Artist',
        id: details.channelId || null
      }
    ],
    duration: parseInt(details.lengthSeconds || '0', 10) || null,
    thumbnail,
    formats,
    bestFormat
  };
};
