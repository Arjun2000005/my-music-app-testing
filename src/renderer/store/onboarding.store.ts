import { persist } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

export const ONBOARDING_STORAGE_KEY = 'echo_onboarding_state';
export const HOME_LANGUAGE_STORAGE_KEY = 'echo_home_languages';

// eslint-disable-next-line no-control-regex
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F]/g;

export interface OnboardingState {
    actions: {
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

export function hasSavedLanguagePreference(): boolean {
    if (typeof window === 'undefined') return true;
    try {
        return localStorage.getItem(HOME_LANGUAGE_STORAGE_KEY) !== null;
    } catch {
        return false;
    }
}

export function sanitizeOnboardingName(raw: string): string {
    return raw.replace(CONTROL_CHARS_RE, '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

export const useOnboardingStore = createWithEqualityFn<OnboardingState>()(
    persist(
        (set) => ({
            actions: {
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
    return !hasSavedLanguagePreference();
}
