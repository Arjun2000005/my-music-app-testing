import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'node:path';

import {
    InternetProviderLyricResponse,
    InternetProviderLyricSearchResponse,
    LyricGetQuery,
    LyricSearchQuery,
    LyricSource,
    Song,
} from '../../../../shared/types/domain-types';
import {
    ExportLyricsFormat,
    formatLyricsStatePayload,
    initSharedOrchestrator,
    LyricsEngineSettings,
    LyricsOrchestrator,
    LyricsState,
    TrackQuery,
    withEnvApiKeys,
} from '../../../backend/services/lyrics-v2';
import log from '../../../logger';

import { getSavedLocalRoots } from '/@/main/backend/services/local-library.service';
import { ALLOWED_AUDIO_EXTENSIONS, assertAllowedLocalPath } from '/@/main/utils/path-guard';
import { resolveSongVideoId } from '/@/shared/utils/youtube-video-id';

function readLyricsSettingsFromStore(): LyricsEngineSettings {
    const rawOrder = store.get('lyrics');
    const providerList = Array.isArray(rawOrder)
        ? rawOrder.filter(
              (x): x is string =>
                  typeof x === 'string' &&
                  x.trim().length > 0 &&
                  x !== LyricSource.GENIUS &&
                  x !== LyricSource.LYRICS_OVH,
          )
        : undefined;

    return (
        withEnvApiKeys({
            betterLyricsApiKey: String(store.get('betterLyricsApiKey', '') || ''),
            customYouLyPlusUrl: String(store.get('customYouLyPlusUrl', '') || ''),
            enabledProviders: providerList?.length ? providerList : undefined,
            enableTranslation: Boolean(store.get('enableNeteaseTranslation', false)),
            localOnly: Boolean(store.get('lyricsLocalOnly', false)),
            paxsenixApiKey: String(store.get('paxsenixApiKey', '') || ''),
            providerOrder: providerList?.length ? providerList : undefined,
            spicyLyricsApiKey: String(store.get('spicyLyricsApiKey', '') || ''),
        }) ?? {}
    );
}

export type {
    InternetProviderLyricResponse,
    InternetProviderLyricSearchResponse,
    LyricGetQuery,
    LyricSearchQuery,
    Song,
};
export { LyricSource };
import { store } from '../settings';
import {
    convertFurigana,
    convertFuriganaFragment,
    convertRomaji,
    convertRomajiTokens,
    parseLyricsTextTokens,
} from './furigana';
import { orderSearchResults } from './shared';

async function sanitizeTrackQueryFilePath<T extends TrackQuery>(query: T): Promise<T> {
    if (!query || !query.filePath) {
        return query;
    }
    try {
        const safePath = await assertAllowedLocalPath(query.filePath, {
            allowedExtensions: ALLOWED_AUDIO_EXTENSIONS,
            requireFile: true,
            roots: getSavedLocalRoots(),
        });
        return { ...query, filePath: safePath };
    } catch {
        return { ...query, filePath: undefined };
    }
}

let upgradeSubscribed = false;

export function getLyricsEngine(): LyricsOrchestrator {
    const dbPath = path.join(app.getPath('userData'), 'lyrics-v2.sqlite');
    const orch = initSharedOrchestrator({
        dbPath,
        logger: log,
        settings: readLyricsSettingsFromStore(),
    });

    if (!upgradeSubscribed) {
        upgradeSubscribed = true;
        orch.onBackgroundUpgrade((trackKey, state) => {
            const payload = formatLyricsStatePayload(state);
            for (const win of BrowserWindow.getAllWindows()) {
                if (!win.isDestroyed()) {
                    win.webContents.send('lyrics-v2:upgrade', { payload, trackKey });
                }
            }
        });

        let lastSettingsSignature = JSON.stringify(readLyricsSettingsFromStore());
        store.onDidAnyChange(() => {
            const nextSettings = readLyricsSettingsFromStore();
            const nextSignature = JSON.stringify(nextSettings);
            if (nextSignature === lastSettingsSignature) {
                return;
            }
            lastSettingsSignature = nextSignature;
            orch.updateSettings(nextSettings);
        });
    }

    return orch;
}

function songToTrackQuery(
    song: Song & {
        file_path?: string;
        filePath?: string;
        isrc?: string;
        path?: null | string;
        videoId?: string;
    },
): TrackQuery {
    const artist =
        song.artistName ||
        (song.artists?.length ? song.artists.map((a) => a.name).join(', ') : '') ||
        '';
    const album =
        typeof song.album === 'string' ? song.album : (song as { albumName?: string }).albumName;
    const rawDur = song.duration;
    const durationMs =
        typeof rawDur === 'number' && Number.isFinite(rawDur) && rawDur > 0
            ? rawDur > 10_000
                ? Math.round(rawDur)
                : Math.round(rawDur * 1000)
            : undefined;

    return {
        album,
        albumArtist: song.albumArtistName || undefined,
        artist,
        artists: song.artists?.length ? song.artists.map((a) => a.name) : artist ? [artist] : [],
        durationMs,
        filePath: song.filePath || song.file_path || song.path || undefined,
        id: song.id?.toString(),
        isrc: song.isrc || undefined,
        title: song.name || '',
        videoId: resolveSongVideoId(song),
    };
}

function toLegacyMetadataResponse(
    state: LyricsState,
    q: TrackQuery,
): (InternetProviderLyricResponse & Record<string, unknown>) | null {
    const payload = formatLyricsStatePayload(state);
    if (state.kind !== 'ready' && state.kind !== 'instrumental') {
        return null;
    }

    return {
        alternates: payload.alternates,
        artist: q.artists?.[0] || q.artist || '',
        attempts: payload.attempts,
        id: q.id || payload.trackKey || 'v2',
        isInstrumental: payload.isInstrumental,
        lyrics: payload.lyrics || '',
        name: q.title,
        offsetMs: payload.offsetMs,
        plainLyrics: payload.plainLyrics,
        provider: payload.provider,
        rawLrc: payload.rawLrc,
        remote: true,
        score: payload.score,
        source: payload.provider as LyricSource,
        synced: payload.synced,
        syncedLyrics: payload.syncedLyrics,
        syncLevel: payload.syncLevel,
        trackKey: payload.trackKey,
        wordSynced: payload.wordSynced,
    };
}

const getRemoteLyrics = async (song: Song) => {
    try {
        const orch = getLyricsEngine();
        const q = await sanitizeTrackQueryFilePath(
            songToTrackQuery(song as Record<string, unknown> & Song),
        );
        const state = await orch.getLyricsState(q);
        return toLegacyMetadataResponse(state, q);
    } catch (err) {
        log.error('Error in getRemoteLyrics via lyrics-v2 engine:', err);
        return null;
    }
};

const searchRemoteLyrics = async (params: LyricSearchQuery) => {
    const empty = Object.values(LyricSource).reduce(
        (acc, src) => {
            acc[src] = [];
            return acc;
        },
        {} as Record<LyricSource, InternetProviderLyricSearchResponse[]>,
    );

    try {
        const orch = getLyricsEngine();
        const hits = await orch.searchProviders({
            album: params.album,
            artist: params.artist || '',
            artists: params.artist ? [params.artist] : [],
            durationSec: params.duration,
            title: params.name || '',
        });

        const grouped: Record<string, InternetProviderLyricSearchResponse[]> = {};
        for (const h of hits) {
            if (!h.syncLevel) continue;
            const list = grouped[h.provider] ?? [];
            list.push({
                artist: h.artists.join(', '),
                duration: h.durationMs ? Math.round(h.durationMs / 1000) : undefined,
                id: JSON.stringify({
                    album: h.album,
                    artist: h.artists[0] || params.artist || '',
                    duration: h.durationMs ? Math.round(h.durationMs / 1000) : params.duration,
                    isrc: h.isrc,
                    name: h.title,
                    providerId: h.id,
                }),
                isSync: true,
                name: h.title,
                source: h.provider as LyricSource,
            });
            grouped[h.provider] = list;
        }

        for (const [src, list] of Object.entries(grouped)) {
            if (src in empty) {
                empty[src as LyricSource] = orderSearchResults({
                    params,
                    results: list,
                });
            }
        }
        return empty;
    } catch (err) {
        log.error('Error in searchRemoteLyrics:', err);
        return empty;
    }
};

const getRemoteLyricsById = async (
    params: LyricGetQuery,
): Promise<InternetProviderLyricResponse | null> => {
    const { remoteSongId, remoteSource, song } = params;
    try {
        let meta: {
            album?: string;
            artist?: string;
            duration?: number;
            isrc?: string;
            name?: string;
            providerId?: string;
            title?: string;
            videoId?: string;
        } = {};
        if (remoteSongId && remoteSongId.startsWith('{')) {
            try {
                meta = JSON.parse(remoteSongId);
            } catch {
                // plain ID fallback
            }
        }

        const baseQuery: TrackQuery = song
            ? songToTrackQuery(song as Record<string, unknown> & Song)
            : {
                  album: meta.album,
                  artist: meta.artist || '',
                  artists: meta.artist ? [meta.artist] : [],
                  durationSec: meta.duration,
                  isrc: meta.isrc,
                  title: meta.name || meta.title || '',
                  videoId: resolveSongVideoId({ videoId: meta.videoId }),
              };

        if (meta.name || meta.title) {
            baseQuery.title = meta.name || meta.title || baseQuery.title;
        }
        if (meta.artist) {
            baseQuery.artist = meta.artist;
            baseQuery.artists = [meta.artist];
        }
        if (meta.album) baseQuery.album = meta.album;
        if (
            typeof meta.duration === 'number' &&
            Number.isFinite(meta.duration) &&
            meta.duration > 0
        ) {
            baseQuery.durationSec = meta.duration;
            baseQuery.durationMs = Math.round(meta.duration * 1000);
        }
        if (meta.isrc) baseQuery.isrc = meta.isrc;
        const metaVideoId = resolveSongVideoId({ videoId: meta.videoId });
        if (metaVideoId) baseQuery.videoId = metaVideoId;

        const orch = getLyricsEngine();
        const safeQuery = await sanitizeTrackQueryFilePath(baseQuery);
        const candidate = await orch.getByProvider(safeQuery, remoteSource, {
            bypassCache: true,
            bypassGates: Boolean(meta.providerId || meta.name),
            persistToCache: !params.preview,
            providerId: meta.providerId,
            saveAsPreference: !params.preview,
        });
        if (!candidate) return null;

        const prefs = orch.getPrefs(baseQuery);
        const state: LyricsState = candidate.lyrics.isInstrumental
            ? {
                  alternates: [candidate],
                  attempts: {},
                  kind: 'instrumental',
                  offsetMs: prefs.offsetMs,
                  provider: candidate.provider,
                  trackKey: prefs.trackKey,
              }
            : {
                  alternates: [candidate],
                  attempts: {},
                  kind: 'ready',
                  lyrics: candidate.lyrics,
                  offsetMs: prefs.offsetMs,
                  selectedCandidate: candidate,
                  selectedProvider: candidate.provider,
                  trackKey: prefs.trackKey,
              };

        return toLegacyMetadataResponse(state, baseQuery);
    } catch (err) {
        log.error('Error in getRemoteLyricsById:', err);
        return null;
    }
};

ipcMain.handle(
    'lyrics-v2:get',
    async (_event, query: TrackQuery & { bypassCache?: boolean; preferredProvider?: string }) => {
        try {
            const orch = getLyricsEngine();
            const safeQuery = await sanitizeTrackQueryFilePath(query);
            const state = await orch.getLyricsState(safeQuery, {
                bypassCache: query.bypassCache,
                preferredProvider: query.preferredProvider,
            });
            return formatLyricsStatePayload(state);
        } catch (err) {
            log.error('Error in lyrics-v2:get:', err);
            return null;
        }
    },
);

ipcMain.handle('lyrics-v2:getAll', async (_event, query: TrackQuery) => {
    try {
        const orch = getLyricsEngine();
        const safeQuery = await sanitizeTrackQueryFilePath(query);
        return await orch.getAllLyrics(safeQuery);
    } catch (err) {
        log.error('Error in lyrics-v2:getAll:', err);
        return [];
    }
});

ipcMain.handle(
    'lyrics-v2:getByProvider',
    async (_event, query: TrackQuery & { providerName: string; saveAsPreference?: boolean }) => {
        try {
            const orch = getLyricsEngine();
            const safeQuery = await sanitizeTrackQueryFilePath(query);
            const candidate = await orch.getByProvider(safeQuery, query.providerName, {
                saveAsPreference: query.saveAsPreference ?? true,
            });
            if (!candidate) return null;
            const cachedState = orch.getCachedState(safeQuery);
            if (cachedState) {
                return formatLyricsStatePayload(cachedState);
            }
            const prefs = orch.getPrefs(safeQuery);
            return formatLyricsStatePayload(
                candidate.lyrics.isInstrumental
                    ? {
                          alternates: [candidate],
                          attempts: {},
                          kind: 'instrumental',
                          offsetMs: prefs.offsetMs,
                          provider: candidate.provider,
                          trackKey: prefs.trackKey,
                      }
                    : {
                          alternates: [candidate],
                          attempts: {},
                          kind: 'ready',
                          lyrics: candidate.lyrics,
                          offsetMs: prefs.offsetMs,
                          selectedCandidate: candidate,
                          selectedProvider: candidate.provider,
                          trackKey: prefs.trackKey,
                      },
            );
        } catch (err) {
            log.error('Error in lyrics-v2:getByProvider:', err);
            return null;
        }
    },
);

ipcMain.handle(
    'lyrics-v2:pickProvider',
    async (_event, params: { provider: null | string; query: TrackQuery }) => {
        try {
            const orch = getLyricsEngine();
            const safeQuery = await sanitizeTrackQueryFilePath(params.query);
            orch.pickProvider(safeQuery, params.provider);
            const state = await orch.getLyricsState(safeQuery, {
                preferredProvider: params.provider ?? undefined,
            });
            return formatLyricsStatePayload(state);
        } catch (err) {
            log.error('Error in lyrics-v2:pickProvider:', err);
            return null;
        }
    },
);

ipcMain.handle(
    'lyrics-v2:setOffset',
    async (_event, params: { offsetMs: number; queryOrKey: string | TrackQuery }) => {
        try {
            const orch = getLyricsEngine();
            orch.setOffsetMs(params.queryOrKey, params.offsetMs);
            return { offsetMs: Math.round(params.offsetMs), ok: true };
        } catch (err) {
            log.error('Error in lyrics-v2:setOffset:', err);
            return { ok: false };
        }
    },
);

ipcMain.handle('lyrics-v2:getPrefs', async (_event, queryOrKey: string | TrackQuery) => {
    const orch = getLyricsEngine();
    return orch.getPrefs(queryOrKey);
});

ipcMain.handle(
    'lyrics-v2:export',
    async (
        _event,
        params: {
            format: ExportLyricsFormat;
            meta?: { album?: string; artist?: string; title?: string };
            query: TrackQuery;
        },
    ) => {
        try {
            const orch = getLyricsEngine();
            const safeQuery = await sanitizeTrackQueryFilePath(params.query);
            const state = await orch.getLyricsState(safeQuery);
            if (state.kind !== 'ready') return null;
            return orch.exportLyrics(state.lyrics, params.format, params.meta);
        } catch (err) {
            log.error('Error in lyrics-v2:export:', err);
            return null;
        }
    },
);

ipcMain.handle('lyrics-v2:prefetch', async (_event, tracks: TrackQuery[]) => {
    try {
        const orch = getLyricsEngine();
        const safeTracks = Array.isArray(tracks)
            ? await Promise.all(tracks.map((track) => sanitizeTrackQueryFilePath(track)))
            : [];
        orch.prefetch(safeTracks);
    } catch (err) {
        log.error('Error in lyrics-v2:prefetch:', err);
    }
});

ipcMain.handle('lyrics-v2:metrics', async () => {
    const orch = getLyricsEngine();
    return orch.getMetrics();
});

ipcMain.handle('lyrics-v2:clearCache', async (_event, queryOrKey?: string | TrackQuery) => {
    const orch = getLyricsEngine();
    if (queryOrKey) {
        orch.clearTrackCache(queryOrKey);
    } else {
        orch.clearAllCache();
    }
    return { ok: true };
});

ipcMain.handle('lyric-by-song', async (_event, song: Song) => {
    return getRemoteLyrics(song);
});

ipcMain.handle('lyric-search', async (_event, params: LyricSearchQuery) => {
    return searchRemoteLyrics(params);
});

ipcMain.handle('lyric-by-remote-id', async (_event, params: LyricGetQuery) => {
    return getRemoteLyricsById(params);
});

ipcMain.handle('lyric-convert-furigana', async (_event, text: string) => {
    return convertFurigana(text);
});

ipcMain.handle('lyric-convert-furigana-fragment', async (_event, text: string) => {
    return convertFuriganaFragment(text);
});

ipcMain.handle('lyric-parse-text-tokens', async (_event, text: string) => {
    return parseLyricsTextTokens(text);
});

ipcMain.handle('lyric-convert-romaji', async (_event, text: string) => {
    return convertRomaji(text);
});

ipcMain.handle('lyric-convert-romaji-tokens', async (_event, text: string) => {
    return convertRomajiTokens(text);
});
