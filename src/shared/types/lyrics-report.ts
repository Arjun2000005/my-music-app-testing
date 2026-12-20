import { z } from 'zod';

export const LYRICS_REPORT_ISSUE_TYPES = [
    'Wrong lyrics',
    'Out of sync',
    'Missing lyrics',
    'Wrong language',
    'Other',
] as const;

export type LyricsReportIssueType = (typeof LYRICS_REPORT_ISSUE_TYPES)[number];

export const LYRICS_REPORT_MAX_MESSAGE_LENGTH = 1000;

export const lyricsReportSubmissionSchema = z.object({
    album: z.string().trim().max(200).optional(),
    artist: z.string().trim().min(1).max(200),
    duration: z.string().trim().max(32).optional(),
    installId: z.string().trim().max(128).optional(),
    issueType: z.enum(LYRICS_REPORT_ISSUE_TYPES),
    lyricsSource: z.string().trim().max(80).optional(),
    message: z
        .string()
        .trim()
        .max(
            LYRICS_REPORT_MAX_MESSAGE_LENGTH,
            `Message cannot exceed ${LYRICS_REPORT_MAX_MESSAGE_LENGTH} characters.`,
        )
        .optional(),
    songTitle: z.string().trim().min(1).max(200),
    submissionKey: z.string().trim().max(128).optional(),
    syncType: z.enum(['None', 'Plain', 'Synced']).default('None'),
    trackId: z.string().trim().max(128).optional(),
    username: z.string().trim().max(40).optional(),
});

export type LyricsReportSubmissionInput = z.infer<typeof lyricsReportSubmissionSchema>;

export interface LyricsReportSuccessResponse {
    ok: true;
    status: 'Pending';
    submissionId: string;
    telegramNotified?: boolean;
    when: string;
}
