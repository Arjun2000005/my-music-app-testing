import isElectron from 'is-electron';
import { ChangeEvent, KeyboardEvent, memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import styles from './hotkeys-manager-settings.module.css';

import i18n from '/@/i18n/i18n';
import { SettingsOptions } from '/@/renderer/features/settings/components/settings-option';
import {
    SettingOption,
    SettingsSection,
} from '/@/renderer/features/settings/components/settings-section';
import { useSettingSearchStore } from '/@/renderer/features/settings/store/search.store';
import { BindingActions, useHotkeySettings, useSettingsStoreActions } from '/@/renderer/store';
import { ActionIcon } from '/@/shared/components/action-icon/action-icon';
import { Button } from '/@/shared/components/button/button';
import { Checkbox } from '/@/shared/components/checkbox/checkbox';
import { Icon } from '/@/shared/components/icon/icon';
import { Table } from '/@/shared/components/table/table';
import { TextInput } from '/@/shared/components/text-input/text-input';
import {
    keyboardCodeToHotkeyKey,
    MODIFIER_KEY_CODES,
} from '/@/shared/utils/keyboard-code-to-hotkey';

const ipc = isElectron() ? window.api.ipc : null;

const ESSENTIAL_BINDINGS: Array<{ action: BindingActions; defaultKey: string; label: string }> = [
    {
        action: BindingActions.PLAY_PAUSE,
        defaultKey: 'space',
        label: i18n.t('setting.hotkey', { context: 'playbackPlayPause' }),
    },
    {
        action: BindingActions.PREVIOUS,
        defaultKey: 'mod+arrowleft',
        label: i18n.t('setting.hotkey', { context: 'playbackPrevious' }),
    },
    {
        action: BindingActions.NEXT,
        defaultKey: 'mod+arrowright',
        label: i18n.t('setting.hotkey', { context: 'playbackNext' }),
    },
    {
        action: BindingActions.SKIP_BACKWARD,
        defaultKey: 'arrowleft',
        label: i18n.t('setting.hotkey', { context: 'skipBackward' }),
    },
    {
        action: BindingActions.SKIP_FORWARD,
        defaultKey: 'arrowright',
        label: i18n.t('setting.hotkey', { context: 'skipForward' }),
    },
    {
        action: BindingActions.SHUFFLE,
        defaultKey: 's',
        label: i18n.t('setting.hotkey', { context: 'toggleShuffle' }),
    },
    {
        action: BindingActions.TOGGLE_REPEAT,
        defaultKey: 'r',
        label: i18n.t('setting.hotkey', { context: 'toggleRepeat' }),
    },
    {
        action: BindingActions.VOLUME_UP,
        defaultKey: 'arrowup',
        label: i18n.t('setting.hotkey', { context: 'volumeUp' }),
    },
    {
        action: BindingActions.VOLUME_DOWN,
        defaultKey: 'arrowdown',
        label: i18n.t('setting.hotkey', { context: 'volumeDown' }),
    },
    {
        action: BindingActions.MUTE,
        defaultKey: 'm',
        label: i18n.t('setting.hotkey', { context: 'volumeMute' }),
    },
    {
        action: BindingActions.TOGGLE_FULLSCREEN_PLAYER,
        defaultKey: 'f',
        label: i18n.t('setting.hotkey', { context: 'toggleFullScreenPlayer' }),
    },
    {
        action: BindingActions.TOGGLE_QUEUE,
        defaultKey: 'q',
        label: i18n.t('setting.hotkey', { context: 'toggleQueue' }),
    },
    {
        action: BindingActions.FAVORITE_CURRENT_TOGGLE,
        defaultKey: 'l',
        label: i18n.t('setting.hotkey', { context: 'toggleCurrentSongFavorite' }),
    },
    {
        action: BindingActions.GLOBAL_SEARCH,
        defaultKey: 'mod+k',
        label: i18n.t('setting.hotkey', { context: 'globalSearch' }),
    },
    {
        action: BindingActions.ZOOM_IN,
        defaultKey: 'mod+equal',
        label: i18n.t('setting.hotkey', { context: 'zoomIn' }),
    },
    {
        action: BindingActions.ZOOM_OUT,
        defaultKey: 'mod+minus',
        label: i18n.t('setting.hotkey', { context: 'zoomOut' }),
    },
];

function formatHotkeyLabel(hotkey: string): string {
    if (!hotkey) return '';
    const map: Record<string, string> = {
        alt: 'Alt',
        arrowdown: 'Down',
        arrowleft: 'Left',
        arrowright: 'Right',
        arrowup: 'Up',
        equal: '=',
        meta: 'Meta',
        minus: '-',
        mod: 'Ctrl',
        shift: 'Shift',
        space: 'Space',
    };
    return hotkey
        .split('+')
        .map((part) => {
            const lower = part.trim().toLowerCase();
            return map[lower] ?? (lower.length === 1 ? lower.toUpperCase() : part);
        })
        .join('+');
}

export const HotkeyManagerSettings = memo(() => {
    const { t } = useTranslation();
    const { bindings } = useHotkeySettings();
    const { setSettings } = useSettingsStoreActions();
    const [selected, setSelected] = useState<BindingActions | null>(null);
    const { search: keyword } = useSettingSearchStore();

    const handleSetHotkey = useCallback(
        (binding: BindingActions, e: KeyboardEvent<HTMLInputElement>) => {
            e.preventDefault();
            e.stopPropagation();

            const keys: string[] = [];
            if (e.ctrlKey || e.metaKey) keys.push('mod');
            if (e.altKey) keys.push('alt');
            if (e.shiftKey) keys.push('shift');

            if (!MODIFIER_KEY_CODES.has(e.code) && e.code !== 'Escape') {
                const hotkeyKey = keyboardCodeToHotkeyKey(e.code);
                if (hotkeyKey) {
                    keys.push(hotkeyKey);
                }
            }

            if (keys.length === 0) return;
            const bindingString = keys.join('+');

            const updatedBindings = {
                ...bindings,
                [binding]: { ...bindings[binding], hotkey: bindingString },
            };

            setSettings({
                hotkeys: {
                    bindings: updatedBindings,
                },
            });

            ipc?.send('set-global-shortcuts', updatedBindings);
        },
        [bindings, setSettings],
    );

    const handleSetGlobalHotkey = useCallback(
        (binding: BindingActions, e: ChangeEvent<HTMLInputElement>) => {
            const updatedBindings = {
                ...bindings,
                [binding]: { ...bindings[binding], isGlobal: e.currentTarget.checked },
            };

            setSettings({
                hotkeys: {
                    bindings: updatedBindings,
                },
            });

            ipc?.send('set-global-shortcuts', updatedBindings);
        },
        [bindings, setSettings],
    );

    const handleClearHotkey = useCallback(
        (binding: BindingActions) => {
            const updatedBindings = {
                ...bindings,
                [binding]: { ...bindings[binding], hotkey: '', isGlobal: false },
            };

            setSettings({
                hotkeys: {
                    bindings: updatedBindings,
                },
            });

            ipc?.send('set-global-shortcuts', updatedBindings);
        },
        [bindings, setSettings],
    );

    const handleResetDefaults = useCallback(() => {
        const updatedBindings = { ...bindings };
        for (const item of ESSENTIAL_BINDINGS) {
            updatedBindings[item.action] = {
                ...updatedBindings[item.action],
                hotkey: item.defaultKey,
                isGlobal: false,
            };
        }

        setSettings({
            hotkeys: {
                bindings: updatedBindings,
            },
        });

        ipc?.send('set-global-shortcuts', updatedBindings);
    }, [bindings, setSettings]);

    const duplicateHotkeyMap = useMemo(() => {
        const countPerHotkey: Record<string, number> = {};
        for (const item of ESSENTIAL_BINDINGS) {
            const hotkey = bindings[item.action]?.hotkey;
            if (!hotkey) continue;
            countPerHotkey[hotkey] = (countPerHotkey[hotkey] ?? 0) + 1;
        }
        return Object.keys(countPerHotkey).filter((key) => countPerHotkey[key] > 1);
    }, [bindings]);

    const filteredBindings = useMemo(() => {
        if (!keyword) {
            return ESSENTIAL_BINDINGS;
        }
        return ESSENTIAL_BINDINGS.filter((item) =>
            item.label.toLocaleLowerCase().includes(keyword),
        );
    }, [keyword]);

    const options: SettingOption[] = [];

    return (
        <SettingsSection
            extra={
                <>
                    <SettingsOptions
                        control={
                            <Button onClick={handleResetDefaults} size="xs" variant="default">
                                Reset defaults
                            </Button>
                        }
                        description={t('setting.applicationHotkeys', {
                            context: 'description',
                        })}
                        title={t('setting.applicationHotkeys')}
                    />
                    <div className={styles.container}>
                        <Table withColumnBorders withRowBorders>
                            <Table.Thead>
                                <Table.Tr>
                                    <Table.Th>Action</Table.Th>
                                    <Table.Th>Shortcut</Table.Th>
                                    {isElectron() && <Table.Th>Global</Table.Th>}
                                    <Table.Th />
                                </Table.Tr>
                            </Table.Thead>
                            <Table.Tbody>
                                {filteredBindings.map((item) => {
                                    const entry = bindings[item.action];
                                    const isSelected = selected === item.action;
                                    const isDuplicate = Boolean(
                                        entry.hotkey && duplicateHotkeyMap.includes(entry.hotkey),
                                    );
                                    return (
                                        <Table.Tr key={`hotkey-${item.action}`}>
                                            <Table.Td style={{ userSelect: 'none' }}>
                                                {item.label}
                                            </Table.Td>
                                            <Table.Td>
                                                <TextInput
                                                    id={`hotkey-${item.action}`}
                                                    leftSection={<Icon icon="keyboard" />}
                                                    onBlur={() => setSelected(null)}
                                                    onChange={() => {}}
                                                    onKeyDownCapture={(e) => {
                                                        if (!isSelected) return;
                                                        handleSetHotkey(item.action, e);
                                                    }}
                                                    placeholder="Click edit & press key"
                                                    readOnly
                                                    rightSection={
                                                        <ActionIcon
                                                            aria-label={`Edit ${item.label} shortcut`}
                                                            icon="edit"
                                                            onClick={() => {
                                                                setSelected(item.action);
                                                                document
                                                                    .getElementById(
                                                                        `hotkey-${item.action}`,
                                                                    )
                                                                    ?.focus();
                                                            }}
                                                            variant="transparent"
                                                        />
                                                    }
                                                    style={{
                                                        opacity: isSelected ? 0.8 : 1,
                                                        outline: isDuplicate
                                                            ? '1px dashed red'
                                                            : undefined,
                                                    }}
                                                    value={formatHotkeyLabel(entry.hotkey)}
                                                />
                                            </Table.Td>
                                            {isElectron() && (
                                                <Table.Td>
                                                    <Checkbox
                                                        checked={entry.isGlobal}
                                                        disabled={
                                                            !entry.allowGlobal ||
                                                            entry.hotkey === ''
                                                        }
                                                        onChange={(e) =>
                                                            handleSetGlobalHotkey(item.action, e)
                                                        }
                                                        size="md"
                                                        style={{
                                                            opacity: entry.allowGlobal ? 1 : 0,
                                                        }}
                                                    />
                                                </Table.Td>
                                            )}
                                            <Table.Td>
                                                {entry.hotkey && (
                                                    <ActionIcon
                                                        aria-label={`Clear ${item.label} shortcut`}
                                                        icon="x"
                                                        iconProps={{ color: 'error' }}
                                                        onClick={() =>
                                                            handleClearHotkey(item.action)
                                                        }
                                                        variant="transparent"
                                                    />
                                                )}
                                            </Table.Td>
                                        </Table.Tr>
                                    );
                                })}
                            </Table.Tbody>
                        </Table>
                    </div>
                </>
            }
            options={options}
        />
    );
});

HotkeyManagerSettings.displayName = 'HotkeyManagerSettings';
