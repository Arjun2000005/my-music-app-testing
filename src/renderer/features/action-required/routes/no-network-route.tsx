import { Navigate } from 'react-router';

import { AppRoute } from '/@/renderer/router/routes';

const NoNetworkRoute = () => {
    return <Navigate replace to={AppRoute.HOME} />;
};

export default NoNetworkRoute;
