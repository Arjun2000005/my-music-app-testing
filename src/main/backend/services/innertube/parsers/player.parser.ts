import type {
    AudioStreamFormat,
    SongDetailsResult,
    VideoStreamFormat,
} from '../../../types/music.types';

import { extractThumbnail } from './helpers';

function codecPriority(codec: string): number {
    const c = codec.toLowerCase();
    // Prefer H.264/AVC1 for broad hardware decode & instant range seek, then VP9, then AV1
    if (c.startsWith('avc1') || c.includes('h264')) return 3;
    if (c.startsWith('vp9') || c.startsWith('vp09')) return 2;
    if (c.startsWith('av01') || c.includes('av1')) return 1;
    return 0;
}

function parseRawVideoFormats(rawList: any[], isMuxed: boolean): VideoStreamFormat[] {
    const results: VideoStreamFormat[] = [];
    for (const f of rawList) {
        const mimeType = f?.mimeType || '';
        if (!mimeType.startsWith('video/')) continue;

        const url = f.url || '';
        const hasDirectUrl = Boolean(url);
        if (!hasDirectUrl) continue;

        const container: VideoStreamFormat['container'] = mimeType.includes('video/webm')
            ? 'webm'
            : mimeType.includes('video/mp4')
              ? 'mp4'
              : 'other';

        const codecMatch = mimeType.match(/codecs="([^"]+)"/);
        const rawCodec = codecMatch?.[1] || (container === 'webm' ? 'vp9' : 'avc1');
        const videoCodec = rawCodec.split(',')[0].trim();

        const height = Number(f.height) || 0;
        const width = Number(f.width) || 0;
        const fps = Number(f.fps) || undefined;
        const qualityLabel =
            typeof f.qualityLabel === 'string' && f.qualityLabel.trim()
                ? f.qualityLabel.trim()
                : height > 0
                  ? `${height}p`
                  : 'Video';

        results.push({
            bitrate: Number(f.bitrate) || 0,
            codec: videoCodec,
            container,
            contentLength: f.contentLength ? String(f.contentLength) : undefined,
            fps,
            hasDirectUrl,
            height,
            isMuxed,
            itag: Number(f.itag),
            mimeType,
            qualityLabel,
            url,
            width,
        });
    }
    return results;
}

function selectUniqueVideoFormats(rawAdaptive: any[], rawMuxed: any[]): VideoStreamFormat[] {
    const combined = [
        ...parseRawVideoFormats(rawAdaptive, false),
        ...parseRawVideoFormats(rawMuxed, true),
    ];

    const bestByTier = new Map<string, VideoStreamFormat>();
    for (const candidate of combined) {
        const tierKey = candidate.qualityLabel || `${candidate.height}p`;
        const current = bestByTier.get(tierKey);
        if (!current) {
            bestByTier.set(tierKey, candidate);
            continue;
        }

        // Prefer adaptive (clean muted video track, synced with app audio), then hardware-friendly codec, then bitrate
        const adaptiveDiff =
            Number(Boolean(!candidate.isMuxed)) - Number(Boolean(!current.isMuxed));
        if (adaptiveDiff !== 0) {
            if (adaptiveDiff > 0) bestByTier.set(tierKey, candidate);
            continue;
        }

        const codecDiff = codecPriority(candidate.codec) - codecPriority(current.codec);
        if (codecDiff !== 0) {
            if (codecDiff > 0) bestByTier.set(tierKey, candidate);
            continue;
        }

        if (candidate.bitrate > current.bitrate) {
            bestByTier.set(tierKey, candidate);
        }
    }

    return [...bestByTier.values()].sort((a, b) => {
        if (b.height !== a.height) return b.height - a.height;
        const fpsDiff = (b.fps || 0) - (a.fps || 0);
        if (fpsDiff !== 0) return fpsDiff;
        return b.bitrate - a.bitrate;
    });
}

export const parsePlayerResponse = (data: any, videoId: string): SongDetailsResult => {
    const details = data?.videoDetails || {};
    const playability = data?.playabilityStatus || {};
    const streamingData = data?.streamingData || {};
    const adaptiveFormats = streamingData.adaptiveFormats || [];
    const muxedFormats = streamingData.formats || [];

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
            audioChannels: f.audioChannels,
            audioQuality: f.audioQuality,
            audioSampleRate: f.audioSampleRate,
            bitrate: f.bitrate || 0,
            codec,
            container,
            contentLength: f.contentLength,
            hasDirectUrl,
            itag: f.itag,
            mimeType,
            url,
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
    const videoFormats = selectUniqueVideoFormats(adaptiveFormats, muxedFormats);

    const thumbnail =
        extractThumbnail(details.thumbnail) || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    return {
        artists: [
            {
                id: details.channelId || null,
                name: details.author || 'Unknown Artist',
            },
        ],
        bestFormat,
        duration: parseInt(details.lengthSeconds || '0', 10) || null,
        formats,
        id: videoId,
        playabilityReason: typeof playability.reason === 'string' ? playability.reason : undefined,
        playabilityStatus: typeof playability.status === 'string' ? playability.status : undefined,
        thumbnail,
        title: details.title || 'Unknown Title',
        videoFormats,
    };
};
