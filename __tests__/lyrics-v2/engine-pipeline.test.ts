import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type {
    LyricsEntry,
    LyricsProvider,
    ProviderResult,
} from '../../src/main/backend/services/lyrics-v2/types';

import { L1_LRU_MAX_ENTRIES, LyricsCache } from '../../src/main/backend/services/lyrics-v2/cache';
import {
    CIRCUIT_FAILURE_THRESHOLD,
    CIRCUIT_OPEN_MS,
    ProviderHealthTracker,
} from '../../src/main/backend/services/lyrics-v2/health';
import {
    computeTrackKey,
    normalizeTrackQuery,
} from '../../src/main/backend/services/lyrics-v2/normalize';
import { LyricsOrchestrator } from '../../src/main/backend/services/lyrics-v2/orchestrator';
import { exportLyricsFromModel } from '../../src/main/backend/services/lyrics-v2/parsers/export';
import {
    findCurrentLineIndex,
    parseKaraokeLrcToLyrics,
    parseLrcToLyrics,
} from '../../src/main/backend/services/lyrics-v2/parsers/lrc.parser';
import {
    hasUsableLyrics,
    isFlatTimestamps,
    stripCandidateLeadingMetadata,
} from '../../src/main/backend/services/lyrics-v2/parsers/model-utils';
import { parseTtmlToLyrics } from '../../src/main/backend/services/lyrics-v2/parsers/ttml.parser';
import { LocalFileProvider } from '../../src/main/backend/services/lyrics-v2/providers/local.provider';
import { ProviderRegistry } from '../../src/main/backend/services/lyrics-v2/registry';
import { evaluateCandidate } from '../../src/main/backend/services/lyrics-v2/scoring';

describe('Lyrics Engine Core Pipeline', () => {
    describe('Normalization & TrackKey', () => {
        it('cleans feat., Remastered, and Live tags for search while keeping raw display strings and excluding duration from TrackKey', () => {
            const q1 = normalizeTrackQuery({
                album: 'Division Bell (2011 Remastered)',
                artist: 'Pink Floyd - Topic',
                durationMs: 240_000,
                title: 'High Hopes (feat. Somebody) (Remastered 2011)',
            });
            const q2 = normalizeTrackQuery({
                album: 'Division Bell (2011 Remastered)',
                artist: 'Pink Floyd',
                durationMs: 242_500, // 2.5s difference must not fragment key
                title: 'High Hopes - Remastered 2011',
            });

            expect(q1.title).toBe('High Hopes (feat. Somebody) (Remastered 2011)');
            expect(q1.searchTitle).toBe('High Hopes');
            expect(q1.searchArtist).toBe('Pink Floyd');
            expect(q1.trackKey).toBe(q2.trackKey);

            const keyWithIsrc = computeTrackKey({
                isrc: 'GBAYE0601498',
                primaryArtist: 'Pink Floyd',
                searchTitle: 'High Hopes',
                title: 'High Hopes',
            });
            expect(keyWithIsrc).toBe('isrc:GBAYE0601498');
        });
    });

    describe('Hard Gates & 0-100 Scoring', () => {
        const query = normalizeTrackQuery({
            artist: 'Ed Sheeran',
            durationSec: 234,
            title: 'Shape of You',
        });

        it('rejects candidates failing title/artist < 0.8 similarity or duration > 10s delta', () => {
            const validLyrics = parseLrcToLyrics(
                '[00:10.00]Line 1\n[00:15.00]Line 2\n[00:20.00]Line 3\n[00:25.00]Line 4',
                {
                    provider: 'lrclib.net',
                },
            );

            const wrongTitle = evaluateCandidate(query, {
                lyrics: validLyrics,
                matched: {
                    artists: ['Ed Sheeran'],
                    durationMs: 234_000,
                    title: 'Completely Different Song',
                },
                provider: 'lrclib.net',
                score: {
                    artistSim: 0,
                    content: 0,
                    match: 0,
                    reasons: [],
                    source: 0,
                    sync: 0,
                    titleSim: 0,
                    total: 0,
                },
            });
            expect(wrongTitle.pass).toBe(false);
            expect(wrongTitle.reasons[0]).toContain('title similarity');

            const wrongDuration = evaluateCandidate(query, {
                lyrics: validLyrics,
                matched: { artists: ['Ed Sheeran'], durationMs: 260_000, title: 'Shape of You' },
                provider: 'lrclib.net',
                score: {
                    artistSim: 0,
                    content: 0,
                    match: 0,
                    reasons: [],
                    source: 0,
                    sync: 0,
                    titleSim: 0,
                    total: 0,
                },
            });
            expect(wrongDuration.pass).toBe(false);
            expect(wrongDuration.reasons[0]).toContain('duration delta');
        });

        it('rejects placeholder lyrics and detects flat all-zero timestamps', () => {
            expect(
                hasUsableLyrics([{ endMs: 1000, startMs: 0, text: 'Lyrics not available' }]),
            ).toBe(false);
            expect(hasUsableLyrics([{ endMs: 1000, startMs: 0, text: '作词：Someone' }])).toBe(
                false,
            );

            const flat = parseLrcToLyrics('[00:00.00]A\n[00:00.00]B\n[00:00.00]C\n[00:00.00]D', {
                provider: 'test',
            });
            expect(flat.lines).toEqual([]);
            expect(hasUsableLyrics(flat.lines)).toBe(false);
            expect(
                isFlatTimestamps([
                    { isGap: false, startMs: 0, text: 'A' },
                    { isGap: false, startMs: 0, text: 'B' },
                    { isGap: false, startMs: 0, text: 'C' },
                ]),
            ).toBe(true);
        });

        it('computes detailed 0-100 scores with explanatory reasons', () => {
            const wordLyrics = parseLrcToLyrics(
                '[00:10.00]<00:10.00>Hello <00:10.50>world\n[00:15.00]<00:15.00>Line <00:15.50>two\n[00:20.00]<00:20.00>Line <00:20.50>three\n[00:25.00]<00:25.00>Line <00:25.50>four',
                { provider: 'BiniLyrics' },
            );
            const res = evaluateCandidate(
                query,
                {
                    lyrics: wordLyrics,
                    matched: {
                        artists: ['Ed Sheeran'],
                        durationMs: 234_500,
                        title: 'Shape of You',
                    },
                    provider: 'BiniLyrics',
                    score: {
                        artistSim: 0,
                        content: 0,
                        match: 0,
                        reasons: [],
                        source: 0,
                        sync: 0,
                        titleSim: 0,
                        total: 0,
                    },
                },
                {
                    providerOrderCount: 5,
                    providerOrderIndex: 0,
                    providerSuccessRate: 1,
                    trust: 'verified',
                },
            );
            expect(res.pass).toBe(true);
            expect(res.score.match).toBe(40);
            expect(res.score.sync).toBe(35);
            expect(res.score.content).toBe(15);
            expect(res.score.source).toBe(10);
            expect(res.score.total).toBe(100);
            expect(res.reasons.some((r) => r.includes('Sync level word'))).toBe(true);
        });
    });

    describe('QRC / TTML / Export Round-Trip & Gap Markers', () => {
        it('parses QQ QRC XML word-level timings cleanly', () => {
            const qrcXml = `<?xml version="1.0" encoding="utf-8"?>
<QrcInfos><LyricInfo><Lyric_1 LyricType="1" LyricContent="[1000,2000]Hel(1000,500)lo(1500,500) world(2000,1000)&#10;[9500,2000]Next(9500,800) line(10300,1200)"/></LyricInfo></QrcInfos>`;

            const lyrics = parseKaraokeLrcToLyrics(qrcXml, 'BetterLyricsQQ');
            expect(lyrics).not.toBeNull();
            expect(lyrics!.syncLevel).toBe('word');
            const sung = lyrics!.lines.filter((l) => !l.isGap);
            expect(sung.length).toBe(2);
            expect(sung[0].words?.map((w) => w.text).join('')).toBe('Hello world');
            // 9500 - 3000 = 6500ms >= 5000ms -> gap marker inserted between verses!
            expect(lyrics!.lines.some((l) => l.isGap)).toBe(true);
        });

        it('strips leading QQ title-artist and credit headers while preserving QRC parentheses', () => {
            const qrc = `[0,550]Too(0,51) (51,17)Late(68,69) (137,17)(Explicit(171,138))(309,17) (326,17)-(343,17) (360,18)The(378,51) (429,17)Weeknd(446,104)
[550,550]Lyrics(550,20) (570,10)by：(580,20)Abel(600,40) (640,10)Tesfaye(650,50)
[1100,550]Composed(1100,20) (1120,10)by：(1130,20)Abel(1150,40) (1190,10)Tesfaye(1200,50)
[1654,2000]No-(1654,300)no(1954,300) (2254,100)(yeah(2354,300))(2654,100)`;

            const lyrics = parseKaraokeLrcToLyrics(qrc, 'BetterLyricsQQ');
            expect(lyrics).not.toBeNull();
            const sung = lyrics!.lines.filter((l) => !l.isGap);
            expect(sung.length).toBe(1);
            expect(sung[0].text).toBe('No-no');
            expect(sung[0].bgText).toBe('yeah');
            expect(lyrics!.plainText).not.toContain('Lyrics by');
            expect(lyrics!.plainText).not.toContain('Composed by');
            expect(lyrics!.plainText).not.toContain('The Weeknd');
        });

        it('strips standalone Title - Artist header banners when metadata matches, without stripping normal dash lyrics', () => {
            const base = parseLrcToLyrics(
                '[00:00.00]Losers (Explicit) - The Weeknd/Labrinth\n[00:21.47]Only losers go to school',
                { provider: 'BetterLyricsQQ' },
            );
            const stripped = stripCandidateLeadingMetadata(
                base,
                { artists: ['The Weeknd', 'Labrinth'], title: 'Losers' },
                'BetterLyricsQQ',
            );
            expect(stripped.lines.filter((l) => !l.isGap).map((l) => l.text)).toEqual([
                'Only losers go to school',
            ]);

            const dashLyric = parseLrcToLyrics(
                '[00:00.00]Oh - what a night to remember\n[00:04.00]Dancing under stars',
                { provider: 'BetterLyricsQQ' },
            );
            const kept = stripCandidateLeadingMetadata(
                dashLyric,
                { artists: ['The Weeknd'], title: 'Losers' },
                'BetterLyricsQQ',
            );
            expect(kept.lines.filter((l) => !l.isGap).map((l) => l.text)).toEqual([
                'Oh - what a night to remember',
                'Dancing under stars',
            ]);
        });

        it('parses Apple Music TTML with translations, x-bg backing vocals, and whitespace preservation', () => {
            const ttml = `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal" xmlns:ttm="http://www.w3.org/ns/ttml#metadata" itunes:timing="Word" xml:lang="en">
  <head><metadata><iTunesMetadata><translations><translation><text for="L1">Bonjour monde</text></translation></translations></iTunesMetadata></metadata></head>
  <body><div>
    <p begin="1.0s" end="4.0s" itunes:key="L1"><span begin="1.0s" end="1.5s">Hel</span><span begin="1.5s" end="2.0s">lo</span> <span begin="2.0s" end="3.0s">world</span> <span ttm:role="x-bg"><span begin="3.0s" end="3.8s">yeah</span></span></p>
  </div></body>
</tt>`;
            const lyrics = parseTtmlToLyrics(ttml, 'BetterLyrics');
            expect(lyrics).not.toBeNull();
            expect(lyrics!.syncLevel).toBe('word');
            expect(lyrics!.lines[0].text).toBe('Hello world');
            expect(lyrics!.lines[0].bgText).toBe('yeah');
            expect(lyrics!.lines[0].translation).toBe('Bonjour monde');
            expect(lyrics!.lines[0].words?.length).toBe(3);

            const exportedTtml = exportLyricsFromModel(lyrics!, 'ttml', {
                artist: 'A',
                title: 'T',
            });
            expect(exportedTtml).toContain('itunes:timing="Word"');
            expect(exportedTtml).toContain('<span ttm:role="x-bg">');
            expect(exportedTtml).toContain('Bonjour monde');

            const exportedLrc = exportLyricsFromModel(lyrics!, 'elrc', { artist: 'A', title: 'T' });
            expect(exportedLrc).toContain('[ti:T]');
            expect(exportedLrc).toContain('<00:01.00>Hel');

            const exportedTxt = exportLyricsFromModel(lyrics!, 'txt');
            expect(exportedTxt).toContain('Hello world (yeah)');
        });
    });

    describe('Circuit Breaker & Metrics', () => {
        beforeEach(() => vi.useFakeTimers());
        afterEach(() => vi.useRealTimers());

        it('opens circuit after 3 errors for 60s, allows 1 half-open probe, and honors Retry-After', () => {
            const health = new ProviderHealthTracker();
            const start = 1_000_000;

            for (let i = 0; i < CIRCUIT_FAILURE_THRESHOLD; i++) {
                health.recordOutcome('TestProv', 'error', 100, { now: start + i });
            }
            expect(health.canAttempt('TestProv', start + 1000)).toBe(false);
            expect(health.getHealthState('TestProv', start + 1000).circuitState).toBe('open');

            // After 60s: 1 half-open probe allowed; second simultaneous blocked until settled
            const afterCooldown = start + CIRCUIT_OPEN_MS + 100;
            expect(health.canAttempt('TestProv', afterCooldown)).toBe(true);
            health.markAttemptStarted('TestProv', afterCooldown);
            expect(health.canAttempt('TestProv', afterCooldown)).toBe(false);

            // Success resets circuit
            health.recordOutcome('TestProv', 'found', 120, { now: afterCooldown + 120 });
            expect(health.getHealthState('TestProv', afterCooldown + 120).circuitState).toBe(
                'closed',
            );
            expect(health.canAttempt('TestProv', afterCooldown + 120)).toBe(true);

            // Retry-After backoff
            health.recordOutcome('RateProv', 'error', 50, { now: start, retryAfterMs: 15_000 });
            expect(health.canAttempt('RateProv', start + 5_000)).toBe(false);
            expect(health.canAttempt('RateProv', start + 16_000)).toBe(true);
        });
    });

    describe('SQLite Persistence, L1 LRU, Local Sidecar & Prefs', () => {
        let tmpDir: string;

        beforeEach(() => {
            tmpDir = mkdtempSync(path.join(os.tmpdir(), 'feishin-lyrics-test-'));
        });

        afterEach(() => {
            rmSync(tmpDir, { force: true, recursive: true });
        });

        it('persists candidates and track_prefs across cache clear and enforces L1 LRU 250 cap', async () => {
            const dbPath = path.join(tmpDir, 'lyrics.sqlite');
            const cache1 = new LyricsCache(dbPath);

            // Verify L1 cap at 250
            for (let i = 0; i < L1_LRU_MAX_ENTRIES + 20; i++) {
                cache1.save({
                    bestProvider: null,
                    candidates: [],
                    now: 1000 + i,
                    state: 'miss',
                    trackKey: `hash:${i}`,
                });
            }
            expect(cache1.getL1Size()).toBe(L1_LRU_MAX_ENTRIES);

            cache1.setPreferredProvider('isrc:TEST1', 'lrclib.net');
            cache1.setOffsetMs('isrc:TEST1', -350);
            cache1.clearAllCacheKeepingPrefs();
            cache1.close();

            // Re-open SQLite DB from disk and verify track_prefs survived cache wipe
            const cache2 = new LyricsCache(dbPath);
            const prefs = cache2.getPrefs('isrc:TEST1');
            expect(prefs.preferredProvider).toBe('lrclib.net');
            expect(prefs.offsetMs).toBe(-350);
            cache2.close();
        });

        it('reads local sidecar .lrc offline without hitting network providers', async () => {
            const audioPath = path.join(tmpDir, '01 Track.mp3');
            const sidecarPath = path.join(tmpDir, '01 Track.lrc');
            writeFileSync(audioPath, Buffer.alloc(16));
            writeFileSync(
                sidecarPath,
                '[00:05.00]Local offline line one\n[00:10.00]Local offline line two',
            );

            let networkCalls = 0;
            const remoteMock: LyricsProvider = {
                capabilities: { maxSync: 'word', needsDuration: false, needsIsrc: false },
                async fetch(): Promise<ProviderResult> {
                    networkCalls++;
                    return { kind: 'not_found' };
                },
                id: 'RemoteMock',
                name: 'RemoteMock',
                trust: 'verified',
            };

            const reg = new ProviderRegistry();
            reg.registerAll([LocalFileProvider, remoteMock]);
            const orch = new LyricsOrchestrator({
                dbPath: path.join(tmpDir, 'local-test.sqlite'),
                registry: reg,
            });

            const state = await orch.getLyricsState({
                artist: 'Local Artist',
                filePath: audioPath,
                title: 'Track',
            });

            expect(state.kind).toBe('ready');
            if (state.kind === 'ready') {
                expect(state.selectedProvider).toBe('LocalFile');
                expect(state.lyrics.lines[1]?.text || state.lyrics.lines[0]?.text).toContain(
                    'Local offline',
                );
            }
            expect(networkCalls).toBe(0);
            orch.close();
        });
    });

    describe('Binary-search Sync Property', () => {
        it('always returns the last line whose timeMs <= positionMs across sorted inputs and arbitrary seeks', () => {
            for (let seed = 1; seed <= 50; seed++) {
                const count = 20 + (seed % 40);
                const lines: LyricsEntry[] = [];
                let t = seed * 100;
                for (let i = 0; i < count; i++) {
                    t += 500 + ((seed * (i + 7)) % 4000);
                    lines.push({ text: `Line ${i}`, timeMs: t });
                }

                for (let probeIdx = 0; probeIdx < 20; probeIdx++) {
                    const probeMs = Math.floor((t + 2000) * (probeIdx / 19));
                    const actual = findCurrentLineIndex(lines, probeMs);
                    let expected = -1;
                    for (let i = 0; i < lines.length; i++) {
                        if (lines[i].timeMs <= probeMs) expected = i;
                    }
                    expect(actual).toBe(expected);
                }
            }
        });
    });
});
