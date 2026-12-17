import clsx from 'clsx';
import lottie, { AnimationItem } from 'lottie-web/build/player/lottie_light';
import { memo, useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './lyrics-searching.module.css';

import paperplaneSearchingAnimation from '/@/renderer/assets/paperplane-searching-lottie.json';

interface LyricsSearchingIndicatorProps {
    className?: string;
    compact?: boolean;
    paused?: boolean;
}

export const LyricsSearchingIndicator = memo(
    ({ className, compact = false, paused = false }: LyricsSearchingIndicatorProps) => {
        const { t } = useTranslation();
        const containerRef = useRef<HTMLDivElement | null>(null);
        const animRef = useRef<AnimationItem | null>(null);
        const pausedRef = useRef(paused);
        const isVisibleRef = useRef(true);
        const syncPlaybackRef = useRef<(() => void) | null>(null);
        pausedRef.current = paused;

        useEffect(() => {
            const container = containerRef.current;
            if (!container) return undefined;

            const reduceMotionMedia =
                typeof window !== 'undefined' && typeof window.matchMedia === 'function'
                    ? window.matchMedia('(prefers-reduced-motion: reduce)')
                    : null;
            const reduceMotion = reduceMotionMedia?.matches ?? false;

            const anim = lottie.loadAnimation({
                animationData: structuredClone(paperplaneSearchingAnimation),
                autoplay: false,
                container,
                loop: true,
                renderer: 'svg',
                rendererSettings: {
                    preserveAspectRatio: 'xMidYMid meet',
                },
            });
            animRef.current = anim;

            const syncPlayback = () => {
                const reduced = reduceMotionMedia?.matches ?? false;
                if (reduced) {
                    anim.goToAndStop(30, true);
                    return;
                }
                if (pausedRef.current || document.hidden || !isVisibleRef.current) {
                    anim.pause();
                } else {
                    anim.play();
                }
            };
            syncPlaybackRef.current = syncPlayback;

            let observer: IntersectionObserver | null = null;
            if (typeof IntersectionObserver !== 'undefined') {
                observer = new IntersectionObserver((entries) => {
                    isVisibleRef.current = entries.some((entry) => entry.isIntersecting);
                    syncPlayback();
                });
                observer.observe(container);
            }

            document.addEventListener('visibilitychange', syncPlayback);
            reduceMotionMedia?.addEventListener('change', syncPlayback);

            if (reduceMotion) {
                anim.goToAndStop(30, true);
            } else {
                syncPlayback();
            }

            return () => {
                syncPlaybackRef.current = null;
                observer?.disconnect();
                document.removeEventListener('visibilitychange', syncPlayback);
                reduceMotionMedia?.removeEventListener('change', syncPlayback);
                anim.destroy();
                animRef.current = null;
            };
        }, []);

        useEffect(() => {
            pausedRef.current = paused;
            syncPlaybackRef.current?.();
        }, [paused]);

        return (
            <div
                aria-label={t('common.searching', 'Searching for lyrics')}
                className={clsx(
                    styles.searchingStage,
                    compact && styles.searchingStageCompact,
                    className,
                )}
                ref={containerRef}
                role="status"
            />
        );
    },
);

LyricsSearchingIndicator.displayName = 'LyricsSearchingIndicator';
