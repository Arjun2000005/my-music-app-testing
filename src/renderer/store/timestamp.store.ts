import { del, get, set } from 'idb-keyval';
import { useEffect, useState } from 'react';
import { persist, subscribeWithSelector } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

interface TimestampState {
    setTimestamp: (timestamp: number) => void;
    timestamp: number;
}

const TIMESTAMP_PERSIST_INTERVAL_MS = 5000;
let lastPersistedAt = 0;
let pendingPersist: null | { name: string; timestamp: number } = null;
let persistTimer: null | ReturnType<typeof setTimeout> = null;
let flushListenersAttached = false;

export const flushPersistedTimestamp = () => {
    if (persistTimer !== null) {
        clearTimeout(persistTimer);
        persistTimer = null;
    }
    if (!pendingPersist) return;
    const { name, timestamp } = pendingPersist;
    pendingPersist = null;
    lastPersistedAt = Date.now();
    void set(name, timestamp);
};

const attachFlushListeners = () => {
    if (flushListenersAttached || typeof window === 'undefined') return;
    flushListenersAttached = true;
    window.addEventListener('pagehide', flushPersistedTimestamp);
    window.addEventListener('beforeunload', flushPersistedTimestamp);
    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'hidden') {
                flushPersistedTimestamp();
            }
        });
    }
};

const timestampStorage = {
    getItem: async (name: string) => {
        const value = await get(name);
        if (value === undefined) {
            return null;
        }
        return { state: { timestamp: value }, version: 1 } as const;
    },
    removeItem: async (name: string) => {
        if (persistTimer !== null) {
            clearTimeout(persistTimer);
            persistTimer = null;
        }
        pendingPersist = null;
        await del(name);
    },
    setItem: async (name: string, value: { state: { timestamp: number }; version?: number }) => {
        attachFlushListeners();
        const timestamp = value.state.timestamp;
        pendingPersist = { name, timestamp };

        const now = Date.now();
        const elapsed = now - lastPersistedAt;
        // Write immediately on reset (0) or after interval; otherwise coalesce trailing disk writes
        if (timestamp === 0 || elapsed >= TIMESTAMP_PERSIST_INTERVAL_MS) {
            if (persistTimer !== null) {
                clearTimeout(persistTimer);
                persistTimer = null;
            }
            pendingPersist = null;
            lastPersistedAt = now;
            await set(name, timestamp);
            return;
        }

        if (persistTimer === null) {
            persistTimer = setTimeout(
                flushPersistedTimestamp,
                TIMESTAMP_PERSIST_INTERVAL_MS - elapsed,
            );
        }
    },
};

export const useTimestampStoreBase = createWithEqualityFn<TimestampState>()(
    persist(
        subscribeWithSelector((set) => ({
            setTimestamp: (timestamp: number) => {
                set({ timestamp });
            },
            timestamp: 0,
        })),
        {
            name: 'player-timestamp',
            storage: timestampStorage,
            version: 1,
        },
    ),
);

export const subscribePlayerProgress = (
    onChange: (properties: { timestamp: number }, prev: { timestamp: number }) => void,
) => {
    return useTimestampStoreBase.subscribe(
        (state) => state.timestamp,
        (timestamp, prevTimestamp) => {
            onChange({ timestamp }, { timestamp: prevTimestamp });
        },
        {
            equalityFn: (a, b) => {
                return a === b;
            },
        },
    );
};

export const usePlayerProgress = () => {
    return useTimestampStoreBase((state) => state.timestamp);
};

export const usePlayerTimestamp = (enabled = true) => {
    const [timestamp, setLocalTimestamp] = useState(() =>
        enabled ? useTimestampStoreBase.getState().timestamp : 0,
    );

    useEffect(() => {
        if (!enabled) {
            return undefined;
        }

        // Immediate sync on mount / re-enable
        setLocalTimestamp(useTimestampStoreBase.getState().timestamp);

        // Subscribe directly to Zustand state updates for instantaneous real-time updates
        const unsubscribe = useTimestampStoreBase.subscribe(
            (state) => state.timestamp,
            (nextTimestamp) => {
                setLocalTimestamp(nextTimestamp);
            },
        );

        return () => unsubscribe();
    }, [enabled]);

    return timestamp;
};

export const usePlayerWholeSeconds = (enabled = true) => {
    const [seconds, setSeconds] = useState(() =>
        enabled ? Math.floor(useTimestampStoreBase.getState().timestamp) : 0,
    );

    useEffect(() => {
        if (!enabled) {
            return undefined;
        }

        setSeconds(Math.floor(useTimestampStoreBase.getState().timestamp));

        const unsubscribe = useTimestampStoreBase.subscribe(
            (state) => Math.floor(state.timestamp),
            (nextSeconds) => {
                setSeconds(nextSeconds);
            },
        );

        return () => unsubscribe();
    }, [enabled]);

    return seconds;
};

export const setTimestamp = (timestamp: number) => {
    useTimestampStoreBase.getState().setTimestamp(timestamp);
};
