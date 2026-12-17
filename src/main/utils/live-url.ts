const LIVE_URL_FLAG_PREFIX = '--live-url=';
const STRICT_IPV4_RE = /^(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})\.(0|[1-9]\d{0,2})$/;
const RAW_AUTHORITY_HOST_RE = /^http:\/\/(\[[^\]]+\]|[^/:?#]+)(?::(\d+))?(?:\/)?$/i;

export type RendererTarget =
    | { invalidLiveUrl?: string; kind: 'file' }
    | { invalidLiveUrl?: string; kind: 'url'; source: 'dev-env' | 'live-arg'; url: string };

const isPrivateOrLoopbackIpv4 = (host: string): boolean => {
    const match = STRICT_IPV4_RE.exec(host);
    if (!match) {
        return false;
    }

    const octets = match.slice(1).map(Number);
    if (octets.some((n) => n < 0 || n > 255)) {
        return false;
    }

    const [a, b] = octets;
    if (a === 127) {
        return true;
    }
    if (a === 10) {
        return true;
    }
    if (a === 172 && b >= 16 && b <= 31) {
        return true;
    }
    if (a === 192 && b === 168) {
        return true;
    }

    return false;
};

export const isAllowedLiveHost = (host: string): boolean => {
    const normalized = host.trim().toLowerCase();
    if (!normalized) {
        return false;
    }
    if (normalized === 'localhost' || normalized === '[::1]' || normalized === '::1') {
        return true;
    }
    return isPrivateOrLoopbackIpv4(normalized);
};

export const parseLiveUrlArg = (argv: readonly string[]): null | string => {
    const flag = argv.find((arg) => arg.startsWith(LIVE_URL_FLAG_PREFIX));
    if (!flag) {
        return null;
    }
    return flag.slice(LIVE_URL_FLAG_PREFIX.length);
};

export const validateLiveUrl = (raw: string): null | string => {
    const trimmed = raw.trim();
    if (!trimmed) {
        return null;
    }

    // Validate the raw authority host before WHATWG URL parsing so octal/hex/decimal
    // IP obfuscations (e.g. 0177.0.0.1, 0x7f000001) and embedded credentials are rejected.
    const rawMatch = RAW_AUTHORITY_HOST_RE.exec(trimmed);
    if (!rawMatch) {
        return null;
    }

    const [, rawHost, rawPort] = rawMatch;
    if (!isAllowedLiveHost(rawHost)) {
        return null;
    }

    if (rawPort !== undefined) {
        const port = Number(rawPort);
        if (!Number.isInteger(port) || port < 1 || port > 65535) {
            return null;
        }
    }

    try {
        const parsed = new URL(trimmed);
        if (parsed.protocol !== 'http:') {
            return null;
        }
        if (parsed.username || parsed.password) {
            return null;
        }
        if (parsed.pathname !== '/' || parsed.search || parsed.hash) {
            return null;
        }
        if (!isAllowedLiveHost(parsed.hostname)) {
            return null;
        }
        return parsed.origin;
    } catch {
        return null;
    }
};

export const resolveRendererTarget = ({
    argv,
    envRendererUrl,
    isDev,
}: {
    argv: readonly string[];
    envRendererUrl?: string;
    isDev: boolean;
}): RendererTarget => {
    const rawLiveUrl = parseLiveUrlArg(argv);
    if (rawLiveUrl !== null) {
        const validated = validateLiveUrl(rawLiveUrl);
        if (validated) {
            return { kind: 'url', source: 'live-arg', url: validated };
        }
        if (isDev && envRendererUrl) {
            return {
                invalidLiveUrl: rawLiveUrl,
                kind: 'url',
                source: 'dev-env',
                url: envRendererUrl,
            };
        }
        return { invalidLiveUrl: rawLiveUrl, kind: 'file' };
    }

    if (isDev && envRendererUrl) {
        return { kind: 'url', source: 'dev-env', url: envRendererUrl };
    }

    return { kind: 'file' };
};
