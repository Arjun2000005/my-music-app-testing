import type { Request, Response } from 'express';

import { lyricsReportSubmissionSchema } from '../../../shared/types/lyrics-report';
import { FeedbackServiceError } from '../services/feedback.service';
import { lyricsReportService } from '../services/lyrics-report.service';

export function createLyricsReportController(service = lyricsReportService) {
    return {
        async submit(req: Request, res: Response): Promise<void> {
            try {
                const parsed = lyricsReportSubmissionSchema.safeParse(req.body ?? {});
                if (!parsed.success) {
                    const firstIssue = parsed.error.issues[0];
                    res.status(400).json({
                        code: 'INVALID_REQUEST',
                        error: firstIssue?.message || 'Invalid lyrics report.',
                        ok: false,
                    });
                    return;
                }

                const result = await service.submitLyricsReport(parsed.data);
                res.status(201).json(result);
            } catch (err: unknown) {
                if (err instanceof FeedbackServiceError) {
                    res.status(err.statusCode).json({
                        code: err.code,
                        error: err.message,
                        ok: false,
                        ...(err.retryAfterSeconds !== undefined
                            ? { retryAfterSeconds: err.retryAfterSeconds }
                            : {}),
                    });
                    return;
                }

                const msg = err instanceof Error ? err.message : String(err);
                res.status(500).json({
                    code: 'UPSTREAM_ERROR',
                    error: msg || 'Failed to submit lyrics report.',
                    ok: false,
                });
            }
        },
    };
}

export const LyricsReportController = createLyricsReportController();
