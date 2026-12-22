import { createHash, randomBytes } from 'node:crypto';

import packageJson from '../../../../package.json';
import {
    type FeedbackAttachmentPayload,
    sanitizeFeedbackFilename,
    sanitizeSpreadsheetCell,
} from '../../../shared/types/feedback';
import {
    type LyricsReportIssueType,
    type LyricsReportSubmissionInput,
    type LyricsReportSuccessResponse,
} from '../../../shared/types/lyrics-report';
import { config } from '../config/env';
import {
    buildHostOsSummary,
    FeedbackServiceError,
    normalizeInstallId,
    resolveHostUsername,
} from './feedback.service';

export interface LyricsReportRelayPayload {
    album: string;
    appVersion: string;
    artist: string;
    attachment?: FeedbackAttachmentPayload;
    duration: string;
    imageFile: string;
    issueType: LyricsReportIssueType;
    lyricsSource: string;
    message: string;
    os: string;
    secret?: string;
    songTitle: string;
    submissionId: string;
    syncType: 'None' | 'Plain' | 'Synced';
    trackId: string;
    when: string;
    who: string;
}

export interface LyricsReportServiceDeps {
    appsScriptUrl?: string;
    cooldownMs?: number;
    duplicateTtlMs?: number;
    fetchImpl?: typeof fetch;
    now?: () => number;
    timeoutMs?: number;
    username?: string;
    webhookSecret?: string;
}

export interface SubmitLyricsReportInput extends LyricsReportSubmissionInput {
    attachment?: {
        bytes: Uint8Array;
        filename: string;
        mimeType: string;
    };
}

const DEFAULT_DUPLICATE_TTL_MS = 60_000;
const DEFAULT_COOLDOWN_MS = 5_000;

export function createLyricsReportService(deps: LyricsReportServiceDeps = {}) {
    const inFlightKeys = new Set<string>();
    const recentSubmissions = new Map<string, number>();
    const lastSuccessByInstallId = new Map<string, number>();

    const duplicateTtlMs = deps.duplicateTtlMs ?? DEFAULT_DUPLICATE_TTL_MS;
    const cooldownMs = deps.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    const getNow = deps.now ?? (() => Date.now());
    const fetchFn = deps.fetchImpl ?? fetch;

    const pruneExpired = (nowMs: number) => {
        for (const [k, expiresAt] of recentSubmissions.entries()) {
            if (expiresAt <= nowMs) {
                recentSubmissions.delete(k);
            }
        }
        for (const [id, ts] of lastSuccessByInstallId.entries()) {
            if (nowMs - ts > Math.max(cooldownMs, 60_000)) {
                lastSuccessByInstallId.delete(id);
            }
        }
    };

    const submitLyricsReport = async (
        input: SubmitLyricsReportInput,
    ): Promise<LyricsReportSuccessResponse> => {
        const appsScriptUrl = (deps.appsScriptUrl ?? config.lyricsReport.appsScriptUrl).trim();
        const webhookSecret = (deps.webhookSecret ?? config.lyricsReport.webhookSecret).trim();
        const timeoutMs = deps.timeoutMs ?? config.lyricsReport.timeoutMs;

        if (!appsScriptUrl || !/^https?:\/\//i.test(appsScriptUrl)) {
            throw new FeedbackServiceError(
                503,
                'NOT_CONFIGURED',
                'Lyrics report endpoint is not configured yet.',
            );
        }

        const nowMs = getNow();
        pruneExpired(nowMs);

        const rateLimitId = normalizeInstallId(input.installId);
        const who =
            input.username?.trim() ||
            deps.username?.trim() ||
            resolveHostUsername().trim() ||
            rateLimitId;
        const message = input.message?.trim() || '';
        const attachmentHash = input.attachment
            ? createHash('sha256').update(input.attachment.bytes).digest('hex')
            : 'none';

        const contentHash = createHash('sha256')
            .update(
                `${rateLimitId}|${input.issueType}|${input.trackId || ''}|${input.songTitle}|${message}|${attachmentHash}`,
            )
            .digest('hex');

        const existingExpiry = recentSubmissions.get(contentHash);
        if (existingExpiry && existingExpiry > nowMs) {
            throw new FeedbackServiceError(
                409,
                'DUPLICATE_SUBMISSION',
                'This lyrics report was already submitted. Please wait a moment before sending it again.',
            );
        }

        const lastSentAt = lastSuccessByInstallId.get(rateLimitId);
        if (lastSentAt !== undefined && nowMs - lastSentAt < cooldownMs) {
            const retryAfterSeconds = Math.max(
                1,
                Math.ceil((cooldownMs - (nowMs - lastSentAt)) / 1000),
            );
            throw new FeedbackServiceError(
                429,
                'RATE_LIMITED',
                `Please wait ${retryAfterSeconds}s before submitting another lyrics report.`,
                retryAfterSeconds,
            );
        }

        const flightKey = input.submissionKey?.trim() || contentHash;
        if (inFlightKeys.has(flightKey) || inFlightKeys.has(contentHash)) {
            throw new FeedbackServiceError(
                409,
                'DUPLICATE_SUBMISSION',
                'A matching lyrics report is already being submitted.',
            );
        }

        inFlightKeys.add(flightKey);
        inFlightKeys.add(contentHash);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
            const submissionId = `LYR-${randomBytes(3).toString('hex').toUpperCase()}`;
            const when = new Date(nowMs).toISOString();
            const osMeta = buildHostOsSummary();
            const appVersion = packageJson.version || 'unknown';

            const relayPayload: LyricsReportRelayPayload = {
                album: sanitizeSpreadsheetCell(input.album || ''),
                appVersion,
                artist: sanitizeSpreadsheetCell(input.artist),
                ...(input.attachment
                    ? {
                          attachment: {
                              contentBase64: Buffer.from(input.attachment.bytes).toString('base64'),
                              filename: sanitizeFeedbackFilename(input.attachment.filename),
                              mimeType: input.attachment.mimeType,
                              sizeBytes: input.attachment.bytes.byteLength,
                          },
                      }
                    : {}),
                duration: sanitizeSpreadsheetCell(input.duration || ''),
                imageFile: '',
                issueType: input.issueType,
                lyricsSource: sanitizeSpreadsheetCell(input.lyricsSource || 'Unknown'),
                message: sanitizeSpreadsheetCell(message),
                os: osMeta.os,
                ...(webhookSecret ? { secret: webhookSecret } : {}),
                songTitle: sanitizeSpreadsheetCell(input.songTitle),
                submissionId,
                syncType: input.syncType,
                trackId: sanitizeSpreadsheetCell(input.trackId || ''),
                when,
                who: sanitizeSpreadsheetCell(who),
            };

            let upstreamRes: Response;
            try {
                upstreamRes = await fetchFn(appsScriptUrl, {
                    body: JSON.stringify(relayPayload),
                    headers: {
                        'Content-Type': 'application/json',
                    },
                    method: 'POST',
                    redirect: 'follow',
                    signal: controller.signal,
                });
            } catch (err: unknown) {
                if (err instanceof Error && err.name === 'AbortError') {
                    throw new FeedbackServiceError(
                        504,
                        'TIMEOUT',
                        'Lyrics report timed out. Please try again.',
                    );
                }
                throw new FeedbackServiceError(
                    502,
                    'NETWORK_ERROR',
                    'Could not reach lyrics report service. Check your internet connection and try again.',
                );
            }

            const rawText = await upstreamRes.text();
            let parsedBody: null | Record<string, unknown> = null;
            if (rawText) {
                try {
                    parsedBody = JSON.parse(rawText) as Record<string, unknown>;
                } catch {
                    parsedBody = null;
                }
            }

            if (!upstreamRes.ok) {
                const msg =
                    typeof parsedBody?.error === 'string' && parsedBody.error
                        ? parsedBody.error
                        : `Lyrics report service returned HTTP ${upstreamRes.status}.`;
                throw new FeedbackServiceError(502, 'UPSTREAM_ERROR', msg);
            }

            if (!parsedBody) {
                throw new FeedbackServiceError(
                    502,
                    'UPSTREAM_ERROR',
                    'Lyrics report service returned an unexpected non-JSON response. Verify the Google Apps Script deployment URL and permissions.',
                );
            }

            if (
                parsedBody.ok === false ||
                parsedBody.success === false ||
                parsedBody.status === 'error'
            ) {
                const msg =
                    typeof parsedBody.error === 'string' && parsedBody.error
                        ? parsedBody.error
                        : 'Google Apps Script rejected the lyrics report.';
                throw new FeedbackServiceError(502, 'UPSTREAM_ERROR', msg);
            }

            const doneAt = getNow();
            recentSubmissions.set(contentHash, doneAt + duplicateTtlMs);
            lastSuccessByInstallId.set(rateLimitId, doneAt);

            return {
                ok: true,
                status: 'Pending',
                submissionId:
                    typeof parsedBody.submissionId === 'string' && parsedBody.submissionId
                        ? parsedBody.submissionId
                        : submissionId,
                telegramNotified:
                    typeof parsedBody.telegramNotified === 'boolean'
                        ? parsedBody.telegramNotified
                        : undefined,
                when:
                    typeof parsedBody.when === 'string' && parsedBody.when ? parsedBody.when : when,
            };
        } finally {
            clearTimeout(timer);
            inFlightKeys.delete(flightKey);
            inFlightKeys.delete(contentHash);
        }
    };

    return {
        submitLyricsReport,
    };
}

export const lyricsReportService = createLyricsReportService();
