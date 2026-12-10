import { describe, expect, it } from 'vitest';

import i18n, { languages } from '../src/i18n/i18n';

describe('i18n lazy locale loading', () => {
    it('loads English synchronously at startup and preserves all supported language entries', () => {
        expect(i18n.isInitialized).toBe(true);
        expect(i18n.t('action.clearQueue')).toBe('Clear queue');
        expect(languages.some((entry) => entry.value === 'en')).toBe(true);
        expect(languages.some((entry) => entry.value === 'ta')).toBe(true);
        expect(languages.some((entry) => entry.value === 'ja')).toBe(true);
    });

    it('dynamically loads non-English locales on language switch via lazyLocaleBackend', async () => {
        await i18n.changeLanguage('ta');
        expect(i18n.hasResourceBundle('ta', 'translation')).toBe(true);
        expect(i18n.t('action.clearQueue', { lng: 'en' })).toBe('Clear queue');
        await i18n.changeLanguage('en');
    });
});
