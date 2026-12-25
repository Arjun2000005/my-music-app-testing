import { lazy, Suspense, useEffect } from 'react';

import { shouldAutoOpenWelcome, useOnboardingStore } from '/@/renderer/store/onboarding.store';
import { useProfileStore } from '/@/renderer/store/profile.store';

const LazyWelcomeOnboarding = lazy(() =>
    import('/@/renderer/features/onboarding/components/welcome-onboarding').then((module) => ({
        default: module.WelcomeOnboarding,
    })),
);

const LazyGuidedTour = lazy(() =>
    import('/@/renderer/features/onboarding/components/guided-tour').then((module) => ({
        default: module.GuidedTour,
    })),
);

export const OnboardingHost = () => {
    const welcomeOpen = useOnboardingStore((state) => state.welcomeOpen);
    const tourActive = useOnboardingStore((state) => state.tourActive);
    const openWelcome = useOnboardingStore((state) => state.actions.openWelcome);
    const displayName = useProfileStore((state) => state.displayName);

    useEffect(() => {
        if (!shouldAutoOpenWelcome()) {
            return undefined;
        }
        openWelcome();
        return undefined;
    }, [displayName, openWelcome]);

    if (!welcomeOpen && !tourActive) {
        return null;
    }

    return (
        <Suspense fallback={null}>
            {welcomeOpen && <LazyWelcomeOnboarding />}
            {!welcomeOpen && tourActive && <LazyGuidedTour />}
        </Suspense>
    );
};
