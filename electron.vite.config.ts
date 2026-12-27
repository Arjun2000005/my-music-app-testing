import { defineConfig, UserConfig } from 'electron-vite';
import { resolve } from 'path';
import { loadEnv } from 'vite';
import conditionalImportPlugin from 'vite-plugin-conditional-import';
import dynamicImportPlugin from 'vite-plugin-dynamic-import';
import { ViteEjsPlugin } from 'vite-plugin-ejs';

import { kuromojiDictionaryPlugin } from './vite.kuromoji-plugin';
import { createReactPlugin } from './vite.react-plugin';

const currentOSEnv = process.platform;
const electronRendererTarget = 'chrome130';
const isLiveRenderer = process.env.ELECTRON_LIVE_RENDERER === 'true';

const createConfig = (isDevelopment: boolean): UserConfig => {
    const loadedEnv = loadEnv(isDevelopment ? 'development' : 'production', process.cwd(), '');
    const feedbackWebhookUrl =
        process.env.FEEDBACK_APPS_SCRIPT_URL || loadedEnv.FEEDBACK_APPS_SCRIPT_URL || '';
    const feedbackWebhookSecret =
        process.env.FEEDBACK_WEBHOOK_SECRET || loadedEnv.FEEDBACK_WEBHOOK_SECRET || '';
    const lyricsReportWebhookUrl =
        process.env.LYRICS_REPORT_APPS_SCRIPT_URL || loadedEnv.LYRICS_REPORT_APPS_SCRIPT_URL || '';
    const lyricsReportWebhookSecret =
        process.env.LYRICS_REPORT_WEBHOOK_SECRET || loadedEnv.LYRICS_REPORT_WEBHOOK_SECRET || '';
    const oxAnalyticsUrl = process.env.OX_ANALYTICS_URL || loadedEnv.OX_ANALYTICS_URL || '';

    return {
        main: {
            build: {
                rollupOptions: {
                    external: ['source-map-support'],
                },
                sourcemap: isDevelopment,
            },
            define: {
                __FEEDBACK_APPS_SCRIPT_URL__: JSON.stringify(feedbackWebhookUrl),
                __FEEDBACK_WEBHOOK_SECRET__: JSON.stringify(feedbackWebhookSecret),
                __LYRICS_REPORT_APPS_SCRIPT_URL__: JSON.stringify(lyricsReportWebhookUrl),
                __LYRICS_REPORT_WEBHOOK_SECRET__: JSON.stringify(lyricsReportWebhookSecret),
                __OX_ANALYTICS_URL__: JSON.stringify(oxAnalyticsUrl),
                'import.meta.env.IS_LINUX': JSON.stringify(currentOSEnv === 'linux'),
                'import.meta.env.IS_MACOS': JSON.stringify(currentOSEnv === 'darwin'),
                'import.meta.env.IS_WIN': JSON.stringify(currentOSEnv === 'win32'),
            },
            plugins: [
                dynamicImportPlugin(),
                conditionalImportPlugin({
                    currentEnv: currentOSEnv,
                    envs: ['win32', 'linux', 'darwin'],
                }),
            ],
            resolve: {
                alias: {
                    '/@/main': resolve('src/main'),
                    '/@/shared': resolve('src/shared'),
                },
            },
        },
        preload: {
            build: {
                sourcemap: isDevelopment,
            },
            resolve: {
                alias: {
                    '/@/preload': resolve('src/preload'),
                    '/@/shared': resolve('src/shared'),
                },
            },
        },
        renderer: {
            build: {
                cssMinify: 'esbuild',
                minify: 'esbuild',
                modulePreload: {
                    polyfill: false,
                },
                rollupOptions: {
                    output: {
                        manualChunks(id) {
                            if (!id.includes('node_modules')) return undefined;
                            if (
                                id.includes('/react-dom/') ||
                                id.includes('/react/') ||
                                id.includes('/scheduler/') ||
                                id.includes('/react-router/')
                            ) {
                                return 'vendor-react';
                            }
                            if (id.includes('/@mantine/')) {
                                return 'vendor-mantine';
                            }
                            if (id.includes('/@tanstack/')) {
                                return 'vendor-tanstack';
                            }
                            if (
                                id.includes('/motion/') ||
                                id.includes('/framer-motion/') ||
                                id.includes('/motion-dom/')
                            ) {
                                return 'vendor-motion';
                            }
                            if (id.includes('/react-icons/')) {
                                return 'vendor-icons';
                            }
                            if (id.includes('/i18next/') || id.includes('/react-i18next/')) {
                                return 'vendor-i18n';
                            }
                            if (id.includes('/@sentry/')) {
                                return 'vendor-sentry';
                            }
                            if (id.includes('/@atlaskit/')) {
                                return 'vendor-dnd';
                            }
                            if (
                                id.includes('/wavesurfer.js/') ||
                                id.includes('/audiomotion-analyzer/') ||
                                id.includes('/icecast-metadata-stats/')
                            ) {
                                return 'vendor-audio';
                            }
                            if (
                                id.includes('/zod/') ||
                                id.includes('/axios/') ||
                                id.includes('/lodash/') ||
                                id.includes('/qs/') ||
                                id.includes('/dayjs/') ||
                                id.includes('/immer/')
                            ) {
                                return 'vendor-data';
                            }
                            return undefined;
                        },
                    },
                },
                sourcemap: isDevelopment,
                target: electronRendererTarget,
            },
            css: {
                modules: {
                    generateScopedName: 'fs-[name]-[local]',
                    localsConvention: 'camelCase',
                },
            },
            define: {
                __OX_ANALYTICS_URL__: JSON.stringify(oxAnalyticsUrl),
            },
            plugins: [
                createReactPlugin(),
                ...(isDevelopment ? [kuromojiDictionaryPlugin({ emitDictionary: false })] : []),
                ViteEjsPlugin({ web: false }),
            ],
            resolve: {
                alias: {
                    '/@/i18n': resolve('src/i18n'),
                    '/@/lyrics-conversion-api': resolve(
                        isDevelopment
                            ? 'src/renderer/features/lyrics/api/development-lyrics-conversion-api.ts'
                            : 'src/renderer/features/lyrics/api/electron-lyrics-conversion-api.ts',
                    ),
                    '/@/remote': resolve('src/remote'),
                    '/@/renderer': resolve('src/renderer'),
                    '/@/shared': resolve('src/shared'),
                    ...(isDevelopment ? { path: resolve('src/renderer/shims/path.ts') } : {}),
                },
            },
            server: {
                ...(isLiveRenderer
                    ? {
                          cors: true,
                          hmr: {
                              clientPort: 5174,
                              protocol: 'ws',
                          },
                          host: '0.0.0.0',
                      }
                    : {}),
                port: 5174,
                strictPort: isLiveRenderer,
            },
        },
    };
};

export default defineConfig(({ command }) => createConfig(command === 'serve'));
