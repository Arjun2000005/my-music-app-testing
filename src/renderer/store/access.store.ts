import { createWithEqualityFn } from 'zustand/traditional';

interface AccessStoreState {
    disabled: boolean;
    publicHandle: null | string;
    setAccessState: (next: { disabled: boolean; publicHandle: null | string }) => void;
}

export const useAccessStore = createWithEqualityFn<AccessStoreState>()((set) => ({
    disabled: false,
    publicHandle: null,
    setAccessState: (next) =>
        set((prev) =>
            prev.disabled === next.disabled && prev.publicHandle === next.publicHandle
                ? prev
                : { disabled: next.disabled, publicHandle: next.publicHandle },
        ),
}));

export const isAccessDisabledNow = (): boolean => useAccessStore.getState().disabled;
export const useAccessDisabled = () => useAccessStore((state) => state.disabled);
export const useAnalyticsPublicHandle = () => useAccessStore((state) => state.publicHandle);
