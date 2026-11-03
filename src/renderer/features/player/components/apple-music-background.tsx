import { AnimatePresence, motion } from 'motion/react';
import { memo, useEffect, useRef, useState } from 'react';

import styles from './apple-music-background.module.css';

import { useItemImageUrl } from '/@/renderer/components/item-image/item-image';
import {
    useIsRadioActive,
    useRadioPlayer,
} from '/@/renderer/features/radio/hooks/use-radio-player';
import { usePlayerSong } from '/@/renderer/store';
import { LibraryItem } from '/@/shared/types/domain-types';

export interface AppleMusicBackgroundProps {
    dynamicBackground?: boolean;
    opacity?: number;
}

interface AnimatedArtworkBlobsProps {
    imageUrl: string;
}

const AnimatedArtworkBlobs = memo(({ imageUrl }: AnimatedArtworkBlobsProps) => {
    const bgStyle = { backgroundImage: `url("${imageUrl}")` };

    return (
        <div className={styles.artworkLayer}>
            <div className={styles.blobTopLeft} style={bgStyle} />
            <div className={styles.blobTopRight} style={bgStyle} />
            <div className={styles.blobBottomLeft} style={bgStyle} />
            <div className={styles.blobBottomRight} style={bgStyle} />
            <div className={styles.blobCenter} style={bgStyle} />
            <div className={styles.blobCenterCounter} style={bgStyle} />
        </div>
    );
});

AnimatedArtworkBlobs.displayName = 'AnimatedArtworkBlobs';

export const AppleMusicBackground = memo(
    ({ dynamicBackground = true, opacity = 30 }: AppleMusicBackgroundProps) => {
        const currentSong = usePlayerSong();
        const isRadioActive = useIsRadioActive();
        const { currentStationArt } = useRadioPlayer();

        const imageId = isRadioActive ? currentStationArt?.imageId : currentSong?.imageId;
        const fallbackUrl = isRadioActive
            ? currentStationArt?.imageUrl
            : currentSong?.imageUrl;

        const currentImageUrl = useItemImageUrl({
            id: imageId || undefined,
            imageUrl: fallbackUrl,
            itemType: LibraryItem.SONG,
            type: 'itemCard',
        });

        const [activeImageUrl, setActiveImageUrl] = useState<string | undefined>(currentImageUrl);
        const previousIdRef = useRef<string | undefined>(currentSong?._uniqueId);

        useEffect(() => {
            if (currentSong?._uniqueId !== previousIdRef.current) {
                if (currentImageUrl && currentImageUrl !== activeImageUrl) {
                    setActiveImageUrl(currentImageUrl);
                }
                previousIdRef.current = currentSong?._uniqueId;
            } else if (currentImageUrl && !activeImageUrl) {
                setActiveImageUrl(currentImageUrl);
            }
        }, [currentSong?._uniqueId, currentImageUrl, activeImageUrl]);

        if (!dynamicBackground) {
            return null;
        }

        const effectiveImageUrl = activeImageUrl || currentImageUrl;
        const userDimAlpha = Math.min(1, Math.max(0, opacity / 130));

        return (
            <div className={styles.container}>
                <AnimatePresence mode="sync">
                    {effectiveImageUrl && (
                        <motion.div
                            animate={{ opacity: 1 }}
                            exit={{ opacity: 0 }}
                            initial={{ opacity: 0 }}
                            key={effectiveImageUrl}
                            style={{ inset: 0, position: 'absolute' }}
                            transition={{ duration: 0.8, ease: 'easeInOut' }}
                        >
                            <AnimatedArtworkBlobs imageUrl={effectiveImageUrl} />
                        </motion.div>
                    )}
                </AnimatePresence>

                {/* Apple Music deep vignette overlay for lyrics contrast */}
                <div className={styles.vignetteOverlay} />

                {/* User configurable dimming overlay */}
                <div
                    className={styles.userDimOverlay}
                    style={{ backgroundColor: `rgba(0, 0, 0, ${userDimAlpha})` }}
                />
            </div>
        );
    },
);

AppleMusicBackground.displayName = 'AppleMusicBackground';
