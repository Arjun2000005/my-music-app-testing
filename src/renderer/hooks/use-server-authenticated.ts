import { AuthState } from '/@/shared/types/types';

export const useServerAuthenticated = () => {
    return AuthState.VALID;
};
