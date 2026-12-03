import isElectron from 'is-electron';

import { useSidebarRightExpanded, useWindowSettings } from '/@/renderer/store';
import { Platform } from '/@/shared/types/types';

export const useShouldPadTitlebar = () => {
    const isSidebarExpanded = useSidebarRightExpanded();
    const { windowBarStyle } = useWindowSettings();

    const conditions = [isElectron(), windowBarStyle === Platform.WEB, !isSidebarExpanded];

    const shouldPadTitlebar = conditions.every((condition) => condition);

    return shouldPadTitlebar;
};
