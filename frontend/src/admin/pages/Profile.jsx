import { useState } from 'react';
import { LogOut, Settings as SettingsIcon } from 'lucide-react';
import { Button, ConfirmDialog, useToast } from '@/components/ui';
import { useAsync } from '@/hooks/useAsync';
import { formatDateTime } from '@/utils/format';
import { useAdminSession, useDevPreview } from '../context/AdminSessionContext';
import { useAdminLogout } from '../components/layout/AdminLayout';
import { adminAuthService } from '../services/adminService';
import { ADMIN_PATHS } from '../config';
import { AdminError, DetailList, LoadingBlock, PageHeader, Panel } from '../components/feedback';
import { AdminRoleBadge } from '../components/badges';
import AdminPasswordForm from '../components/AdminPasswordForm';
import { PreviewNotice } from '../components/preview';
import { SITE } from '@/config/site';

/**
 * The administrator's own Admin Panel account (auctionhub_admins). It is separate from any public-site account:
 * name, email and role are managed by the site owner; the admin can change their own password here.
 */
export default function Profile() {
  const session = useAdminSession();
  const a = session?.admin;
  const toast = useToast();
  const devPreview = useDevPreview();
  if (import.meta.env.DEV && devPreview) {
    return (
      <>
        <PageHeader title="Profile" description="Your administrator account and session." actions={<Button size="sm" variant="outline" icon={SettingsIcon} to={ADMIN_PATHS.settings}>Settings</Button>} />
        <PreviewNotice title="Development preview: no account is signed in">
          This preview runs without admin sign-in, so there is no profile, password or session to show. With admin sign-in,
          this page shows your name, email and role, lets you change your password and sign out of every session.
        </PreviewNotice>
      </>
    );
  }
  return (
    <>
      <PageHeader title="Profile" description="Your administrator account and session."
        actions={<><Button size="sm" variant="outline" icon={SettingsIcon} to={ADMIN_PATHS.settings}>Settings</Button><SignOutButton /></>} />
      <div className="grid gap-6 xl:grid-cols-3">
        <Panel title="Account" className="xl:col-span-2">
          <DetailList items={[
            { label: 'Full name', value: a?.fullName },
            { label: 'Email', value: a?.email },
            { label: 'Role', value: a && <AdminRoleBadge role={a.role} /> },
            { label: 'Admin permissions', value: session?.permissions?.join(', ') },
          ]} />
          <p className="mt-4 text-xs text-slate-500">
            This is a {SITE.name} administrator account, separate from customer accounts on the public site. Name, email and role
            are managed by the site owner, never from this panel.
          </p>
        </Panel>
        <Panel title="Change password" description="Needs your current password. Your other sessions will be signed out.">
          <AdminPasswordForm onDone={() => toast.success('Password changed. Any other sessions were signed out.')} />
        </Panel>
      </div>
      <Session />
    </>
  );
}

/** This sign-in's limits. Admin sessions aren't recorded per device, so "sign out everywhere" ends all of them. */
function Session() {
  const logout = useAdminLogout();
  const { data, error, loading, reload } = useAsync(() => adminAuthService.session(), []);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const s = data?.data;
  return (
    <Panel className="mt-6" title="Session" description="Sessions end after a period of inactivity and have a maximum length, then you sign in again."
      actions={<Button size="sm" variant="outline" icon={LogOut} onClick={() => setConfirm(true)}>Sign out everywhere</Button>}>
      {loading ? <LoadingBlock rows={2} />
        : error ? <AdminError error={error} onRetry={reload} />
          : (
            <DetailList items={[
              { label: 'Ends if inactive at', value: s?.expiresAt ? formatDateTime(s.expiresAt) : null },
              { label: 'Ends at the latest', value: s?.absoluteExpiresAt ? formatDateTime(s.absoluteExpiresAt) : null },
            ]} />
          )}
      <ConfirmDialog open={confirm} title="Sign out everywhere?" tone="danger" busy={busy} confirmLabel="Sign out everywhere"
        message="Every browser signed in to your administrator account, including this one, will be signed out."
        onConfirm={async () => { setBusy(true); await logout(); }} onCancel={() => setConfirm(false)} />
    </Panel>
  );
}

/** Ends the admin session on the server (all of this admin's sessions; cookie cleared) and returns to the admin login. */
export function SignOutButton() {
  const logout = useAdminLogout();
  const [busy, setBusy] = useState(false);
  return <Button size="sm" variant="ghost" icon={LogOut} loading={busy} onClick={async () => { setBusy(true); await logout(); }}>Sign out</Button>;
}
