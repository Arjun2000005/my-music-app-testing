import * as Sentry from '@sentry/electron/main';

const isDevelopment = process.env.NODE_ENV === 'development' || process.env.DEBUG_PROD === 'true';

if (!isDevelopment || process.env.ELECTRON_SENTRY === 'true') {
    Sentry.init({
        dsn: 'https://236d7f8d969e10af6399d0c74de25624@o4512516411555840.ingest.us.sentry.io/4512516451598336',
        integrations: [Sentry.startupTracingIntegration()],

        // Sample 10% of performance traces in production to reduce laptop CPU/memory overhead
        tracesSampleRate: 0.1,
    });
}
