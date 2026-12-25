import { useEffect, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { Button, FormAlert, Spinner } from '@/components/ui';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { adminAuthService } from '../services/adminService';
import { ADMIN_PATHS, safeAdminNext } from '../config';
import { logoutIntent } from '../context/AdminSessionContext';
import AdminPasswordForm from '../components/AdminPasswordForm';
import { Shell } from './AdminLogin';

/**
 * /admin/change-password: the forced first step for an account provisioned with a temporary password.
 * While the server reports mustChangePassword, every other admin API answers 403 ADMIN_PASSWORD_CHANGE_REQUIRED,
 * so this page checks the session itself (it sits outside AdminRoute).
 */
export default function AdminChangePassword() {
  useDocumentTitle('Set a new admin password');
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safeAdminNext(params.get('next'));
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    let live = true;
    adminAuthService.session()
      .then((r) => live && setState({ session: r?.data }))
      .catch((error) => live && setState({ error }));
    return () => { live = false; };
  }, []);

  if (state.loading) return <Shell><div className="py-10"><Spinner /></div></Shell>;
  if (state.error) {
    return <Navigate to={`${ADMIN_PATHS.login}?next=${encodeURIComponent(next)}`} state={state.error.status === 401 ? { reason: 'expired' } : undefined} replace />;
  }
  if (!state.session?.mustChangePassword) return <Navigate to={next} replace />;

  const signOut = async () => {
    logoutIntent.current = true;
    await adminAuthService.logout();
    navigate(ADMIN_PATHS.login, { replace: true, state: { reason: 'loggedOut' } });
  };

  return (
    <Shell>
      <h1 className="text-2xl">Set a new password</h1>
      <p className="mt-1 text-sm text-slate-500">
        Signed in as <span className="font-medium text-slate-700">{state.session.admin?.email}</span>.
        Your account was set up with a temporary password. Choose your own before using the admin panel.
      </p>
      <FormAlert tone="info" className="mt-6">Other sessions of this account will be signed out.</FormAlert>
      <div className="mt-6">
        <AdminPasswordForm submitLabel="Set password and continue" onDone={() => navigate(next, { replace: true })} />
      </div>
      <Button variant="ghost" size="sm" className="mt-4 w-full" onClick={signOut}>Sign out instead</Button>
    </Shell>
  );
}
