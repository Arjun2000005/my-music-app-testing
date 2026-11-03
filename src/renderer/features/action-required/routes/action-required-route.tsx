import { Navigate } from 'react-router';

import { AppRoute } from '/@/renderer/router/routes';

const ActionRequiredRoute = () => {
    return <Navigate replace to={AppRoute.HOME} />;
};

export default ActionRequiredRoute;
