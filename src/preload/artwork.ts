import { ipcRenderer } from 'electron';

export interface MotionCoverQuery {
    album?: null | string;
    albumId?: null | string;
    artist?: null | string;
    title?: null | string;
}

export interface MotionCoverResult {
    source: string;
    tall: boolean;
    url: string;
}

export const artwork = {
    getMotionCover: (query: MotionCoverQuery): Promise<MotionCoverResult | null> => {
        return ipcRenderer.invoke('artwork-motion-cover', query);
    },
};
