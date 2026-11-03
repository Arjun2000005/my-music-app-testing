import { Navigate } from 'react-router';

import { AppRoute } from '/@/renderer/router/routes';

const LoginRoute = () => {
    return <Navigate replace to={AppRoute.HOME} />;
};

export default LoginRoute;
