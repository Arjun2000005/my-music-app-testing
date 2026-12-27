import isElectron from 'is-electron';

import {
    FEEDBACK_MAX_ATTACHMENT_BYTES,
    type FeedbackClientMeta,
    type FeedbackSubmitErrorResponse,
    type FeedbackSubmitSuccessResponse,
    type FeedbackType,
    isFeedbackImageMimeType,
} from '/@/shared/types/feedback';

const ECHO_API_BASE =
    typeof window !== 'undefined' && !isElectron() && window.location?.origin
        ? `${window.location.origin}/api`
        : 'http://127.0.0.1:5000/api';

const WEB_INSTALL_ID_KEY = 'feishin_anonymous_install_id';
const FEEDBACK_REQUEST_TIMEOUT_MS = 30_000;

export class FeedbackSubmissionError extends Error {
    public readonly code?: FeedbackSubmitErrorResponse['code'];
    public readonly retryAfterSeconds?: number;

    constructor(
        message: string,
        code?: FeedbackSubmitErrorResponse['code'],
        retryAfterSeconds?: number,
    ) {
        super(message);
        this.name = 'FeedbackSubmissionError';
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
    }
}

export async function compressOversizedImageIfNeeded(file: File): Promise<File> {
    if (file.size <= FEEDBACK_MAX_ATTACHMENT_BYTES || !isFeedbackImageMimeType(file.type)) {
        return file;
    }

    // Animated GIFs cannot be re-encoded through canvas without losing frames
    if (file.type.toLowerCase().includes('gif')) {
        return file;
    }

    if (typeof document === 'undefined') {
        return file;
    }

    const bitmapUrl = URL.createObjectURL(file);
    try {
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const image = new Image();
            image.onload = () => resolve(image);
            image.onerror = () => reject(new Error('Unable to read attached image.'));
            image.src = bitmapUrl;
        });

        const maxDim = 1920;
        const scale = Math.min(1, maxDim / Math.max(1, img.width, img.height));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));

        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) return file;

        ctx.drawImage(img, 0, 0, targetW, targetH);

        for (const quality of [0.85, 0.72, 0.58]) {
            const blob = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob(resolve, 'image/webp', quality),
            );
            if (blob && blob.size > 0 && blob.size <= FEEDBACK_MAX_ATTACHMENT_BYTES) {
                const baseName = file.name.replace(/\.[^.]+$/, '') || 'screenshot';
                return new File([blob], `${baseName}.webp`, { type: 'image/webp' });
            }
        }
        return file;
    } finally {
        URL.revokeObjectURL(bitmapUrl);
    }
}

export async function resolveFeedbackClientMeta(): Promise<FeedbackClientMeta> {
    if (isElectron() && window.api?.utils?.getFeedbackClientMeta) {
        try {
            return await window.api.utils.getFeedbackClientMeta();
        } catch {
            // Fall through to safe local metadata
        }
    }

    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const platform =
        typeof navigator !== 'undefined' && navigator.platform ? navigator.platform : 'Web';
    return {
        appVersion: 'Desktop/Web',
        installId: getOrCreateWebInstallId(),
        os: platform,
        osVersion: ua ? ua.slice(0, 80) : platform,
    };
}

export async function submitFeedbackReport(params: {
    attachment?: File | null;
    installId: string;
    message: string;
    submissionKey: string;
    type: FeedbackType;
    username?: string;
}): Promise<FeedbackSubmitSuccessResponse> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new FeedbackSubmissionError(
            'You appear to be offline. Connect to the internet and try again.',
            'NETWORK_ERROR',
        );
    }

    const formData = new FormData();
    formData.append('type', params.type);
    formData.append('message', params.message.trim());
    formData.append('installId', params.installId);
    formData.append('submissionKey', params.submissionKey);
    const trimmedUsername = params.username?.trim();
    if (trimmedUsername) {
        formData.append('username', trimmedUsername);
    }
    if (params.attachment) {
        formData.append('attachment', params.attachment, params.attachment.name);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FEEDBACK_REQUEST_TIMEOUT_MS);

    try {
        const backendToken = isElectron() ? window.api?.utils?.getBackendToken?.() || '' : '';
        const res = await fetch(`${ECHO_API_BASE}/feedback`, {
            body: formData,
            headers: backendToken ? { 'X-OX-Backend-Token': backendToken } : undefined,
            method: 'POST',
            signal: controller.signal,
        });

        let body: FeedbackSubmitErrorResponse | FeedbackSubmitSuccessResponse | null = null;
        try {
            body = (await res.json()) as
                | FeedbackSubmitErrorResponse
                | FeedbackSubmitSuccessResponse;
        } catch {
            body = null;
        }

        if (!res.ok || !body || body.ok !== true) {
            const errBody = body as FeedbackSubmitErrorResponse | null;
            throw new FeedbackSubmissionError(
                errBody?.error || `Submission failed (HTTP ${res.status}). Please try again.`,
                errBody?.code,
                errBody?.retryAfterSeconds,
            );
        }

        return body;
    } catch (err: unknown) {
        if (err instanceof FeedbackSubmissionError) {
            throw err;
        }
        if (err instanceof Error && err.name === 'AbortError') {
            throw new FeedbackSubmissionError(
                'Submission timed out. Please try again in a moment.',
                'TIMEOUT',
            );
        }
        throw new FeedbackSubmissionError(
            'Could not reach local feedback backend service. Please try again.',
            'NETWORK_ERROR',
        );
    } finally {
        clearTimeout(timer);
    }
}

function getOrCreateWebInstallId(): string {
    try {
        const existing = localStorage.getItem(WEB_INSTALL_ID_KEY);
        if (existing && /^[a-zA-Z0-9_-]{8,64}$/.test(existing)) {
            return existing;
        }
        const created =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                ? crypto.randomUUID()
                : `web-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        localStorage.setItem(WEB_INSTALL_ID_KEY, created);
        return created;
    } catch {
        return 'web-anonymous';
    }
}
