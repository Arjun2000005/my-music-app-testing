export interface HistoryNavState {
    canGoBack: boolean;
    canGoForward: boolean;
    currentIdx: number;
    maxIdx: number;
}

export const readWindowHistoryIdx = (): number => {
    if (typeof window === 'undefined') return 0;
    const idx = (window.history.state as null | { idx?: unknown })?.idx;
    return typeof idx === 'number' && Number.isFinite(idx) && idx >= 0 ? idx : 0;
};

export const computeHistoryNavState = (
    prevMaxIdx: number,
    currentIdx: number,
    navType: 'POP' | 'PUSH' | 'REPLACE',
): HistoryNavState => {
    const normalizedIdx = Number.isFinite(currentIdx) && currentIdx >= 0 ? currentIdx : 0;
    const normalizedPrevMax = Number.isFinite(prevMaxIdx) && prevMaxIdx >= 0 ? prevMaxIdx : 0;
    const maxIdx = navType === 'PUSH' ? normalizedIdx : Math.max(normalizedPrevMax, normalizedIdx);
    return {
        canGoBack: normalizedIdx > 0,
        canGoForward: normalizedIdx < maxIdx,
        currentIdx: normalizedIdx,
        maxIdx,
    };
};

export interface SearchFilteredExtraPages {
    continuation?: null | string;
    items: any[];
    key: string;
}

export interface SearchFilteredQueryLike {
    continuation?: null | string;
    items?: any[];
}

export const deriveSearchFilteredState = (
    queryData: SearchFilteredQueryLike | undefined,
    extraPages: SearchFilteredExtraPages,
    filterCacheKey: string,
    filterPredicate: (item: any) => boolean,
) => {
    const baseItems = (queryData?.items || []).filter(filterPredicate);
    const hasMatchingExtra = extraPages.key === filterCacheKey;
    if (!hasMatchingExtra || extraPages.items.length === 0) {
        return {
            continuation:
                hasMatchingExtra && extraPages.continuation !== undefined
                    ? extraPages.continuation
                    : queryData?.continuation || null,
            items: baseItems,
        };
    }

    const existingIds = new Set(baseItems.map((item) => item.id));
    const uniqueExtra = extraPages.items.filter((item) => !existingIds.has(item.id));
    return {
        continuation:
            extraPages.continuation !== undefined
                ? extraPages.continuation
                : queryData?.continuation || null,
        items: [...baseItems, ...uniqueExtra],
    };
};

export interface TimedCacheEntry<T> {
    updatedAt: number;
    value: T;
}

export const buildHomeLanguageCacheKey = (languages: string[]): string =>
    languages.length === 0 ? '__all__' : languages.join(',');

export const createTimedMemoryCache = <T>(ttlMs: number) => {
    const store = new Map<string, TimedCacheEntry<T>>();

    return {
        clear: () => store.clear(),
        get: (key: string) => store.get(key),
        isFresh: (entry: TimedCacheEntry<T>, now = Date.now()) => now - entry.updatedAt < ttlMs,
        patch: (key: string, updater: (prev: T) => T) => {
            const existing = store.get(key);
            if (!existing) return;
            store.set(key, {
                updatedAt: existing.updatedAt,
                value: updater(existing.value),
            });
        },
        set: (key: string, value: T, now = Date.now()) => {
            store.set(key, {
                updatedAt: now,
                value,
            });
        },
    };
};
