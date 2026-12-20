import { describe, expect, it, vi } from 'vitest';

import type { Song } from '../src/shared/types/domain-types';

vi.mock('/@/renderer/api/echo/echo-controller', () => ({
    EchoController: { search: vi.fn() },
}));
vi.mock('/@/renderer/api/echo/echo-data-adapter', () => ({
    SERVER_ID_ECHO: 'echo',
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
import { extractFirstName, sanitizeOnboardingName } from '../src/renderer/store/onboarding.store';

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
});
