import type { ReactNode, Ref } from 'react';

import { forwardRef } from 'react';

import styles from './animated-page.module.css';

interface AnimatedPageProps {
    children: ReactNode;
}

export const AnimatedPage = forwardRef(
    ({ children }: AnimatedPageProps, ref: Ref<HTMLDivElement>) => {
        return (
            <main className={styles.animatedPage} ref={ref as Ref<HTMLElement>}>
                {children}
            </main>
        );
    },
);
