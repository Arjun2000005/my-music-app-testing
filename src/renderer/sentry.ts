import * as Sentry from '@sentry/electron/renderer';
import { init as reactInit } from '@sentry/react';

if (!import.meta.env.DEV || import.meta.env.VITE_ENABLE_SENTRY === 'true') {
    Sentry.init(
        {
            integrations: [Sentry.browserTracingIntegration()],
            tracesSampleRate: 1.0,
        },
        reactInit,
    );
}
