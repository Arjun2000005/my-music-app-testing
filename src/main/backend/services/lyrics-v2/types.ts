export type SyncLevel = 'line' | 'plain' | 'syllable' | 'word';

export const SYNC_LEVEL_RANK: Record<SyncLevel, number> = {
    line: 1,
    plain: 0,
    syllable: 2,
    word: 3,
};

export interface Candidate {
    lyrics: Lyrics;
    matched: {
        artists: string[];
        durationMs?: number;
        isrc?: string;
        title: string;
    };
    provider: string;
    provisional?: boolean;
    rawScore?: Partial<CandidateScore>;
    score: CandidateScore;
    topPriority?: boolean;
}

export interface CandidateScore {
    artistSim: number;
    content: number;
    match: number;
    reasons: string[];
    source: number;
    sync: number;
    titleSim: number;
    total: number;
}

export interface EngineMetricsSnapshot {
    averageFirstLyricsMs: number;
    cacheHitRate: number;
    cacheHitsL1: number;
    cacheHitsL2: number;
    cacheMisses: number;
    firstLyricsP50Ms: number;
    firstLyricsP95Ms: number;
    providers: ProviderMetricsSnapshot[];
    requests: number;
}

export type ExportLyricsFormat = 'elrc' | 'lrc' | 'ttml' | 'txt';

export interface LegacyOrchestratorOptions {
    enabledProviders?: string[];
    enableTranslation?: boolean;
    priority?: LegacyProviderPriority;
    timeoutMs?: number;
}

export type LegacyProviderPriority = 'balanced' | 'quality' | 'speed';

export interface Line {
    agent?: string;
    background?: boolean;
    bgText?: string;
    bgWords?: Word[];
    endMs: number;
    isGap?: boolean;
    romanization?: string;
    side?: 'end' | 'start';
    startMs: number;
    text: string;
    translation?: string;
    words?: Word[];
}

export interface Lyrics {
    attribution?: string;
    fetchedAt: number;
    isInstrumental: boolean;
    language?: string;
    lines: Line[];
    plainText?: string;
    provider: string;
    syncLevel: SyncLevel;
}

export interface LyricsEngineSettings {
    betterLyricsApiKey?: string;
    customYouLyPlusUrl?: string;
    disabledProviders?: string[];
    enabledProviders?: string[];
    enableTranslation?: boolean;
    localOnly?: boolean;
    paxsenixApiKey?: string;
    providerOrder?: string[];
    spicyLyricsApiKey?: string;
}

export interface LyricsEntry {
    agent?: string;
    bgText?: string;
    bgWords?: WordUnit[];
    endTimeMs?: number;
    isBackground?: boolean;
    isGap?: boolean;
    romanization?: string;
    side?: 'end' | 'start';
    text: string;
    timeMs: number;
    translation?: string;
    words?: WordUnit[];
}

export interface LyricsLogger {
    debug(msg: string, ...args: unknown[]): void;
    error(msg: string, ...args: unknown[]): void;
    info(msg: string, ...args: unknown[]): void;
    warn(msg: string, ...args: unknown[]): void;
}

export interface LyricsMetadata {
    album?: string;
    artist?: string;
    attribution?: string;
    offset?: number;
    title?: string;
}

export interface LyricsProvider {
    capabilities: ProviderCapabilities;
    fetch(
        q: NormalizedTrackQuery,
        signal: AbortSignal,
        ctx?: ProviderRuntimeContext,
    ): Promise<ProviderResult>;
    fetchById?(
        providerId: string,
        q: NormalizedTrackQuery,
        signal: AbortSignal,
        ctx?: ProviderRuntimeContext,
    ): Promise<ProviderResult>;
    id: string;
    name: string;
    search?(
        q: NormalizedTrackQuery,
        signal: AbortSignal,
        ctx?: ProviderRuntimeContext,
    ): Promise<ProviderSearchHit[]>;
    trust: ProviderTrust;
}

export interface LyricsResult {
    isEnhanced: boolean;
    lines: LyricsEntry[];
    metadata?: LyricsMetadata;
    raw?: string;
    type?: 'line' | 'plain' | 'word';
}

export type LyricsState =
    | {
          alternates: Candidate[];
          attempts: Record<string, string>;
          fromCache?: boolean;
          kind: 'instrumental';
          offsetMs: number;
          provider?: string;
          trackKey: string;
      }
    | {
          alternates: Candidate[];
          attempts: Record<string, string>;
          fromCache?: boolean;
          kind: 'ready';
          lyrics: Lyrics;
          offsetMs: number;
          selectedCandidate: Candidate;
          selectedProvider: string;
          stale?: boolean;
          trackKey: string;
      }
    | {
          attempts: Record<string, string>;
          fromCache?: boolean;
          kind: 'not_found';
          offsetMs: number;
          trackKey: string;
      }
    | {
          attempts: Record<string, string>;
          kind: 'error';
          offsetMs: number;
          reason?: string;
          retryable: boolean;
          trackKey: string;
      }
    | { kind: 'loading' };

export interface NormalizedTrackQuery {
    album?: string;
    artists: string[];
    durationMs?: number;
    filePath?: string;
    id?: string;
    isrc?: string;
    original: TrackQuery;
    primaryArtist: string;
    searchAlbum?: string;
    searchArtist: string;
    searchTitle: string;
    title: string;
    trackKey: string;
    videoId?: string;
}

export interface ProviderCapabilities {
    isFragileScraper?: boolean;
    maxSync: SyncLevel;
    needsDuration: boolean;
    needsIsrc: boolean;
    needsLocalFile?: boolean;
    needsVideoId?: boolean;
    requiresApiKey?: boolean;
    supportsSearch?: boolean;
}

export interface ProviderHealthState {
    circuitState: 'closed' | 'half-open' | 'open';
    consecutiveFailures: number;
    openUntil: number;
    provider: string;
    rateLimitedUntil: number;
}

export interface ProviderMetricsSnapshot {
    attempts: number;
    circuitState: 'closed' | 'half-open' | 'open';
    consecutiveFailures: number;
    errorRate: number;
    errors: number;
    found: number;
    foundRate: number;
    notFound: number;
    openUntil: number;
    p50Ms: number;
    p95Ms: number;
    provider: string;
    rateLimitedUntil: number;
    winRate: number;
    wins: number;
}

export type ProviderResult =
    | { candidate: Candidate; kind: 'found' }
    | { kind: 'error'; reason: string; retryable: boolean; retryAfterMs?: number }
    | { kind: 'not_found' };

export interface ProviderRuntimeContext {
    betterLyricsApiKey?: string;
    customYouLyPlusUrl?: string;
    enableTranslation?: boolean;
    logger?: LyricsLogger;
    paxsenixApiKey?: string;
    spicyLyricsApiKey?: string;
}

export interface ProviderSearchHit {
    album?: string;
    artists: string[];
    durationMs?: number;
    id: string;
    isrc?: string;
    preview?: string;
    provider: string;
    syncLevel?: SyncLevel;
    title: string;
}

export type ProviderTrust = 'provisional' | 'verified';

export interface TrackQuery {
    album?: string;
    albumArtist?: string;
    artist?: string;
    artists?: string[];
    durationMs?: number;
    durationSec?: number;
    filePath?: string;
    id?: string;
    isrc?: string;
    songId?: string;
    title: string;
    videoId?: string;
}

export interface Word {
    endMs: number;
    isBg?: boolean;
    startMs: number;
    text: string;
}

// Legacy parser / adapter compatibility types preserved for existing callers & tests
export interface WordUnit {
    agent?: string;
    end: number;
    isBg?: boolean;
    start: number;
    text: string;
}
