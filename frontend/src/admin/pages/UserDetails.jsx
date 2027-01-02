import { useParams } from 'react-router-dom';
import { formatCount, formatDate, formatDateTime } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { ADMIN_PATHS } from '../config';
import { AdminError, BackLink, DetailList, LoadingBlock, PageHeader, Panel, useBackTo } from '../components/feedback';
import { PlanBadge, RoleBadge, UserStatusBadge } from '../components/badges';
import PermissionGuard from '../components/PermissionGuard';
import { DirectoryOff } from './Users';
import { SITE } from '@/config/site';

export default function UserDetails() {
  return (
    <>
      <BackLink to={ADMIN_PATHS.users}>All users</BackLink>
      <PermissionGuard permission="users:read" fallback={<><PageHeader title="User" crumbs={[{ label: 'Users', to: ADMIN_PATHS.users }]} /><DirectoryOff /></>}>
        <UserRecord />
      </PermissionGuard>
    </>
  );
}

function UserRecord() {
  const { id } = useParams();
  const { data: u, error, loading, reload } = useAdminQuery(() => adminService.user(id), [id]);
  const backTo = useBackTo(ADMIN_PATHS.users);
  if (loading) return <LoadingBlock rows={6} />;
  if (error) return <AdminError error={error} onRetry={reload} />;
  return (
    <>
      <PageHeader title={u.fullName || 'Unnamed account'} crumbs={[{ label: 'Users', to: backTo }]} description={`User #${u.id}`}
        actions={<><RoleBadge role={u.role} /><UserStatusBadge status={u.status} /></>} />
      <div className="grid gap-6 lg:grid-cols-3">
        <Panel title="Account" className="lg:col-span-2">
          <DetailList items={[
            { label: 'Full name', value: u.fullName },
            { label: 'Email', value: u.email },
            { label: 'Mobile', value: u.phone },
            { label: 'Email verified', value: u.emailVerified ? 'Yes' : 'No' },
            { label: 'Role', value: <RoleBadge role={u.role} /> },
            { label: 'Account type', value: <PlanBadge type={u.accountType} /> },
            { label: 'Plan expiry', value: u.planExpiry ? formatDate(u.planExpiry) : null },
            { label: 'Status', value: <UserStatusBadge status={u.status} /> },
            { label: 'Joined', value: u.createdAt ? formatDateTime(u.createdAt) : null },
            { label: 'Last updated', value: u.updatedAt ? formatDateTime(u.updatedAt) : null },
          ]} />
        </Panel>
        <Panel title={`${SITE.name} activity`}>
          <DetailList items={[
            { label: 'Saved auctions', value: formatCount(u.savedAuctions), wide: true },
            { label: `Active ${SITE.name} sign-ins`, value: formatCount(u.activeSessions), wide: true },
          ]} />
          <p className="mt-4 text-xs text-slate-500">
            Read-only Auctions2.0 member. Premium comes only from this member&apos;s own purchases on this site; AuctionBank accounts are separate. Blocking, role changes and deletion haven&apos;t been approved.
          </p>
        </Panel>
      </div>
    </>
  );
}
