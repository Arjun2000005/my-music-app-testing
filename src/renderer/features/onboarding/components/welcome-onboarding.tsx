import type { FormEvent } from 'react';

import clsx from 'clsx';
import { useCallback, useEffect, useState } from 'react';

import styles from './welcome-onboarding.module.css';

import echoLogoUrl from '/@/renderer/assets/echo-logo.png';
import { setAnalyticsConsent } from '/@/renderer/features/analytics/utils/analytics-consent';
import { HOME_LANGUAGE_OPTIONS } from '/@/renderer/features/home/utils/echo-home-engine';
import {
    playDefaultStarboySong,
    prefetchDefaultStarboySong,
} from '/@/renderer/features/onboarding/utils/play-default-starboy';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    HOME_LANGUAGE_STORAGE_KEY,
    isValidOnboardingName,
    needsNameOnlyPrompt,
    sanitizeOnboardingName,
    useOnboardingStore,
} from '/@/renderer/store/onboarding.store';
import { useProfileStore } from '/@/renderer/store/profile.store';
import { Icon } from '/@/shared/components/icon/icon';

export const WelcomeOnboarding = () => {
    const player = usePlayer();
    const { completeNameOnly, completeWelcome, markStarboyPlayed } = useOnboardingStore(
        (state) => state.actions,
    );
    const starboyPlayed = useOnboardingStore((state) => state.starboyPlayed);
    const currentDisplayName = useProfileStore((state) => state.displayName);
    const setDisplayName = useProfileStore((state) => state.actions.setDisplayName);

    const [nameOnly] = useState(() => needsNameOnlyPrompt());
    const [step, setStep] = useState<'languages' | 'name'>('name');
    const [draftName, setDraftName] = useState(() =>
        isValidOnboardingName(currentDisplayName) ? currentDisplayName : '',
    );
    const [nameError, setNameError] = useState<null | string>(null);
    const [draftLanguages, setDraftLanguages] = useState<string[]>([]);
    const [languageError, setLanguageError] = useState<null | string>(null);
    const [analyticsOptIn, setAnalyticsOptIn] = useState(false);

    useEffect(() => {
        if (step === 'languages') {
            // Warm up Starboy lookup quietly while user picks languages
            prefetchDefaultStarboySong();
        }
    }, [step]);

    const handleNameSubmit = useCallback(
        (event: FormEvent) => {
            event.preventDefault();
            const cleaned = sanitizeOnboardingName(draftName);
            if (!isValidOnboardingName(cleaned)) {
                setNameError('Please enter your name to continue.');
                return;
            }
            setNameError(null);
            setDraftName(cleaned);
            if (nameOnly) {
                setDisplayName(cleaned);
                if (typeof window !== 'undefined') {
                    window.api?.utils?.setAnalyticsNickname?.(cleaned);
                }
                completeNameOnly();
                return;
            }
            setStep('languages');
        },
        [completeNameOnly, draftName, nameOnly, setDisplayName],
    );

    const handleToggleLanguage = useCallback((langId: string) => {
        setLanguageError(null);
        if (langId === 'all') {
            setDraftLanguages((prev) => (prev.includes('all') ? [] : ['all']));
            return;
        }
        setDraftLanguages((prev) => {
            const withoutAll = prev.filter((id) => id !== 'all');
            if (withoutAll.includes(langId)) {
                return withoutAll.filter((id) => id !== langId);
            }
            return [...withoutAll, langId];
        });
    }, []);

    const handleFinishWelcome = useCallback(() => {
        const fullName = sanitizeOnboardingName(draftName);
        if (!isValidOnboardingName(fullName)) {
            setNameError('Please enter your name to continue.');
            setStep('name');
            return;
        }
        if (draftLanguages.length === 0) {
            setLanguageError('Please select at least one language to continue.');
            return;
        }
        const nextLanguages = draftLanguages;

        setDisplayName(fullName);
        if (analyticsOptIn) {
            if (typeof window !== 'undefined') {
                window.api?.utils?.setAnalyticsNickname?.(fullName);
            }
            void setAnalyticsConsent(true);
        } else {
            void setAnalyticsConsent(false);
        }

        try {
            localStorage.setItem(HOME_LANGUAGE_STORAGE_KEY, JSON.stringify(nextLanguages));
        } catch {
            // Ignore storage unavailability
        }
        window.dispatchEvent(new CustomEvent('echo:languages-updated', { detail: nextLanguages }));

        completeWelcome();

        if (!starboyPlayed) {
            markStarboyPlayed();
            void playDefaultStarboySong(player.addToQueueByData);
        }
    }, [
        analyticsOptIn,
        completeWelcome,
        draftLanguages,
        draftName,
        markStarboyPlayed,
        player.addToQueueByData,
        setDisplayName,
        starboyPlayed,
    ]);

    const friendlyName = sanitizeOnboardingName(draftName) || 'there';
    const hasValidName = isValidOnboardingName(draftName);
    const hasSelectedLanguages = draftLanguages.length > 0;
    const allLanguagesSelected = draftLanguages.includes('all');

    return (
        <div aria-modal="true" className={styles.backdrop} role="dialog">
            <div className={clsx(styles.card, step === 'name' && styles.cardCompact)}>
                {!nameOnly && step === 'languages' && (
                    <div aria-hidden="true" className={styles.stepBar}>
                        <span className={styles.stepDot} />
                        <span className={clsx(styles.stepDot, styles.stepDotActive)} />
                    </div>
                )}

                {step === 'name' ? (
                    <form
                        className={clsx(styles.stepContent, styles.nameStepContent)}
                        key="step-name"
                        onSubmit={handleNameSubmit}
                    >
                        <div className={styles.hero}>
                            <div className={styles.logoBadge}>
                                <img alt="OX Music" className={styles.logoImg} src={echoLogoUrl} />
                            </div>
                            <h1 className={styles.title}>
                                {nameOnly ? 'One quick thing' : 'Welcome to OX Music'}
                            </h1>
                        </div>

                        <div className={styles.nameRow}>
                            <input
                                aria-label="Your name"
                                autoComplete="name"
                                autoFocus
                                className={styles.nameInput}
                                id="onboarding-full-name"
                                maxLength={40}
                                onChange={(e) => {
                                    setDraftName(e.currentTarget.value);
                                    if (nameError) setNameError(null);
                                }}
                                placeholder="Enter your name"
                                type="text"
                                value={draftName}
                            />
                            <button
                                aria-label="Continue"
                                className={styles.arrowSubmitBtn}
                                disabled={!hasValidName}
                                type="submit"
                            >
                                <Icon icon="arrowRight" size={18} />
                            </button>
                        </div>

                        {nameError && (
                            <p className={styles.errorText} role="alert">
                                {nameError}
                            </p>
                        )}
                    </form>
                ) : (
                    <div className={styles.stepContent} key="step-languages">
                        <div className={styles.hero}>
                            <h1 className={styles.title}>Hi {friendlyName}, pick your vibe</h1>
                            <p className={styles.subtitle}>
                                Choose the music languages you want featured on Home and in your
                                mixes.
                            </p>
                        </div>

                        <div className={styles.languageGrid}>
                            <button
                                className={clsx(
                                    styles.langChip,
                                    allLanguagesSelected && styles.langChipActive,
                                )}
                                onClick={() => handleToggleLanguage('all')}
                                type="button"
                            >
                                <span>All languages</span>
                                {allLanguagesSelected && <Icon icon="check" size={14} />}
                            </button>
                            {HOME_LANGUAGE_OPTIONS.map((option) => {
                                const selected =
                                    !allLanguagesSelected && draftLanguages.includes(option.id);
                                return (
                                    <button
                                        className={clsx(
                                            styles.langChip,
                                            selected && styles.langChipActive,
                                        )}
                                        key={option.id}
                                        onClick={() => handleToggleLanguage(option.id)}
                                        type="button"
                                    >
                                        <span>{option.label}</span>
                                        {selected && <Icon icon="check" size={14} />}
                                    </button>
                                );
                            })}
                        </div>

                        {languageError && (
                            <p className={styles.errorText} role="alert">
                                {languageError}
                            </p>
                        )}

                        <label className={styles.consentRow}>
                            <input
                                checked={analyticsOptIn}
                                className={styles.consentCheckbox}
                                onChange={(e) => setAnalyticsOptIn(e.currentTarget.checked)}
                                type="checkbox"
                            />
                            <span className={styles.consentText}>
                                <span className={styles.consentTitle}>
                                    Help improve OX Music (optional)
                                </span>
                                <span className={styles.consentDesc}>
                                    Share anonymous app usage, version, OS, optional display name,
                                    and play/pause state. Never sends filenames, paths, song titles,
                                    or playlists. You can change this anytime in Settings.
                                </span>
                            </span>
                        </label>

                        <div className={clsx(styles.footer, styles.footerBetween)}>
                            <button
                                className={styles.ghostBtn}
                                onClick={() => setStep('name')}
                                type="button"
                            >
                                <Icon icon="arrowLeft" size={15} />
                                <span>Back</span>
                            </button>
                            <button
                                className={styles.primaryBtn}
                                disabled={!hasSelectedLanguages}
                                onClick={handleFinishWelcome}
                                type="button"
                            >
                                <span>Get Started</span>
                                <Icon icon="arrowRight" size={16} />
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};
