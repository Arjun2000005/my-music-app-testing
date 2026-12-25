import { useOverlayScrollbars } from 'overlayscrollbars-react';
import { CSSProperties, forwardRef, memo, ReactNode, Ref, useEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router';

import styles from './native-scroll-area.module.css';

import { PageHeader, PageHeaderProps } from '/@/renderer/components/page-header/page-header';
import { useWindowSettings } from '/@/renderer/store/settings.store';
import { useMergedRef } from '/@/shared/hooks/use-merged-ref';
import { useThrottledCallback } from '/@/shared/hooks/use-throttled-callback';
import { Platform } from '/@/shared/types/types';

interface NativeScrollAreaProps {
    children: ReactNode;
    debugScrollPosition?: boolean;
    hideScrollbars?: boolean;
    noHeader?: boolean;
    pageHeaderProps?: PageHeaderProps & { offset: number; target?: any };
    scrollBarOffset?: string;
    scrollHideDelay?: number;
    style?: CSSProperties;
}

const BaseNativeScrollArea = forwardRef(
    (
        {
            children,
            hideScrollbars = false,
            noHeader,
            pageHeaderProps,
            scrollHideDelay,
            ...props
        }: NativeScrollAreaProps,
        ref: Ref<HTMLDivElement>,
    ) => {
        const { windowBarStyle } = useWindowSettings();
        const location = useLocation();
        const navigationType = useNavigationType();
        const containerRef = useRef<HTMLDivElement | null>(null);
        const viewportRef = useRef<HTMLDivElement | null>(null);

        const scrollHandler = useThrottledCallback((e: Event) => {
            if (noHeader || !pageHeaderProps) {
                return;
            }

            const scrollElement = e?.target as HTMLDivElement;
            if (!scrollElement || !containerRef.current) {
                return;
            }

            const offset = pageHeaderProps.offset || 0;
            const scrollTop = scrollElement.scrollTop;

            if (scrollTop > offset) {
                containerRef.current.setAttribute('data-scrolled', 'true');
            } else {
                containerRef.current.setAttribute('data-scrolled', 'false');
            }
        }, 100);

        const [initialize] = useOverlayScrollbars({
            defer: false,
            events: {
                scroll: (_instance, e) => {
                    scrollHandler(e);
                },
            },
            options: {
                overflow: { x: 'hidden', y: 'scroll' },
                scrollbars: {
                    autoHide: 'leave',
                    autoHideDelay: scrollHideDelay || 500,
                    pointers: ['mouse', 'pen', 'touch'],
                    theme: 'feishin-os-scrollbar',
                    visibility: hideScrollbars ? 'hidden' : 'visible',
                },
            },
        });

        // Only depend on stable values — inline pageHeaderProps objects change every
        // render and were re-initializing OverlayScrollbars, wiping restored scroll.
        const hasPageHeader = Boolean(!noHeader && pageHeaderProps);

        useEffect(() => {
            if (containerRef.current && viewportRef.current) {
                initialize({
                    elements: {
                        content: viewportRef.current,
                        viewport: viewportRef.current,
                    },
                    target: containerRef.current,
                });
                if (hasPageHeader) {
                    containerRef.current.setAttribute('data-scrolled', 'false');
                }
            }
        }, [hasPageHeader, initialize]);

        // Ensure forward navigations between detail landing pages start cleanly at top.
        useEffect(() => {
            if (navigationType === 'POP') return;
            const rafId = requestAnimationFrame(() => {
                if (viewportRef.current) {
                    viewportRef.current.scrollTop = 0;
                }
                const osViewport = containerRef.current?.querySelector(
                    '[data-overlayscrollbars-viewport]',
                );
                if (osViewport instanceof HTMLElement) {
                    osViewport.scrollTop = 0;
                }
                if (hasPageHeader && containerRef.current) {
                    containerRef.current.setAttribute('data-scrolled', 'false');
                }
            });
            return () => cancelAnimationFrame(rafId);
        }, [hasPageHeader, location.pathname, navigationType]);

        const mergedRef = useMergedRef(ref, containerRef);

        return (
            <>
                {windowBarStyle === Platform.WEB && <div className={styles.dragContainer} />}
                {!noHeader && pageHeaderProps && (
                    <PageHeader
                        animated
                        position="absolute"
                        scrollContainerRef={containerRef}
                        {...pageHeaderProps}
                    />
                )}
                <div
                    className={styles.scrollArea}
                    data-overlayscrollbars-initialize=""
                    ref={mergedRef}
                    {...props}
                >
                    <div data-overlayscrollbars-contents="" ref={viewportRef}>
                        {children}
                    </div>
                </div>
            </>
        );
    },
);

export const NativeScrollArea = memo(BaseNativeScrollArea);

NativeScrollArea.displayName = 'NativeScrollArea';
