/**
 * Lyrics Provider Registry
 *
 * Manages the list of providers, their default order, and selection logic.
 * Compatible with Echo-Music's LyricsProviderRegistry patterns.
 */

import type { LyricsProvider, ProviderChoice } from './types';
import { ProviderOutcome } from './types';
import { store } from '../../../features/core/settings';

/**
 * Mapping from classic LyricSource to lyrics-v2 provider names
 */
export const PROVIDER_NAME_MAP: Record<string, string> = {
    'BetterLyrics': 'BetterLyrics',
    'BetterLyricsQQ': 'BetterLyricsQQ',
    'BiniLyrics': 'BiniLyrics',
    'Genius': 'Genius',
    'KuGou': 'KuGou',
    'lrclib.net': 'Lrclib',
    'LyricsOvh': 'LyricsOvh',
    'NetEase': 'NetEase',
    'Paxsenix': 'Paxsenix',
    'QQMusic': 'QQMusic',
    'SimpMusic': 'SimpMusic',
    'SpicyLyrics': 'SpicyLyrics',
    // 'Unison': 'Unison', // Disabled by default - requires enabling in settings
    'YouLyPlus': 'YouLyPlus',
    'YouTubeMusic': 'YouTubeMusic',
    'YouTubeSubtitle': 'YouTubeSubtitle',
};

/**
 * Default provider order
 * Echo-Music providers first, then current-only providers
 */
export const DEFAULT_PROVIDER_ORDER: string[] = [
    // Echo-Music providers
    'BetterLyrics',
    'Unison',
    'YouLyPlus',
    'Lrclib',
    'Paxsenix',
    'KuGou',
    // Current-only providers (to be ported)
    'NetEase',
    'QQMusic',
    'BiniLyrics',
    'SpicyLyrics',
    'Genius',
    'LyricsOvh',
    'BetterLyricsQQ',
];

/**
 * Provider registry - maps provider names to instances
 */
export class ProviderRegistry {
    private allProviderNames: string[] = [];
    private providerMap: Map<string, LyricsProvider> = new Map();

    constructor(private providers: LyricsProvider[]) {
        this.initialize();
    }

    /**
     * Choose the best provider based on outcomes and order
     * Matches Echo-Music's selectProvider semantics
     */
    chooseProvider(order: string[], outcomes: Map<string, ProviderOutcome>): ProviderChoice {
        for (const name of order) {
            const outcome = outcomes.get(name);

            if (outcome === undefined || outcome === null) {
                return { type: 'pending' };
            }

            if (outcome === ProviderOutcome.FAILED) {
                continue;
            }

            if (outcome === ProviderOutcome.SYNCED || outcome === ProviderOutcome.UNSYNCED) {
                return { name, type: 'selected' };
            }
        }

        return { type: 'none' };
    }

    /**
     * Deserialize provider order from storage
     */
    deserializeProviderOrder(orderString: string): string[] {
        if (!orderString.trim()) return this.getDefaultOrder();
        return orderString
            .split(',')
            .map((s) => s.trim())
            .filter((s) => this.allProviderNames.includes(s));
    }

    /**
     * Get all provider names
     */
    getAllProviderNames(): string[] {
        return [...this.allProviderNames];
    }

    /**
     * Get the default provider order
     */
    getDefaultOrder(): string[] {
        return [...this.allProviderNames];
    }

    /**
     * Get enabled providers in order based on user's saved settings
     */
    getOrderedProviders(savedOrder?: string): [string, LyricsProvider][] {
        // Read from settings if not provided
        let orderString = savedOrder;
        if (!orderString) {
            try {
                const saved = store.get('lyrics', []);
                orderString = Array.isArray(saved) ? saved.join(',') : '';
            } catch {
                orderString = '';
            }
        }

        const orderedNames = this.orderedProviderNames(orderString ? Array.isArray(savedOrder) ? savedOrder.join(',') : orderString : '');

        return orderedNames
            .map((name) => [name, this.providerMap.get(name)])
            .filter(([, provider]) => provider !== null && provider.isEnabled()) as [string, LyricsProvider][];
    }

    /**
     * Get enabled providers in order using classic LyricSource names from settings
     */
    getOrderedProvidersFromSettings(): [string, LyricsProvider][] {
        try {
            const saved = store.get('lyrics', []) as string[];
            if (Array.isArray(saved)) {
                // Map classic names to lyrics-v2 provider names
                const mapped = saved.map((s) => PROVIDER_NAME_MAP[s] || s).filter((s) => this.providerMap.has(s));
                return mapped
                    .map((name) => [name, this.providerMap.get(name)!])
                    .filter(([, provider]) => provider.isEnabled()) as [string, LyricsProvider][];
            }
        } catch {
            return this.getOrderedProviders();
        }
    }

    /**
     * Get provider by name
     */
    getProviderByName(name: string): LyricsProvider | null {
        return this.providerMap.get(name) || null;
    }

    /**
     * Get ordered provider names based on saved preference
     */
    orderedProviderNames(savedOrder: string): string[] {
        if (!savedOrder.trim()) return this.getDefaultOrder();

        const saved = savedOrder
            .split(',')
            .map((s) => s.trim())
            .filter((s) => this.allProviderNames.includes(s))
            .filter((value, index, self) => self.indexOf(value) === index);

        return [...saved, ...this.getDefaultOrder().filter((n) => !saved.includes(n))];
    }

    /**
     * Serialize provider order for storage
     */
    serializeProviderOrder(providers: string[]): string {
        return providers.filter((n) => this.allProviderNames.includes(n)).join(',');
    }

    private initialize() {
        for (const provider of this.providers) {
            this.providerMap.set(provider.name, provider);
        }
        this.allProviderNames = Array.from(this.providerMap.keys());
    }
}

/**
 * Create default empty registry for use before providers are initialized
 */
export function createEmptyRegistry(): ProviderRegistry {
    return new ProviderRegistry([]);
}
