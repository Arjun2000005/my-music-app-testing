import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
    isAllowedLiveHost,
    parseLiveUrlArg,
    resolveRendererTarget,
    validateLiveUrl,
} from '../src/main/utils/live-url';

describe('live-url validation and renderer fallback', () => {
    it('allows only localhost, loopback, and RFC 1918 private LAN http URLs', () => {
        expect(validateLiveUrl('http://localhost:5174')).toBe('http://localhost:5174');
        expect(validateLiveUrl('http://localhost:5174/')).toBe('http://localhost:5174');
        expect(validateLiveUrl('http://127.0.0.1:5174')).toBe('http://127.0.0.1:5174');
        expect(validateLiveUrl('http://127.255.255.254:3000')).toBe('http://127.255.255.254:3000');
        expect(validateLiveUrl('http://[::1]:5174')).toBe('http://[::1]:5174');
        expect(validateLiveUrl('http://10.0.0.15:5174')).toBe('http://10.0.0.15:5174');
        expect(validateLiveUrl('http://172.16.0.1:5174')).toBe('http://172.16.0.1:5174');
        expect(validateLiveUrl('http://172.31.255.254:5174')).toBe('http://172.31.255.254:5174');
        expect(validateLiveUrl('http://192.168.0.1:5174')).toBe('http://192.168.0.1:5174');
        expect(validateLiveUrl('http://192.168.1.42:5174/')).toBe('http://192.168.1.42:5174');

        expect(isAllowedLiveHost('192.168.1.10')).toBe(true);
        expect(isAllowedLiveHost('localhost')).toBe(true);
        expect(isAllowedLiveHost('[::1]')).toBe(true);
    });

    it('rejects public hosts, non-http schemes, credentials, paths, queries, and obfuscated IPs', () => {
        const rejected = [
            '',
            '   ',
            'https://192.168.1.42:5174',
            'file:///etc/passwd',
            'javascript:alert(1)',
            'http://user:pass@192.168.1.42:5174',
            'http://192.168.1.42:5174/evil',
            'http://192.168.1.42:5174?foo=bar',
            'http://192.168.1.42:5174#hash',
            'http://0.0.0.0:5174',
            'http://8.8.8.8:5174',
            'http://example.com:5174',
            'http://localhost.evil.com:5174',
            'http://172.15.255.255:5174',
            'http://172.32.0.1:5174',
            'http://100.64.0.1:5174',
            'http://169.254.1.1:5174',
            'http://0177.0.0.1:5174',
            'http://0x7f000001:5174',
            'http://2130706433:5174',
            'http://192.168.1.42:0',
            'http://192.168.1.42:65536',
            'http://[fe80::1]:5174',
        ];

        for (const candidate of rejected) {
            expect(validateLiveUrl(candidate), candidate).toBeNull();
        }
    });

    it('parses --live-url= and falls back to bundled renderer in production', () => {
        expect(parseLiveUrlArg(['app'])).toBeNull();
        expect(parseLiveUrlArg(['app', '--live-url=http://192.168.1.42:5174'])).toBe(
            'http://192.168.1.42:5174',
        );

        // Normal production launch uses bundled renderer and ignores ELECTRON_RENDERER_URL
        expect(
            resolveRendererTarget({
                argv: ['/usr/bin/feishin'],
                envRendererUrl: 'http://192.168.1.42:5174',
                isDev: false,
            }),
        ).toEqual({ kind: 'file' });

        // Valid opt-in --live-url loads URL in production
        expect(
            resolveRendererTarget({
                argv: ['/usr/bin/feishin', '--live-url=http://192.168.1.42:5174'],
                isDev: false,
            }),
        ).toEqual({ kind: 'url', source: 'live-arg', url: 'http://192.168.1.42:5174' });

        // Invalid --live-url logs and falls back to bundled renderer in production
        expect(
            resolveRendererTarget({
                argv: ['/usr/bin/feishin', '--live-url=https://evil.example:5174'],
                isDev: false,
            }),
        ).toEqual({ invalidLiveUrl: 'https://evil.example:5174', kind: 'file' });

        // Normal dev launch still uses ELECTRON_RENDERER_URL
        expect(
            resolveRendererTarget({
                argv: ['electron', '.'],
                envRendererUrl: 'http://localhost:5174',
                isDev: true,
            }),
        ).toEqual({ kind: 'url', source: 'dev-env', url: 'http://localhost:5174' });
    });

    it('preserves Electron security settings and configures dev:live HMR properly', () => {
        const mainIndex = readFileSync(join(process.cwd(), 'src/main/index.ts'), 'utf8');
        const viteConfig = readFileSync(join(process.cwd(), 'electron.vite.config.ts'), 'utf8');
        const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'));

        expect(mainIndex).toContain('contextIsolation: true');
        expect(mainIndex).toContain('nodeIntegration: false');
        expect(mainIndex).toContain('sandbox: true');
        expect(mainIndex).toContain('resolveRendererTarget');

        expect(pkg.scripts['dev:live']).toBe(
            'cross-env ELECTRON_LIVE_RENDERER=true electron-vite dev --rendererOnly',
        );
        expect(viteConfig).toContain("host: '0.0.0.0'");
        expect(viteConfig).toContain("protocol: 'ws'");
        expect(viteConfig).toContain('clientPort: 5174');
        expect(viteConfig).toContain('strictPort: isLiveRenderer');
        expect(viteConfig).not.toMatch(/hmr\s*:\s*\{[^}]*host\s*:/);
    });
});
