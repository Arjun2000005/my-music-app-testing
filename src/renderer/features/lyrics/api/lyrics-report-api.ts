import isElectron from 'is-electron';

import { FeedbackSubmissionError } from '/@/renderer/features/feedback/api/feedback-api';
import {
    type LyricsReportSubmissionInput,
    type LyricsReportSuccessResponse,
} from '/@/shared/types/lyrics-report';

const ECHO_API_BASE =
    typeof window !== 'undefined' && !isElectron() && window.location?.origin
        ? `${window.location.origin}/api`
        : 'http://127.0.0.1:5000/api';

const LYRICS_REPORT_TIMEOUT_MS = 30_000;

export async function submitLyricsReport(
    payload: LyricsReportSubmissionInput & { attachment?: File | null },
): Promise<LyricsReportSuccessResponse> {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        throw new FeedbackSubmissionError(
            'You appear to be offline. Connect to the internet and try again.',
            'NETWORK_ERROR',
        );
    }

    const formData = new FormData();
    formData.append('artist', payload.artist);
    formData.append('issueType', payload.issueType);
    formData.append('songTitle', payload.songTitle);
    formData.append('syncType', payload.syncType);
    if (payload.album) formData.append('album', payload.album);
    if (payload.duration) formData.append('duration', payload.duration);
    if (payload.installId) formData.append('installId', payload.installId);
    if (payload.lyricsSource) formData.append('lyricsSource', payload.lyricsSource);
    if (payload.message) formData.append('message', payload.message);
    if (payload.submissionKey) formData.append('submissionKey', payload.submissionKey);
    if (payload.trackId) formData.append('trackId', payload.trackId);
    if (payload.username) formData.append('username', payload.username);
    if (payload.attachment) {
        formData.append('attachment', payload.attachment, payload.attachment.name);
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), LYRICS_REPORT_TIMEOUT_MS);

    try {
        const backendToken = isElectron() ? window.api?.utils?.getBackendToken?.() || '' : '';
        const res = await fetch(`${ECHO_API_BASE}/lyrics-report`, {
            body: formData,
            headers: backendToken ? { 'X-OX-Backend-Token': backendToken } : undefined,
            method: 'POST',
            signal: controller.signal,
        });

        type LyricsReportResponseBody =
            | LyricsReportSuccessResponse
            | {
                  code?: FeedbackSubmissionError['code'];
                  error?: string;
                  ok?: false;
                  retryAfterSeconds?: number;
              };
        let body: LyricsReportResponseBody | null = null;
        try {
            body = (await res.json()) as LyricsReportResponseBody;
        } catch {
            body = null;
        }

        if (!res.ok || !body || body.ok !== true) {
            const errBody = body as null | {
                code?: FeedbackSubmissionError['code'];
                error?: string;
                retryAfterSeconds?: number;
            };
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
            'Could not reach local lyrics report backend service. Please try again.',
            'NETWORK_ERROR',
        );
    } finally {
        clearTimeout(timer);
    }
}
