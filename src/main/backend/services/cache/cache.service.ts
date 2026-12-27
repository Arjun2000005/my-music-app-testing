interface CacheEntry<T> {
    expiresAt: number;
    value: T;
}

export class CacheService {
    private cache = new Map<string, CacheEntry<unknown>>();
    private inflight = new Map<string, Promise<unknown>>();
    private maxEntries: number;

    constructor(maxEntries = 500) {
        this.maxEntries = maxEntries;
    }

    clear(): void {
        this.cache.clear();
        this.inflight.clear();
    }

    delete(key: string): boolean {
        return this.cache.delete(key);
    }

    get<T>(key: string): null | T {
        const entry = this.cache.get(key);
        if (!entry) return null;

        if (Date.now() > entry.expiresAt) {
            this.cache.delete(key);
            return null;
        }

        // Promote hit to most-recently-used position.
        this.cache.delete(key);
        this.cache.set(key, entry);
        return entry.value as T;
    }

    async getOrFetch<T>(
        key: string,
        ttlSeconds: number,
        fetchFn: () => Promise<T>,
        shouldCache?: (value: T) => boolean,
    ): Promise<T> {
        const cached = this.get<T>(key);
        if (cached !== null) {
            return cached;
        }

        const existing = this.inflight.get(key) as Promise<T> | undefined;
        if (existing) {
            return existing;
        }

        const pending = fetchFn().then((value) => {
            if (value !== undefined && value !== null && (!shouldCache || shouldCache(value))) {
                this.set(key, value, ttlSeconds);
            }
            return value;
        });

        this.inflight.set(key, pending);
        try {
            return await pending;
        } finally {
            if (this.inflight.get(key) === pending) {
                this.inflight.delete(key);
            }
        }
    }

    set<T>(key: string, value: T, ttlSeconds: number): void {
        if (this.cache.has(key)) {
            this.cache.delete(key);
        } else if (this.cache.size >= this.maxEntries) {
            const now = Date.now();
            for (const [entryKey, entry] of this.cache) {
                if (now > entry.expiresAt) {
                    this.cache.delete(entryKey);
                }
            }
            if (this.cache.size >= this.maxEntries) {
                const oldestKey = this.cache.keys().next().value;
                if (oldestKey !== undefined) this.cache.delete(oldestKey);
            }
        }

        this.cache.set(key, {
            expiresAt: Date.now() + ttlSeconds * 1000,
            value,
        });
    }

    size(): number {
        return this.cache.size;
    }
}

export const cache = new CacheService();
export const streamInfoCache = new CacheService(200);
