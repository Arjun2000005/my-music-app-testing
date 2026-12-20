declare const __FEEDBACK_APPS_SCRIPT_URL__: string | undefined;
declare const __FEEDBACK_WEBHOOK_SECRET__: string | undefined;
declare const __LYRICS_REPORT_APPS_SCRIPT_URL__: string | undefined;
declare const __LYRICS_REPORT_WEBHOOK_SECRET__: string | undefined;

const tryLoadDotEnv = () => {
    try {
        (process as { loadEnvFile?: (path?: string) => void }).loadEnvFile?.();
    } catch {
        // Ignore when .env is absent in packaged/production runs
    }
};

tryLoadDotEnv();

const bakedAppsScriptUrl =
    typeof __FEEDBACK_APPS_SCRIPT_URL__ !== 'undefined' ? __FEEDBACK_APPS_SCRIPT_URL__ : '';
const bakedWebhookSecret =
    typeof __FEEDBACK_WEBHOOK_SECRET__ !== 'undefined' ? __FEEDBACK_WEBHOOK_SECRET__ : '';
const bakedLyricsReportUrl =
    typeof __LYRICS_REPORT_APPS_SCRIPT_URL__ !== 'undefined'
        ? __LYRICS_REPORT_APPS_SCRIPT_URL__
        : '';
const bakedLyricsReportSecret =
    typeof __LYRICS_REPORT_WEBHOOK_SECRET__ !== 'undefined' ? __LYRICS_REPORT_WEBHOOK_SECRET__ : '';

const readAppsScriptUrl = () =>
    (
        process.env.FEEDBACK_APPS_SCRIPT_URL ||
        process.env.APPS_SCRIPT_WEBHOOK_URL ||
        bakedAppsScriptUrl ||
        ''
    ).trim();

const readWebhookSecret = () =>
    (process.env.FEEDBACK_WEBHOOK_SECRET || bakedWebhookSecret || '').trim();

const readLyricsReportUrl = () =>
    (process.env.LYRICS_REPORT_APPS_SCRIPT_URL || bakedLyricsReportUrl || '').trim();

const readLyricsReportSecret = () =>
    (process.env.LYRICS_REPORT_WEBHOOK_SECRET || bakedLyricsReportSecret || '').trim();

export const config = {
    corsOrigin: '*',
    feedback: {
        get appsScriptUrl(): string {
            let url = readAppsScriptUrl();
            if (!url) {
                tryLoadDotEnv();
                url = readAppsScriptUrl();
            }
            return url;
        },
        timeoutMs: parseInt(process.env.FEEDBACK_TIMEOUT_MS || '25000', 10),
        get webhookSecret(): string {
            return readWebhookSecret();
        },
    },
    lyricsReport: {
        get appsScriptUrl(): string {
            let url = readLyricsReportUrl();
            if (!url) {
                tryLoadDotEnv();
                url = readLyricsReportUrl();
            }
            return url;
        },
        timeoutMs: parseInt(process.env.LYRICS_REPORT_TIMEOUT_MS || '25000', 10),
        get webhookSecret(): string {
            return readLyricsReportSecret();
        },
    },
    nodeEnv: process.env.NODE_ENV || 'development',
    port: parseInt(process.env.ECHO_PORT || process.env.PORT || '5000', 10),
};
