import { useEffect } from 'react';

const FADE_DURATION_MS = 320;
const CLEANUP_DELAY_MS = FADE_DURATION_MS + 60;

/**
 * Ensures every non-cached <img> across the app waits until loaded/decoded
 * before fading smoothly into its natural CSS opacity, eliminating progressive
 * scanline pop-in. Images that manage their own reveal (BaseImage) opt out via
 * data-img-fade-managed="true".
 */
export function useGlobalImageFade(): void {
    useEffect(() => {
        if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
            return undefined;
        }

        const cleanupTimers = new WeakMap<HTMLImageElement, ReturnType<typeof setTimeout>>();

        const clearTimer = (img: HTMLImageElement) => {
            const timer = cleanupTimers.get(img);
            if (timer !== undefined) {
                clearTimeout(timer);
                cleanupTimers.delete(img);
            }
        };

        const shouldSkip = (img: HTMLImageElement): boolean => {
            if (img.dataset.imgFadeManaged === 'true' || img.dataset.noImgFade === 'true') {
                return true;
            }
            const rawSrc = img.getAttribute('src') || '';
            return !rawSrc || rawSrc.startsWith('data:');
        };

        const prepareImg = (img: HTMLImageElement) => {
            clearTimer(img);
            if (shouldSkip(img)) {
                delete img.dataset.imgFade;
                return;
            }
            if (img.complete && img.naturalWidth > 0) {
                delete img.dataset.imgFade;
                return;
            }
            img.dataset.imgFade = 'pending';
        };

        const revealImg = (img: HTMLImageElement) => {
            if (!img.isConnected || img.dataset.imgFade !== 'pending') {
                return;
            }
            const expectedSrc = img.currentSrc || img.getAttribute('src') || '';
            const finishReveal = () => {
                requestAnimationFrame(() => {
                    const liveSrc = img.currentSrc || img.getAttribute('src') || '';
                    if (
                        !img.isConnected ||
                        img.dataset.imgFade !== 'pending' ||
                        liveSrc !== expectedSrc
                    ) {
                        return;
                    }
                    img.dataset.imgFade = 'loaded';
                    clearTimer(img);
                    const timer = setTimeout(() => {
                        cleanupTimers.delete(img);
                        if (img.dataset.imgFade === 'loaded') {
                            delete img.dataset.imgFade;
                        }
                    }, CLEANUP_DELAY_MS);
                    cleanupTimers.set(img, timer);
                });
            };

            if (typeof img.decode === 'function') {
                img.decode()
                    .catch(() => {})
                    .finally(finishReveal);
            } else {
                finishReveal();
            }
        };

        const scanNode = (node: Node) => {
            if (!(node instanceof HTMLElement)) {
                return;
            }
            if (node.tagName === 'IMG') {
                prepareImg(node as HTMLImageElement);
                return;
            }
            if (node.childElementCount > 0) {
                const imgs = node.getElementsByTagName('img');
                for (let i = 0; i < imgs.length; i += 1) {
                    prepareImg(imgs[i]);
                }
            }
        };

        const onLoad = (event: Event) => {
            if (event.target instanceof HTMLImageElement) {
                revealImg(event.target);
            }
        };

        const onError = (event: Event) => {
            if (event.target instanceof HTMLImageElement) {
                clearTimer(event.target);
                delete event.target.dataset.imgFade;
            }
        };

        scanNode(document.body);

        const observer = new MutationObserver((mutations) => {
            const addedSubtrees: HTMLElement[] = [];
            for (let i = 0; i < mutations.length; i += 1) {
                const mutation = mutations[i];
                if (mutation.type === 'attributes') {
                    if (mutation.target instanceof HTMLImageElement) {
                        prepareImg(mutation.target);
                    }
                } else {
                    const added = mutation.addedNodes;
                    for (let j = 0; j < added.length; j += 1) {
                        const node = added[j];
                        if (!(node instanceof HTMLElement)) {
                            continue;
                        }
                        if (node.tagName === 'IMG') {
                            prepareImg(node as HTMLImageElement);
                        } else if (node.childElementCount > 0) {
                            addedSubtrees.push(node);
                        }
                    }
                }
            }
            for (let i = 0; i < addedSubtrees.length; i += 1) {
                const candidate = addedSubtrees[i];
                let covered = false;
                for (let j = 0; j < addedSubtrees.length; j += 1) {
                    if (i !== j && addedSubtrees[j].contains(candidate)) {
                        covered = true;
                        break;
                    }
                }
                if (!covered) {
                    scanNode(candidate);
                }
            }
        });

        observer.observe(document.body, {
            attributeFilter: ['src'],
            attributes: true,
            childList: true,
            subtree: true,
        });
        document.addEventListener('load', onLoad, true);
        document.addEventListener('error', onError, true);

        return () => {
            observer.disconnect();
            document.removeEventListener('load', onLoad, true);
            document.removeEventListener('error', onError, true);
        };
    }, []);
}
