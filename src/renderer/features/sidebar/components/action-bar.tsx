import { useTranslation } from 'react-i18next';

import styles from './action-bar.module.css';

import { ProfilePopover } from '/@/renderer/features/profile/components/profile-popover';
import { useScanStatus } from '/@/renderer/features/shared/hooks/use-scan-status';
import { useAppStoreActions } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { DropdownMenu } from '/@/shared/components/dropdown-menu/dropdown-menu';
import { Group } from '/@/shared/components/group/group';
import { Icon } from '/@/shared/components/icon/icon';
import { Tooltip } from '/@/shared/components/tooltip/tooltip';

export const ActionBar = () => {
    const { t } = useTranslation();
    const { setSideBar } = useAppStoreActions();
    const { isScanning } = useScanStatus();

    return (
        <div className={styles.container}>
            <Group
                align="center"
                justify="space-between"
                px="var(--theme-spacing-md)"
                style={{ width: '100%' }}
                wrap="nowrap"
            >
                <DropdownMenu position="bottom-start">
                    <DropdownMenu.Target>
                        <Tooltip label={t('common.menu')}>
                            <Button p="xs" variant="subtle">
                                <Icon
                                    animate={isScanning ? 'spin' : undefined}
                                    icon={isScanning ? 'spinner' : 'menu'}
                                    size="lg"
                                />
                            </Button>
                        </Tooltip>
                    </DropdownMenu.Target>
                    <DropdownMenu.Dropdown>
                        <ProfilePopover />
                    </DropdownMenu.Dropdown>
                </DropdownMenu>

                <ActionIcon
                    icon="panelLeftClose"
                    iconProps={{ size: 'lg' }}
                    onClick={() => setSideBar({ collapsed: true })}
                    size="md"
                    tooltip={{ label: t('page.appMenu.collapseSidebar', 'Collapse sidebar') }}
                    variant="subtle"
                />
            </Group>
        </div>
    );
};
