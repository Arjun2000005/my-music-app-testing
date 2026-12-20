import clsx from 'clsx';
import isElectron from 'is-electron';
import { KeyboardEvent, MouseEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './profile-popover.module.css';

import { openFeedbackModal } from '/@/renderer/features/feedback/utils/open-feedback-modal';
import { ProfileAvatar } from '/@/renderer/features/profile/components/profile-avatar';
import { openProfileModal } from '/@/renderer/features/profile/utils/open-profile-modal';
import { UpdateAvailableButton } from '/@/renderer/features/settings/components/update-available-button';
import { openSettingsModal } from '/@/renderer/features/settings/utils/open-settings-modal';
import { openSystemMonitorModal } from '/@/renderer/features/system-monitor/components/system-monitor-modal';
import { openReleaseNotesModal } from '/@/renderer/release-notes-modal';
import { useCommandPalette, useLatestVersion } from '/@/renderer/store';
import { PROFILE_AVATAR_PRESETS, useProfileStore } from '/@/renderer/store/profile.store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Icon } from '/@/shared/components/icon/icon';

const browser = isElectron() ? window.api.browser : null;

export const ProfilePopover = () => {
    const { t } = useTranslation();
    const { open: openCommandPalette } = useCommandPalette();
    const { currentVersion } = useLatestVersion();

    const displayName = useProfileStore((state) => state.displayName);
    const avatarPreset = useProfileStore((state) => state.avatarPreset);
    const avatarSource = useProfileStore((state) => state.avatarSource);
    const { setAvatarPreset, setDisplayName } = useProfileStore((state) => state.actions);

    const [isEditing, setIsEditing] = useState(false);
    const [draftName, setDraftName] = useState(displayName);

    const stopMenuClose = (event: MouseEvent) => {
        event.stopPropagation();
    };

    const handleStartEdit = (event: MouseEvent) => {
        event.stopPropagation();
        setDraftName(displayName);
        setIsEditing(true);
    };

    const handleSaveEdit = () => {
        setDisplayName(draftName);
        setIsEditing(false);
    };

    const handleCancelEdit = () => {
        setDraftName(displayName);
        setIsEditing(false);
    };

    const handleInputKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
        event.stopPropagation();
        if (event.key === 'Enter') {
            event.preventDefault();
            handleSaveEdit();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            handleCancelEdit();
        }
    };

    return (
        <div className={styles.menuWrapper}>
            <div className={styles.profileCard} onClick={stopMenuClose}>
                <div className={styles.profileRow}>
                    <ProfileAvatar className={styles.avatarCircle} />
                    <div className={styles.profileMeta}>
                        <div className={styles.profileName} title={displayName}>
                            {displayName}
                        </div>
                        <div className={styles.profileSub}>v{currentVersion}</div>
                    </div>
                    <ActionIcon
                        aria-label={isEditing ? 'Close profile editor' : 'Edit profile'}
                        icon={isEditing ? 'x' : 'edit'}
                        onClick={isEditing ? handleCancelEdit : handleStartEdit}
                        size="sm"
                        variant="subtle"
                    />
                </div>

                {isEditing && (
                    <div className={styles.editPanel}>
                        <input
                            aria-label="Display name"
                            autoFocus
                            className={styles.nameInput}
                            maxLength={40}
                            onChange={(e) => setDraftName(e.currentTarget.value)}
                            onKeyDown={handleInputKeyDown}
                            placeholder="Your name"
                            type="text"
                            value={draftName}
                        />
                        {avatarSource === 'initials' && (
                            <div className={styles.swatchRow}>
                                {PROFILE_AVATAR_PRESETS.map((preset) => (
                                    <button
                                        aria-label={`Avatar color ${preset.label}`}
                                        aria-pressed={avatarPreset === preset.id}
                                        className={clsx(styles.swatchButton, {
                                            [styles.swatchButtonActive]: avatarPreset === preset.id,
                                        })}
                                        key={preset.id}
                                        onClick={() => setAvatarPreset(preset.id)}
                                        style={{ background: preset.value }}
                                        type="button"
                                    />
                                ))}
                            </div>
                        )}
                        <div className={styles.editActions}>
                            <Button
                                onClick={() => {
                                    setIsEditing(false);
                                    openProfileModal();
                                }}
                                size="xs"
                                variant="subtle"
                            >
                                Avatar...
                            </Button>
                            <Button onClick={handleCancelEdit} size="xs" variant="default">
                                Cancel
                            </Button>
                            <Button onClick={handleSaveEdit} size="xs" variant="filled">
                                Save
                            </Button>
                        </div>
                    </div>
                )}
            </div>

            <DropdownMenu.Item
                leftSection={<Icon icon="settings" size="sm" />}
                onClick={openSettingsModal}
            >
                {t('page.appMenu.settings', 'Settings')}
            </DropdownMenu.Item>

            <DropdownMenu.Item
                leftSection={<Icon icon="search" size="sm" />}
                onClick={openCommandPalette}
                rightSection={<span className={styles.shortcutHint}>Ctrl+K</span>}
            >
                {t('page.appMenu.commandPalette', 'Command palette')}
            </DropdownMenu.Item>

            {isElectron() && (
                <DropdownMenu.Item
                    leftSection={<Icon icon="activity" size="sm" />}
                    onClick={openSystemMonitorModal}
                >
                    {t('page.sidebar.monitor', 'System Monitor')}
                </DropdownMenu.Item>
            )}

            <DropdownMenu.Item
                leftSection={<Icon icon="feedback" size="sm" />}
                onClick={openFeedbackModal}
            >
                {t('page.windowBar.feedbackButton', 'Report')}
            </DropdownMenu.Item>

            <DropdownMenu.Divider />

            <DropdownMenu.Item
                leftSection={<Icon icon="info" size="sm" />}
                onClick={() =>
                    openReleaseNotesModal(
                        t('common.newVersion', { version: currentVersion }) as string,
                    )
                }
            >
                {t('page.appMenu.version', {
                    defaultValue: `What's New (v${currentVersion})`,
                    version: currentVersion,
                })}
            </DropdownMenu.Item>

            <div className={styles.updateRow}>
                <UpdateAvailableButton />
            </div>

            {isElectron() && (
                <>
                    <DropdownMenu.Divider />
                    <DropdownMenu.Item
                        leftSection={<Icon color="error" icon="signOut" size="sm" />}
                        onClick={() => browser?.quit()}
                    >
                        {t('page.appMenu.quit', 'Quit')}
                    </DropdownMenu.Item>
                </>
            )}
        </div>
    );
};
