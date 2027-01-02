import { Ban, Bookmark, Crown, Eye, Lock, ShieldCheck, UserPlus, Users as UsersIcon } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatCount, formatDate } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useUrlState } from '../hooks/useUrlState';
import { ADMIN_PATHS } from '../config';
import { AdminError, LoadingBlock, PageHeader, Panel, RecordLink, RefreshButton, Unavailable } from '../components/feedback';
import { ChartCard, ColumnChart, StatCard } from '../components/charts';
import { DataTable, FilterBar, FilterSelect, SearchInput, TableFooter, nextSort } from '../components/data';
import { PlanBadge, RoleBadge, UserStatusBadge } from '../components/badges';
import PermissionGuard from '../components/PermissionGuard';
import { PreviewActionButton } from '../components/preview';
import { SITE } from '@/config/site';

const DEFAULTS = { page: '1', limit: '25', q: '', role: '', accountType: '', status: '', sort: 'createdAt', order: 'desc' };
const FILTER_KEYS = ['q', 'role', 'accountType', 'status'];

const columns = [
  {
    key: 'name', header: 'Name', sortKey: 'name',
    render: (u) => <RecordLink to={ADMIN_PATHS.user(u.id)} className="font-medium text-brand-950 hover:text-brand-700">{u.fullName || <span className="text-slate-400">No name</span>}</RecordLink>,
  },
  { key: 'email', header: 'Email', sortKey: 'email', className: 'max-w-64 truncate text-slate-600', render: (u) => u.email },
  { key: 'role', header: 'Role', render: (u) => <RoleBadge role={u.role} /> },
  { key: 'plan', header: 'Account type', hideBelow: 'md', render: (u) => <PlanBadge type={u.accountType} /> },
  { key: 'status', header: 'Status', render: (u) => <UserStatusBadge status={u.status} /> },
  { key: 'joined', header: 'Joined', sortKey: 'createdAt', hideBelow: 'sm', className: 'whitespace-nowrap', render: (u) => formatDate(u.createdAt) },
  {
    key: 'actions', header: <span className="sr-only">Actions</span>, align: 'right',
    render: (u) => <RecordLink to={ADMIN_PATHS.user(u.id)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50" aria-label={`View user ${u.id}`}><Eye className="size-3.5" />View</RecordLink>,
  },
];

export const DirectoryOff = () => (
  <Unavailable icon={Lock} title="User directory not enabled">
    Listing other people&apos;s names and email addresses needs the owner&apos;s separate approval (ADMIN_USER_DIRECTORY_APPROVED) and a
    read permission for the site&apos;s database account. Until then no user data is loaded. See backend/docs/admin-panel.md.
  </Unavailable>
);

export default function Users() {
  return (
    <>
      <PageHeader title="Users" description="Auctions2.0 members (sign-ups on this site). AuctionBank accounts are a separate system and are not listed here. Read-only: no blocking, role changes or deletion."
        actions={<><PreviewActionButton icon={Ban}>Block / unblock</PreviewActionButton><PreviewActionButton icon={Lock}>Unlock</PreviewActionButton></>} />
      <UserStatistics />
      <SavedAuctions />
      <h2 className="mt-8 mb-3 text-lg">Directory</h2>
      <PermissionGuard permission="users:read" fallback={<DirectoryOff />}><UserTable /></PermissionGuard>
    </>
  );
}

/** Non-personal counts (GET /api/admin/users/stats). Shown whether or not the directory is enabled. */
function UserStatistics() {
  const { data: s, error, loading, reload } = useAdminQuery(() => adminService.userStats(), []);
  if (error) return <AdminError error={error} onRetry={reload} />;
  if (!loading && !s?.available) {
    return <Unavailable title="User statistics unavailable">Account counts: {s?.reason ?? 'not available'}.</Unavailable>;
  }
  return (
    <section aria-labelledby="user-stats">
      <div className="mb-3 flex items-center justify-between">
        <h2 id="user-stats" className="text-lg">Statistics</h2>
        <RefreshButton onClick={reload} loading={loading && Boolean(s)} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard loading={loading} icon={UsersIcon} label="Auctions2.0 members" value={formatCount(s?.total)} />
        <StatCard loading={loading} icon={UserPlus} tone="success" label="New in 30 days" value={formatCount(s?.newLast30Days)} />
        <StatCard loading={loading} icon={ShieldCheck} tone="accent" label="Member role ADMIN" value={formatCount(s?.admins)} hint="Has no admin-panel access: admins are separate accounts" />
        <StatCard loading={loading} icon={Crown} label="Premium now" value={formatCount(s?.premium)} to={ADMIN_PATHS.subscriptions} hint="Running paid Auctions2.0 order" />
        <StatCard loading={loading} icon={Ban} tone="muted" label="Blocked" value={formatCount(s?.blocked)} />
      </div>
      {s?.registrations?.length > 0 && (
        <ChartCard className="mt-4" title="New registrations" description="Auctions2.0 members created per month, last 6 months. Counts only"
          table={{ columns: [{ key: 'month', header: 'Month' }, { key: 'count', header: 'New accounts', align: 'right', format: formatCount }], rows: s.registrations }}>
          <ColumnChart data={s.registrations.map((m) => ({ month: m.month, value: m.count }))} valueLabel="new accounts" height={160} />
        </ChartCard>
      )}
    </section>
  );
}

/** Saved-auction counts and the most-saved auctions (GET /api/admin/saved). Never who saved them. */
function SavedAuctions() {
  const { data: s, error, loading, reload } = useAdminQuery(() => adminService.saved(), []);
  if (error) return <div className="mt-6"><AdminError error={error} onRetry={reload} /></div>;
  return (
    <Panel className="mt-6" title="Saved auctions (Auctions2.0 members)" description={s ? `${formatCount(s.total)} saves of ${formatCount(s.auctions)} auctions by ${formatCount(s.accounts)} account${s.accounts === 1 ? '' : 's'}. Who saved what is never shown` : 'Counts only'}
      actions={<Bookmark className="size-4 text-slate-400" aria-hidden />}>
      {loading ? <LoadingBlock rows={3} /> : !s?.top.length ? <p className="text-sm text-slate-500">No auction has been saved yet.</p> : (
        <ol className="divide-y divide-slate-100">
          {s.top.map((a) => (
            <li key={a.id} className="flex items-center justify-between gap-3 py-2.5 text-sm">
              <div className="min-w-0">
                {a.exists
                  ? <Link to={ADMIN_PATHS.auction(a.id)} className="block truncate font-medium text-brand-950 hover:text-brand-700">{a.title}</Link>
                  : <span className="text-slate-500">Auction #{a.id} (no longer in the database)</span>}
                {a.exists && <p className="truncate text-xs text-slate-500">#{a.id}{a.bankName ? ` · ${a.bankName}` : ''}{a.city ? ` · ${a.city}` : ''}{a.listed ? '' : ' · unlisted'}</p>}
              </div>
              <span className="shrink-0 text-slate-600 tabular-nums">{formatCount(a.saves)} save{a.saves === 1 ? '' : 's'}</span>
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}

function UserTable() {
  const [s, update, reset] = useUrlState(DEFAULTS);
  const { data, meta, error, loading, reload } = useAdminQuery(() => adminService.users(s), [JSON.stringify(s)]);
  return (
    <>
      <FilterBar onReset={reset} active={FILTER_KEYS.filter((k) => s[k] !== DEFAULTS[k]).length}>
        <SearchInput className="sm:col-span-2" label="Search users" placeholder="Name or email" minLength={2} value={s.q} onChange={(q) => update({ q })} />
        <FilterSelect label="Role" value={s.role} onChange={(role) => update({ role })} options={[{ value: '', label: 'All roles' }, { value: 'USER', label: 'User' }, { value: 'ADMIN', label: 'Admin' }]} />
        <FilterSelect label="Account type" value={s.accountType} onChange={(accountType) => update({ accountType })} options={[{ value: '', label: 'All types' }, { value: 'FREE', label: 'Free' }, { value: 'PREMIUM', label: 'Premium' }]} />
        <FilterSelect label="Status" value={s.status} onChange={(status) => update({ status })} options={[{ value: '', label: 'All statuses' }, { value: 'active', label: 'Active' }, { value: 'blocked', label: 'Blocked' }, { value: 'locked', label: 'Locked' }]} />
        <div className="flex items-end"><RefreshButton onClick={reload} loading={loading && Boolean(data)} /></div>
      </FilterBar>
      <DataTable caption="Users" columns={columns} rows={data ?? []} loading={loading} error={error} onRetry={reload}
        sort={{ key: s.sort, order: s.order }} onSort={(k) => update(nextSort({ key: s.sort, order: s.order }, k, k === 'createdAt' ? 'desc' : 'asc'))} />
      <TableFooter meta={meta} onPage={(page) => update({ page })} onLimit={(limit) => update({ limit })} />
    </>
  );
}
