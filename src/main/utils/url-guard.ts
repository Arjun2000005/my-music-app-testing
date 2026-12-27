export function isAllowedNavigationUrl(
    targetUrl: unknown,
    options: { devRendererUrl?: string; rendererFileUrl?: string },
): boolean {
    if (typeof targetUrl !== 'string' || !targetUrl.trim()) {
        return false;
    }
    let parsedTarget: URL;
    try {
        parsedTarget = new URL(targetUrl);
    } catch {
        return false;
    }

    if (options.devRendererUrl) {
        try {
            const parsedDev = new URL(options.devRendererUrl);
            if (parsedTarget.origin === parsedDev.origin) {
                return true;
            }
        } catch {
            // Ignore invalid devRendererUrl
        }
    }

    if (options.rendererFileUrl && parsedTarget.protocol === 'file:') {
        try {
            const parsedFile = new URL(options.rendererFileUrl);
            return parsedTarget.pathname === parsedFile.pathname;
        } catch {
            return false;
        }
    }

    return false;
}

export function validateExternalUrl(rawUrl: unknown): boolean {
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
        return false;
    }
    try {
        const parsed = new URL(rawUrl);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
        return false;
    }
}
