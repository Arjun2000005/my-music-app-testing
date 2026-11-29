import path from 'node:path';
import { defineConfig } from 'vitest/config';

export default defineConfig({
    resolve: {
        alias: [
            {
                find: /^\/@\//,
                replacement: `${path.resolve(process.cwd(), 'src')}/`,
            },
        ],
    },
    test: {
        include: [
            'src/main/backend/services/lyrics-v2/providers/youtube.live.test.ts',
            'src/main/backend/services/lyrics-v2/providers/providers.live.test.ts',
        ],
        testTimeout: 180000,
    },
});
