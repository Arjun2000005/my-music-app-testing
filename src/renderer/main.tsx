import './sentry';
import {
    PersistedClient,
    Persister,
    PersistQueryClientProvider,
} from '@tanstack/react-query-persist-client';
import { del, get, set } from 'idb-keyval';
import { createRoot } from 'react-dom/client';

import { App } from '/@/renderer/app';
import { queryClient } from '/@/renderer/lib/react-query';

const LYRICS_QUERY_PERSIST_BUSTER = 'ox-lyrics-v5';
const MAX_PERSISTED_LYRICS_QUERIES = 25;
const PERSIST_DEBOUNCE_MS = 3000;

const stripAlternates = (value: unknown): unknown => {
    if (!value || typeof value !== 'object' || !('alternates' in value)) {
        return value;
    }
    const copy = { ...(value as Record<string, unknown>) };
    delete copy.alternates;
    return copy;
};

const stripAlternatesFromQueryData = (data: unknown): unknown => {
    if (!data || typeof data !== 'object') {
        return data;
    }

    const record = data as Record<string, unknown>;
    if (!('remoteAuto' in record) && !('selected' in record)) {
        return data;
    }

    return {
        ...record,
        ...(record.remoteAuto !== undefined
            ? { remoteAuto: stripAlternates(record.remoteAuto) }
            : {}),
        ...(record.selected !== undefined ? { selected: stripAlternates(record.selected) } : {}),
    };
};

const compactPersistedClient = (client: PersistedClient): PersistedClient => {
    const recentQueries = [...client.clientState.queries]
        .sort((a, b) => (b.state.dataUpdatedAt ?? 0) - (a.state.dataUpdatedAt ?? 0))
        .slice(0, MAX_PERSISTED_LYRICS_QUERIES)
        .map((query) => ({
            ...query,
            state: {
                ...query.state,
                data: stripAlternatesFromQueryData(query.state.data),
            },
        }));

    return {
        ...client,
        clientState: {
            ...client.clientState,
            queries: recentQueries,
        },
    };
};

const isLyricsQueryKey = (queryKey: readonly unknown[]): boolean =>
    queryKey.includes('song') && queryKey.includes('lyrics') && queryKey.includes('select');

const buildQueriesFingerprint = (client: PersistedClient): string => {
    const parts: string[] = [];
    for (const query of client.clientState.queries) {
        if (query.state.status === 'success' && isLyricsQueryKey(query.queryKey)) {
            parts.push(`${query.queryHash}:${query.state.dataUpdatedAt}`);
        }
    }
    return parts.join('|');
};

function createIDBPersister(idbValidKey: IDBValidKey = 'reactQuery') {
    let lastSavedFingerprint = '';
    let pendingFingerprint = '';
    let pendingClient: null | PersistedClient = null;
    let persistTimer: null | ReturnType<typeof setTimeout> = null;

    const flushPending = async () => {
        if (persistTimer !== null) {
            clearTimeout(persistTimer);
            persistTimer = null;
        }
        const clientToSave = pendingClient;
        const fingerprintToSave = pendingFingerprint;
        pendingClient = null;
        pendingFingerprint = '';

        if (!clientToSave || fingerprintToSave === lastSavedFingerprint) {
            return;
        }

        lastSavedFingerprint = fingerprintToSave;
        await set(idbValidKey, compactPersistedClient(clientToSave));
    };

    if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', () => {
            void flushPending();
        });
    }

    return {
        persistClient: async (client: PersistedClient) => {
            const fingerprint = buildQueriesFingerprint(client);
            if (fingerprint === lastSavedFingerprint || fingerprint === pendingFingerprint) {
                return;
            }

            pendingClient = client;
            pendingFingerprint = fingerprint;
            if (persistTimer !== null) {
                clearTimeout(persistTimer);
            }
            persistTimer = setTimeout(() => {
                void flushPending();
            }, PERSIST_DEBOUNCE_MS);
        },
        removeClient: async () => {
            if (persistTimer !== null) {
                clearTimeout(persistTimer);
                persistTimer = null;
            }
            pendingClient = null;
            pendingFingerprint = '';
            lastSavedFingerprint = '';
            await del(idbValidKey);
        },
        restoreClient: async () => {
            const restored = await get<PersistedClient>(idbValidKey);
            if (!restored) {
                return undefined;
            }

            const compacted = compactPersistedClient(restored);
            lastSavedFingerprint = buildQueriesFingerprint(compacted);
            if (restored.clientState.queries.length > MAX_PERSISTED_LYRICS_QUERIES) {
                await set(idbValidKey, compacted);
            }
            return compacted;
        },
    } as Persister;
}

const indexedDbPersister = createIDBPersister('feishin');

createRoot(document.getElementById('root')!).render(
    <PersistQueryClientProvider
        client={queryClient}
        persistOptions={{
            buster: LYRICS_QUERY_PERSIST_BUSTER,
            dehydrateOptions: {
                shouldDehydrateQuery: (query) => {
                    return query.state.status === 'success' && isLyricsQueryKey(query.queryKey);
                },
            },
            hydrateOptions: {
                defaultOptions: {
                    queries: {
                        gcTime: 1000 * 60 * 30,
                    },
                },
            },
            maxAge: Infinity,
            persister: indexedDbPersister,
        }}
    >
        <App />
    </PersistQueryClientProvider>,
);
