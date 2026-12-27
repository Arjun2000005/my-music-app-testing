import { useMantineTheme } from '@mantine/core';
import lottie, { AnimationItem } from 'lottie-web/build/player/lottie_light';
import { memo, useEffect, useMemo, useRef, useState } from 'react';

import { upgradeThumbnailUrl } from '/@/renderer/api/echo/echo-data-adapter';
import musicDogBase from '/@/renderer/assets/music-dog-lottie.json';
import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import { deriveDogThemeScaleFromPalette } from '/@/renderer/features/home/components/audio-reactive-blobs-math';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { usePlayerSong } from '/@/renderer/store';
import {
    CoverVisuals,
    getCachedCoverVisuals,
    resolveCoverVisuals,
} from '/@/renderer/utils/cover-palette';
import { LibraryItem } from '/@/shared/types/domain-types';

interface EmptyLyricsLottieProps {
    className?: string;
    paused?: boolean;
}

interface LottieLayer {
    nm?: string;
    shapes?: LottieShapeItem[];
}

type LottieRgba = [number, number, number, number];

interface LottieShapeItem {
    c?: { a?: number; k?: LottieRgba };
    it?: LottieShapeItem[];
    nm?: string;
    ty?: string;
}

function applyPaintToShape(
    items: LottieShapeItem[] | undefined,
    resolveColor: (groupName?: string) => LottieRgba | undefined,
    parentGroupName?: string,
) {
    if (!items) return;
    for (const item of items) {
        if (item.ty === 'gr') {
            applyPaintToShape(item.it, resolveColor, item.nm);
        } else if ((item.ty === 'fl' || item.ty === 'st') && item.c?.k) {
            const nextColor = resolveColor(parentGroupName);
            if (nextColor) {
                item.c.k = nextColor;
            }
        }
    }
}

/** Clones the dog Lottie JSON and recolors every layer to match the active app theme scale. */
function buildThemedDogAnimation(primaryScale: readonly string[]) {
    const p1 = primaryScale[1] || '#dce7fe';
    const p3 = primaryScale[3] || '#91b1f7';
    const p5 = primaryScale[5] || '#588af3';
    const p9 = primaryScale[9] || '#2256ae';

    const accentMain = hexToLottie(p5);
    const noteAccent = hexToLottie(p3);
    const noteLight = hexToLottie('#eef2fa');
    const coatMain = mixHexToLottie('#8f9ab0', p3, 0.55);
    const coatHighlight = mixHexToLottie('#e4e9f2', p1, 0.45);
    const wire = mixHexToLottie('#c6cedc', p1, 0.25);
    const earcupDome = hexToLottie('#ffffff');
    const earcupRim = mixHexToLottie('#cdd5e3', p1, 0.25);
    const earsFront = mixHexToLottie('#262c38', p9, 0.25);
    const earsBack = mixHexToLottie('#1d222c', p9, 0.25);
    const bodyShadow = mixHexToLottie('#1b202b', p9, 0.2);
    const inkDark = hexToLottie('#121620');

    const cloned = structuredClone(musicDogBase) as { layers?: LottieLayer[] };

    for (const layer of cloned.layers || []) {
        const layerName = layer.nm || '';

        applyPaintToShape(layer.shapes, (groupName) => {
            switch (layerName) {
                case 'body':
                    if (groupName === 'Group 1') return accentMain;
                    if (groupName === 'Group 4') return coatMain;
                    return bodyShadow;
                case 'eye 1':
                case 'eye 2':
                    return inkDark;
                case 'head':
                    return coatMain;
                case 'Headphone 1':
                case 'headphone 2':
                case 'head wire':
                    return wire;
                case 'headphone Lower':
                    return groupName === 'Group 2' ? accentMain : earcupRim;
                case 'headphone upper':
                    if (groupName === 'Group 1') return accentMain;
                    if (groupName === 'Group 2') return inkDark;
                    if (groupName === 'Group 3') return earcupRim;
                    return earcupDome;
                case 'Layer 9':
                case 'Layer 13':
                    return noteAccent;
                case 'Layer 10':
                    return accentMain;
                case 'Layer 11':
                case 'Layer 12':
                    return noteLight;
                case 'lower ear':
                    return earsBack;
                case 'nose':
                    return groupName === 'Group 4' ? coatMain : inkDark;
                case 'shadow':
                    return bodyShadow;
                case 'tail':
                    return groupName === 'Group 2' ? coatHighlight : coatMain;
                case 'upper ear':
                    return earsFront;
                default:
                    return undefined;
            }
        });
    }

    return cloned;
}

function hexToLottie(hex: string): LottieRgba {
    const [r, g, b] = parseHex(hex);
    return [r / 255, g / 255, b / 255, 1];
}

function mixHexToLottie(hexA: string, hexB: string, t: number): LottieRgba {
    const [r1, g1, b1] = parseHex(hexA);
    const [r2, g2, b2] = parseHex(hexB);
    const r = Math.round(r1 + (r2 - r1) * t) / 255;
    const g = Math.round(g1 + (g2 - g1) * t) / 255;
    const b = Math.round(b1 + (b2 - b1) * t) / 255;
    return [r, g, b, 1];
}

function parseHex(hex: string): [number, number, number] {
    const clean = hex.trim().replace('#', '');
    if (clean.length === 3) {
        return [
            parseInt(clean[0] + clean[0], 16),
            parseInt(clean[1] + clean[1], 16),
            parseInt(clean[2] + clean[2], 16),
        ];
    }
    if (clean.length >= 6) {
        return [
            parseInt(clean.slice(0, 2), 16),
            parseInt(clean.slice(2, 4), 16),
            parseInt(clean.slice(4, 6), 16),
        ];
    }
    return [53, 116, 252];
}

export const EmptyLyricsLottie = memo(({ className, paused = false }: EmptyLyricsLottieProps) => {
    const theme = useMantineTheme();
    const currentSong = usePlayerSong();
    const isRadioActive = useIsRadioActive();
    const { currentStationArt } = useRadioPlayer();
    const containerRef = useRef<HTMLDivElement | null>(null);
    const animRef = useRef<AnimationItem | null>(null);
    const pausedRef = useRef(paused);
    const isVisibleRef = useRef(true);
    const syncPlaybackRef = useRef<(() => void) | null>(null);
    pausedRef.current = paused;

    const rawCoverUrl = useItemImageUrl({
        id: (isRadioActive ? currentStationArt?.imageId : currentSong?.imageId) || undefined,
        imageUrl: isRadioActive ? currentStationArt?.imageUrl : currentSong?.imageUrl,
        itemType: isRadioActive ? LibraryItem.RADIO_STATION : LibraryItem.SONG,
        serverId: currentSong?._serverId,
        type: 'itemCard',
    });
    const coverUrl = useMemo(
        () => (rawCoverUrl ? upgradeThumbnailUrl(rawCoverUrl, 'square') || rawCoverUrl : null),
        [rawCoverUrl],
    );

    const [coverVisuals, setCoverVisuals] = useState<{
        url: null | string;
        visuals: CoverVisuals | null;
    }>(() => ({
        url: coverUrl,
        visuals: getCachedCoverVisuals(coverUrl),
    }));

    useEffect(() => {
        if (!coverUrl) {
            setCoverVisuals({ url: null, visuals: null });
            return undefined;
        }

        const cached = getCachedCoverVisuals(coverUrl);
        if (cached) {
            setCoverVisuals({ url: coverUrl, visuals: cached });
            return undefined;
        }

        let cancelled = false;
        void resolveCoverVisuals(coverUrl).then((visuals) => {
            if (!cancelled) {
                setCoverVisuals({ url: coverUrl, visuals });
            }
        });

        return () => {
            cancelled = true;
        };
    }, [coverUrl]);

    const activePalette =
        (coverUrl ? getCachedCoverVisuals(coverUrl)?.palette : null) ??
        (coverVisuals.url === coverUrl ? coverVisuals.visuals?.palette : null) ??
        null;

    const dogScale = useMemo(
        () => deriveDogThemeScaleFromPalette(activePalette, theme.colors?.primary || []),
        [activePalette, theme.colors?.primary],
    );

    const scaleKey = dogScale.join(',');
    const themedAnimationData = useMemo(
        () => buildThemedDogAnimation(dogScale),
        // eslint-disable-next-line react-hooks/exhaustive-deps -- scaleKey tracks the active cover/theme palette tuple cleanly
        [scaleKey],
    );

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return undefined;

        const reduceMotionMedia =
            typeof window !== 'undefined' && typeof window.matchMedia === 'function'
                ? window.matchMedia('(prefers-reduced-motion: reduce)')
                : null;
        const reduceMotion = reduceMotionMedia?.matches ?? false;

        const anim = lottie.loadAnimation({
            animationData: themedAnimationData,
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
                anim.goToAndStop(15, true);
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
            anim.goToAndStop(15, true);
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
    }, [themedAnimationData]);

    useEffect(() => {
        pausedRef.current = paused;
        syncPlaybackRef.current?.();
    }, [paused]);

    return <div aria-hidden="true" className={className} ref={containerRef} />;
});

EmptyLyricsLottie.displayName = 'EmptyLyricsLottie';
