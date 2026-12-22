import type { FormEvent } from 'react';

import clsx from 'clsx';
import { useCallback, useEffect, useState } from 'react';

import styles from './welcome-onboarding.module.css';

import echoLogoUrl from '/@/renderer/assets/echo-logo.png';
import {
    HOME_LANGUAGE_OPTIONS,
    isAllLanguagesSelection,
} from '/@/renderer/features/home/utils/echo-home-engine';
import {
    playDefaultStarboySong,
    prefetchDefaultStarboySong,
} from '/@/renderer/features/onboarding/utils/play-default-starboy';
import { usePlayer } from '/@/renderer/features/player/context/player-context';
import {
    extractFirstName,
    HOME_LANGUAGE_STORAGE_KEY,
    sanitizeOnboardingName,
    useOnboardingStore,
} from '/@/renderer/store/onboarding.store';
import {
    getProfileInitials,
    PROFILE_AVATAR_PRESETS,
    useProfileStore,
} from '/@/renderer/store/profile.store';
import { Icon } from '/@/shared/components/icon/icon';

export const WelcomeOnboarding = () => {
    const player = usePlayer();
    const { completeWelcome, markStarboyPlayed } = useOnboardingStore((state) => state.actions);
    const starboyPlayed = useOnboardingStore((state) => state.starboyPlayed);
    const currentDisplayName = useProfileStore((state) => state.displayName);
    const setDisplayName = useProfileStore((state) => state.actions.setDisplayName);

    const [step, setStep] = useState<'languages' | 'name'>('name');
    const [draftName, setDraftName] = useState(() =>
        currentDisplayName && currentDisplayName !== 'Music Listener' ? currentDisplayName : '',
    );
    const [nameError, setNameError] = useState<null | string>(null);
    const [draftLanguages, setDraftLanguages] = useState<string[]>(['all']);

    useEffect(() => {
        if (step === 'languages') {
            // Warm up Starboy lookup quietly while user picks languages
            prefetchDefaultStarboySong();
        }
    }, [step]);

    const handleNameSubmit = useCallback(
        (event: FormEvent) => {
            event.preventDefault();
            const cleaned = extractFirstName(draftName);
            if (!cleaned) {
                setNameError('Please enter your first name to continue.');
                return;
            }
            setNameError(null);
            setDraftName(sanitizeOnboardingName(draftName));
            setStep('languages');
        },
        [draftName],
    );

    const handleToggleLanguage = useCallback((langId: string) => {
        if (langId === 'all') {
            setDraftLanguages(['all']);
            return;
        }
        setDraftLanguages((prev) => {
            const withoutAll = prev.filter((id) => id !== 'all');
            if (withoutAll.includes(langId)) {
                const next = withoutAll.filter((id) => id !== langId);
                return next.length > 0 ? next : ['all'];
            }
            return [...withoutAll, langId];
        });
    }, []);

    const handleFinishWelcome = useCallback(() => {
        const firstName = extractFirstName(draftName) || 'Music Listener';
        const nextLanguages = draftLanguages.length > 0 ? draftLanguages : ['all'];

        setDisplayName(firstName);
        if (typeof window !== 'undefined') {
            window.api?.utils?.setAnalyticsNickname?.(firstName);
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
        completeWelcome,
        draftLanguages,
        draftName,
        markStarboyPlayed,
        player.addToQueueByData,
        setDisplayName,
        starboyPlayed,
    ]);

    const previewInitial = getProfileInitials(draftName || 'M');
    const friendlyFirstName = extractFirstName(draftName) || 'there';

    return (
        <div aria-modal="true" className={styles.backdrop} role="dialog">
            <div className={styles.card}>
                <div aria-hidden="true" className={styles.stepBar}>
                    <span className={clsx(styles.stepDot, styles.stepDotActive)} />
                    <span
                        className={clsx(
                            styles.stepDot,
                            step === 'languages' && styles.stepDotActive,
                        )}
                    />
                </div>

                {step === 'name' ? (
                    <form
                        className={styles.stepContent}
                        key="step-name"
                        onSubmit={handleNameSubmit}
                    >
                        <div className={styles.hero}>
                            <div className={styles.logoBadge}>
                                <img alt="OX Music" className={styles.logoImg} src={echoLogoUrl} />
                            </div>
                            <h1 className={styles.title}>Welcome to OX Music</h1>
                            <p className={styles.subtitle}>
                                Let&apos;s personalize your music space, pick your languages, and
                                take a quick tour.
                            </p>
                        </div>

                        <div className={styles.nameCard}>
                            <div
                                aria-hidden="true"
                                className={styles.avatarPreview}
                                style={{ background: PROFILE_AVATAR_PRESETS[0].value }}
                            >
                                {previewInitial}
                            </div>
                            <div className={styles.nameField}>
                                <label className={styles.nameLabel} htmlFor="onboarding-first-name">
                                    Your first name
                                </label>
                                <input
                                    autoComplete="given-name"
                                    autoFocus
                                    className={styles.nameInput}
                                    id="onboarding-first-name"
                                    maxLength={40}
                                    onChange={(e) => {
                                        setDraftName(e.currentTarget.value);
                                        if (nameError) setNameError(null);
                                    }}
                                    placeholder="e.g. Arjun"
                                    type="text"
                                    value={draftName}
                                />
                            </div>
                        </div>

                        {nameError && (
                            <p className={styles.errorText} role="alert">
                                {nameError}
                            </p>
                        )}

                        <p className={styles.privacyNote}>
                            Used for your Home greeting, profile avatar, anonymous usage stats, and
                            feedback reports.
                        </p>

                        <div className={styles.footer}>
                            <button className={styles.primaryBtn} type="submit">
                                <span>Continue</span>
                                <Icon icon="arrowRight" size={16} />
                            </button>
                        </div>
                    </form>
                ) : (
                    <div className={styles.stepContent} key="step-languages">
                        <div className={styles.hero}>
                            <h1 className={styles.title}>Hi {friendlyFirstName}, pick your vibe</h1>
                            <p className={styles.subtitle}>
                                Choose the music languages you want featured on Home and in your
                                mixes.
                            </p>
                        </div>

                        <div className={styles.languageGrid}>
                            <button
                                className={clsx(
                                    styles.langChip,
                                    isAllLanguagesSelection(draftLanguages) &&
                                        styles.langChipActive,
                                )}
                                onClick={() => handleToggleLanguage('all')}
                                type="button"
                            >
                                <span>All languages</span>
                                {isAllLanguagesSelection(draftLanguages) && (
                                    <Icon icon="check" size={14} />
                                )}
                            </button>
                            {HOME_LANGUAGE_OPTIONS.map((option) => {
                                const selected =
                                    !isAllLanguagesSelection(draftLanguages) &&
                                    draftLanguages.includes(option.id);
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

                        <div className={styles.launchHint}>
                            <Icon icon="mediaPlay" size={13} />
                            <span>
                                Starts playing Starboy by The Weeknd, followed by a quick UI tour
                            </span>
                        </div>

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
                                onClick={handleFinishWelcome}
                                type="button"
                            >
                                <span>Start Tour &amp; Play</span>
                                <Icon icon="arrowRight" size={16} />
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
};
