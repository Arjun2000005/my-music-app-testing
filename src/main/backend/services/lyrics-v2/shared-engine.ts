import os from 'node:os';
import path from 'node:path';

import type { LyricsState } from './types';

import { LyricsOrchestrator, type LyricsOrchestratorConfig } from './orchestrator';
import { exportLyricsFromModel } from './parsers/export';

let sharedOrchestrator: LyricsOrchestrator | null = null;

export function formatLyricsStatePayload(state: LyricsState) {
    if (state.kind === 'ready') {
        const isPlain = state.lyrics.syncLevel === 'plain';
        const lrcOrText = isPlain
            ? state.lyrics.plainText ||
              state.lyrics.lines
                  .filter((l) => !l.isGap)
                  .map((l) => l.text)
                  .join('\n')
            : exportLyricsFromModel(
                  state.lyrics,
                  state.lyrics.syncLevel === 'word' || state.lyrics.syncLevel === 'syllable'
                      ? 'elrc'
                      : 'lrc',
              );

        return {
            alternates: state.alternates,
            attempts: state.attempts,
            fromCache: Boolean(state.fromCache),
            isInstrumental: false,
            kind: 'ready' as const,
            lines: state.lyrics.lines,
            lyrics: lrcOrText,
            lyricsModel: state.lyrics,
            offsetMs: state.offsetMs,
            plainLyrics: isPlain
                ? state.lyrics.plainText ||
                  state.lyrics.lines
                      .filter((l) => !l.isGap)
                      .map((l) => l.text)
                      .join('\n')
                : null,
            provider: state.selectedProvider,
            rawLrc: lrcOrText,
            score: state.selectedCandidate.score,
            selectedCandidate: state.selectedCandidate,
            selectedProvider: state.selectedProvider,
            source: state.selectedProvider,
            stale: Boolean(state.stale),
            synced: !isPlain,
            syncedLyrics: !isPlain
                ? state.lyrics.lines
                      .filter((l) => !l.isGap)
                      .map((l, idx) => ({
                          agent: l.agent,
                          bgText: l.bgText,
                          bgWords: l.bgWords?.map((w) => ({
                              endMs: w.endMs,
                              startMs: w.startMs,
                              text: w.text,
                          })),
                          cueLines: l.words?.length
                              ? [
                                    {
                                        agentId: l.agent,
                                        endMs: l.endMs || l.words[l.words.length - 1].endMs,
                                        index: idx,
                                        startMs: l.startMs,
                                        value: l.text,
                                        words: l.words.map((w) => ({
                                            endMs: w.endMs,
                                            startMs: w.startMs,
                                            text: w.text,
                                        })),
                                    },
                                ]
                              : undefined,
                          endMs: l.endMs,
                          isBackground: l.background,
                          romanization: l.romanization,
                          side: l.side,
                          startMs: l.startMs,
                          text: l.text,
                          timeMs: l.startMs,
                          translation: l.translation,
                          words: l.words?.map((w) => ({
                              endMs: w.endMs,
                              isBg: w.isBg,
                              startMs: w.startMs,
                              text: w.text,
                              timeMs: w.startMs,
                              word: w.text,
                          })),
                      }))
                : undefined,
            syncLevel: state.lyrics.syncLevel,
            trackKey: state.trackKey,
            wordSynced: state.lyrics.syncLevel === 'word' || state.lyrics.syncLevel === 'syllable',
        };
    }

    if (state.kind === 'instrumental') {
        return {
            alternates: state.alternates,
            attempts: state.attempts,
            fromCache: Boolean(state.fromCache),
            isInstrumental: true,
            kind: 'instrumental' as const,
            lines: [],
            lyrics: null,
            lyricsModel: null,
            offsetMs: state.offsetMs,
            plainLyrics: null,
            provider: state.provider ?? 'none',
            score: null,
            selectedCandidate: null,
            selectedProvider: state.provider ?? 'none',
            stale: false,
            synced: false,
            syncLevel: 'plain' as const,
            trackKey: state.trackKey,
            wordSynced: false,
        };
    }

    if (state.kind === 'error') {
        return {
            alternates: [],
            attempts: state.attempts,
            fromCache: false,
            isInstrumental: false,
            kind: 'error' as const,
            lines: [],
            lyrics: null,
            lyricsModel: null,
            offsetMs: state.offsetMs,
            plainLyrics: null,
            provider: 'none',
            reason: state.reason,
            retryable: state.retryable,
            score: null,
            selectedCandidate: null,
            selectedProvider: 'none',
            stale: false,
            synced: false,
            syncLevel: 'plain' as const,
            trackKey: state.trackKey,
            wordSynced: false,
        };
    }

    return {
        alternates: [],
        attempts: state.kind === 'not_found' ? state.attempts : {},
        fromCache: state.kind === 'not_found' ? Boolean(state.fromCache) : false,
        isInstrumental: false,
        kind: state.kind,
        lines: [],
        lyrics: null,
        lyricsModel: null,
        offsetMs: state.kind === 'not_found' ? state.offsetMs : 0,
        plainLyrics: null,
        provider: 'none',
        score: null,
        selectedCandidate: null,
        selectedProvider: 'none',
        stale: false,
        synced: false,
        syncLevel: 'plain' as const,
        trackKey: state.kind === 'not_found' ? state.trackKey : '',
        wordSynced: false,
    };
}

export function getDefaultLyricsDbPath(): string {
    if (process.env.FEISHIN_LYRICS_DB_PATH) {
        return process.env.FEISHIN_LYRICS_DB_PATH;
    }
    return path.join(os.tmpdir(), 'feishin-lyrics-v2.sqlite');
}

export function getSharedOrchestrator(): LyricsOrchestrator {
    if (!sharedOrchestrator) {
        return initSharedOrchestrator();
    }
    return sharedOrchestrator;
}

export function initSharedOrchestrator(config: LyricsOrchestratorConfig = {}): LyricsOrchestrator {
    const resolvedSettings = withEnvApiKeys(config.settings);

    if (sharedOrchestrator) {
        if (resolvedSettings) {
            sharedOrchestrator.updateSettings(resolvedSettings);
        }
        return sharedOrchestrator;
    }

    sharedOrchestrator = new LyricsOrchestrator({
        dbPath: config.dbPath ?? getDefaultLyricsDbPath(),
        hardDeadlineMs: config.hardDeadlineMs,
        logger: config.logger,
        providerTimeoutMs: config.providerTimeoutMs,
        registry: config.registry,
        settings: resolvedSettings,
        softDeadlineMs: config.softDeadlineMs,
        staggerMs: config.staggerMs,
    });
    return sharedOrchestrator;
}

export function resetSharedOrchestrator(): void {
    sharedOrchestrator?.close();
    sharedOrchestrator = null;
}

export function withEnvApiKeys(
    settings?: LyricsOrchestratorConfig['settings'],
): LyricsOrchestratorConfig['settings'] {
    const envSpicyKey = process.env.SPICY_LYRICS_API_KEY?.trim() || undefined;
    const envBetterKey = process.env.BETTER_LYRICS_API_KEY?.trim() || undefined;
    const envPaxsenixKey = process.env.PAXSENIX_API_KEY?.trim() || undefined;
    if (!settings && !envSpicyKey && !envBetterKey && !envPaxsenixKey) {
        return undefined;
    }

    return {
        ...settings,
        betterLyricsApiKey: settings?.betterLyricsApiKey?.trim() || envBetterKey,
        paxsenixApiKey: settings?.paxsenixApiKey?.trim() || envPaxsenixKey,
        spicyLyricsApiKey: settings?.spicyLyricsApiKey?.trim() || envSpicyKey,
    };
}
