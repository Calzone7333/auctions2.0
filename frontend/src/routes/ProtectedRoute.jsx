import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@/context/AuthContext';
import { PATHS } from '@/config/site';
import Spinner from '@/components/ui/Spinner';

/** Signed-in pages. While a sign-in is being restored the page waits; signed-out visitors go to the login page and come back after. */
export default function ProtectedRoute() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'checking') return <div className="py-20"><Spinner /></div>;
  if (status !== 'signedIn') {
    const next = location.pathname + location.search;
    return <Navigate to={`${PATHS.login}?next=${encodeURIComponent(next)}`} replace />;
  }
  return <Outlet />;
}
