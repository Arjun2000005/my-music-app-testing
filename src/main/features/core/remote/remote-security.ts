import { createHash, timingSafeEqual } from 'node:crypto';

export function parseBasicAuthHeader(
    header: unknown,
): null | { password: string; username: string } {
    if (typeof header !== 'string') return null;
    const match = header.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
    if (!match) return null;
    let decoded: string;
    try {
        decoded = Buffer.from(match[1], 'base64').toString('utf8');
    } catch {
        return null;
    }
    const separatorIdx = decoded.indexOf(':');
    if (separatorIdx < 0) return null;
    return {
        password: decoded.slice(separatorIdx + 1),
        username: decoded.slice(0, separatorIdx),
    };
}

export function sha256Equal(a: string, b: string): boolean {
    const hashA = createHash('sha256').update(a, 'utf8').digest();
    const hashB = createHash('sha256').update(b, 'utf8').digest();
    return timingSafeEqual(hashA, hashB);
}

export function verifyRemoteBasicAuth(
    header: unknown,
    expectedUsername: string,
    expectedPassword: string,
): boolean {
    if (!expectedUsername && !expectedPassword) {
        return true;
    }
    const parsed = parseBasicAuthHeader(header);
    if (!parsed) return false;
    const userOk = sha256Equal(parsed.username, expectedUsername);
    const passOk = sha256Equal(parsed.password, expectedPassword);
    return userOk && passOk;
}

const DEFAULT_MAX_FAILURES = 10;
const DEFAULT_LOCKOUT_MS = 5 * 60_000;
const DEFAULT_WINDOW_MS = 5 * 60_000;
const DEFAULT_MAX_TRACKED_IPS = 256;

export class RemoteAuthLimiter {
    private entries = new Map<string, { blockedUntil: number; count: number; firstAt: number }>();

    constructor(
        private readonly maxFailures = DEFAULT_MAX_FAILURES,
        private readonly lockoutMs = DEFAULT_LOCKOUT_MS,
        private readonly windowMs = DEFAULT_WINDOW_MS,
        private readonly maxTrackedIps = DEFAULT_MAX_TRACKED_IPS,
    ) {}

    public isBlocked(ip: string, now = Date.now()): boolean {
        const entry = this.entries.get(ip);
        if (!entry) return false;
        if (entry.blockedUntil > now) {
            return true;
        }
        if (entry.blockedUntil > 0 || now - entry.firstAt > this.windowMs) {
            this.entries.delete(ip);
        }
        return false;
    }

    public recordFailure(ip: string, now = Date.now()): boolean {
        let entry = this.entries.get(ip);
        if (!entry || now - entry.firstAt > this.windowMs) {
            if (this.entries.size >= this.maxTrackedIps) {
                const oldestKey = this.entries.keys().next().value;
                if (oldestKey !== undefined) {
                    this.entries.delete(oldestKey);
                }
            }
            entry = { blockedUntil: 0, count: 0, firstAt: now };
            this.entries.set(ip, entry);
        }
        entry.count += 1;
        if (entry.count >= this.maxFailures) {
            entry.blockedUntil = now + this.lockoutMs;
            return true;
        }
        return false;
    }

    public reset(ip: string): void {
        this.entries.delete(ip);
    }
}

export function validateRemoteProxyUrl(rawUrl: unknown): null | string {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
        return null;
    }
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return null;
        }
        return parsed.toString();
    } catch {
        return null;
    }
}
