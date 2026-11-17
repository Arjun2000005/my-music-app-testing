import { ipcRenderer } from 'electron';

import {
    InternetProviderLyricSearchResponse,
    LyricGetQuery,
    LyricSearchQuery,
    LyricSource,
} from '../main/features/core/lyrics';

import { QueueSong } from '/@/shared/types/domain-types';

const getRemoteLyricsBySong = (song: QueueSong) => {
    const result = ipcRenderer.invoke('lyric-by-song', song);
    return result;
};

const searchRemoteLyrics = (
    params: LyricSearchQuery,
): Promise<Record<LyricSource, InternetProviderLyricSearchResponse[]>> => {
    const result = ipcRenderer.invoke('lyric-search', params);
    return result;
};

const getRemoteLyricsByRemoteId = (id: LyricGetQuery) => {
    const result = ipcRenderer.invoke('lyric-by-remote-id', id);
    return result;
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

// New v2 lyrics engine
const getLyricsV2 = (query: any) => {
    return ipcRenderer.invoke('lyrics-v2:get', query);
};

const getAllLyricsV2 = (query: any) => {
    return ipcRenderer.invoke('lyrics-v2:getAll', query);
};

const getByProviderV2 = (query: { providerName: string; title: string; artist: string; durationSec?: number; videoId?: string }) => {
    return ipcRenderer.invoke('lyrics-v2:getByProvider', query);
};

export const lyrics = {
    convertFurigana,
    convertFuriganaFragment,
    convertRomaji,
    convertRomajiTokens,
    getAllLyricsV2,
    getByProviderV2,
    getLyricsV2,
    getRemoteLyricsByRemoteId,
    getRemoteLyricsBySong,
    parseLyricsTextTokens,
    searchRemoteLyrics,
};

export type Lyrics = typeof lyrics;