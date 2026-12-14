import isElectron from 'is-electron';
import merge from 'lodash/merge';
import { nanoid } from 'nanoid/non-secure';
import { devtools, persist } from 'zustand/middleware';
import { immer } from 'zustand/middleware/immer';
import { shallow } from 'zustand/shallow';
import { createWithEqualityFn } from 'zustand/traditional';

import { SERVER_ID_ECHO } from '/@/renderer/api/echo/echo-data-adapter';
import {
    ServerListItem,
    ServerListItemWithCredential,
    ServerType,
} from '/@/shared/types/domain-types';
import { ServerFeature } from '/@/shared/types/features-types';

export const DEFAULT_ECHO_SERVER: ServerListItemWithCredential = {
    credential: 'local',
    enableAudiobooks: false,
    features: {
        [ServerFeature.LYRICS_MULTIPLE_STRUCTURED]: [1],
        [ServerFeature.LYRICS_SINGLE_STRUCTURED]: [1],
        [ServerFeature.PLAYLIST_IMAGE_UPLOAD]: [1],
    },
    id: SERVER_ID_ECHO,
    isAdmin: true,
    musicFolderId: ['1'],
    name: 'Echo Music',
    savePassword: true,
    type: ServerType.SUBSONIC,
    url:
        typeof window !== 'undefined' && !isElectron() && window.location?.origin
            ? window.location.origin
            : 'http://127.0.0.1:5000',
    userId: 'echo-user',
    username: 'echo',
    version: '1.0.0',
};

export interface AuthSlice extends AuthState {
    actions: {
        addServer: (args: ServerListItemWithCredential) => void;
        deleteServer: (id: string) => void;
        getServer: (id: string) => null | ServerListItemWithCredential;
        logout: () => void;
        setCurrentServer: (server: null | ServerListItemWithCredential) => void;
        setMusicFolderId: (musicFolderId: string[] | undefined) => void;
        updateServer: (id: string, args: Partial<ServerListItemWithCredential>) => void;
    };
}

export interface AuthState {
    currentServer: null | ServerListItemWithCredential;
    deviceId: string;
    serverList: Record<string, ServerListItemWithCredential>;
}

export const useAuthStore = createWithEqualityFn<AuthSlice>()(
    persist(
        devtools(
            immer((set, get) => ({
                actions: {
                    addServer: (args) => {
                        set((state) => {
                            state.serverList[args.id] = args;
                        });
                    },
                    deleteServer: (id) => {
                        set((state) => {
                            delete state.serverList[id];

                            if (state.currentServer?.id === id) {
                                state.currentServer = null;
                            }
                        });
                    },
                    getServer: (id) => {
                        if (!id || id === SERVER_ID_ECHO) {
                            return get().serverList[SERVER_ID_ECHO] || DEFAULT_ECHO_SERVER;
                        }
                        const server = get().serverList[id];
                        if (server) return server;
                        return get().currentServer || DEFAULT_ECHO_SERVER;
                    },
                    logout: () => {
                        set((state) => {
                            const currentServer = state.currentServer;
                            if (!currentServer) {
                                return;
                            }

                            const server = state.serverList[currentServer.id];
                            if (server) {
                                server.credential = '';
                                server.ndCredential = undefined;
                                server.savePassword = false;
                            }

                            state.currentServer = null;
                        });
                    },
                    setCurrentServer: (server) => {
                        set((state) => {
                            state.currentServer = server;
                        });
                    },
                    setMusicFolderId: (musicFolderId: string[] | undefined) => {
                        set((state) => {
                            if (state.currentServer) {
                                state.currentServer.musicFolderId = musicFolderId;
                                const serverId = state.currentServer.id;
                                if (state.serverList[serverId]) {
                                    state.serverList[serverId].musicFolderId = musicFolderId;
                                }
                            }
                        });
                    },
                    updateServer: (id: string, args: Partial<ServerListItemWithCredential>) => {
                        set((state) => {
                            const updatedServer = {
                                ...state.serverList[id],
                                ...args,
                            };

                            if (
                                state.currentServer?.id === id &&
                                !('musicFolderId' in args) &&
                                state.currentServer.musicFolderId !== undefined
                            ) {
                                updatedServer.musicFolderId = state.currentServer.musicFolderId;
                            }

                            state.serverList[id] = updatedServer;
                            if (state.currentServer?.id === id) {
                                state.currentServer = updatedServer;
                            }
                        });
                    },
                },
                currentServer: DEFAULT_ECHO_SERVER,
                deviceId: nanoid(),
                serverList: {
                    [SERVER_ID_ECHO]: DEFAULT_ECHO_SERVER,
                },
            })),
            { name: 'store_authentication' },
        ),
        {
            merge: (persistedState: any, currentState) => {
                const merged = merge(currentState, persistedState);
                merged.currentServer = DEFAULT_ECHO_SERVER;
                merged.serverList = {
                    ...(merged.serverList || {}),
                    [SERVER_ID_ECHO]: DEFAULT_ECHO_SERVER,
                };
                return merged;
            },
            name: 'store_authentication',
            version: 2,
        },
    ),
);

export const useCurrentServerId = (): string =>
    useAuthStore((state) => {
        const currentServer = state.currentServer;

        if (!currentServer) {
            return '';
        }

        return currentServer.id;
    }, shallow);

export const useCurrentServer = () =>
    useAuthStore((state) => {
        if (!state.currentServer) {
            return null;
        }

        return {
            enableAudiobooks: state.currentServer?.enableAudiobooks,
            features: state.currentServer?.features,
            id: state.currentServer?.id,
            isAdmin: state.currentServer?.isAdmin,
            musicFolderId: state.currentServer?.musicFolderId,
            name: state.currentServer?.name,
            preferInstantMix: state.currentServer?.preferInstantMix,
            preferRemoteUrl: state.currentServer?.preferRemoteUrl,
            remoteUrl: state.currentServer?.remoteUrl,
            savePassword: state.currentServer?.savePassword,
            type: state.currentServer?.type,
            url: state.currentServer?.url,
            userId: state.currentServer?.userId,
            username: state.currentServer?.username,
            version: state.currentServer?.version,
        };
    }, shallow) as ServerListItem;

export const useIsAdmin = () =>
    useAuthStore((state) => {
        return {
            isAdmin: state.currentServer?.isAdmin ?? false,
            userId: state.currentServer?.userId,
        };
    }, shallow);

export const useCurrentServerWithCredential = () =>
    useAuthStore((state) => state.currentServer) as ServerListItemWithCredential;

export const useServerList = () => useAuthStore((state) => state.serverList);

export const useAuthStoreActions = () => useAuthStore((state) => state.actions);

export const getServerById = (id?: string) => {
    if (!id || id === SERVER_ID_ECHO) {
        return useAuthStore.getState().actions.getServer(SERVER_ID_ECHO) || DEFAULT_ECHO_SERVER;
    }

    return (
        useAuthStore.getState().actions.getServer(id) ||
        useAuthStore.getState().currentServer ||
        DEFAULT_ECHO_SERVER
    );
};

export const usePermissions = () => {
    const { isAdmin, userId } = useIsAdmin();

    return {
        playlists: {
            editOwner: isAdmin,
            editPublic: isAdmin,
        },
        radio: {
            create: true,
            delete: isAdmin,
            edit: isAdmin,
        },
        userId: userId,
    };
};
