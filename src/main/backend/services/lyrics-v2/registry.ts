import type { ProviderHealthTracker } from './health';
import type { LyricsEngineSettings, LyricsProvider, NormalizedTrackQuery } from './types';

import {
    BetterLyricsProvider,
    BetterLyricsQQProvider,
    BiniLyricsProvider,
    GeniusProvider,
    KuGouProvider,
    LocalFileProvider,
    LrcLibProvider,
    LyricsOvhProvider,
    NetEaseProvider,
    PaxsenixProvider,
    QQMusicProvider,
    SimpMusicProvider,
    SpicyLyricsProvider,
    UnisonProvider,
    YouLyPlusProvider,
    YouTubeProvider,
    YouTubeSubtitleProvider,
} from './providers';

export const DEFAULT_PROVIDER_ORDER: string[] = [
    'LocalFile',
    'BiniLyrics',
    'YouLyPlus',
    'BetterLyrics',
    'BetterLyricsQQ',
    'SpicyLyrics',
    'Paxsenix',
    'lrclib.net',
    'KuGou',
    'NetEase',
    'QQMusic',
    'Unison',
    'LyricsOvh',
    'YouTubeMusic',
    'YouTubeSubtitle',
    'Genius',
    'SimpMusic',
];

// Fragile/blocked scrapers are kept off by default per Reference Architecture section 8
export const DEFAULT_ENABLED_PROVIDERS: Set<string> = new Set([
    'BetterLyrics',
    'BetterLyricsQQ',
    'BiniLyrics',
    'KuGou',
    'LocalFile',
    'lrclib.net',
    'LyricsOvh',
    'NetEase',
    'Paxsenix',
    'QQMusic',
    'SpicyLyrics',
    'Unison',
    'YouLyPlus',
    'YouTubeMusic',
    'YouTubeSubtitle',
]);

const ALIAS_TO_ID: Record<string, string> = {
    betterlyrics: 'BetterLyrics',
    betterlyricsqq: 'BetterLyricsQQ',
    binilyrics: 'BiniLyrics',
    genius: 'Genius',
    kugou: 'KuGou',
    local: 'LocalFile',
    localfile: 'LocalFile',
    lrclib: 'lrclib.net',
    'lrclib.net': 'lrclib.net',
    lrclibnet: 'lrclib.net',
    'lyrics.ovh': 'LyricsOvh',
    lyricsovh: 'LyricsOvh',
    lyricsplus: 'YouLyPlus',
    netease: 'NetEase',
    paxsenix: 'Paxsenix',
    qqmusic: 'QQMusic',
    simpmusic: 'SimpMusic',
    spicylyrics: 'SpicyLyrics',
    unison: 'Unison',
    youlyplus: 'YouLyPlus',
    youtube: 'YouTubeMusic',
    youtubemusic: 'YouTubeMusic',
    youtubesubtitle: 'YouTubeSubtitle',
};

export class ProviderRegistry {
    private providers = new Map<string, LyricsProvider>();
    private settings: LyricsEngineSettings = {};

    constructor(settings: LyricsEngineSettings = {}) {
        this.settings = { ...settings };
    }

    public getAllProviders(): LyricsProvider[] {
        return Array.from(this.providers.values());
    }

    public getEnabledOrder(): string[] {
        const disabled = new Set((this.settings.disabledProviders ?? []).map(canonicalProviderId));

        let order: string[];
        if (this.settings.enabledProviders?.length) {
            const explicit = this.settings.enabledProviders.map(canonicalProviderId);
            // Keep LocalFile automatically eligible if registered unless explicitly disabled
            if (
                !explicit.includes('LocalFile') &&
                this.providers.has('LocalFile') &&
                !disabled.has('LocalFile')
            ) {
                order = ['LocalFile', ...explicit];
            } else {
                order = explicit;
            }
        } else {
            const baseOrder = this.settings.providerOrder?.length
                ? this.settings.providerOrder.map(canonicalProviderId)
                : [
                      ...DEFAULT_PROVIDER_ORDER,
                      ...Array.from(this.providers.keys()).filter(
                          (id) => !DEFAULT_PROVIDER_ORDER.includes(id),
                      ),
                  ];
            order = baseOrder.filter((id) => {
                if (DEFAULT_PROVIDER_ORDER.includes(id)) {
                    return (
                        DEFAULT_ENABLED_PROVIDERS.has(id) ||
                        !this.providers.get(id)?.capabilities.isFragileScraper
                    );
                }
                return !this.providers.get(id)?.capabilities.isFragileScraper;
            });
        }

        const deduped: string[] = [];
        const seen = new Set<string>();
        for (const id of order) {
            if (seen.has(id) || disabled.has(id) || !this.providers.has(id)) continue;
            seen.add(id);
            deduped.push(id);
        }
        return deduped;
    }

    public getProvider(id: string): LyricsProvider | undefined {
        return this.providers.get(id) ?? this.providers.get(canonicalProviderId(id));
    }

    public getSettings(): LyricsEngineSettings {
        return { ...this.settings };
    }

    public planForQuery(
        q: NormalizedTrackQuery,
        opts: {
            health?: ProviderHealthTracker;
            now?: number;
            preferredProvider?: null | string;
        } = {},
    ): LyricsProvider[] {
        const now = opts.now ?? Date.now();
        if (this.settings.localOnly) {
            const local = this.providers.get('LocalFile');
            if (!local || !q.filePath) return [];
            return [local];
        }

        const enabledOrder = this.getEnabledOrder();
        const planned: LyricsProvider[] = [];

        for (const id of enabledOrder) {
            const p = this.providers.get(id);
            if (!p) continue;
            const caps = p.capabilities;

            if (caps.needsLocalFile && !q.filePath) continue;
            if (caps.needsDuration && !q.durationMs) continue;
            if (caps.needsIsrc && !q.isrc) continue;
            if (caps.needsVideoId && !q.videoId) continue;
            if (
                caps.requiresApiKey &&
                ((id === 'SpicyLyrics' && !this.settings.spicyLyricsApiKey?.trim()) ||
                    (id === 'Paxsenix' && !this.settings.paxsenixApiKey?.trim()))
            ) {
                continue;
            }
            if (opts.health && !opts.health.canAttempt(p.id, now)) continue;

            planned.push(p);
        }

        // Put LocalFile always first when present; honor preferredProvider right after LocalFile
        const preferredId = opts.preferredProvider
            ? canonicalProviderId(opts.preferredProvider)
            : null;
        planned.sort((a, b) => {
            if (a.id === 'LocalFile') return -1;
            if (b.id === 'LocalFile') return 1;
            if (preferredId) {
                if (a.id === preferredId) return -1;
                if (b.id === preferredId) return 1;
            }
            return enabledOrder.indexOf(a.id) - enabledOrder.indexOf(b.id);
        });

        return planned;
    }

    public register(provider: LyricsProvider): void {
        this.providers.set(provider.id, provider);
    }

    public registerAll(list: LyricsProvider[]): void {
        for (const p of list) this.register(p);
    }

    public unregister(id: string): void {
        this.providers.delete(canonicalProviderId(id));
    }

    public updateSettings(settings: LyricsEngineSettings): void {
        this.settings = { ...this.settings, ...settings };
    }
}

export function canonicalProviderId(name: string): string {
    const trimmed = name.trim();
    const clean = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
    return ALIAS_TO_ID[clean] ?? ALIAS_TO_ID[trimmed.toLowerCase()] ?? trimmed;
}

export function createDefaultRegistry(settings: LyricsEngineSettings = {}): ProviderRegistry {
    const registry = new ProviderRegistry(settings);
    registry.registerAll([
        LocalFileProvider,
        BiniLyricsProvider,
        YouLyPlusProvider,
        BetterLyricsProvider,
        BetterLyricsQQProvider,
        SpicyLyricsProvider,
        LrcLibProvider,
        KuGouProvider,
        NetEaseProvider,
        QQMusicProvider,
        UnisonProvider,
        LyricsOvhProvider,
        YouTubeProvider,
        YouTubeSubtitleProvider,
        GeniusProvider,
        SimpMusicProvider,
        PaxsenixProvider,
    ]);
    return registry;
}
