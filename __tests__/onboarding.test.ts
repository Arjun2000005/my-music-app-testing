import { describe, expect, it, vi } from 'vitest';

import type { Song } from '../src/shared/types/domain-types';

vi.mock('/@/renderer/api/echo/echo-controller', () => ({
    EchoController: { search: vi.fn() },
}));
vi.mock('/@/renderer/api/echo/echo-data-adapter', () => ({
    SERVER_ID_ECHO: 'echo',
}));
let mockDisplayName = 'Music Listener';
vi.mock('/@/renderer/store/profile.store', () => ({
    DEFAULT_DISPLAY_NAME: 'Music Listener',
    useProfileStore: {
        getState: () => ({ displayName: mockDisplayName }),
    },
}));
vi.mock('/@/renderer/store/player.store', () => ({
    usePlayerStoreBase: {
        getState: () => ({ getCurrentSong: () => undefined }),
    },
}));
vi.mock('/@/shared/types/types', () => ({
    Play: { NOW: 'now' },
}));

import { pickBestStarboySong } from '../src/renderer/features/onboarding/utils/play-default-starboy';
import {
    extractFirstName,
    HOME_LANGUAGE_STORAGE_KEY,
    isValidOnboardingName,
    needsNameOnlyPrompt,
    sanitizeOnboardingName,
    shouldAutoOpenWelcome,
    useOnboardingStore,
} from '../src/renderer/store/onboarding.store';

function makeSong(overrides: Partial<Song>): Song {
    return {
        artistName: 'The Weeknd',
        id: 'track-1',
        name: 'Starboy',
        ...overrides,
    } as Song;
}

describe('onboarding helpers', () => {
    it('sanitizes control characters, collapses whitespace, and limits length', () => {
        expect(sanitizeOnboardingName('  Arjun\t\n  Kumar\u0007  ')).toBe('Arjun Kumar');
        expect(sanitizeOnboardingName('A'.repeat(60)).length).toBe(40);
        expect(sanitizeOnboardingName('   ')).toBe('');
    });

    it('extracts the first name cleanly', () => {
        expect(extractFirstName('  Arjun Kumar  ')).toBe('Arjun');
        expect(extractFirstName('Maya')).toBe('Maya');
        expect(extractFirstName('\u0000  ')).toBe('');
    });

    it('prefers original non-video Starboy by The Weeknd over variants', () => {
        const video = makeSong({ _isVideo: true, id: 'video', name: 'Starboy' });
        const slowed = makeSong({ id: 'slowed', name: 'Starboy (Slowed + Reverb)' });
        const remix = makeSong({ id: 'remix', name: 'Starboy (Remix)' });
        const live = makeSong({ id: 'live', name: 'Starboy (Live)' });
        const cover = makeSong({ artistName: 'Random Cover', id: 'cover', name: 'Starboy' });
        const original = makeSong({ id: 'original', name: 'Starboy (feat. Daft Punk)' });

        expect(pickBestStarboySong([video, slowed, remix, live, cover, original])?.id).toBe(
            'original',
        );
    });

    it('falls back gracefully when only variants or other matches exist', () => {
        const live = makeSong({ id: 'live', name: 'Starboy (Live)' });
        const other = makeSong({ artistName: 'Other', id: 'other', name: 'Starboy' });
        const fallback = makeSong({ artistName: 'Other', id: 'fallback', name: 'Blinding Lights' });

        expect(pickBestStarboySong([other, live])?.id).toBe('live');
        expect(pickBestStarboySong([fallback, other])?.id).toBe('other');
        expect(pickBestStarboySong([fallback])?.id).toBe('fallback');
        expect(pickBestStarboySong([])).toBeNull();
    });

    it('opens welcome only on fresh install and never re-prompts after completion or update', () => {
        const storage = new Map<string, string>();
        const origWindow = globalThis.window;
        const origLocalStorage = globalThis.localStorage;
        Object.defineProperty(globalThis, 'window', { configurable: true, value: {} });
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: {
                getItem: (key: string) => storage.get(key) ?? null,
                setItem: (key: string, val: string) => storage.set(key, val),
            },
        });

        try {
            // Fresh install: no completion flag, default name, no saved languages
            useOnboardingStore.setState({ completed: false });
            mockDisplayName = 'Music Listener';
            expect(shouldAutoOpenWelcome()).toBe(true);

            // Updating from an older build with saved languages or custom name does not re-prompt
            storage.set(HOME_LANGUAGE_STORAGE_KEY, JSON.stringify(['english']));
            expect(shouldAutoOpenWelcome()).toBe(false);

            storage.set(HOME_LANGUAGE_STORAGE_KEY, '[]');
            mockDisplayName = 'Arjun';
            expect(shouldAutoOpenWelcome()).toBe(false);

            // Invalid/empty languages with default name still prompts on fresh install
            mockDisplayName = 'Music Listener';
            storage.set(HOME_LANGUAGE_STORAGE_KEY, 'not-json');
            expect(shouldAutoOpenWelcome()).toBe(true);

            // Once completed, updates never re-prompt even if name or languages are absent/default
            useOnboardingStore.setState({ completed: true });
            mockDisplayName = 'Music Listener';
            storage.set(HOME_LANGUAGE_STORAGE_KEY, '[]');
            expect(shouldAutoOpenWelcome()).toBe(false);

            // Legacy name-only helper remains accurate
            storage.set(HOME_LANGUAGE_STORAGE_KEY, JSON.stringify(['english']));
            expect(needsNameOnlyPrompt()).toBe(true);

            mockDisplayName = 'music listener';
            expect(isValidOnboardingName(mockDisplayName)).toBe(false);
            expect(needsNameOnlyPrompt()).toBe(true);

            useOnboardingStore.getState().actions.openWelcome();
            useOnboardingStore.getState().actions.completeNameOnly();
            expect(useOnboardingStore.getState().welcomeOpen).toBe(false);
            expect(useOnboardingStore.getState().tourActive).toBe(false);

            mockDisplayName = 'Arjun';
            expect(needsNameOnlyPrompt()).toBe(false);
        } finally {
            Object.defineProperty(globalThis, 'window', { configurable: true, value: origWindow });
            Object.defineProperty(globalThis, 'localStorage', {
                configurable: true,
                value: origLocalStorage,
            });
        }
    });
});
