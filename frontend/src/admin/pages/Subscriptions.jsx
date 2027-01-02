import { CalendarClock, CalendarX2, Crown, Database, Plus, Timer, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatCount, formatDateTime } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { ADMIN_PATHS } from '../config';
import { AdminError, PageHeader, Panel, RefreshButton } from '../components/feedback';
import { BarList, ChartCard, ColumnChart, StatCard } from '../components/charts';
import { PreviewActionButton, PreviewNotice } from '../components/preview';
import { fillMonthSeries } from '../utils/months';

export const PLAN_LABELS = { PREMIUM: 'Premium', FREE: 'Free', NOT_SET: 'Not set' };

/**
 * Subscriptions, read-only (GET /api/admin/subscriptions). Auctions2.0 members (auctionhub_users) and their Premium
 * from this site's own paid orders (auctionhub_payment_orders). AuctionBank's plan figures are a SEPARATE system:
 * shown in their own panel, never added to these (owner decision 31 Dec 2026; the two systems' ids overlap).
 * Counts only: no account is named or listed here.
 */
export default function Subscriptions() {
  const { data: s, error, loading, reload } = useAdminQuery(() => adminService.subscriptions(), []);
  const free = s?.byType.find((t) => t.type === 'FREE');
  const bank = s?.auctionBank;

  return (
    <>
      <PageHeader title="Subscriptions" description="Auctions2.0 members and their Premium, from purchases made on this site. Counts only. AuctionBank's plans are a separate system and are shown separately below."
        actions={<>
          <RefreshButton onClick={reload} loading={loading && Boolean(s)} />
          <PreviewActionButton icon={Plus}>New plan</PreviewActionButton>
          <PreviewActionButton>Extend or end a plan</PreviewActionButton>
        </>} />

      {error ? <AdminError error={error} onRetry={reload} /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard loading={loading} icon={Crown} label="Premium members now" value={formatCount(s?.premium.current)} hint={s ? `of ${formatCount(s.accounts)} Auctions2.0 members` : ' '} />
            <StatCard loading={loading} icon={CalendarClock} tone="success" label="Members who have bought Premium" value={formatCount(s?.premium.accounts)} hint="Paid, not refunded" />
            <StatCard loading={loading} icon={Timer} tone="accent" label="Ending in 30 days" value={formatCount(s?.premium.expiringSoon)} hint="Running Premium periods" />
            <StatCard loading={loading} icon={CalendarX2} tone="muted" label="Premium ended" value={formatCount(s?.premium.expired)} hint="Bought before, no running period" />
            <StatCard loading={loading} icon={UserRound} label="Free members" value={formatCount(free?.accounts ?? 0)} />
            <StatCard loading={loading} icon={Database} tone="muted" label="Order modes counted" value={s ? s.modes.map((m) => m.toUpperCase()).join(' + ') : '—'} hint="TEST counts only while the site is in test mode" />
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            <ChartCard title="Members by plan" description="Premium = a running paid Auctions2.0 order" loading={loading} empty={s && !s.accounts}
              table={s && { columns: [{ key: 'label', header: 'Plan' }, { key: 'accounts', header: 'Members', align: 'right', format: formatCount }],
                rows: s.byType.map((t) => ({ label: PLAN_LABELS[t.type] ?? t.type, accounts: t.accounts })) }}>
              {s && <BarList valueLabel="members" items={s.byType.map((t) => ({ key: t.type, label: PLAN_LABELS[t.type] ?? t.type, value: t.accounts }))} />}
            </ChartCard>
            <ChartCard title="Premium end dates" description="Members with a paid period, by the month their latest period ends" loading={loading} empty={s && !s.expiryByMonth.length}
              table={s && { columns: [{ key: 'month', header: 'Month' }, { key: 'count', header: 'Members', align: 'right', format: formatCount }], rows: s.expiryByMonth }}>
              {s && <ColumnChart data={fillMonthSeries(s.expiryByMonth)} valueLabel="members" height={160} />}
            </ChartCard>
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            <Panel title="AuctionBank plans (separate system)" description="Read-only. Not Auctions2.0 members, and never carried over to them">
              {!bank ? null : !bank.available ? <p className="text-sm text-slate-500">AuctionBank figures aren&apos;t available ({bank.reason}).</p> : (
                <ul className="divide-y divide-slate-100 text-sm">
                  <li className="flex justify-between py-2"><span>AuctionBank accounts</span><span className="tabular-nums font-medium">{formatCount(bank.accounts)}</span></li>
                  {bank.byType.map((t) => (
                    <li key={t.type} className="flex justify-between py-2"><span>{PLAN_LABELS[t.type] ?? t.type}</span><span className="tabular-nums">{formatCount(t.accounts)}</span></li>
                  ))}
                </ul>
              )}
            </Panel>
            <Panel title="Where this comes from">
              <ul className="space-y-2 text-sm text-slate-600">
                <li className="flex gap-2"><Database className="mt-0.5 size-4 shrink-0 text-slate-400" />Members: <code className="text-xs">auctionhub_users</code> (Auctions2.0 sign-ups).</li>
                <li className="flex gap-2"><Database className="mt-0.5 size-4 shrink-0 text-slate-400" />Premium: paid, unrefunded <code className="text-xs">auctionhub_payment_orders</code>. Purchases are on the <Link to={ADMIN_PATHS.payments} className="font-medium text-brand-700 hover:text-brand-900">Payments</Link> page.</li>
                <li className="flex gap-2"><Database className="mt-0.5 size-4 shrink-0 text-slate-400" />AuctionBank Premium is not carried over: the two systems are kept separate.</li>
              </ul>
              {s && <p className="mt-3 text-xs text-slate-400">As of {formatDateTime(s.asOf)}</p>}
            </Panel>
          </div>

          <div className="mt-6">
            <PreviewNotice title="Plan management: coming after approval">
              Extending or ending a member&apos;s Premium needs a write permission that hasn&apos;t been approved. Prices are edited on the Pricing page. Nothing on this page changes any account.
            </PreviewNotice>
          </div>
        </>
      )}
    </>
  );
}
