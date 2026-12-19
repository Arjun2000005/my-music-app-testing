import { ContextModalProps } from '@mantine/modals';

import { SettingsContent } from '/@/renderer/features/settings/components/settings-content';

export const SettingsContextModal = ({ context, id }: ContextModalProps<Record<string, never>>) => (
    <SettingsContent onClose={() => context.closeModal(id)} />
);
