import { ipcRenderer } from 'electron';

import {
    InternetProviderLyricSearchResponse,
    LyricGetQuery,
    LyricSearchQuery,
    LyricSource,
    QueueSong,
} from '../shared/types/domain-types';

const getRemoteLyricsBySong = (song: QueueSong) => {
    return ipcRenderer.invoke('lyric-by-song', song);
};

const searchRemoteLyrics = (
    params: LyricSearchQuery,
): Promise<Record<LyricSource, InternetProviderLyricSearchResponse[]>> => {
    return ipcRenderer.invoke('lyric-search', params);
};

const getRemoteLyricsByRemoteId = (id: LyricGetQuery) => {
    return ipcRenderer.invoke('lyric-by-remote-id', id);
};

const convertFurigana = (text: string): Promise<string> => {
    return ipcRenderer.invoke('lyric-convert-furigana', text);
};

const convertFuriganaFragment = (text: string): Promise<string> => {
    return ipcRenderer.invoke('lyric-convert-furigana-fragment', text);
};

const parseLyricsTextTokens = (text: string) => {
    return ipcRenderer.invoke('lyric-parse-text-tokens', text);
};

const convertRomaji = (text: string): Promise<string> => {
    return ipcRenderer.invoke('lyric-convert-romaji', text);
};

const convertRomajiTokens = (text: string) => {
    return ipcRenderer.invoke('lyric-convert-romaji-tokens', text);
};

const getLyricsV2 = (query: any) => {
    return ipcRenderer.invoke('lyrics-v2:get', query);
};

const getAllLyricsV2 = (query: any) => {
    return ipcRenderer.invoke('lyrics-v2:getAll', query);
};

const getByProviderV2 = (query: {
    artist: string;
    durationSec?: number;
    filePath?: string;
    id?: string;
    isrc?: string;
    providerName: string;
    saveAsPreference?: boolean;
    title: string;
    videoId?: string;
}) => {
    return ipcRenderer.invoke('lyrics-v2:getByProvider', query);
};

const pickProviderV2 = (params: { provider: null | string; query: any }) => {
    return ipcRenderer.invoke('lyrics-v2:pickProvider', params);
};

const setOffsetV2 = (params: { offsetMs: number; queryOrKey: any }) => {
    return ipcRenderer.invoke('lyrics-v2:setOffset', params);
};

const getPrefsV2 = (queryOrKey: any) => {
    return ipcRenderer.invoke('lyrics-v2:getPrefs', queryOrKey);
};

const exportLyricsV2 = (params: {
    format: 'elrc' | 'lrc' | 'ttml' | 'txt';
    meta?: { album?: string; artist?: string; title?: string };
    query: any;
}) => {
    return ipcRenderer.invoke('lyrics-v2:export', params);
};

const prefetchLyricsV2 = (tracks: any[]) => {
    return ipcRenderer.invoke('lyrics-v2:prefetch', tracks);
};

const getMetricsV2 = () => {
    return ipcRenderer.invoke('lyrics-v2:metrics');
};

const clearCacheV2 = (queryOrKey?: any) => {
    return ipcRenderer.invoke('lyrics-v2:clearCache', queryOrKey);
};

const onBackgroundUpgradeV2 = (cb: (data: { payload: any; trackKey: string }) => void) => {
    const listener = (
        _event: Electron.IpcRendererEvent,
        data: { payload: any; trackKey: string },
    ) => {
        cb(data);
    };
    ipcRenderer.on('lyrics-v2:upgrade', listener);
    return () => {
        ipcRenderer.removeListener('lyrics-v2:upgrade', listener);
    };
};

export const lyrics = {
    clearCacheV2,
    convertFurigana,
    convertFuriganaFragment,
    convertRomaji,
    convertRomajiTokens,
    exportLyricsV2,
    getAllLyricsV2,
    getByProviderV2,
    getLyricsV2,
    getMetricsV2,
    getPrefsV2,
    getRemoteLyricsByRemoteId,
    getRemoteLyricsBySong,
    onBackgroundUpgradeV2,
    parseLyricsTextTokens,
    pickProviderV2,
    prefetchLyricsV2,
    searchRemoteLyrics,
    setOffsetV2,
};

export type Lyrics = typeof lyrics;
