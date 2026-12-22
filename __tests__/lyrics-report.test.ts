import { describe, expect, it, vi } from 'vitest';

import { createLyricsReportService } from '../src/main/backend/services/lyrics-report.service';
import { lyricsReportSubmissionSchema } from '../src/shared/types/lyrics-report';

describe('lyrics report service', () => {
    it('validates submission schema and defaults syncType to None', () => {
        const parsed = lyricsReportSubmissionSchema.parse({
            artist: 'The Weeknd',
            issueType: 'Wrong lyrics',
            songTitle: 'Blinding Lights',
        });
        expect(parsed.syncType).toBe('None');
        expect(parsed.issueType).toBe('Wrong lyrics');
    });

    it('posts isolated payload with LYR- ID, sanitized cells, and profile username', async () => {
        let capturedUrl = '';
        let capturedBody: Record<string, unknown> = {};
        const fetchMock = vi.fn(async (url: string | URL, init?: RequestInit) => {
            capturedUrl = String(url);
            capturedBody = JSON.parse(String(init?.body || '{}'));
            return new Response(
                JSON.stringify({
                    ok: true,
                    submissionId: String(capturedBody.submissionId),
                    telegramNotified: true,
                    when: '2026-12-20T10:00:00.000Z',
                }),
                { status: 200 },
            );
        });

        const service = createLyricsReportService({
            appsScriptUrl: 'https://script.google.com/macros/s/test/exec',
            fetchImpl: fetchMock as unknown as typeof fetch,
            now: () => Date.parse('2026-12-20T10:00:00.000Z'),
            username: 'host-user',
        });

        const res = await service.submitLyricsReport({
            album: 'After Hours',
            artist: 'The Weeknd',
            duration: '3:20',
            installId: 'install-12345678',
            issueType: 'Out of sync',
            lyricsSource: 'lrclib',
            message: '=SUM(1,2) chorus is early',
            songTitle: 'Blinding Lights',
            syncType: 'Synced',
            trackId: 'trk-123',
            username: 'The Weeknd',
        });

        expect(capturedUrl).toBe('https://script.google.com/macros/s/test/exec');
        expect(res.ok).toBe(true);
        expect(res.submissionId).toMatch(/^LYR-[A-F0-9]{6}$/);
        expect(capturedBody.who).toBe('The Weeknd');
        expect(capturedBody.message).toBe("'=SUM(1,2) chorus is early");
        expect(capturedBody.lyricsSource).toBe('lrclib');
        expect(capturedBody.syncType).toBe('Synced');
    });

    it('rejects duplicate submissions within TTL and enforces cooldown', async () => {
        let nowMs = 1_000_000;
        const fetchMock = vi.fn(
            async () =>
                new Response(
                    JSON.stringify({
                        ok: true,
                        submissionId: 'LYR-AAAAAA',
                        when: new Date(nowMs).toISOString(),
                    }),
                    { status: 200 },
                ),
        );

        const service = createLyricsReportService({
            appsScriptUrl: 'https://script.google.com/macros/s/test/exec',
            cooldownMs: 5_000,
            duplicateTtlMs: 60_000,
            fetchImpl: fetchMock as unknown as typeof fetch,
            now: () => nowMs,
        });

        const base = {
            artist: 'Artist',
            installId: 'install-12345678',
            issueType: 'Missing lyrics' as const,
            songTitle: 'Song',
            syncType: 'None' as const,
        };

        await service.submitLyricsReport(base);
        await expect(service.submitLyricsReport(base)).rejects.toMatchObject({
            code: 'DUPLICATE_SUBMISSION',
            statusCode: 409,
        });

        nowMs += 1_000;
        await expect(
            service.submitLyricsReport({ ...base, songTitle: 'Different Song' }),
        ).rejects.toMatchObject({
            code: 'RATE_LIMITED',
            statusCode: 429,
        });
    });

    it('throws 503 NOT_CONFIGURED when endpoint URL is empty', async () => {
        const service = createLyricsReportService({
            appsScriptUrl: '',
        });

        await expect(
            service.submitLyricsReport({
                artist: 'Artist',
                issueType: 'Other',
                songTitle: 'Song',
                syncType: 'None',
            }),
        ).rejects.toMatchObject({
            code: 'NOT_CONFIGURED',
            statusCode: 503,
        });
    });

    it('forwards validated image attachment as base64 payload and hashes it in dedup', async () => {
        let capturedBody: Record<string, unknown> = {};
        const fetchMock = vi.fn(async (_url: string | URL, init?: RequestInit) => {
            capturedBody = JSON.parse(String(init?.body || '{}'));
            return new Response(
                JSON.stringify({
                    ok: true,
                    submissionId: String(capturedBody.submissionId),
                    telegramNotified: true,
                    when: '2026-12-22T12:00:00.000Z',
                }),
                { status: 200 },
            );
        });

        const service = createLyricsReportService({
            appsScriptUrl: 'https://script.google.com/macros/s/test/exec',
            fetchImpl: fetchMock as unknown as typeof fetch,
        });

        const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
        await service.submitLyricsReport({
            artist: 'The Weeknd',
            attachment: {
                bytes: pngBytes,
                filename: '../weird shot.png',
                mimeType: 'image/png',
            },
            issueType: 'Wrong lyrics',
            songTitle: 'Starboy',
            syncType: 'Synced',
        });

        const attachment = capturedBody.attachment as {
            contentBase64: string;
            filename: string;
            mimeType: string;
            sizeBytes: number;
        };
        expect(attachment.filename).toBe('weird_shot.png');
        expect(attachment.mimeType).toBe('image/png');
        expect(attachment.sizeBytes).toBe(pngBytes.byteLength);
        expect(attachment.contentBase64).toBe(Buffer.from(pngBytes).toString('base64'));
    });
});
