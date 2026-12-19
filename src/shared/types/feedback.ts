import { z } from 'zod';

export const FEEDBACK_TYPES = ['Feedback', 'Issue'] as const;
export type FeedbackType = (typeof FEEDBACK_TYPES)[number];

export const FEEDBACK_STATUSES = ['Pending', 'In Progress', 'Resolved', 'Rejected'] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_MIN_MESSAGE_LENGTH = 1;
export const FEEDBACK_MAX_MESSAGE_LENGTH = 4000;
export const FEEDBACK_MAX_ATTACHMENT_BYTES = 5 * 1024 * 1024;
export const FEEDBACK_MAX_RAW_BODY_BYTES = 6 * 1024 * 1024;

export const FEEDBACK_IMAGE_MIME_TYPES = [
    'image/gif',
    'image/jpeg',
    'image/png',
    'image/webp',
] as const;

export const FEEDBACK_ALLOWED_MIME_TYPES = [
    ...FEEDBACK_IMAGE_MIME_TYPES,
    'application/json',
    'application/pdf',
    'application/x-zip-compressed',
    'application/zip',
    'text/plain',
] as const;

export const FEEDBACK_ALLOWED_EXTENSIONS = [
    '.gif',
    '.jpeg',
    '.jpg',
    '.json',
    '.log',
    '.pdf',
    '.png',
    '.txt',
    '.webp',
    '.zip',
] as const;

export const FEEDBACK_FILE_ACCEPT = [
    ...FEEDBACK_ALLOWED_EXTENSIONS,
    ...FEEDBACK_IMAGE_MIME_TYPES,
    'application/json',
    'application/pdf',
    'application/zip',
    'text/plain',
].join(',');

export const FEEDBACK_EXTENSION_MIME_MAP: Record<string, readonly string[]> = {
    '.gif': ['image/gif'],
    '.jpeg': ['image/jpeg'],
    '.jpg': ['image/jpeg'],
    '.json': ['application/json', 'text/plain'],
    '.log': ['text/plain'],
    '.pdf': ['application/pdf'],
    '.png': ['image/png'],
    '.txt': ['text/plain'],
    '.webp': ['image/webp'],
    '.zip': ['application/x-zip-compressed', 'application/zip'],
};

export interface FeedbackAttachmentPayload {
    contentBase64: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
}

export interface FeedbackClientMeta {
    appVersion: string;
    installId: string;
    os: string;
    osVersion: string;
}

export interface FeedbackSubmitErrorResponse {
    code?:
        | 'ATTACHMENT_TOO_LARGE'
        | 'DUPLICATE_SUBMISSION'
        | 'INVALID_ATTACHMENT'
        | 'INVALID_REQUEST'
        | 'NETWORK_ERROR'
        | 'NOT_CONFIGURED'
        | 'RATE_LIMITED'
        | 'TIMEOUT'
        | 'UPSTREAM_ERROR';
    error: string;
    ok?: false;
    retryAfterSeconds?: number;
}

export interface FeedbackSubmitSuccessResponse {
    attachmentLink?: null | string;
    ok: true;
    status: 'Pending';
    submissionId: string;
    telegramNotified?: boolean;
    when: string;
}

export const feedbackSubmissionSchema = z.object({
    installId: z.string().trim().max(128).optional(),
    message: z
        .string()
        .trim()
        .min(FEEDBACK_MIN_MESSAGE_LENGTH, 'Please enter a message.')
        .max(
            FEEDBACK_MAX_MESSAGE_LENGTH,
            `Message cannot exceed ${FEEDBACK_MAX_MESSAGE_LENGTH} characters.`,
        ),
    submissionKey: z.string().trim().max(128).optional(),
    type: z.enum(FEEDBACK_TYPES),
    username: z.string().trim().max(40).optional(),
});

export function formatFeedbackFileSize(bytes: number): string {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getFileExtension(filename: string): string {
    const trimmed = filename.trim().toLowerCase();
    const dotIndex = trimmed.lastIndexOf('.');
    if (dotIndex <= 0) return '';
    return trimmed.slice(dotIndex);
}

export function isFeedbackImageMimeType(mimeType: string): boolean {
    const normalized = mimeType.toLowerCase().split(';')[0].trim();
    return (FEEDBACK_IMAGE_MIME_TYPES as readonly string[]).includes(normalized);
}

export function matchesAttachmentMagicBytes(
    bytes: Uint8Array,
    filename: string,
    mimeType: string,
): boolean {
    if (bytes.length === 0) return false;
    const ext = getFileExtension(filename);
    const normMime = mimeType.toLowerCase().split(';')[0].trim();
    const target = ext || normMime;

    if (target === '.png' || normMime === 'image/png') {
        return (
            bytes.length >= 8 &&
            bytes[0] === 0x89 &&
            bytes[1] === 0x50 &&
            bytes[2] === 0x4e &&
            bytes[3] === 0x47 &&
            bytes[4] === 0x0d &&
            bytes[5] === 0x0a &&
            bytes[6] === 0x1a &&
            bytes[7] === 0x0a
        );
    }

    if (target === '.jpg' || target === '.jpeg' || normMime === 'image/jpeg') {
        return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    }

    if (target === '.gif' || normMime === 'image/gif') {
        return (
            bytes.length >= 6 &&
            bytes[0] === 0x47 &&
            bytes[1] === 0x49 &&
            bytes[2] === 0x46 &&
            bytes[3] === 0x38 &&
            (bytes[4] === 0x37 || bytes[4] === 0x39) &&
            bytes[5] === 0x61
        );
    }

    if (target === '.webp' || normMime === 'image/webp') {
        return (
            bytes.length >= 12 &&
            bytes[0] === 0x52 &&
            bytes[1] === 0x49 &&
            bytes[2] === 0x46 &&
            bytes[3] === 0x46 &&
            bytes[8] === 0x57 &&
            bytes[9] === 0x45 &&
            bytes[10] === 0x42 &&
            bytes[11] === 0x50
        );
    }

    if (target === '.pdf' || normMime === 'application/pdf') {
        return (
            bytes.length >= 5 &&
            bytes[0] === 0x25 &&
            bytes[1] === 0x50 &&
            bytes[2] === 0x44 &&
            bytes[3] === 0x46 &&
            bytes[4] === 0x2d
        );
    }

    if (target === '.zip' || normMime.includes('zip')) {
        return (
            bytes.length >= 4 &&
            bytes[0] === 0x50 &&
            bytes[1] === 0x4b &&
            (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
            (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
        );
    }

    if (ext === '.txt' || ext === '.log' || ext === '.json') {
        // Reject binary payloads containing NUL bytes
        const sampleLen = Math.min(bytes.length, 4096);
        for (let i = 0; i < sampleLen; i++) {
            if (bytes[i] === 0x00) return false;
        }
        return true;
    }

    return false;
}

export function sanitizeFeedbackFilename(filename: string): string {
    const base = filename
        .trim()
        .replace(/^.*[/\\]/, '')
        .replace(/[^a-zA-Z0-9._-]/g, '_');
    return base.slice(0, 120) || 'attachment';
}

export function sanitizeSpreadsheetCell(value: string): string {
    if (!value) return '';
    return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export function validateFeedbackAttachmentMeta(input: {
    filename: string;
    mimeType: string;
    sizeBytes: number;
}): { error?: string; valid: boolean } {
    const safeName = sanitizeFeedbackFilename(input.filename);
    const ext = getFileExtension(safeName);
    const normalizedMime = input.mimeType.toLowerCase().split(';')[0].trim();

    if (!ext || !(FEEDBACK_ALLOWED_EXTENSIONS as readonly string[]).includes(ext)) {
        return {
            error: 'Unsupported file type. Allowed formats: PNG, JPG, JPEG, WEBP, GIF, TXT, LOG, JSON, PDF, ZIP.',
            valid: false,
        };
    }

    const expectedMimes = FEEDBACK_EXTENSION_MIME_MAP[ext] || [];
    if (
        normalizedMime &&
        normalizedMime !== 'application/octet-stream' &&
        !expectedMimes.includes(normalizedMime)
    ) {
        return {
            error: `File MIME type (${normalizedMime}) does not match extension (${ext}).`,
            valid: false,
        };
    }

    if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
        return {
            error: 'Attached file is empty.',
            valid: false,
        };
    }

    if (input.sizeBytes > FEEDBACK_MAX_ATTACHMENT_BYTES) {
        return {
            error: `Attachment exceeds the ${Math.round(FEEDBACK_MAX_ATTACHMENT_BYTES / (1024 * 1024))} MB size limit.`,
            valid: false,
        };
    }

    return { valid: true };
}
