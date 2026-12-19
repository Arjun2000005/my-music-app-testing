import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';

import packageJson from '../../../../package.json';
import {
    type FeedbackAttachmentPayload,
    type FeedbackSubmitErrorResponse,
    type FeedbackSubmitSuccessResponse,
    type FeedbackType,
    sanitizeFeedbackFilename,
    sanitizeSpreadsheetCell,
} from '../../../shared/types/feedback';
import { config } from '../config/env';

export interface FeedbackRelayPayload {
    appVersion: string;
    attachment?: FeedbackAttachmentPayload;
    imageFile: string;
    message: string;
    myNotes: '';
    os: string;
    osVersion: string;
    secret?: string;
    status: 'Pending';
    submissionId: string;
    type: FeedbackType;
    when: string;
    who: string;
}

export interface FeedbackServiceDeps {
    appsScriptUrl?: string;
    cooldownMs?: number;
    duplicateTtlMs?: number;
    fetchImpl?: typeof fetch;
    now?: () => number;
    timeoutMs?: number;
    username?: string;
    webhookSecret?: string;
}

export interface SubmitFeedbackInput {
    attachment?: {
        bytes: Uint8Array;
        filename: string;
        mimeType: string;
    };
    installId?: string;
    message: string;
    submissionKey?: string;
    type: FeedbackType;
    username?: string;
}

export class FeedbackServiceError extends Error {
    public readonly code: NonNullable<FeedbackSubmitErrorResponse['code']>;
    public readonly retryAfterSeconds?: number;
    public readonly statusCode: number;

    constructor(
        statusCode: number,
        code: NonNullable<FeedbackSubmitErrorResponse['code']>,
        message: string,
        retryAfterSeconds?: number,
    ) {
        super(message);
        this.name = 'FeedbackServiceError';
        this.statusCode = statusCode;
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
    }
}

const DEFAULT_DUPLICATE_TTL_MS = 60_000;
const DEFAULT_COOLDOWN_MS = 5_000;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

let cachedLinuxVersion: null | string = null;

export function buildHostOsSummary(): { os: string; osVersion: string } {
    const release = os.release();

    if (process.platform === 'win32') {
        const parts = release.split('.');
        const major = parts[0] || '';
        const build = parseInt(parts[2] || '0', 10);
        let winVer = release.split('-')[0] || 'unknown';
        if (major === '10' && build >= 22000) {
            winVer = '11';
        } else if (major === '10') {
            winVer = '10';
        }
        return {
            os: `Windows (${winVer})`,
            osVersion: winVer,
        };
    }

    if (process.platform === 'linux') {
        const linuxVer = readLinuxPrettyVersion();
        return {
            os: `Linux (${linuxVer})`,
            osVersion: linuxVer,
        };
    }

    if (process.platform === 'darwin') {
        const macVer = release.split('.').slice(0, 2).join('.') || release;
        return {
            os: `macOS (${macVer})`,
            osVersion: macVer,
        };
    }

    const shortVer = release.split('-')[0] || 'unknown';
    return {
        os: `${process.platform} (${shortVer})`,
        osVersion: shortVer,
    };
}

export function createFeedbackService(deps: FeedbackServiceDeps = {}) {
    const inFlightKeys = new Set<string>();
    const recentSubmissions = new Map<string, { expiresAt: number; submissionId: string }>();
    const lastSuccessByInstallId = new Map<string, number>();

    const duplicateTtlMs = deps.duplicateTtlMs ?? DEFAULT_DUPLICATE_TTL_MS;
    const cooldownMs = deps.cooldownMs ?? DEFAULT_COOLDOWN_MS;
    const getNow = deps.now ?? (() => Date.now());
    const fetchFn = deps.fetchImpl ?? fetch;

    const pruneExpired = (nowMs: number) => {
        for (const [k, v] of recentSubmissions.entries()) {
            if (v.expiresAt <= nowMs) {
                recentSubmissions.delete(k);
            }
        }
        for (const [id, ts] of lastSuccessByInstallId.entries()) {
            if (nowMs - ts > Math.max(cooldownMs, 60_000)) {
                lastSuccessByInstallId.delete(id);
            }
        }
    };

    const submitFeedback = async (
        input: SubmitFeedbackInput,
    ): Promise<FeedbackSubmitSuccessResponse> => {
        const appsScriptUrl = (deps.appsScriptUrl ?? config.feedback.appsScriptUrl).trim();
        const webhookSecret = (deps.webhookSecret ?? config.feedback.webhookSecret).trim();
        const timeoutMs = deps.timeoutMs ?? config.feedback.timeoutMs;

        if (!appsScriptUrl || !/^https?:\/\//i.test(appsScriptUrl)) {
            throw new FeedbackServiceError(
                503,
                'NOT_CONFIGURED',
                'Feedback submission endpoint is not configured on the server yet.',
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
        const normalizedMessage = input.message.trim();
        const attachmentHash = input.attachment
            ? createHash('sha256').update(input.attachment.bytes).digest('hex')
            : 'none';
        const contentHash = createHash('sha256')
            .update(`${rateLimitId}|${input.type}|${normalizedMessage}|${attachmentHash}`)
            .digest('hex');

        const existingRecent = recentSubmissions.get(contentHash);
        if (existingRecent && existingRecent.expiresAt > nowMs) {
            throw new FeedbackServiceError(
                409,
                'DUPLICATE_SUBMISSION',
                'This report was already submitted. Please wait a moment before sending it again.',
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
                `Please wait ${retryAfterSeconds}s before submitting another report.`,
                retryAfterSeconds,
            );
        }

        const flightKey = input.submissionKey?.trim() || contentHash;
        if (inFlightKeys.has(flightKey) || inFlightKeys.has(contentHash)) {
            throw new FeedbackServiceError(
                409,
                'DUPLICATE_SUBMISSION',
                'A matching submission is already in progress.',
            );
        }

        inFlightKeys.add(flightKey);
        inFlightKeys.add(contentHash);

        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);

        try {
            const submissionId = generateSubmissionId(input.type);
            const when = new Date(nowMs).toISOString();
            const osMeta = buildHostOsSummary();
            const appVersion = packageJson.version || 'unknown';

            const relayPayload: FeedbackRelayPayload = {
                appVersion,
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
                imageFile: '',
                message: sanitizeSpreadsheetCell(normalizedMessage),
                myNotes: '',
                os: osMeta.os,
                osVersion: osMeta.osVersion,
                ...(webhookSecret ? { secret: webhookSecret } : {}),
                status: 'Pending',
                submissionId,
                type: input.type,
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
                        'Feedback submission timed out. Please try again.',
                    );
                }
                throw new FeedbackServiceError(
                    502,
                    'NETWORK_ERROR',
                    'Could not reach feedback service. Check your internet connection and try again.',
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
                const upstreamMsg =
                    typeof parsedBody?.error === 'string' && parsedBody.error
                        ? parsedBody.error
                        : `Feedback service returned HTTP ${upstreamRes.status}.`;
                throw new FeedbackServiceError(502, 'UPSTREAM_ERROR', upstreamMsg);
            }

            if (!parsedBody) {
                throw new FeedbackServiceError(
                    502,
                    'UPSTREAM_ERROR',
                    'Feedback service returned an unexpected non-JSON response. Verify the Google Apps Script deployment URL and permissions.',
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
                        : 'Google Apps Script rejected the submission.';
                throw new FeedbackServiceError(502, 'UPSTREAM_ERROR', msg);
            }

            const resolvedId =
                typeof parsedBody.submissionId === 'string' && parsedBody.submissionId
                    ? parsedBody.submissionId
                    : submissionId;
            const resolvedWhen =
                typeof parsedBody.when === 'string' && parsedBody.when ? parsedBody.when : when;
            const attachmentLink =
                (['attachmentLink', 'attachmentUrl', 'driveUrl', 'fileUrl'] as const)
                    .map((key) => parsedBody?.[key])
                    .find((val): val is string => typeof val === 'string' && val.length > 0) ??
                null;
            const telegramNotified =
                typeof parsedBody.telegramNotified === 'boolean'
                    ? parsedBody.telegramNotified
                    : typeof parsedBody.telegramSent === 'boolean'
                      ? parsedBody.telegramSent
                      : undefined;

            const doneAt = getNow();
            recentSubmissions.set(contentHash, {
                expiresAt: doneAt + duplicateTtlMs,
                submissionId: resolvedId,
            });
            lastSuccessByInstallId.set(rateLimitId, doneAt);

            return {
                attachmentLink,
                ok: true,
                status: 'Pending',
                submissionId: resolvedId,
                telegramNotified,
                when: resolvedWhen,
            };
        } finally {
            clearTimeout(timer);
            inFlightKeys.delete(flightKey);
            inFlightKeys.delete(contentHash);
        }
    };

    return {
        submitFeedback,
    };
}

export function generateSubmissionId(type: FeedbackType): string {
    const suffix = randomBytes(3).toString('hex').toUpperCase();
    return `${type === 'Issue' ? 'ISS' : 'FB'}-${suffix}`;
}

export function normalizeInstallId(raw?: string): string {
    const trimmed = raw?.trim();
    if (trimmed && (UUID_REGEX.test(trimmed) || /^[a-zA-Z0-9_-]{8,64}$/.test(trimmed))) {
        return trimmed;
    }
    return `anon-${randomUUID()}`;
}

export function resolveHostUsername(): string {
    try {
        const name = os.userInfo().username?.trim();
        if (name) {
            return name;
        }
    } catch {
        // Ignore if userInfo fails in restricted environments
    }
    return (process.env.USER || process.env.USERNAME || '').trim();
}

function readLinuxPrettyVersion(): string {
    if (cachedLinuxVersion !== null) {
        return cachedLinuxVersion;
    }
    try {
        const raw = fs.readFileSync('/etc/os-release', 'utf8');
        const prettyMatch = raw.match(/^PRETTY_NAME=(.+)$/m);
        if (prettyMatch?.[1]) {
            cachedLinuxVersion = prettyMatch[1].trim().replace(/^["']|["']$/g, '');
            if (cachedLinuxVersion) {
                return cachedLinuxVersion;
            }
        }
        const nameMatch = raw
            .match(/^NAME=(.+)$/m)?.[1]
            ?.trim()
            .replace(/^["']|["']$/g, '');
        const verMatch = raw
            .match(/^VERSION_ID=(.+)$/m)?.[1]
            ?.trim()
            .replace(/^["']|["']$/g, '');
        if (nameMatch || verMatch) {
            cachedLinuxVersion = [nameMatch, verMatch].filter(Boolean).join(' ').trim();
            return cachedLinuxVersion;
        }
    } catch {
        // Ignore when /etc/os-release is unavailable
    }
    const shortKernel = os.release().split('-')[0] || 'unknown';
    cachedLinuxVersion = shortKernel;
    return cachedLinuxVersion;
}

export const feedbackService = createFeedbackService();
