import clsx from 'clsx';
import { forwardRef, ReactNode } from 'react';
import { useMatch } from 'react-router';

import styles from './collapsed-sidebar-item.module.css';

import { Flex } from '/@/shared/components/flex/flex';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';
import { createPolymorphicComponent } from '/@/shared/utils/create-polymorphic-component';

interface CollapsedSidebarItemProps {
    activeIcon: ReactNode;
    disabled?: boolean;
    icon: ReactNode;
    label: string;
    route?: string;
}

const _CollapsedSidebarItem = forwardRef<HTMLDivElement, CollapsedSidebarItemProps>(
    ({ activeIcon, disabled, icon, label, route, ...props }: CollapsedSidebarItemProps, ref) => {
        const match = useMatch(route || '/null');
        const isMatch = Boolean(match);

        return (
            <Tooltip label={label} openDelay={0} position="right" withinPortal>
                <Flex
                    align="center"
                    aria-label={label}
                    className={clsx({
                        [styles.active]: isMatch,
                        [styles.container]: true,
                        [styles.disabled]: disabled,
                    })}
                    direction="column"
                    justify="center"
                    ref={ref}
                    tabIndex={0}
                    {...props}
                >
                    {isMatch ? <div className={styles.activeTabIndicator} /> : null}
                    {isMatch ? activeIcon : icon}
                </Flex>
            </Tooltip>
        );
    },
);

export const CollapsedSidebarItem = createPolymorphicComponent<'button', CollapsedSidebarItemProps>(
    _CollapsedSidebarItem,
);
