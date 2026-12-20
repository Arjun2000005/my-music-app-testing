import { autoScrollForElements } from '@atlaskit/pragmatic-drag-and-drop-auto-scroll/element';
import clsx from 'clsx';
import { useOverlayScrollbars } from 'overlayscrollbars-react';
import { forwardRef, Ref, useEffect, useRef } from 'react';

import styles from './scroll-area.module.css';
import './scroll-area.css';

import { useMergedRef } from '/@/shared/hooks/use-merged-ref';
import { DragData, DragTarget } from '/@/shared/types/drag-and-drop';

interface ScrollAreaProps extends React.ComponentPropsWithoutRef<'div'> {
    allowDragScroll?: boolean;
    debugScrollPosition?: boolean;
    scrollHideDelay?: number;
    scrollX?: boolean;
    scrollY?: boolean;
}

export const ScrollArea = forwardRef((props: ScrollAreaProps, ref: Ref<HTMLDivElement>) => {
    const {
        allowDragScroll,
        children,
        className,
        scrollHideDelay,
        scrollX = false,
        scrollY = true,
        ...htmlProps
    } = props;

    const containerRef = useRef<HTMLDivElement | null>(null);
    const autoScrollCleanupRef = useRef<(() => void) | null>(null);
    const allowDragScrollRef = useRef(allowDragScroll);
    allowDragScrollRef.current = allowDragScroll;

    const attachAutoScroll = (target: HTMLElement | null) => {
        autoScrollCleanupRef.current?.();
        autoScrollCleanupRef.current = null;
        if (!allowDragScrollRef.current || !target) return;
        const cs = getComputedStyle(target);
        const scrollableY = cs.overflowY === 'auto' || cs.overflowY === 'scroll';
        const scrollableX = cs.overflowX === 'auto' || cs.overflowX === 'scroll';
        if (!scrollableY && !scrollableX) return;
        autoScrollCleanupRef.current = autoScrollForElements({
            canScroll: (args) => {
                const data = args.source.data as unknown as DragData<unknown>;
                if (data.type === DragTarget.TABLE_COLUMN) return false;
                return true;
            },
            element: target,
            getAllowedAxis: () => 'vertical',
            getConfiguration: () => ({ maxScrollSpeed: 'standard' }),
        });
    };

    const [initialize, osInstance] = useOverlayScrollbars({
        defer: false,
        events: {
            initialized: (instance) => {
                attachAutoScroll(instance.elements().viewport);
            },
        },
        options: {
            overflow: { x: scrollX ? 'scroll' : 'hidden', y: scrollY ? 'scroll' : 'hidden' },
            scrollbars: {
                autoHide: 'leave',
                autoHideDelay: scrollHideDelay || 500,
                pointers: ['mouse', 'pen', 'touch'],
                theme: 'feishin-os-scrollbar',
                visibility: 'visible',
            },
        },
    });

    useEffect(() => {
        const { current: root } = containerRef;

        if (root) {
            initialize({
                elements: { viewport: root },
                target: root,
            });
            const viewport = osInstance()?.elements().viewport;
            if (viewport) {
                attachAutoScroll(viewport);
            }
        }

        return () => {
            autoScrollCleanupRef.current?.();
            autoScrollCleanupRef.current = null;

            osInstance()?.destroy();
        };
    }, [allowDragScroll, initialize, osInstance]);

    const mergedRef = useMergedRef(ref, containerRef);

    return (
        <div className={clsx(styles.scrollArea, className)} ref={mergedRef} {...htmlProps}>
            {children}
        </div>
    );
});
