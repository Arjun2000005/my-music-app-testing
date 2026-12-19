import { ReactNode } from 'react';

import { SettingsOptions } from '/@/renderer/features/settings/components/settings-option';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';
import { Stack } from '/@/shared/components/stack/stack';
import { TextTitle } from '/@/shared/components/text-title/text-title';

export type SettingOption = {
    control: ReactNode;
    description: ReactNode | string;
    indent?: boolean;
    isHidden?: boolean;
    note?: string;
    title: string;
};

interface SettingsSectionProps {
    extra?: ReactNode;
    options: SettingOption[];
    title?: ReactNode;
}

export const SettingsSection = ({ extra, options, title }: SettingsSectionProps) => {
    const { search } = useSettingSearchStore();
    const keyword = search.trim().toLocaleLowerCase();
    const hasKeyword = keyword !== '';

    const values = options.filter((o) => {
        if (o.isHidden) return false;
        if (!hasKeyword) return true;
        const descText = typeof o.description === 'string' ? o.description : '';
        return (
            o.title.toLocaleLowerCase().includes(keyword) ||
            descText.toLocaleLowerCase().includes(keyword)
        );
    });

    if (hasKeyword && values.length === 0 && !extra) {
        return null;
    }

    return (
        <>
            {title && (
                <TextTitle fw={600} order={4}>
                    {title}
                </TextTitle>
            )}
            <Stack gap="xl" px="xl">
                {values.map((option) => (
                    <SettingsOptions key={`option-${option.title}`} {...option} />
                ))}
                {extra}
            </Stack>
        </>
    );
};
