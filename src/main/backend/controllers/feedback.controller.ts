import type { Request, Response } from 'express';

import {
    FEEDBACK_MAX_ATTACHMENT_BYTES,
    feedbackSubmissionSchema,
    matchesAttachmentMagicBytes,
    sanitizeFeedbackFilename,
    validateFeedbackAttachmentMeta,
} from '../../../shared/types/feedback';
import {
    feedbackService,
    FeedbackServiceError,
    type SubmitFeedbackInput,
} from '../services/feedback.service';

export function createFeedbackController(service = feedbackService) {
    return {
        async submit(req: Request, res: Response): Promise<void> {
            try {
                const { attachmentFile, rawFields } = await extractSubmissionInput(req);

                const normalizedFields = {
                    installId:
                        typeof rawFields.installId === 'string' ? rawFields.installId : undefined,
                    message: typeof rawFields.message === 'string' ? rawFields.message : '',
                    submissionKey:
                        typeof rawFields.submissionKey === 'string'
                            ? rawFields.submissionKey
                            : undefined,
                    type: rawFields.type,
                    username:
                        typeof rawFields.username === 'string' ? rawFields.username : undefined,
                };

                const parsed = feedbackSubmissionSchema.safeParse(normalizedFields);
                if (!parsed.success) {
                    const firstIssue = parsed.error.issues[0];
                    res.status(400).json({
                        code: 'INVALID_REQUEST',
                        error: firstIssue?.message || 'Invalid feedback submission.',
                        ok: false,
                    });
                    return;
                }

                let attachment: SubmitFeedbackInput['attachment'];
                if (attachmentFile) {
                    const safeFilename = sanitizeFeedbackFilename(
                        attachmentFile.name || 'attachment',
                    );
                    const mimeType = attachmentFile.type || 'application/octet-stream';

                    if (attachmentFile.size > FEEDBACK_MAX_ATTACHMENT_BYTES) {
                        res.status(413).json({
                            code: 'ATTACHMENT_TOO_LARGE',
                            error: `Attachment exceeds the ${Math.round(FEEDBACK_MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB size limit.`,
                            ok: false,
                        });
                        return;
                    }

                    const metaCheck = validateFeedbackAttachmentMeta({
                        filename: safeFilename,
                        mimeType,
                        sizeBytes: attachmentFile.size,
                    });
                    if (!metaCheck.valid) {
                        res.status(400).json({
                            code: 'INVALID_ATTACHMENT',
                            error: metaCheck.error || 'Unsupported attachment.',
                            ok: false,
                        });
                        return;
                    }

                    const arrayBuf = await attachmentFile.arrayBuffer();
                    const bytes = new Uint8Array(arrayBuf);
                    if (!matchesAttachmentMagicBytes(bytes, safeFilename, mimeType)) {
                        res.status(400).json({
                            code: 'INVALID_ATTACHMENT',
                            error: 'Attachment file contents do not match its file extension.',
                            ok: false,
                        });
                        return;
                    }

                    attachment = {
                        bytes,
                        filename: safeFilename,
                        mimeType,
                    };
                }

                const result = await service.submitFeedback({
                    attachment,
                    installId: parsed.data.installId,
                    message: parsed.data.message,
                    submissionKey: parsed.data.submissionKey,
                    type: parsed.data.type,
                    username: parsed.data.username,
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
                    error: msg || 'Failed to submit feedback.',
                    ok: false,
                });
            }
        },
    };
}

async function extractSubmissionInput(req: Request): Promise<{
    attachmentFile?: File;
    rawFields: Record<string, unknown>;
}> {
    const contentType = req.headers['content-type'] || '';

    if (contentType.includes('multipart/form-data')) {
        if (!Buffer.isBuffer(req.body)) {
            throw new FeedbackServiceError(
                400,
                'INVALID_REQUEST',
                'Malformed multipart upload payload.',
            );
        }

        let formData: FormData;
        try {
            formData = await new Response(new Uint8Array(req.body), {
                headers: { 'content-type': contentType },
            }).formData();
        } catch {
            throw new FeedbackServiceError(
                400,
                'INVALID_REQUEST',
                'Unable to parse multipart feedback payload.',
            );
        }

        const rawFields: Record<string, unknown> = {
            installId: formData.get('installId'),
            message: formData.get('message'),
            submissionKey: formData.get('submissionKey'),
            type: formData.get('type'),
            username: formData.get('username'),
        };

        const fileEntry = formData.get('attachment');
        let attachmentFile: File | undefined;
        if (
            fileEntry &&
            typeof fileEntry === 'object' &&
            typeof fileEntry.arrayBuffer === 'function'
        ) {
            if (fileEntry.size > 0) {
                attachmentFile = fileEntry;
            }
        }

        return { attachmentFile, rawFields };
    }

    const body = (req.body || {}) as Record<string, unknown>;
    return {
        rawFields: {
            installId: body.installId,
            message: body.message,
            submissionKey: body.submissionKey,
            type: body.type,
            username: body.username,
        },
    };
}

export const FeedbackController = createFeedbackController();
