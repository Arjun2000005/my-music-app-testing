import type { Line, LyricsProvider, NormalizedTrackQuery, ProviderResult, Word } from '../types';

import { CLIENTS } from '../../innertube/clients';
import { innertubeService } from '../../innertube/innertube.service';
import { fetchText } from '../http';
import { parseLrcToLyrics } from '../parsers/lrc.parser';
import { buildLyricsModel } from '../parsers/model-utils';
import { decodeXmlEntities } from '../parsers/ttml.parser';
import { buildRawCandidate, foundOrNotFound, safeProviderCall } from './candidate-helper';

export interface SelectedCaptionTrack {
    baseUrl: string;
    languageCode: string;
    trackType: 'asr' | 'manual';
}

export interface YouTubeCaptionTrack {
    baseUrl?: string;
    isTranslatable?: boolean;
    kind?: string;
    languageCode?: string;
    name?: { runs?: Array<{ text?: string }>; simpleText?: string };
}

const SOUND_ANNOTATION_ONLY_RE =
    /^(?:\[(?:music|applause|laughter|cheering|♪+|ringing[^\]]*|\s*)\]|\((?:music|applause|instrumental|\s*)\)|♪+)$/i;

/**
 * Parse YouTube `timedtext format="3"` (`<p t="ms" d="ms">` + optional `<s>` word cues)
 * and classic `<transcript><text start="sec" dur="sec">` XML formats into normalized lines.
 */
export function parseYouTubeTimedTextXml(xml: string): Line[] | null {
    if (!xml || typeof xml !== 'string') return null;
    const trimmed = xml.trim();
    if (!/<(?:timedtext|transcript)\b/i.test(trimmed)) {
        return null;
    }

    const lines: Line[] = [];

    // 1. Timedtext format="3": <p t="ms" d="ms">...</p>
    const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    let pm: null | RegExpExecArray;
    while ((pm = pRegex.exec(trimmed)) !== null) {
        const attrs = parseXmlAttrs(pm[1] || '');
        const inner = pm[2] || '';
        const tMs = Number(attrs.t);
        if (!Number.isFinite(tMs) || tMs < 0) continue;

        const dMs = Number(attrs.d);
        const endMs = Number.isFinite(dMs) && dMs > 0 ? tMs + dMs : tMs;

        // Parse nested <s t="offsetMs">word</s> cues when present
        const sRegex = /<s\b([^>]*)>([\s\S]*?)<\/s>/gi;
        const words: Word[] = [];
        let sm: null | RegExpExecArray;
        while ((sm = sRegex.exec(inner)) !== null) {
            const sAttrs = parseXmlAttrs(sm[1] || '');
            const wText = decodeXmlEntities(sm[2] || '').replace(/\r?\n+/g, ' ');
            const offsetMs = Number(sAttrs.t ?? 0);
            if (!wText || !Number.isFinite(offsetMs)) continue;
            const wStart = Math.max(0, Math.round(tMs + offsetMs));
            words.push({
                endMs: endMs > wStart ? endMs : wStart,
                startMs: wStart,
                text: wText,
            });
        }

        const text = cleanCaptionText(inner);
        if (!text || SOUND_ANNOTATION_ONLY_RE.test(text)) continue;

        lines.push({
            endMs: Math.round(endMs),
            startMs: Math.round(tMs),
            text,
            words: words.length > 1 ? words : undefined,
        });
    }

    if (lines.length > 0) return lines;

    // 2. Classic transcript XML fallback: <text start="1.23" dur="2.45">...</text>
    const textRegex = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
    let tm: null | RegExpExecArray;
    while ((tm = textRegex.exec(trimmed)) !== null) {
        const attrs = parseXmlAttrs(tm[1] || '');
        const startSec = Number(attrs.start);
        if (!Number.isFinite(startSec) || startSec < 0) continue;
        const durSec = Number(attrs.dur);
        const startMs = Math.round(startSec * 1000);
        const endMs =
            Number.isFinite(durSec) && durSec > 0
                ? Math.round((startSec + durSec) * 1000)
                : startMs;

        const text = cleanCaptionText(tm[2] || '');
        if (!text || SOUND_ANNOTATION_ONLY_RE.test(text)) continue;

        lines.push({
            endMs,
            startMs,
            text,
        });
    }

    return lines;
}

export function selectBestCaptionTrack(
    captionTracks: YouTubeCaptionTrack[],
    preferredLanguages: string[] = ['en'],
): null | SelectedCaptionTrack {
    const valid = captionTracks.filter((t) => Boolean(t?.baseUrl));
    if (!valid.length) return null;

    const scoreTrack = (t: YouTubeCaptionTrack): number => {
        const isManual = t.kind !== 'asr';
        const lang = (t.languageCode || '').toLowerCase();
        const langMatchIdx = preferredLanguages.findIndex(
            (pref) => lang === pref.toLowerCase() || lang.startsWith(`${pref.toLowerCase()}-`),
        );
        let score = 0;
        if (isManual) score += 100;
        if (langMatchIdx >= 0) score += 50 - langMatchIdx * 5;
        return score;
    };

    const chosen = [...valid].sort((a, b) => scoreTrack(b) - scoreTrack(a))[0];
    if (!chosen?.baseUrl) return null;

    return {
        baseUrl: chosen.baseUrl,
        languageCode: chosen.languageCode || 'und',
        trackType: chosen.kind === 'asr' ? 'asr' : 'manual',
    };
}

function cleanCaptionText(raw: string): string {
    const plain = decodeXmlEntities(raw)
        .replace(/<[^>]+>/g, '')
        .replace(/\r?\n+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!plain || SOUND_ANNOTATION_ONLY_RE.test(plain)) return '';
    const cleaned = plain.replace(/♪+/g, '').replace(/\s+/g, ' ').trim();
    if (!cleaned || SOUND_ANNOTATION_ONLY_RE.test(cleaned)) return '';
    return cleaned;
}

function findLyricsTabEndpoint(nextData: unknown): null | { browseId: string; params?: string } {
    const root = nextData as {
        contents?: {
            singleColumnMusicWatchNextResultsRenderer?: {
                tabbedRenderer?: {
                    watchNextTabbedResultsRenderer?: {
                        tabs?: Array<{
                            tabRenderer?: {
                                endpoint?: {
                                    browseEndpoint?: { browseId?: string; params?: string };
                                };
                                title?: string;
                            };
                        }>;
                    };
                };
            };
        };
    };
    const tabs =
        root?.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer
            ?.watchNextTabbedResultsRenderer?.tabs ?? [];
    for (let i = 0; i < tabs.length; i++) {
        const tab = tabs[i];
        const endpoint = tab?.tabRenderer?.endpoint?.browseEndpoint;
        const title = (tab?.tabRenderer?.title || '').toLowerCase();
        if (endpoint?.browseId && (title.includes('lyric') || i === 1)) {
            return { browseId: endpoint.browseId, params: endpoint.params };
        }
    }
    return null;
}

function parseXmlAttrs(attrStr: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    const re = /([a-zA-Z0-9_:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m: null | RegExpExecArray;
    while ((m = re.exec(attrStr)) !== null) {
        attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
    }
    return attrs;
}

export const YouTubeProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'line',
        needsDuration: false,
        needsIsrc: false,
        needsVideoId: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            if (!q.videoId) return { kind: 'not_found' };
            if (signal.aborted) return { kind: 'error', reason: 'Aborted', retryable: true };

            const nextData = await innertubeService.next(q.videoId, undefined, undefined, signal);
            if (signal.aborted) return { kind: 'error', reason: 'Aborted', retryable: true };

            const endpoint = findLyricsTabEndpoint(nextData);
            if (!endpoint) return { kind: 'not_found' };

            try {
                const timed = await innertubeService.getTimedLyrics(
                    endpoint.browseId,
                    endpoint.params,
                    signal,
                );
                if (timed.length > 0) {
                    const lines: Line[] = timed.map((l) => ({
                        endMs: 0,
                        startMs: l.timeMs,
                        text: l.text,
                    }));
                    const lyrics = buildLyricsModel({
                        attribution: 'YouTube Music',
                        lines,
                        provider: this.id,
                        syncLevelHint: 'line',
                    });
                    return foundOrNotFound(
                        buildRawCandidate({
                            lyrics,
                            provider: this.id,
                            query: q,
                            trust: this.trust,
                        }),
                    );
                }
            } catch (err) {
                if (signal.aborted) throw err;
            }

            if (signal.aborted) return { kind: 'error', reason: 'Aborted', retryable: true };
            const plain = await innertubeService.getPlainLyrics(
                endpoint.browseId,
                endpoint.params,
                signal,
            );
            if (!plain?.text?.trim()) return { kind: 'not_found' };

            const lyrics = parseLrcToLyrics(plain.text, {
                attribution: plain.footer || 'YouTube Music',
                provider: this.id,
                syncLevelHint: 'plain',
            });
            return foundOrNotFound(
                buildRawCandidate({
                    lyrics,
                    provider: this.id,
                    query: q,
                    trust: this.trust,
                }),
            );
        });
    },
    id: 'YouTubeMusic',
    name: 'YouTube Music',

    trust: 'provisional',
};

export const YouTubeSubtitleProvider: LyricsProvider = {
    capabilities: {
        maxSync: 'word',
        needsDuration: false,
        needsIsrc: false,
        needsVideoId: true,
    },
    async fetch(q: NormalizedTrackQuery, signal: AbortSignal): Promise<ProviderResult> {
        return safeProviderCall(async () => {
            if (!q.videoId) return { kind: 'not_found' };
            if (signal.aborted) return { kind: 'error', reason: 'Aborted', retryable: true };

            const playerData = (await innertubeService.player(
                q.videoId,
                CLIENTS.ANDROID,
                undefined,
                signal,
            )) as {
                captions?: {
                    playerCaptionsTracklistRenderer?: {
                        captionTracks?: YouTubeCaptionTrack[];
                    };
                };
                videoDetails?: {
                    lengthSeconds?: string;
                };
            };

            if (!playerData || typeof playerData !== 'object') {
                return {
                    kind: 'error',
                    reason: 'Malformed InnerTube player response',
                    retryable: true,
                };
            }

            const captionTracks =
                playerData?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
            if (!Array.isArray(captionTracks) || captionTracks.length === 0) {
                return { kind: 'not_found' };
            }

            const selected = selectBestCaptionTrack(captionTracks);
            if (!selected) {
                return { kind: 'not_found' };
            }

            const xmlRes = await fetchText(selected.baseUrl, {
                headers: { Accept: 'application/xml, text/xml, */*' },
                signal,
                timeoutMs: 4500,
            });

            if (xmlRes.status === 404 || xmlRes.status === 410) {
                return { kind: 'not_found' };
            }
            if (xmlRes.status === 429 || xmlRes.status >= 500) {
                return {
                    kind: 'error',
                    reason: `Caption HTTP ${xmlRes.status}`,
                    retryable: true,
                    retryAfterMs: xmlRes.retryAfterMs,
                };
            }

            const parsedLines = parseYouTubeTimedTextXml(xmlRes.body);
            if (!parsedLines) {
                return { kind: 'error', reason: 'Malformed timedtext XML', retryable: true };
            }
            if (!parsedLines.length) {
                return { kind: 'not_found' };
            }

            const hasWords = parsedLines.some((l) => (l.words?.length ?? 0) > 0);
            const lyrics = buildLyricsModel({
                attribution: `YouTube Captions (${selected.languageCode}, ${selected.trackType})`,
                language: selected.languageCode,
                lines: parsedLines,
                provider: this.id,
                stripLeadingCredits: false,
                // Keep auto-generated speech captions (asr) as line-level so they never outrank real word-synced lyrics
                syncLevelHint: hasWords && selected.trackType === 'manual' ? 'word' : 'line',
            });

            const lengthSec = Number(playerData.videoDetails?.lengthSeconds);
            const matchedDurationMs =
                Number.isFinite(lengthSec) && lengthSec > 0
                    ? Math.round(lengthSec * 1000)
                    : undefined;

            return foundOrNotFound(
                buildRawCandidate({
                    lyrics,
                    matched: {
                        artists: q.artists,
                        durationMs: matchedDurationMs,
                        title: q.title,
                    },
                    provider: this.id,
                    query: q,
                    trust: this.trust,
                }),
            );
        });
    },
    id: 'YouTubeSubtitle',
    name: 'YouTube Subtitles',

    trust: 'provisional',
};
