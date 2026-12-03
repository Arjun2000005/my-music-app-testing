import isElectron from 'is-electron';
import { useEffect } from 'react';

const GARBAGE_COLLECTION_INTERVAL = 1000 * 60 * 5;

export const useGarbageCollection = () => {
    useEffect(() => {
        if (!isElectron()) {
            return;
        }

        const intervalId = setInterval(() => {
            window.api?.utils?.forceGarbageCollection?.();
        }, GARBAGE_COLLECTION_INTERVAL);

        return () => {
            clearInterval(intervalId);
        };
    }, []);
};
