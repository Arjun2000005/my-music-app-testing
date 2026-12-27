import type { Request, Response } from 'express';

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type {
    LyricsProvider,
    NormalizedTrackQuery,
    ProviderResult,
} from '../../src/main/backend/services/lyrics-v2/types';

import { LyricsController } from '../../src/main/backend/controllers/lyrics.controller';
import { classifyProviderError, fetchJson } from '../../src/main/backend/services/lyrics-v2/http';
import { LyricsOrchestrator } from '../../src/main/backend/services/lyrics-v2/orchestrator';
import { parseLrcToLyrics } from '../../src/main/backend/services/lyrics-v2/parsers/lrc.parser';
import { ProviderRegistry } from '../../src/main/backend/services/lyrics-v2/registry';
import {
    formatLyricsStatePayload,
    resetSharedOrchestrator,
} from '../../src/main/backend/services/lyrics-v2/shared-engine';
import { splitWordCues } from '../../src/renderer/features/lyrics/api/split-word-cue';

function mockResponse() {
    const res: Partial<Response> & { body?: unknown; statusCode?: number; textBody?: string } = {
        json(payload: unknown) {
            res.body = payload;
            return res as Response;
        },
        send(payload: unknown) {
            res.textBody = String(payload);
            return res as Response;
        },
        status(code: number) {
            res.statusCode = code;
            return res as Response;
        },
        type() {
            return res as Response;
        },
    };
    return res as Response & { body?: any; statusCode?: number; textBody?: string };
}

describe('Fault Injection & Express Controller Integration', () => {
    afterEach(() => {
        vi.restoreAllMocks();
        resetSharedOrchestrator();
    });

    it('detects Cloudflare HTML challenge pages and 429 Retry-After headers as retryable errors', async () => {
        vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response('<!doctype html><html><script>window._cf_chl_opt={}</script></html>', {
                headers: { 'content-type': 'text/html' },
                status: 403,
            }),
        );

        await expect(fetchJson('https://example.com/lyrics')).rejects.toThrow(/Cloudflare/);

        vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
            new Response('', {
                headers: { 'retry-after': '12' },
                status: 429,
            }),
        );

        try {
            await fetchJson('https://example.com/rate-limit');
            expect.fail('Expected 429 error');
        } catch (err) {
            const classified = classifyProviderError(err);
            expect(classified.kind).toBe('error');
            if (classified.kind === 'error') {
                expect(classified.retryable).toBe(true);
                expect(classified.retryAfterMs).toBe(12_000);
            }
        }
    });

    it('serves stale cached lyrics immediately and refreshes in the background', async () => {
        let nowMs = 1_000_000;
        vi.spyOn(Date, 'now').mockImplementation(() => nowMs);

        let callCount = 0;
        const upgradingProvider: LyricsProvider = {
            capabilities: { maxSync: 'word', needsDuration: false, needsIsrc: false },
            async fetch(): Promise<ProviderResult> {
                callCount++;
                const raw =
                    callCount === 1
                        ? '[00:01.00]Initial line'
                        : '[00:01.00]<00:01.00>Upgraded <00:01.50>word';
                return {
                    candidate: {
                        lyrics: parseLrcToLyrics(raw, { provider: 'UpgradeProv' }),
                        matched: { artists: ['Artist'], durationMs: 180_000, title: 'Song' },
                        provider: 'UpgradeProv',
                        score: {
                            artistSim: 1,
                            content: 15,
                            match: 40,
                            reasons: [],
                            source: 10,
                            sync: 20,
                            titleSim: 1,
                            total: 85,
                        },
                    },
                    kind: 'found',
                };
            },
            id: 'UpgradeProv',
            name: 'UpgradeProv',
            trust: 'verified',
        };

        const reg = new ProviderRegistry();
        reg.register(upgradingProvider);
        const orch = new LyricsOrchestrator({ registry: reg });

        const upgrades: string[] = [];
        orch.onBackgroundUpgrade((_k, st) => {
            if (st.kind === 'ready') upgrades.push(st.lyrics.syncLevel);
        });

        const first = await orch.getLyricsState({
            artist: 'Artist',
            durationSec: 180,
            title: 'Song',
        });
        expect(first.kind).toBe('ready');
        if (first.kind === 'ready') expect(first.lyrics.syncLevel).toBe('line');

        // Advance past 7-day line-sync TTL so cache entry is stale
        nowMs += 8 * 24 * 60 * 60 * 1000;

        const second = await orch.getLyricsState({
            artist: 'Artist',
            durationSec: 180,
            title: 'Song',
        });
        expect(second.kind).toBe('ready');
        if (second.kind === 'ready') {
            expect(second.fromCache).toBe(true);
            expect(second.stale).toBe(true);
            expect(second.lyrics.syncLevel).toBe('line');
        }

        // Wait microtask queue for background refresh to complete
        await new Promise((r) => setTimeout(r, 20));
        expect(callCount).toBe(2);
        expect(upgrades).toContain('word');

        const third = await orch.getLyricsState({
            artist: 'Artist',
            durationSec: 180,
            title: 'Song',
        });
        expect(third.kind).toBe('ready');
        if (third.kind === 'ready') expect(third.lyrics.syncLevel).toBe('word');
    });

    it('handles localOnly mode and instrumental tracks cleanly', async () => {
        let networkCalls = 0;
        const instProvider: LyricsProvider = {
            capabilities: { maxSync: 'line', needsDuration: false, needsIsrc: false },
            async fetch(q: NormalizedTrackQuery): Promise<ProviderResult> {
                networkCalls++;
                return {
                    candidate: {
                        lyrics: parseLrcToLyrics('', {
                            isInstrumental: true,
                            provider: 'InstProv',
                        }),
                        matched: { artists: q.artists, durationMs: q.durationMs, title: q.title },
                        provider: 'InstProv',
                        score: {
                            artistSim: 1,
                            content: 15,
                            match: 40,
                            reasons: [],
                            source: 10,
                            sync: 20,
                            titleSim: 1,
                            total: 85,
                        },
                    },
                    kind: 'found',
                };
            },
            id: 'InstProv',
            name: 'InstProv',
            trust: 'verified',
        };

        const reg = new ProviderRegistry();
        reg.register(instProvider);
        const orch = new LyricsOrchestrator({ registry: reg });

        const st = await orch.getLyricsState({
            artist: 'Metallica',
            durationSec: 507,
            title: 'Orion',
        });
        expect(st.kind).toBe('instrumental');

        // Local-only mode must never touch network providers
        orch.updateSettings({ localOnly: true });
        const localOnlySt = await orch.getLyricsState({
            artist: 'Other',
            durationSec: 200,
            title: 'Track',
        });
        expect(localOnlySt.kind).toBe('not_found');
        expect(networkCalls).toBe(1);
    });

    it('Express LyricsController picks, offsets, exports, and blocks missing required parameters', async () => {
        const tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ox-lyrics-ctrl-'));
        const prevDbPath = process.env.FEISHIN_LYRICS_DB_PATH;
        process.env.FEISHIN_LYRICS_DB_PATH = path.join(tempDbDir, 'lyrics.sqlite');
        resetSharedOrchestrator();
        try {
            const badReq = { query: {} } as unknown as Request;
            const badRes = mockResponse();
            await LyricsController.getLyrics(badReq, badRes);
            expect(badRes.statusCode).toBe(400);

            const pickReq = {
                body: { provider: 'lrclib.net', trackKey: 'isrc:HTTP1' },
            } as unknown as Request;
            const pickRes = mockResponse();
            await LyricsController.pickProvider(pickReq, pickRes);
            expect(pickRes.statusCode).toBe(200);
            expect(pickRes.body).toEqual({ ok: true });

            const offReq = {
                body: { offsetMs: 420, trackKey: 'isrc:HTTP1' },
            } as unknown as Request;
            const offRes = mockResponse();
            await LyricsController.setOffset(offReq, offRes);
            expect(offRes.statusCode).toBe(200);
            expect(offRes.body).toEqual({ offsetMs: 420, ok: true });

            const metricsRes = mockResponse();
            await LyricsController.getMetrics({} as Request, metricsRes);
            expect(metricsRes.statusCode).toBe(200);
            expect(metricsRes.body).toHaveProperty('providers');
            expect(metricsRes.body).toHaveProperty('cacheHitRate');
        } finally {
            resetSharedOrchestrator();
            if (prevDbPath === undefined) {
                delete process.env.FEISHIN_LYRICS_DB_PATH;
            } else {
                process.env.FEISHIN_LYRICS_DB_PATH = prevDbPath;
            }
            fs.rmSync(tempDbDir, { force: true, recursive: true });
        }
    });

    it('formatLyricsStatePayload -> splitWordCues exposes both text and word and guards undefined cue text', () => {
        const lyricsModel = parseLrcToLyrics(
            '[00:01.00]<00:01.00>Hel<00:01.40>lo <00:01.90>world',
            {
                provider: 'YouLyPlus',
            },
        );
        const httpPayload = formatLyricsStatePayload({
            alternates: [],
            attempts: {},
            kind: 'ready',
            lyrics: lyricsModel,
            offsetMs: 0,
            selectedCandidate: {
                lyrics: lyricsModel,
                matched: { artists: ['A'], title: 'T' },
                provider: 'YouLyPlus',
                score: {
                    artistSim: 1,
                    content: 15,
                    match: 40,
                    reasons: [],
                    source: 10,
                    sync: 35,
                    titleSim: 1,
                    total: 100,
                },
            },
            selectedProvider: 'YouLyPlus',
            trackKey: 'k1',
        });

        // Both text and word must be present on HTTP word items for Echo & v2 consumers
        const words = httpPayload.syncedLyrics?.[0].words ?? [];
        expect(words.length).toBeGreaterThan(0);
        expect(words[0]).toHaveProperty('text');
        expect(words[0]).toHaveProperty('word');

        const split = splitWordCues(
            words.map((w: any) => ({
                endMs: w.endMs,
                startMs: w.startMs ?? w.timeMs,
                text: w.word ?? w.text ?? '',
            })),
        );
        expect(split.every((w) => typeof w.text === 'string' && w.text.length > 0)).toBe(true);

        // Guard against missing/undefined word.text from malformed server payloads
        expect(() =>
            splitWordCues([
                { endMs: 500, startMs: 0, text: undefined as unknown as string },
                { endMs: 1000, startMs: 500, text: 'valid' },
            ]),
        ).not.toThrow();
    });
});
