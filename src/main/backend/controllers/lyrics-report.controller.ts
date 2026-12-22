import type { Request, Response } from 'express';

import { lyricsReportSubmissionSchema } from '../../../shared/types/lyrics-report';
import { FeedbackServiceError } from '../services/feedback.service';
import { lyricsReportService } from '../services/lyrics-report.service';
import { extractMultipartSubmission, parseValidatedAttachment } from './feedback.controller';

const readStringField = (value: unknown): string | undefined =>
    typeof value === 'string' ? value : undefined;

export function createLyricsReportController(service = lyricsReportService) {
    return {
        async submit(req: Request, res: Response): Promise<void> {
            try {
                const { attachmentFile, formData } = await extractMultipartSubmission(req);
                const rawFields: Record<string, unknown> = formData
                    ? {
                          album: formData.get('album'),
                          artist: formData.get('artist'),
                          duration: formData.get('duration'),
                          installId: formData.get('installId'),
                          issueType: formData.get('issueType'),
                          lyricsSource: formData.get('lyricsSource'),
                          message: formData.get('message'),
                          songTitle: formData.get('songTitle'),
                          submissionKey: formData.get('submissionKey'),
                          syncType: formData.get('syncType'),
                          trackId: formData.get('trackId'),
                          username: formData.get('username'),
                      }
                    : ((req.body ?? {}) as Record<string, unknown>);

                const parsed = lyricsReportSubmissionSchema.safeParse({
                    album: readStringField(rawFields.album),
                    artist: readStringField(rawFields.artist) ?? '',
                    duration: readStringField(rawFields.duration),
                    installId: readStringField(rawFields.installId),
                    issueType: rawFields.issueType,
                    lyricsSource: readStringField(rawFields.lyricsSource),
                    message: readStringField(rawFields.message),
                    songTitle: readStringField(rawFields.songTitle) ?? '',
                    submissionKey: readStringField(rawFields.submissionKey),
                    syncType: readStringField(rawFields.syncType) ?? 'None',
                    trackId: readStringField(rawFields.trackId),
                    username: readStringField(rawFields.username),
                });
                if (!parsed.success) {
                    const firstIssue = parsed.error.issues[0];
                    res.status(400).json({
                        code: 'INVALID_REQUEST',
                        error: firstIssue?.message || 'Invalid lyrics report.',
                        ok: false,
                    });
                    return;
                }

                const attachment = await parseValidatedAttachment(attachmentFile, res);
                if (attachment === null) {
                    return;
                }

                const result = await service.submitLyricsReport({
                    ...parsed.data,
                    attachment,
                });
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
