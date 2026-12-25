import { persist } from 'zustand/middleware';
import { createWithEqualityFn } from 'zustand/traditional';

import avatar01 from '/@/renderer/assets/avatars/avatar-01.png';
import avatar02 from '/@/renderer/assets/avatars/avatar-02.png';
import avatar03 from '/@/renderer/assets/avatars/avatar-03.png';
import avatar04 from '/@/renderer/assets/avatars/avatar-04.png';
import avatar05 from '/@/renderer/assets/avatars/avatar-05.png';
import avatar06 from '/@/renderer/assets/avatars/avatar-06.png';
import avatar07 from '/@/renderer/assets/avatars/avatar-07.png';
import avatar08 from '/@/renderer/assets/avatars/avatar-08.png';
import avatar09 from '/@/renderer/assets/avatars/avatar-09.png';
import avatar10 from '/@/renderer/assets/avatars/avatar-10.png';
import avatar11 from '/@/renderer/assets/avatars/avatar-11.png';
import avatar12 from '/@/renderer/assets/avatars/avatar-12.png';
import avatar13 from '/@/renderer/assets/avatars/avatar-13.png';
import avatar14 from '/@/renderer/assets/avatars/avatar-14.png';
import avatar15 from '/@/renderer/assets/avatars/avatar-15.png';

export const PROFILE_AVATAR_PRESETS = [
    {
        accent: 'rgb(255, 0, 61)',
        id: 'crimson',
        label: 'Crimson',
        value: 'linear-gradient(135deg, #ff003d, #d60033)',
    },
    {
        accent: 'rgb(124, 58, 237)',
        id: 'violet',
        label: 'Violet',
        value: 'linear-gradient(135deg, #7c3aed, #a855f7)',
    },
    {
        accent: 'rgb(37, 99, 235)',
        id: 'ocean',
        label: 'Ocean',
        value: 'linear-gradient(135deg, #2563eb, #06b6d4)',
    },
    {
        accent: 'rgb(16, 185, 129)',
        id: 'emerald',
        label: 'Emerald',
        value: 'linear-gradient(135deg, #10b981, #059669)',
    },
    {
        accent: 'rgb(245, 158, 11)',
        id: 'amber',
        label: 'Amber',
        value: 'linear-gradient(135deg, #f59e0b, #ea580c)',
    },
] as const;

export const PROFILE_AVATAR_PACK = [
    { id: 'pack-01', label: 'Avatar 1', src: avatar01 },
    { id: 'pack-02', label: 'Avatar 2', src: avatar02 },
    { id: 'pack-03', label: 'Avatar 3', src: avatar03 },
    { id: 'pack-04', label: 'Avatar 4', src: avatar04 },
    { id: 'pack-05', label: 'Avatar 5', src: avatar05 },
    { id: 'pack-06', label: 'Avatar 6', src: avatar06 },
    { id: 'pack-07', label: 'Avatar 7', src: avatar07 },
    { id: 'pack-08', label: 'Avatar 8', src: avatar08 },
    { id: 'pack-09', label: 'Avatar 9', src: avatar09 },
    { id: 'pack-10', label: 'Avatar 10', src: avatar10 },
    { id: 'pack-11', label: 'Avatar 11', src: avatar11 },
    { id: 'pack-12', label: 'Avatar 12', src: avatar12 },
    { id: 'pack-13', label: 'Avatar 13', src: avatar13 },
    { id: 'pack-14', label: 'Avatar 14', src: avatar14 },
    { id: 'pack-15', label: 'Avatar 15', src: avatar15 },
] as const;

export type ProfileAvatarPackId = (typeof PROFILE_AVATAR_PACK)[number]['id'];
export type ProfileAvatarPresetId = (typeof PROFILE_AVATAR_PRESETS)[number]['id'];
export type ProfileAvatarSource = 'custom' | 'initials' | 'pack';

export interface ProfileState {
    actions: {
        resetProfile: () => void;
        setAvatarPackId: (avatarPackId: ProfileAvatarPackId) => void;
        setAvatarPreset: (avatarPreset: ProfileAvatarPresetId) => void;
        setAvatarSource: (avatarSource: ProfileAvatarSource) => void;
        setCustomAvatarDataUrl: (customAvatarDataUrl: null | string) => void;
        setDisplayName: (displayName: string) => void;
    };
    avatarPackId: ProfileAvatarPackId;
    avatarPreset: ProfileAvatarPresetId;
    avatarSource: ProfileAvatarSource;
    customAvatarDataUrl: null | string;
    displayName: string;
}

export function getProfileAvatarBackground(presetId: string): string {
    return (
        PROFILE_AVATAR_PRESETS.find((preset) => preset.id === presetId)?.value ??
        PROFILE_AVATAR_PRESETS[0].value
    );
}

export function getProfileAvatarImageUrl(
    profile: Pick<ProfileState, 'avatarPackId' | 'avatarSource' | 'customAvatarDataUrl'>,
): null | string {
    if (profile.avatarSource === 'pack') {
        return (
            PROFILE_AVATAR_PACK.find((item) => item.id === profile.avatarPackId)?.src ??
            PROFILE_AVATAR_PACK[0].src
        );
    }

    if (profile.avatarSource === 'custom' && profile.customAvatarDataUrl) {
        return profile.customAvatarDataUrl;
    }

    return null;
}

export function getProfileInitials(displayName: string): string {
    const trimmed = displayName.trim();
    if (!trimmed) {
        return 'M';
    }
    const firstChar = Array.from(trimmed)[0];
    return firstChar ? firstChar.toUpperCase() : 'M';
}

export const DEFAULT_DISPLAY_NAME = 'Music Listener';
const DEFAULT_AVATAR_PRESET: ProfileAvatarPresetId = 'crimson';
const DEFAULT_AVATAR_SOURCE: ProfileAvatarSource = 'initials';
const DEFAULT_AVATAR_PACK_ID: ProfileAvatarPackId = 'pack-01';

export const useProfileStore = createWithEqualityFn<ProfileState>()(
    persist(
        (set) => ({
            actions: {
                resetProfile: () =>
                    set({
                        avatarPackId: DEFAULT_AVATAR_PACK_ID,
                        avatarPreset: DEFAULT_AVATAR_PRESET,
                        avatarSource: DEFAULT_AVATAR_SOURCE,
                        customAvatarDataUrl: null,
                        displayName: DEFAULT_DISPLAY_NAME,
                    }),
                setAvatarPackId: (avatarPackId) => set({ avatarPackId, avatarSource: 'pack' }),
                setAvatarPreset: (avatarPreset) => set({ avatarPreset }),
                setAvatarSource: (avatarSource) => set({ avatarSource }),
                setCustomAvatarDataUrl: (customAvatarDataUrl) =>
                    set({
                        avatarSource: customAvatarDataUrl ? 'custom' : 'initials',
                        customAvatarDataUrl,
                    }),
                setDisplayName: (displayName) => {
                    const cleaned = displayName.trim().slice(0, 40);
                    set({ displayName: cleaned || DEFAULT_DISPLAY_NAME });
                },
            },
            avatarPackId: DEFAULT_AVATAR_PACK_ID,
            avatarPreset: DEFAULT_AVATAR_PRESET,
            avatarSource: DEFAULT_AVATAR_SOURCE,
            customAvatarDataUrl: null,
            displayName: DEFAULT_DISPLAY_NAME,
        }),
        {
            merge: (persistedState, currentState) => {
                const persisted = persistedState as Partial<ProfileState> | undefined;
                const isValidPreset = PROFILE_AVATAR_PRESETS.some(
                    (preset) => preset.id === persisted?.avatarPreset,
                );
                return {
                    ...currentState,
                    ...persisted,
                    avatarPreset:
                        isValidPreset && persisted?.avatarPreset
                            ? persisted.avatarPreset
                            : DEFAULT_AVATAR_PRESET,
                };
            },
            name: 'echo_user_profile',
            partialize: (state) => ({
                avatarPackId: state.avatarPackId,
                avatarPreset: state.avatarPreset,
                avatarSource: state.avatarSource,
                customAvatarDataUrl: state.customAvatarDataUrl,
                displayName: state.displayName,
            }),
        },
    ),
);
