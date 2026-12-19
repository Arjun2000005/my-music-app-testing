import clsx from 'clsx';
import { type CSSProperties, memo } from 'react';

import styles from './profile-avatar.module.css';

import {
    getProfileAvatarBackground,
    getProfileAvatarImageUrl,
    getProfileInitials,
    useProfileStore,
} from '/@/renderer/store/profile.store';

export interface ProfileAvatarProps {
    className?: string;
    style?: CSSProperties;
}

export const ProfileAvatar = memo(({ className, style }: ProfileAvatarProps) => {
    const displayName = useProfileStore((state) => state.displayName);
    const avatarPreset = useProfileStore((state) => state.avatarPreset);
    const avatarSource = useProfileStore((state) => state.avatarSource);
    const avatarPackId = useProfileStore((state) => state.avatarPackId);
    const customAvatarDataUrl = useProfileStore((state) => state.customAvatarDataUrl);

    const imageUrl = getProfileAvatarImageUrl({
        avatarPackId,
        avatarSource,
        customAvatarDataUrl,
    });
    const isPack = avatarSource === 'pack' && Boolean(imageUrl);
    const avatarBg = getProfileAvatarBackground(avatarPreset);
    const initial = getProfileInitials(displayName);

    return (
        <span
            className={clsx(styles.avatarRoot, className, {
                [styles.avatarImageMode]: Boolean(imageUrl),
                [styles.avatarLetterMode]: !imageUrl,
            })}
            style={
                imageUrl
                    ? { background: 'transparent', ...style }
                    : { background: avatarBg, ...style }
            }
        >
            {imageUrl ? (
                <img
                    alt=""
                    className={clsx(styles.avatarImage, { [styles.avatarImagePack]: isPack })}
                    draggable={false}
                    src={imageUrl}
                />
            ) : (
                <span className={styles.avatarLetter}>{initial}</span>
            )}
        </span>
    );
});

ProfileAvatar.displayName = 'ProfileAvatar';
