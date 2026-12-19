import { type ContextModalProps, openContextModal } from '@mantine/modals';
import clsx from 'clsx';
import isElectron from 'is-electron';
import {
    type ChangeEvent,
    type DragEvent,
    type KeyboardEvent,
    useCallback,
    useEffect,
    useRef,
    useState,
} from 'react';
import { useTranslation } from 'react-i18next';

import styles from './profile-modal.module.css';

import { ProfileAvatar } from '/@/renderer/features/profile/components/profile-avatar';
import { readAvatarFileAsDataUrl } from '/@/renderer/features/profile/utils/resize-avatar-image';
import { UpdateAvailableButton } from '/@/renderer/features/settings/components/update-available-button';
import { openReleaseNotesModal } from '/@/renderer/release-notes-modal';
import { useLatestVersion } from '/@/renderer/store';
import {
    PROFILE_AVATAR_PACK,
    PROFILE_AVATAR_PRESETS,
    type ProfileAvatarSource,
    useProfileStore,
} from '/@/renderer/store/profile.store';
import { Button } from '/@/shared/components/button/button';
import { Icon } from '/@/shared/components/icon/icon';
import { toast } from '/@/shared/components/toast/toast';

const browser = isElectron() ? window.api.browser : null;

const AVATAR_MODES: Array<{
    icon: 'image' | 'uploadImage' | 'user';
    id: ProfileAvatarSource;
    label: string;
}> = [
    { icon: 'user', id: 'initials', label: 'First letter' },
    { icon: 'image', id: 'pack', label: 'Avatar pack' },
    { icon: 'uploadImage', id: 'custom', label: 'Local image' },
];

export const openProfileModal = () => {
    openContextModal({
        centered: true,
        innerProps: {},
        modal: 'profile',
        overlayProps: {
            backgroundOpacity: 0.68,
            blur: 5,
        },
        scrollAreaComponent: ({ children }) => <>{children}</>,
        size: 'min(620px, calc(100vw - 32px))',
        styles: {
            body: {
                padding: 0,
            },
            content: {
                border: '1px solid color-mix(in srgb, var(--theme-colors-foreground) 12%, transparent)',
                borderRadius: '20px',
                boxShadow: '0 28px 72px rgb(0 0 0 / 60%)',
                maxHeight: 'calc(100dvh - 40px)',
                maxWidth: 'min(620px, calc(100vw - 32px))',
                overflowX: 'hidden',
                overflowY: 'auto',
                width: '100%',
            },
            header: {
                display: 'none',
            },
        },
        transitionProps: {
            transition: 'pop',
        },
    });
};

export const ProfileContextModal = ({ context, id }: ContextModalProps<Record<string, never>>) => {
    const { t } = useTranslation();
    const { currentVersion } = useLatestVersion();

    const displayName = useProfileStore((state) => state.displayName);
    const avatarPreset = useProfileStore((state) => state.avatarPreset);
    const avatarSource = useProfileStore((state) => state.avatarSource);
    const avatarPackId = useProfileStore((state) => state.avatarPackId);
    const customAvatarDataUrl = useProfileStore((state) => state.customAvatarDataUrl);
    const {
        resetProfile,
        setAvatarPackId,
        setAvatarPreset,
        setAvatarSource,
        setCustomAvatarDataUrl,
        setDisplayName,
    } = useProfileStore((state) => state.actions);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const [draftName, setDraftName] = useState(displayName);
    const [isDragging, setIsDragging] = useState(false);

    useEffect(() => {
        setDraftName(displayName);
    }, [displayName]);

    const activePreset =
        PROFILE_AVATAR_PRESETS.find((preset) => preset.id === avatarPreset) ??
        PROFILE_AVATAR_PRESETS[0];
    const activeModeLabel =
        AVATAR_MODES.find((mode) => mode.id === avatarSource)?.label ?? 'First letter';
    const isNameDirty = draftName.trim() !== displayName && draftName.trim().length > 0;

    const closeModal = useCallback(() => {
        context.closeModal(id);
    }, [context, id]);

    const commitDisplayName = useCallback(() => {
        const trimmed = draftName.trim();
        if (!trimmed) {
            setDraftName(displayName);
            return;
        }
        if (trimmed !== displayName) {
            setDisplayName(trimmed);
        }
    }, [displayName, draftName, setDisplayName]);

    const handleNameKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        if (event.key === 'Enter') {
            event.preventDefault();
            commitDisplayName();
            event.currentTarget.blur();
        } else if (event.key === 'Escape') {
            event.stopPropagation();
            setDraftName(displayName);
            event.currentTarget.blur();
        }
    };

    const handlePickLocalImage = () => {
        fileInputRef.current?.click();
    };

    const processImageFile = async (file: File | null | undefined) => {
        if (!file) {
            return;
        }

        try {
            const dataUrl = await readAvatarFileAsDataUrl(file);
            setCustomAvatarDataUrl(dataUrl);
            toast.success({ message: 'Profile picture updated.' });
        } catch (err) {
            toast.error({
                message: err instanceof Error ? err.message : 'Could not load image.',
            });
        }
    };

    const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = '';
        void processImageFile(file);
    };

    const handleDrop = (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        setIsDragging(false);
        const file = event.dataTransfer.files?.[0];
        void processImageFile(file);
    };

    const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        if (!isDragging) {
            setIsDragging(true);
        }
    };

    const handleDragLeave = () => {
        setIsDragging(false);
    };

    const handleModeClick = (mode: ProfileAvatarSource) => {
        setAvatarSource(mode);
        if (mode === 'custom' && !customAvatarDataUrl) {
            handlePickLocalImage();
        }
    };

    const handleQuickAction = (action: () => void) => {
        commitDisplayName();
        closeModal();
        action();
    };

    const handleResetProfile = () => {
        resetProfile();
        toast.info({ message: 'Profile reset to default.' });
    };

    const heroStyle =
        avatarSource === 'initials'
            ? {
                  background: `radial-gradient(120% 130% at 14% 0%, color-mix(in srgb, ${activePreset.accent} 24%, transparent), transparent 64%), linear-gradient(180deg, color-mix(in srgb, var(--theme-colors-foreground) 4%, transparent), transparent)`,
              }
            : undefined;

    return (
        <div className={styles.modalRoot}>
            <input
                accept="image/png,image/jpeg,image/webp,image/gif"
                className={styles.hiddenFileInput}
                onChange={handleFileChange}
                ref={fileInputRef}
                type="file"
            />

            <div className={styles.hero} style={heroStyle}>
                <div className={styles.heroTopRow}>
                    <div className={styles.heroEyebrow}>
                        <span aria-hidden="true" className={styles.heroDot} />
                        <span>Local Profile</span>
                    </div>
                    <div className={styles.heroTopActions}>
                        <span className={styles.versionPill}>v{currentVersion}</span>
                        <button
                            aria-label="Close profile"
                            className={styles.closeButton}
                            onClick={() => {
                                commitDisplayName();
                                closeModal();
                            }}
                            type="button"
                        >
                            <Icon icon="x" size="sm" />
                        </button>
                    </div>
                </div>

                <div className={styles.heroIdentity}>
                    <button
                        aria-label="Change profile picture"
                        className={styles.avatarTrigger}
                        onClick={handlePickLocalImage}
                        title="Upload a profile picture"
                        type="button"
                    >
                        <ProfileAvatar className={styles.avatarCircle} />
                        <span aria-hidden="true" className={styles.avatarOverlay}>
                            <Icon icon="uploadImage" size="lg" />
                        </span>
                        <span aria-hidden="true" className={styles.avatarCameraBadge}>
                            <Icon icon="uploadImage" size={14} />
                        </span>
                    </button>

                    <div className={styles.identityFields}>
                        <label className={styles.nameLabel} htmlFor="profile-display-name">
                            Display name
                        </label>
                        <div className={styles.nameRow}>
                            <div className={styles.nameInputWrap}>
                                <input
                                    className={styles.nameInput}
                                    id="profile-display-name"
                                    maxLength={40}
                                    onBlur={commitDisplayName}
                                    onChange={(e) => setDraftName(e.currentTarget.value)}
                                    onKeyDown={handleNameKeyDown}
                                    placeholder="Music Listener"
                                    type="text"
                                    value={draftName}
                                />
                                <span aria-hidden="true" className={styles.charCount}>
                                    {draftName.length}/40
                                </span>
                            </div>
                            {isNameDirty && (
                                <button
                                    className={styles.saveNameButton}
                                    onClick={commitDisplayName}
                                    onMouseDown={(e) => e.preventDefault()}
                                    type="button"
                                >
                                    <Icon icon="check" size="xs" />
                                    Save
                                </button>
                            )}
                        </div>
                        <div className={styles.metaRow}>
                            <span className={styles.metaChip}>{activeModeLabel}</span>
                            <span className={styles.metaHint}>
                                Stored locally on this device only
                            </span>
                        </div>
                    </div>
                </div>
            </div>

            <div className={styles.body}>
                <section aria-label="Avatar customization" className={styles.sectionCard}>
                    <div aria-label="Avatar style" className={styles.segmentedBar} role="tablist">
                        {AVATAR_MODES.map((mode) => {
                            const isActive = avatarSource === mode.id;
                            return (
                                <button
                                    aria-selected={isActive}
                                    className={clsx(styles.segmentTab, {
                                        [styles.segmentTabActive]: isActive,
                                    })}
                                    key={mode.id}
                                    onClick={() => handleModeClick(mode.id)}
                                    role="tab"
                                    type="button"
                                >
                                    <Icon icon={mode.icon} size="sm" />
                                    <span>{mode.label}</span>
                                </button>
                            );
                        })}
                    </div>

                    <div className={styles.modePanel}>
                        {avatarSource === 'initials' && (
                            <>
                                <div className={styles.swatchGrid}>
                                    {PROFILE_AVATAR_PRESETS.map((preset) => {
                                        const isActive = avatarPreset === preset.id;
                                        return (
                                            <button
                                                aria-label={`Avatar color ${preset.label}`}
                                                aria-pressed={isActive}
                                                className={clsx(styles.swatchTile, {
                                                    [styles.swatchTileActive]: isActive,
                                                })}
                                                key={preset.id}
                                                onClick={() => setAvatarPreset(preset.id)}
                                                type="button"
                                            >
                                                <span
                                                    className={styles.swatchOrb}
                                                    style={{ background: preset.value }}
                                                >
                                                    {isActive && <Icon icon="check" size="sm" />}
                                                </span>
                                                <span
                                                    className={clsx(styles.swatchLabel, {
                                                        [styles.swatchLabelActive]: isActive,
                                                    })}
                                                >
                                                    {preset.label}
                                                </span>
                                            </button>
                                        );
                                    })}
                                </div>
                                <p className={styles.panelCaption}>
                                    Uses the first letter of your display name. Color only applies
                                    in First letter mode.
                                </p>
                            </>
                        )}

                        {avatarSource === 'pack' && (
                            <div aria-label="Avatar pack" className={styles.packGrid} role="list">
                                {PROFILE_AVATAR_PACK.map((item) => {
                                    const isSelected = avatarPackId === item.id;
                                    return (
                                        <button
                                            aria-label={item.label}
                                            aria-pressed={isSelected}
                                            className={clsx(styles.packItem, {
                                                [styles.packItemActive]: isSelected,
                                            })}
                                            key={item.id}
                                            onClick={() => setAvatarPackId(item.id)}
                                            type="button"
                                        >
                                            <img
                                                alt={item.label}
                                                className={styles.packImg}
                                                draggable={false}
                                                src={item.src}
                                            />
                                            {isSelected && (
                                                <span
                                                    aria-hidden="true"
                                                    className={styles.packCheck}
                                                >
                                                    <Icon icon="check" size={11} />
                                                </span>
                                            )}
                                        </button>
                                    );
                                })}
                            </div>
                        )}

                        {avatarSource === 'custom' && (
                            <div
                                className={clsx(styles.uploadDropzone, {
                                    [styles.uploadDropzoneActive]: isDragging,
                                })}
                                onDragLeave={handleDragLeave}
                                onDragOver={handleDragOver}
                                onDrop={handleDrop}
                            >
                                <div className={styles.uploadPreviewSlot}>
                                    {customAvatarDataUrl ? (
                                        <img
                                            alt="Custom profile preview"
                                            className={styles.uploadPreviewImg}
                                            src={customAvatarDataUrl}
                                        />
                                    ) : (
                                        <Icon icon="uploadImage" size="lg" />
                                    )}
                                </div>

                                <div className={styles.uploadCopy}>
                                    <div className={styles.uploadTitle}>
                                        {customAvatarDataUrl
                                            ? 'Custom photo active'
                                            : 'Drop an image or browse'}
                                    </div>
                                    <div className={styles.uploadSubtitle}>
                                        PNG, JPG, WEBP, or GIF up to 10 MB. Cropped cleanly to a
                                        square.
                                    </div>
                                </div>

                                <div className={styles.uploadActions}>
                                    <Button
                                        leftSection={<Icon icon="upload" size="sm" />}
                                        onClick={handlePickLocalImage}
                                        size="xs"
                                        variant="default"
                                    >
                                        {customAvatarDataUrl ? 'Change' : 'Browse'}
                                    </Button>
                                    {customAvatarDataUrl && (
                                        <Button
                                            aria-label="Remove custom image"
                                            onClick={() => setCustomAvatarDataUrl(null)}
                                            size="xs"
                                            variant="subtle"
                                        >
                                            <Icon icon="delete" size="sm" />
                                        </Button>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>
                </section>
            </div>

            <div className={styles.footer}>
                <div className={styles.footerGroup}>
                    <button
                        className={styles.footerLink}
                        onClick={() =>
                            handleQuickAction(() =>
                                openReleaseNotesModal(
                                    t('common.newVersion', { version: currentVersion }) as string,
                                ),
                            )
                        }
                        type="button"
                    >
                        <Icon icon="info" size="sm" />
                        <span>
                            {t('page.appMenu.version', {
                                defaultValue: `What's New (v${currentVersion})`,
                                version: currentVersion,
                            })}
                        </span>
                    </button>
                    <UpdateAvailableButton />
                </div>

                <div className={styles.footerGroup}>
                    <button
                        className={styles.footerLink}
                        onClick={handleResetProfile}
                        type="button"
                    >
                        <Icon icon="undo" size="sm" />
                        <span>Reset</span>
                    </button>
                    {isElectron() && (
                        <button
                            className={clsx(styles.footerLink, styles.footerLinkDanger)}
                            onClick={() => browser?.quit()}
                            type="button"
                        >
                            <Icon icon="signOut" size="sm" />
                            <span>{t('page.appMenu.quit', 'Quit')}</span>
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};
