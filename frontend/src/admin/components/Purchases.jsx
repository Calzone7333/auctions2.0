import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, Crown, FlaskConical, IndianRupee, RotateCcw } from 'lucide-react';
import { Badge, EmptyState } from '@/components/ui';
import { formatCount, formatDate, formatDateTime, formatINR } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { AdminError, RefreshButton } from './feedback';
import { ADMIN_PATHS } from '../config';
import { useCan } from '../context/AdminSessionContext';
import { StatCard } from './charts';
import { DataTable, FilterBar, FilterSelect, TableFooter } from './data';

const STATUS = {
  paid: ['success', 'Paid'], refunded: ['neutral', 'Refunded'], attempt_failed: ['danger', 'Failed'],
  created: ['warning', 'Not paid'], creating: ['neutral', 'Not started'], create_failed: ['neutral', 'Not started'],
};
export const ModeBadge = ({ mode }) => (mode === 'live' ? <Badge tone="success">LIVE</Badge> : <Badge tone="warning">TEST</Badge>);
const Id = ({ children }) => <span className="font-mono text-xs text-slate-600">{children ?? '—'}</span>;

/**
 * The buyer: an Auctions2.0 member (auctionhub_users.id), never an AuctionBank account. Links to that member's page
 * only for admins who may open the member directory (users:read); the server checks this again on the page.
 */
export function MemberRef({ id }) {
  const canOpen = useCan('users:read');
  if (id == null) return '—';
  const label = `Member #${id}`;
  return canOpen
    ? <Link to={ADMIN_PATHS.user(id)} className="font-medium text-brand-700 hover:text-brand-900">{label}</Link>
    : <span title="Auctions2.0 member id">{label}</span>;
}

const columns = [
  { key: 'createdAt', header: 'Created', className: 'whitespace-nowrap', render: (p) => formatDateTime(p.createdAt) },
  { key: 'mode', header: 'Mode', render: (p) => <ModeBadge mode={p.mode} /> },
  { key: 'status', header: 'Status', render: (p) => { const [tone, label] = STATUS[p.status] ?? ['neutral', p.status]; return <Badge tone={tone}>{label}</Badge>; } },
  { key: 'plan', header: 'Plan', render: (p) => p.plan },
  {
    key: 'amount', header: 'Amount', align: 'right', className: 'tabular-nums whitespace-nowrap',
    render: (p) => <>{formatINR(p.amount)}{p.refundedAmount > 0 && <span className="block text-xs text-slate-500">{formatINR(p.refundedAmount)} refunded</span>}</>,
  },
  { key: 'account', header: 'Member', hideBelow: 'sm', className: 'tabular-nums', render: (p) => <MemberRef id={p.accountId} /> },
  { key: 'access', header: 'Premium period', hideBelow: 'md', className: 'whitespace-nowrap', render: (p) => (p.accessEndsAt ? `${formatDate(p.accessStartsAt)} – ${formatDate(p.accessEndsAt)}` : '—') },
  { key: 'ids', header: 'Razorpay order / payment', hideBelow: 'lg', render: (p) => <><Id>{p.razorpayOrderId}</Id><br /><Id>{p.razorpayPaymentId}</Id></> },
];
const eventColumns = [
  { key: 'receivedAt', header: 'Received', className: 'whitespace-nowrap', render: (e) => formatDateTime(e.receivedAt) },
  { key: 'mode', header: 'Mode', render: (e) => <ModeBadge mode={e.mode} /> },
  { key: 'type', header: 'Event', render: (e) => e.type },
  { key: 'outcome', header: 'Result', render: (e) => <Badge tone={e.needsReview ? 'danger' : 'neutral'}>{e.outcome.replaceAll('_', ' ')}</Badge> },
  { key: 'ids', header: 'Razorpay order / payment', hideBelow: 'md', render: (e) => <><Id>{e.razorpayOrderId}</Id><br /><Id>{e.razorpayPaymentId}</Id></> },
];
const MODES = [{ value: '', label: 'Test and live' }, { value: 'live', label: 'Live only' }, { value: 'test', label: 'Test only' }];

/** Purchases made on this site, read-only (GET /api/admin/purchases*). Test payments are never part of revenue. */
export default function Purchases() {
  const [f, setF] = useState({ mode: '', status: '', page: 1, limit: 25 });
  const [ev, setEv] = useState({ review: 'true', page: 1, limit: 25 });
  const sum = useAdminQuery(() => adminService.purchaseSummary(), []);
  const list = useAdminQuery(() => adminService.purchases({ ...f, mode: f.mode || undefined, status: f.status || undefined }), [JSON.stringify(f)]);
  const events = useAdminQuery(() => adminService.purchaseEvents(ev), [JSON.stringify(ev)]);
  const s = sum.data;
  const review = s ? s.live.needsReview + s.test.needsReview : 0;

  if (sum.error) return <AdminError error={sum.error} onRetry={sum.reload} />;
  return (
    <section aria-labelledby="purchases">
      <h2 id="purchases" className="mb-3 text-lg">Purchases on this site</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard loading={sum.loading} icon={IndianRupee} tone="success" label="Live revenue after refunds" value={formatINR(s?.live.net)}
          hint={s ? `${formatCount(s.live.paid)} live payments, ${formatINR(s.live.refunds)} refunded` : ' '} />
        <StatCard loading={sum.loading} icon={Crown} label="Paying members now" value={formatCount(s?.live.activePremium)} hint="Live Premium periods running today" />
        <StatCard loading={sum.loading} icon={FlaskConical} tone="muted" label="Test payments (no real money)" value={formatCount(s?.test.paid)}
          hint={s ? `${formatINR(s.test.gross)} in Test Mode, never counted as revenue` : ' '} />
        <StatCard loading={sum.loading} icon={AlertTriangle} tone={review ? 'accent' : 'muted'} label="Needs review" value={s ? formatCount(review) : undefined} hint="Money and Premium don't match: check on Razorpay" />
      </div>
      <div className="mt-6">
        <FilterBar onReset={() => setF((x) => ({ ...x, mode: '', status: '', page: 1 }))} active={[f.mode, f.status].filter(Boolean).length}>
          <FilterSelect label="Mode" value={f.mode} onChange={(mode) => setF((x) => ({ ...x, mode, page: 1 }))} options={MODES} />
          <FilterSelect label="Purchase status" value={f.status} onChange={(status) => setF((x) => ({ ...x, status, page: 1 }))}
            options={[{ value: '', label: 'All statuses' }, ...['paid', 'refunded', 'attempt_failed', 'created'].map((v) => ({ value: v, label: STATUS[v][1] }))]} />
          <div className="flex items-end"><RefreshButton onClick={() => { sum.reload(); list.reload(); events.reload(); }} loading={list.loading && Boolean(list.data)} /></div>
        </FilterBar>
        <DataTable caption="Purchases" columns={columns} rows={list.data ?? []} loading={list.loading} error={list.error} onRetry={list.reload}
          empty={<EmptyState title="No purchases" description="Nothing has been bought on this site with these filters." />} />
        <TableFooter meta={list.meta} onPage={(page) => setF((x) => ({ ...x, page }))} onLimit={(limit) => setF((x) => ({ ...x, limit, page: 1 }))} />
      </div>
      <h3 className="mt-6 mb-3 flex items-center gap-2 text-base"><RotateCcw className="size-4 text-slate-400" />Messages from Razorpay</h3>
      <FilterBar onReset={() => setEv((x) => ({ ...x, review: 'true', page: 1 }))} active={ev.review === 'true' ? 0 : 1}>
        <FilterSelect label="Show messages" value={ev.review} onChange={(r) => setEv((x) => ({ ...x, review: r, page: 1 }))}
          options={[{ value: 'true', label: 'Needs review' }, { value: 'false', label: 'All' }]} />
      </FilterBar>
      <DataTable caption="Razorpay messages" columns={eventColumns} rows={events.data ?? []} loading={events.loading} error={events.error} onRetry={events.reload}
        empty={<EmptyState title={ev.review === 'true' ? 'Nothing needs review' : 'No messages yet'} description="Messages with a wrong signature are refused and not kept." />} />
      <TableFooter meta={events.meta} onPage={(page) => setEv((x) => ({ ...x, page }))} onLimit={(limit) => setEv((x) => ({ ...x, limit, page: 1 }))} />
      <p className="mt-3 text-xs text-slate-500">Refunds are made on the Razorpay Dashboard; a full refund ends the Premium period here by itself.</p>
    </section>
  );
}
