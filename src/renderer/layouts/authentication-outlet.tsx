import { Outlet } from 'react-router';

import { PageContainerSkeleton } from '/@/renderer/features/shared/components/page-skeletons';
import { useServerAuthenticated } from '/@/renderer/hooks/use-server-authenticated';
import { AuthState } from '/@/shared/types/types';

export const AuthenticationOutlet = () => {
    const authState = useServerAuthenticated();

    if (authState === AuthState.LOADING) {
        return <PageContainerSkeleton />;
    }

    return <Outlet />;
};
