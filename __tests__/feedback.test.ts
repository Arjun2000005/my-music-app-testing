import type { Request, Response } from 'express';

import { describe, expect, it, vi } from 'vitest';

import { createFeedbackController } from '../src/main/backend/controllers/feedback.controller';
import {
    buildHostOsSummary,
    createFeedbackService,
    FeedbackServiceError,
} from '../src/main/backend/services/feedback.service';
import {
    FEEDBACK_MAX_ATTACHMENT_BYTES,
    FEEDBACK_MAX_MESSAGE_LENGTH,
    feedbackSubmissionSchema,
    matchesAttachmentMagicBytes,
    sanitizeSpreadsheetCell,
    validateFeedbackAttachmentMeta,
} from '../src/shared/types/feedback';

const VALID_PNG_BYTES = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01,
]);
const EXE_HEADER_BYTES = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00]);

function createMockResponse() {
    let statusCode = 200;
    let body: unknown = null;
    const res = {
        json(payload: unknown) {
            body = payload;
            return this;
        },
        status(code: number) {
            statusCode = code;
            return this;
        },
    } as unknown as Response;

    return {
        getBody: () => body as Record<string, unknown>,
        getStatus: () => statusCode,
        res,
    };
}

describe('Feedback shared validation and sanitization', () => {
    it('validates Feedback and Issue message bounds', () => {
        expect(
            feedbackSubmissionSchema.safeParse({
                message: 'Add waveform seek preview',
                type: 'Feedback',
            }).success,
        ).toBe(true);

        expect(
            feedbackSubmissionSchema.safeParse({
                message: 'Crash on queue clear',
                type: 'Issue',
            }).success,
        ).toBe(true);

        expect(
            feedbackSubmissionSchema.safeParse({
                message: 'hi',
                type: 'Feedback',
            }).success,
        ).toBe(true);

        expect(
            feedbackSubmissionSchema.safeParse({
                message: '   ',
                type: 'Feedback',
            }).success,
        ).toBe(false);

        expect(
            feedbackSubmissionSchema.safeParse({
                message: 'x'.repeat(FEEDBACK_MAX_MESSAGE_LENGTH + 1),
                type: 'Issue',
            }).success,
        ).toBe(false);

        expect(
            feedbackSubmissionSchema.safeParse({
                message: 'Valid length message',
                type: 'InvalidType',
            }).success,
        ).toBe(false);
    });

    it('enforces attachment allowlist, size limits, and magic bytes', () => {
        expect(
            validateFeedbackAttachmentMeta({
                filename: 'screenshot.png',
                mimeType: 'image/png',
                sizeBytes: 1024,
            }).valid,
        ).toBe(true);

        expect(
            validateFeedbackAttachmentMeta({
                filename: 'payload.exe',
                mimeType: 'application/octet-stream',
                sizeBytes: 1024,
            }).valid,
        ).toBe(false);

        expect(
            validateFeedbackAttachmentMeta({
                filename: 'xss.svg',
                mimeType: 'image/svg+xml',
                sizeBytes: 512,
            }).valid,
        ).toBe(false);

        expect(
            validateFeedbackAttachmentMeta({
                filename: 'huge.png',
                mimeType: 'image/png',
                sizeBytes: FEEDBACK_MAX_ATTACHMENT_BYTES + 1,
            }).valid,
        ).toBe(false);

        expect(matchesAttachmentMagicBytes(VALID_PNG_BYTES, 'screenshot.png', 'image/png')).toBe(
            true,
        );
        expect(matchesAttachmentMagicBytes(EXE_HEADER_BYTES, 'fake.png', 'image/png')).toBe(false);
        expect(
            matchesAttachmentMagicBytes(
                new Uint8Array([0x48, 0x69, 0x00]),
                'app.log',
                'text/plain',
            ),
        ).toBe(false);
    });

    it('neutralizes Google Sheets formula prefixes safely', () => {
        expect(sanitizeSpreadsheetCell('=CMD("calc")')).toBe('\'=CMD("calc")');
        expect(sanitizeSpreadsheetCell('+1+2')).toBe("'+1+2");
        expect(sanitizeSpreadsheetCell('-10')).toBe("'-10");
        expect(sanitizeSpreadsheetCell('@SUM(A1)')).toBe("'@SUM(A1)");
        expect(sanitizeSpreadsheetCell('Normal bug description')).toBe('Normal bug description');
    });
});

describe('Feedback backend service & controller', () => {
    it('fails cleanly with 503 NOT_CONFIGURED when Apps Script URL is missing', async () => {
        const service = createFeedbackService({ appsScriptUrl: '' });
        await expect(
            service.submitFeedback({
                installId: '550e8400-e29b-41d4-a716-446655440000',
                message: 'Player fails when seeking quickly',
                type: 'Issue',
            }),
        ).rejects.toMatchObject({
            code: 'NOT_CONFIGURED',
            statusCode: 503,
        });
    });

    it('submits expected Apps Script payload with Status=Pending and empty My Notes', async () => {
        let capturedBody: null | Record<string, unknown> = null;
        const mockFetch = vi.fn(async (_url: Request | string | URL, init?: RequestInit) => {
            capturedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
            return new Response(
                JSON.stringify({
                    attachmentLink: 'https://drive.google.com/file/d/abc/view',
                    ok: true,
                    submissionId: capturedBody.submissionId,
                    telegramNotified: true,
                    when: capturedBody.when,
                }),
                { status: 200 },
            );
        }) as unknown as typeof fetch;

        const service = createFeedbackService({
            appsScriptUrl: 'https://script.google.com/macros/s/test/exec',
            fetchImpl: mockFetch,
            now: () => Date.UTC(2026, 11, 18, 10, 0, 0),
            username: 'arjun',
            webhookSecret: 'shared-relay-token',
        });

        const res = await service.submitFeedback({
            attachment: {
                bytes: VALID_PNG_BYTES,
                filename: '../screenshot test.png',
                mimeType: 'image/png',
            },
            installId: '550e8400-e29b-41d4-a716-446655440000',
            message: '=Audio stutters on Linux Wayland',
            type: 'Issue',
        });

        expect(res.ok).toBe(true);
        expect(res.status).toBe('Pending');
        expect(res.submissionId).toMatch(/^ISS-[A-F0-9]{6}$/);
        expect(res.attachmentLink).toBe('https://drive.google.com/file/d/abc/view');
        expect(capturedBody).toBeTruthy();
        expect(capturedBody!.who).toBe('arjun');
        expect(capturedBody!.status).toBe('Pending');
        expect(capturedBody!.myNotes).toBe('');
        expect(capturedBody!.message).toBe("'=Audio stutters on Linux Wayland");
        expect(capturedBody!.secret).toBe('shared-relay-token');
        expect((capturedBody!.attachment as Record<string, unknown>).filename).toBe(
            'screenshot_test.png',
        );

        const osSummary = buildHostOsSummary();
        expect(osSummary.os).toMatch(/^(Linux|Windows|macOS) \(.+\)$/);
        expect(osSummary.os).not.toContain('x64');
        expect(osSummary.os).not.toContain('generic');
    });

    it('blocks duplicate re-submissions and maps timeouts / invalid Apps Script responses', async () => {
        let clock = 1_760_000_000_000;
        const okFetch = vi.fn(
            async () =>
                new Response(JSON.stringify({ ok: true, submissionId: 'FB-20261218-AAAAAA' }), {
                    status: 200,
                }),
        ) as unknown as typeof fetch;

        const service = createFeedbackService({
            appsScriptUrl: 'https://script.google.com/macros/s/test/exec',
            cooldownMs: 5000,
            duplicateTtlMs: 60_000,
            fetchImpl: okFetch,
            now: () => clock,
        });

        await service.submitFeedback({
            installId: '550e8400-e29b-41d4-a716-446655440000',
            message: 'Please add crossfade option',
            type: 'Feedback',
        });

        clock += 10_000;
        await expect(
            service.submitFeedback({
                installId: '550e8400-e29b-41d4-a716-446655440000',
                message: 'Please add crossfade option',
                type: 'Feedback',
            }),
        ).rejects.toMatchObject({
            code: 'DUPLICATE_SUBMISSION',
            statusCode: 409,
        });

        const htmlFetch = vi.fn(
            async () => new Response('<html>Sign in</html>', { status: 200 }),
        ) as unknown as typeof fetch;
        const htmlService = createFeedbackService({
            appsScriptUrl: 'https://script.google.com/macros/s/test/exec',
            fetchImpl: htmlFetch,
        });
        await expect(
            htmlService.submitFeedback({
                installId: '550e8400-e29b-41d4-a716-446655440000',
                message: 'Valid issue text',
                type: 'Issue',
            }),
        ).rejects.toBeInstanceOf(FeedbackServiceError);

        const timeoutFetch = vi.fn(async () => {
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            throw abortErr;
        }) as unknown as typeof fetch;
        const timeoutService = createFeedbackService({
            appsScriptUrl: 'https://script.google.com/macros/s/test/exec',
            fetchImpl: timeoutFetch,
        });
        await expect(
            timeoutService.submitFeedback({
                installId: '550e8400-e29b-41d4-a716-446655440000',
                message: 'Slow network issue',
                type: 'Issue',
            }),
        ).rejects.toMatchObject({
            code: 'TIMEOUT',
            statusCode: 504,
        });
    });

    it('recognizes Apps Script { success: false } rejections and { success: true, telegramSent } fields', async () => {
        const failFetch = vi.fn(
            async () =>
                new Response(
                    JSON.stringify({ error: 'Invalid submission type.', success: false }),
                    {
                        status: 200,
                    },
                ),
        ) as unknown as typeof fetch;
        const failService = createFeedbackService({
            appsScriptUrl: 'https://script.google.com/macros/s/test/exec',
            fetchImpl: failFetch,
        });
        await expect(
            failService.submitFeedback({
                installId: '550e8400-e29b-41d4-a716-446655440000',
                message: 'Rejected upstream message',
                type: 'Issue',
            }),
        ).rejects.toMatchObject({
            code: 'UPSTREAM_ERROR',
            message: 'Invalid submission type.',
            statusCode: 502,
        });

        const okGasFetch = vi.fn(
            async () =>
                new Response(
                    JSON.stringify({
                        fileUrl: 'https://drive.google.com/file/d/xyz/view',
                        savedToSheets: true,
                        submissionId: 'FB-ABCD1234',
                        success: true,
                        telegramSent: true,
                    }),
                    { status: 200 },
                ),
        ) as unknown as typeof fetch;
        const okGasService = createFeedbackService({
            appsScriptUrl: 'https://script.google.com/macros/s/test/exec',
            fetchImpl: okGasFetch,
        });
        const okResult = await okGasService.submitFeedback({
            installId: '550e8400-e29b-41d4-a716-446655440000',
            message: 'Apps Script custom response shape test',
            type: 'Feedback',
        });
        expect(okResult.ok).toBe(true);
        expect(okResult.submissionId).toBe('FB-ABCD1234');
        expect(okResult.telegramNotified).toBe(true);
        expect(okResult.attachmentLink).toBe('https://drive.google.com/file/d/xyz/view');
    });

    it('controller parses multipart FormData uploads and blocks spoofed executable binaries', async () => {
        const submitSpy = vi.fn(async () => ({
            ok: true as const,
            status: 'Pending' as const,
            submissionId: 'FB-20261218-112233',
            when: '2026-12-18T10:00:00.000Z',
        }));
        const controller = createFeedbackController({ submitFeedback: submitSpy });

        // Valid PNG multipart upload
        const form = new FormData();
        form.append('type', 'Feedback');
        form.append('message', 'Great dark theme contrast!');
        form.append('installId', '550e8400-e29b-41d4-a716-446655440000');
        form.append('username', 'The Weeknd');
        form.append('attachment', new File([VALID_PNG_BYTES], 'shot.png', { type: 'image/png' }));

        const encoded = new Request('http://localhost/api/feedback', {
            body: form,
            method: 'POST',
        });
        const rawBuffer = Buffer.from(await encoded.arrayBuffer());
        const reqValid = {
            body: rawBuffer,
            headers: { 'content-type': encoded.headers.get('content-type') || '' },
        } as unknown as Request;
        const resValid = createMockResponse();

        await controller.submit(reqValid, resValid.res);
        expect(resValid.getStatus()).toBe(201);
        expect(submitSpy).toHaveBeenCalledTimes(1);
        expect(submitSpy).toHaveBeenCalledWith(
            expect.objectContaining({
                username: 'The Weeknd',
            }),
        );

        // Spoofed executable disguised as .png
        const badForm = new FormData();
        badForm.append('type', 'Issue');
        badForm.append('message', 'Bad file upload attempt');
        badForm.append(
            'attachment',
            new File([EXE_HEADER_BYTES], 'fake.png', { type: 'image/png' }),
        );
        const badEncoded = new Request('http://localhost/api/feedback', {
            body: badForm,
            method: 'POST',
        });
        const badRaw = Buffer.from(await badEncoded.arrayBuffer());
        const reqInvalid = {
            body: badRaw,
            headers: { 'content-type': badEncoded.headers.get('content-type') || '' },
        } as unknown as Request;
        const resInvalid = createMockResponse();

        await controller.submit(reqInvalid, resInvalid.res);
        expect(resInvalid.getStatus()).toBe(400);
        expect(resInvalid.getBody().code).toBe('INVALID_ATTACHMENT');
        expect(submitSpy).toHaveBeenCalledTimes(1);
    });

    it('prefers submitted profile username over host OS username fallback', async () => {
        let capturedBody: null | Record<string, unknown> = null;
        const mockFetch = vi.fn(async (_url: RequestInfo | URL, init?: RequestInit) => {
            capturedBody = JSON.parse(String(init?.body || '{}'));
            return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as unknown as typeof fetch;

        const service = createFeedbackService({
            appsScriptUrl: 'https://script.google.com/macros/s/test/exec',
            fetchImpl: mockFetch,
            username: 'arjun',
        });

        await service.submitFeedback({
            installId: '550e8400-e29b-41d4-a716-446655440000',
            message: 'Hello Bro',
            type: 'Feedback',
            username: 'The Weeknd',
        });

        expect(capturedBody).toBeTruthy();
        expect(capturedBody!.who).toBe('The Weeknd');
    });
});
