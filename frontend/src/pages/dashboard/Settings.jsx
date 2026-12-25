import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { KeyRound, MonitorSmartphone, LogOut, Trash2 } from 'lucide-react';
import { PATHS } from '@/config/site';
import { useAuth } from '@/context/AuthContext';
import { useAsync } from '@/hooks/useAsync';
import { useForm } from '@/hooks/useForm';
import { fieldErrorsFrom } from '@/utils/apiErrors';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { meService, tokenStore } from '@/services/authService';
import { validateConfirmPassword, validatePassword } from '@/utils/authValidation';
import { formatDateTime } from '@/utils/format';
import { Button, Card, ConfirmDialog, EmptyState, ErrorState, FormAlert, PasswordInput, PasswordStrengthMeter, Skeleton, useToast } from '@/components/ui';
import { AuthErrorAlert, describeAuthError } from '@/components/auth/AuthNotices';
import { ACCOUNT_CHANGES_ENABLED, ACCOUNT_CHANGES_OFF_MESSAGE } from '@/config/features';

const EMPTY = { currentPassword: '', password: '', confirmPassword: '' };

function describeDevice(ua) {
  if (!ua) return 'Unknown device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Mac OS/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
}

function ChangePassword() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [alert, setAlert] = useState(null);
  const context = { email: user?.email, fullName: user?.fullName };
  const form = useForm({
    initialValues: EMPTY,
    validate: (v) => Object.fromEntries(Object.entries({
      currentPassword: v.currentPassword ? '' : 'Enter your current password.',
      password: validatePassword(v.password, context) || (v.password && v.password === v.currentPassword ? 'Choose a password different from the current one.' : ''),
      confirmPassword: validateConfirmPassword(v.confirmPassword, v.password),
    }).filter(([, m]) => m)),
    onSubmit: async (v) => {
      setAlert(null);
      try {
        const res = await meService.changePassword(v);
        // The server signs out every session after a password change.
        tokenStore.set(null);
        navigate(`${PATHS.login}?changed=1`, { replace: true, state: { message: res?.data?.message } });
      } catch (e2) {
        const fe = fieldErrorsFrom(e2, Object.keys(EMPTY));
        form.setServerErrors(fe);
        setAlert(Object.keys(fe).length ? null : describeAuthError(e2, { notDone: 'Your password has not been changed.' }));
      }
    },
  });
  const busy = form.submitting;
  // Errors show after the first submit attempt (not on blur), as before.
  const err = (k) => form.serverErrors[k] || (form.attempted ? form.errors[k] ?? '' : '');
  const bind = (k) => ({ ...form.field(k), onBlur: undefined, error: err(k) });

  return (
    <Card className="p-6 sm:p-8">
      <h3 className="flex items-center gap-2 text-lg"><KeyRound className="size-5 text-accent-500" />Change password</h3>
      <p className="mt-1 text-sm text-slate-500">You'll be signed out on every device and asked to log in again.</p>
      <AuthErrorAlert alert={alert} className="mt-4" />
      <form className="mt-5 space-y-4" onSubmit={form.handleSubmit} noValidate aria-busy={busy}>
        <fieldset disabled={busy} className="space-y-4">
          <PasswordInput label="Current password" autoComplete="current-password" required {...bind('currentPassword')} />
          <div className="grid gap-4 sm:grid-cols-2">
            <PasswordInput label="New password" autoComplete="new-password" required {...bind('password')}>
              <PasswordStrengthMeter password={form.values.password} context={context} />
            </PasswordInput>
            <PasswordInput label="Confirm new password" autoComplete="new-password" required {...bind('confirmPassword')} />
          </div>
        </fieldset>
        <Button type="submit" icon={KeyRound} loading={busy} disabled={busy}>{busy ? 'Changing…' : 'Change password'}</Button>
      </form>
    </Card>
  );
}

function Sessions() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const list = useAsync(() => meService.sessions(), []);
  const [busyId, setBusyId] = useState(null);
  const [alert, setAlert] = useState(null);
  const [removed, setRemoved] = useState(new Set());
  const [confirmAll, setConfirmAll] = useState(false);
  const toast = useToast();
  const sessions = (list.data?.data ?? []).filter((s) => !removed.has(s.id));

  const revoke = async (id) => {
    setBusyId(id); setAlert(null);
    try {
      await meService.revokeSession(id);
      setRemoved((r) => new Set(r).add(id));
      toast.success('That device has been signed out.');
    } catch (e) { setAlert(describeAuthError(e)); } finally { setBusyId(null); }
  };
  const revokeAll = async () => {
    setBusyId('all'); setAlert(null);
    try {
      await meService.revokeAll(); await logout();
      navigate(PATHS.login, { replace: true });
    } catch (e) { setConfirmAll(false); setAlert(describeAuthError(e)); setBusyId(null); }
  };

  return (
    <Card className="p-6 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-lg"><MonitorSmartphone className="size-5 text-accent-500" />Signed-in devices</h3>
          <p className="mt-1 text-sm text-slate-500">Sign out any device you don't recognise.</p>
        </div>
        <Button type="button" variant="outline" size="sm" icon={LogOut} loading={busyId === 'all'} disabled={!!busyId} onClick={() => setConfirmAll(true)}>Sign out everywhere</Button>
      </div>
      <ConfirmDialog open={confirmAll} icon={LogOut} tone="danger" busy={busyId === 'all'}
        title="Sign out everywhere?" message="Every device, including this one, will be signed out. You'll need to log in again."
        confirmLabel="Sign out everywhere" onConfirm={revokeAll} onCancel={() => setConfirmAll(false)} />
      <AuthErrorAlert alert={alert} className="mt-4" />
      <div className="mt-5">
        {list.error ? <ErrorState error={list.error} onRetry={list.reload} /> : list.loading ? <Skeleton className="h-24" /> : !sessions.length ? (
          <EmptyState icon={MonitorSmartphone} title="No other active sign-ins" description="Only sign-ins that are still valid are listed." />
        ) : (
          <ul className="divide-y divide-slate-100">
            {sessions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium text-brand-950">{describeDevice(s.userAgent)}{s.rememberMe && <span className="ml-2 text-xs font-normal text-slate-500">· kept signed in</span>}</p>
                  <p className="text-xs text-slate-500">Signed in {formatDateTime(s.startedAt)} · last active {formatDateTime(s.lastActiveAt)}</p>
                </div>
                <Button type="button" variant="ghost" size="sm" icon={Trash2} loading={busyId === s.id} disabled={!!busyId} onClick={() => revoke(s.id)}>Sign out</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  );
}

export default function Settings() {
  useDocumentTitle('Account settings');
  return (
    <div className="space-y-6">
      <div><h2 className="text-xl">Account settings</h2><p className="text-sm text-slate-500">Password and signed-in devices.</p></div>
      {ACCOUNT_CHANGES_ENABLED ? <ChangePassword /> : (
        <FormAlert tone="info" title="Changing your password isn't available yet">{ACCOUNT_CHANGES_OFF_MESSAGE}</FormAlert>
      )}
      <Sessions />
      <FormAlert tone="info" title="Closing your account">To close your account or change your email address, send us a request from the Contact page.</FormAlert>
    </div>
  );
}
