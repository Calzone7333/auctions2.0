import { useEffect, useRef, useState } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Clock } from 'lucide-react';
import Spinner from '@/components/ui/Spinner';
import { useAsync } from '@/hooks/useAsync';
import { Button } from '@/components/ui';
import { adminAuthService, adminService, onAdminSessionEnded, probeDevPreview } from '../services/adminService';
import { AdminSessionContext, logoutIntent } from '../context/AdminSessionContext';
import { ADMIN_PATHS } from '../config';
import { AccessDenied, AdminError, FullPageMessage } from './feedback';
import { SITE } from '@/config/site';

const withNext = (pathname, location) => ({ pathname, search: `?next=${encodeURIComponent(location.pathname + location.search)}` });
const toLogin = (location, reason) => <Navigate to={withNext(ADMIN_PATHS.login, location)} state={reason ? { reason } : undefined} replace />;

/** Login notice for a session the server refused. */
function reasonFor(err, wasVerified) {
  if (logoutIntent.current) return 'loggedOut';
  if (err.code === 'ADMIN_DISABLED') return 'disabled';
  if (err.code === 'ADMIN_LOCKED') return 'locked';
  return wasVerified ? 'expired' : undefined;
}

/** The development preview first (development builds only), else the real admin session. */
async function loadSession() {
  if (import.meta.env.DEV) {
    const preview = await probeDevPreview();
    if (preview) return preview;
  }
  return adminService.session();
}

/**
 * Guards every /admin page. Navigation and UX only: the API enforces the same rules on each request.
 *
 * Asks the SERVER (GET /api/admin/session, which reads the HttpOnly admin cookie and reloads the account from
 * `auctionhub_admins`). Nothing stored in the browser is trusted, and the public site's sign-in plays no part.
 *   401 / disabled / locked          → /admin/login?next=… (with "session ended", "disabled" or "locked")
 *   403 ADMIN_PASSWORD_CHANGE_REQUIRED → /admin/change-password?next=…
 *   503 ADMIN_AUTH_UNAVAILABLE       → /admin/login, which explains that admin sign-in isn't enabled
 *   503 ADMIN_UNAVAILABLE            → "not enabled yet"
 *   other 403                        → Access denied
 * Any later panel request that reports the session ended does the same, immediately.
 *
 * Development builds only: if the backend's development preview answers (probeDevPreview), the panel opens read-only
 * without sign-in and shows a "Development preview" banner. Production builds never make that request.
 */
export default function AdminRoute() {
  const location = useLocation();
  const navigate = useNavigate();
  const check = useAsync(loadSession, []);
  const [ended, setEnded] = useState(null);
  const verified = useRef(false);
  useEffect(() => onAdminSessionEnded(setEnded), []);
  if (check.data) verified.current = true;

  const err = ended ?? check.error;
  if (!err && check.loading) return <Loading />;

  if (err) {
    const signOut = async () => { logoutIntent.current = true; await adminAuthService.logout(); navigate(ADMIN_PATHS.login, { replace: true, state: { reason: 'loggedOut' } }); };
    if (err.code === 'ADMIN_PASSWORD_CHANGE_REQUIRED') return <Navigate to={withNext(ADMIN_PATHS.changePassword, location)} replace />;
    if (err.status === 401 || err.code === 'ADMIN_DISABLED' || err.code === 'ADMIN_LOCKED') return toLogin(location, reasonFor(err, verified.current));
    if (err.code === 'ADMIN_AUTH_UNAVAILABLE') return toLogin(location);
    if (err.status === 403) return <AccessDenied onSignOut={signOut} />;
    if (err.code === 'ADMIN_UNAVAILABLE') {
      return (
        <FullPageMessage icon={Clock} title="Admin panel not enabled yet">
          <p>{err.message}</p>
          <div className="mt-6 flex justify-center gap-3">
            <Button to="/" variant="outline">Go to {SITE.name}</Button>
            <Button onClick={signOut}>Sign out</Button>
          </div>
        </FullPageMessage>
      );
    }
    return <main className="mx-auto max-w-xl px-4 py-20"><AdminError error={err} onRetry={check.reload} /></main>;
  }

  return (
    <AdminSessionContext.Provider value={check.data?.data ?? null}>
      <Outlet />
    </AdminSessionContext.Provider>
  );
}

function Loading() {
  return <div className="grid min-h-screen place-items-center bg-slate-50" aria-label="Checking access"><Spinner /></div>;
}
