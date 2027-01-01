import { Navigate, Outlet } from 'react-router-dom';
import { SettingsPath } from 'twenty-shared/types';
import { getSettingsPath } from 'twenty-shared/utils';

import { useVeridianCanSeeApplications } from '@/veridian-apps/hooks/useVeridianCanSeeApplications';

export const VeridianApplicationsRoute = () =>
  useVeridianCanSeeApplications() ? (
    <Outlet />
  ) : (
    <Navigate to={getSettingsPath(SettingsPath.VeridianIa)} replace />
  );
