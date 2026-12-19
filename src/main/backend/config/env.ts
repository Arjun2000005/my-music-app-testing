declare const __FEEDBACK_APPS_SCRIPT_URL__: string | undefined;
declare const __FEEDBACK_WEBHOOK_SECRET__: string | undefined;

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

const readAppsScriptUrl = () =>
    (
        process.env.FEEDBACK_APPS_SCRIPT_URL ||
        process.env.APPS_SCRIPT_WEBHOOK_URL ||
        bakedAppsScriptUrl ||
        ''
    ).trim();

const readWebhookSecret = () =>
    (process.env.FEEDBACK_WEBHOOK_SECRET || bakedWebhookSecret || '').trim();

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
    nodeEnv: process.env.NODE_ENV || 'development',
    port: parseInt(process.env.ECHO_PORT || process.env.PORT || '5000', 10),
};
