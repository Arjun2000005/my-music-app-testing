import { persist } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

import { DEFAULT_DISPLAY_NAME, useProfileStore } from '/@/renderer/store/profile.store';

export const ONBOARDING_STORAGE_KEY = 'echo_onboarding_state';
export const HOME_LANGUAGE_STORAGE_KEY = 'echo_home_languages';
export const FIRST_PLAY_STORAGE_KEY = 'ox_has_played_first_song';
export const TEST_FIRST_PLAY_REVEAL_EVENT = 'feishin:test-first-play-reveal';

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;

export interface OnboardingState {
    actions: {
        completeNameOnly: () => void;
        completeWelcome: () => void;
        finishTour: () => void;
        markStarboyPlayed: () => void;
        nextTourStep: (maxSteps: number) => void;
        openWelcome: () => void;
        prevTourStep: () => void;
        resetOnboarding: () => void;
        setTourStep: (step: number) => void;
        startTour: () => void;
    };
    completed: boolean;
    starboyPlayed: boolean;
    tourActive: boolean;
    tourStep: number;
    welcomeOpen: boolean;
}

export function extractFirstName(raw: string): string {
    const cleaned = sanitizeOnboardingName(raw);
    if (!cleaned) return '';
    return cleaned.split(' ')[0] || cleaned;
}

export function hasSavedDisplayName(): boolean {
    const raw = useProfileStore.getState().displayName;
    return isValidOnboardingName(raw);
}

export function hasSavedLanguagePreference(): boolean {
    if (typeof window === 'undefined') return true;
    try {
        const raw = localStorage.getItem(HOME_LANGUAGE_STORAGE_KEY);
        if (!raw) return false;
        const parsed: unknown = JSON.parse(raw);
        return Array.isArray(parsed) && parsed.length > 0;
    } catch {
        return false;
    }
}

export function isValidOnboardingName(raw: string): boolean {
    const cleaned = sanitizeOnboardingName(raw);
    return Boolean(cleaned) && cleaned.toLowerCase() !== DEFAULT_DISPLAY_NAME.toLowerCase();
}

export function needsNameOnlyPrompt(): boolean {
    const { completed } = useOnboardingStore.getState();
    return completed && !hasSavedDisplayName() && hasSavedLanguagePreference();
}

export function sanitizeOnboardingName(raw: string): string {
    return raw.replace(CONTROL_CHARS_RE, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

export const useOnboardingStore = createWithEqualityFn<OnboardingState>()(
    persist(
        (set) => ({
            actions: {
                completeNameOnly: () =>
                    set({
                        welcomeOpen: false,
                    }),
                completeWelcome: () =>
                    set({
                        completed: true,
                        tourActive: true,
                        tourStep: 0,
                        welcomeOpen: false,
                    }),
                finishTour: () =>
                    set({
                        completed: true,
                        tourActive: false,
                        tourStep: 0,
                    }),
                markStarboyPlayed: () => set({ starboyPlayed: true }),
                nextTourStep: (maxSteps) =>
                    set((state) => {
                        const next = state.tourStep + 1;
                        if (next >= maxSteps) {
                            return { completed: true, tourActive: false, tourStep: 0 };
                        }
                        return { tourStep: next };
                    }),
                openWelcome: () => set({ tourActive: false, welcomeOpen: true }),
                prevTourStep: () => set((state) => ({ tourStep: Math.max(0, state.tourStep - 1) })),
                resetOnboarding: () =>
                    set({
                        completed: false,
                        starboyPlayed: false,
                        tourActive: false,
                        tourStep: 0,
                        welcomeOpen: true,
                    }),
                setTourStep: (step) => set({ tourStep: Math.max(0, step) }),
                startTour: () => set({ tourActive: true, tourStep: 0, welcomeOpen: false }),
            },
            completed: false,
            starboyPlayed: false,
            tourActive: false,
            tourStep: 0,
            welcomeOpen: false,
        }),
        {
            name: ONBOARDING_STORAGE_KEY,
            partialize: (state) => ({
                completed: state.completed,
                starboyPlayed: state.starboyPlayed,
            }),
        },
    ),
);

export function shouldAutoOpenWelcome(): boolean {
    const { completed } = useOnboardingStore.getState();
    if (completed) return false;
    // Only prompt on a fresh first install; users updating from older builds
    // already have saved preferences even if echo_onboarding_state was absent.
    return !hasSavedDisplayName() && !hasSavedLanguagePreference();
}
