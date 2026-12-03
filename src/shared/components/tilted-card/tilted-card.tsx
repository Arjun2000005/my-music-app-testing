import type { SpringOptions } from 'motion/react';

import { motion, useMotionValue, useSpring } from 'motion/react';
import React, { useRef } from 'react';

import styles from './tilted-card.module.css';

interface TiltedCardProps {
    altText?: string;
    containerHeight?: number | string;
    containerWidth?: number | string;
    imageSrc: string;
    onClick?: (event: React.MouseEvent<HTMLElement>) => void;
    rotateAmplitude?: number;
    scaleOnHover?: number;
}

const SPRING_VALUES: SpringOptions = {
    damping: 30,
    mass: 1,
    stiffness: 140,
};

export const TiltedCard = ({
    altText = 'Album cover',
    containerHeight = 'min(86vmin, 740px)',
    containerWidth = 'min(86vmin, 740px)',
    imageSrc,
    onClick,
    rotateAmplitude = 4.5,
    scaleOnHover = 1,
}: TiltedCardProps) => {
    const ref = useRef<HTMLElement>(null);
    const rotateX = useSpring(useMotionValue(0), SPRING_VALUES);
    const rotateY = useSpring(useMotionValue(0), SPRING_VALUES);
    const scale = useSpring(1, SPRING_VALUES);

    const handleMouse = (e: React.MouseEvent<HTMLElement>) => {
        if (!ref.current) return;
        const rect = ref.current.getBoundingClientRect();
        const offsetX = e.clientX - rect.left - rect.width / 2;
        const offsetY = e.clientY - rect.top - rect.height / 2;

        rotateX.set((offsetY / (rect.height / 2)) * -rotateAmplitude);
        rotateY.set((offsetX / (rect.width / 2)) * rotateAmplitude);
    };

    const handleMouseEnter = () => {
        scale.set(scaleOnHover);
    };

    const handleMouseLeave = () => {
        scale.set(1);
        rotateX.set(0);
        rotateY.set(0);
    };

    return (
        <figure
            className={styles.figure}
            onClick={onClick}
            onMouseEnter={handleMouseEnter}
            onMouseLeave={handleMouseLeave}
            onMouseMove={handleMouse}
            ref={ref}
            style={{
                height: containerHeight,
                width: containerWidth,
            }}
        >
            <motion.div
                className={styles.inner}
                style={{
                    rotateX,
                    rotateY,
                    scale,
                }}
            >
                <img alt={altText} className={styles.img} draggable={false} src={imageSrc} />
            </motion.div>
        </figure>
    );
};
