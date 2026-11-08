import { useEffect, useMemo, useRef, useState } from 'react';

import { ImageRequest } from '/@/shared/types/domain-types';

type FetchPriority = 'auto' | 'high' | 'low';

interface NativeImageState {
    displaySrc?: string;
    status: 'error' | 'idle' | 'loaded' | 'loading';
}

interface UseNativeImageArgs {
    enabled: boolean;
    fetchPriority?: FetchPriority;
    onFetchError?: () => void;
    request?: ImageRequest | null;
}

// Global LRU cache for blob object URLs to prevent revoking active images during virtual scroll
const MAX_BLOB_CACHE_SIZE = 500;
const globalBlobUrlCache = new Map<string, string>();

function cacheBlobUrl(signature: string, objectUrl: string) {
    if (globalBlobUrlCache.has(signature)) {
        globalBlobUrlCache.delete(signature);
    } else if (globalBlobUrlCache.size >= MAX_BLOB_CACHE_SIZE) {
        // Evict oldest entry
        const oldestKey = globalBlobUrlCache.keys().next().value;
        if (oldestKey) {
            const oldUrl = globalBlobUrlCache.get(oldestKey);
            globalBlobUrlCache.delete(oldestKey);
            if (oldUrl) {
                try {
                    URL.revokeObjectURL(oldUrl);
                } catch {}
            }
        }
    }
    globalBlobUrlCache.set(signature, objectUrl);
}

export function useNativeImage({
    enabled,
    fetchPriority,
    onFetchError,
    request,
}: UseNativeImageArgs) {
    const abortControllerRef = useRef<AbortController | null>(null);
    const onFetchErrorRef = useRef(onFetchError);

    const hasCustomAuth = Boolean(
        request?.headers && Object.keys(request.headers).length > 0 ||
        request?.credentials && request.credentials !== 'same-origin',
    );

    const requestSignature = useMemo(() => {
        if (!request) {
            return null;
        }

        return JSON.stringify({
            cacheKey: request.cacheKey,
            credentials: request.credentials,
            headers: request.headers,
            url: request.url,
        });
    }, [request]);

    // For standard URLs with no special auth headers, direct URL display is 100% reliable,
    // avoids CORS issues, uses browser native image decoding & disk cache, and avoids blob revocation.
    const isDirect = !hasCustomAuth && Boolean(request?.url);

    const [state, setState] = useState<NativeImageState>(() => {
        if (isDirect && request?.url) {
            return { displaySrc: request.url, status: 'loaded' };
        }
        if (requestSignature && globalBlobUrlCache.has(requestSignature)) {
            return { displaySrc: globalBlobUrlCache.get(requestSignature), status: 'loaded' };
        }
        return { status: 'idle' };
    });

    onFetchErrorRef.current = onFetchError;

    useEffect(() => {
        if (!request || !requestSignature) {
            abortControllerRef.current?.abort();
            abortControllerRef.current = null;
            setState({ status: 'idle' });
            return;
        }

        // Direct URL: instant loaded state
        if (isDirect) {
            setState({ displaySrc: request.url, status: 'loaded' });
            return;
        }

        // Check global blob cache
        const cachedBlobUrl = globalBlobUrlCache.get(requestSignature);
        if (cachedBlobUrl) {
            setState({ displaySrc: cachedBlobUrl, status: 'loaded' });
            return;
        }

        if (!enabled) {
            setState((currentState) =>
                currentState.displaySrc
                    ? { ...currentState, status: 'loaded' }
                    : { status: 'idle' },
            );
            return;
        }

        abortControllerRef.current?.abort();
        setState({ status: 'loading' });

        const abortController = new AbortController();
        abortControllerRef.current = abortController;

        void (async () => {
            try {
                const init = {
                    credentials: request.credentials,
                    headers: request.headers,
                    signal: abortController.signal,
                } as RequestInit & { priority?: FetchPriority };

                if (fetchPriority) {
                    init.priority = fetchPriority;
                }

                const response = await fetch(request.url, init);

                if (!response.ok) {
                    throw new Error(`Failed to load image: ${response.status}`);
                }

                const blob = await response.blob();

                if (abortController.signal.aborted) {
                    return;
                }

                const objectUrl = URL.createObjectURL(blob);
                cacheBlobUrl(requestSignature, objectUrl);
                setState({ displaySrc: objectUrl, status: 'loaded' });
            } catch {
                if (abortController.signal.aborted) {
                    return;
                }

                setState({ status: 'error' });
                onFetchErrorRef.current?.();
            } finally {
                if (abortControllerRef.current === abortController) {
                    abortControllerRef.current = null;
                }
            }
        })();

        return () => {
            abortController.abort();
            if (abortControllerRef.current === abortController) {
                abortControllerRef.current = null;
            }
        };
    }, [enabled, fetchPriority, isDirect, request, requestSignature]);

    return {
        displaySrc: state.displaySrc,
        isError: state.status === 'error',
        isLoaded: state.status === 'loaded',
        isLoading: state.status === 'loading',
    };
}
