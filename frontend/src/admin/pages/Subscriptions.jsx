import { CalendarClock, CalendarX2, Crown, Database, Plus, Timer, UserRound } from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatCount, formatDateTime, formatINR } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { ADMIN_PATHS } from '../config';
import { AdminError, PageHeader, Panel, RefreshButton } from '../components/feedback';
import { BarList, ChartCard, ColumnChart, StatCard } from '../components/charts';
import { PreviewActionButton, PreviewNotice } from '../components/preview';
import { fillMonthSeries } from '../utils/months';

export const PLAN_LABELS = { PREMIUM: 'Premium', FREE: 'Free', NOT_SET: 'Not set' };

/**
 * Subscriptions, read-only (GET /api/admin/subscriptions). These are the other application's
 * plans; purchases made here are on the Payments page. A "subscription" is users.account_type (FREE / PREMIUM / empty) plus users.plan_expiry_date.
 * Counts only: no account is named or listed here.
 */
export default function Subscriptions() {
  const { data: s, error, loading, reload } = useAdminQuery(() => adminService.subscriptions(), []);
  const { data: pay } = useAdminQuery(() => adminService.paymentSummary().catch(() => null), []);
  const free = s?.byType.find((t) => t.type === 'FREE');
  const notSet = s?.byType.find((t) => t.type === 'NOT_SET');

  return (
    <>
      <PageHeader title="Subscriptions" description="Plan status stored on each account by the other application. Counts only. This site accepts it only for accounts a person has verified; purchases made here are on the Payments page."
        actions={<>
          <RefreshButton onClick={reload} loading={loading && Boolean(s)} />
          <PreviewActionButton icon={Plus}>New plan</PreviewActionButton>
          <PreviewActionButton>Extend or end a plan</PreviewActionButton>
        </>} />

      {error ? <AdminError error={error} onRetry={reload} /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <StatCard loading={loading} icon={Crown} label="Premium accounts" value={formatCount(s?.premium.accounts)} hint={s ? `of ${formatCount(s.accounts)} accounts` : ' '} />
            <StatCard loading={loading} icon={CalendarClock} tone="success" label="Premium, expiry ahead" value={formatCount(s?.premium.current)} hint="Plan expiry date is in the future" />
            <StatCard loading={loading} icon={Timer} tone="accent" label="Expiring in 30 days" value={formatCount(s?.premium.expiringSoon)} hint="Premium accounts" />
            <StatCard loading={loading} icon={CalendarX2} tone="muted" label="Premium, expiry passed" value={formatCount(s?.premium.expired)} hint="Still marked Premium" />
            <StatCard loading={loading} icon={UserRound} label="Free accounts" value={formatCount(free?.accounts ?? 0)} />
            <StatCard loading={loading} icon={UserRound} tone="muted" label="Account type not set" value={formatCount(notSet?.accounts ?? 0)} hint="Empty account type: shown as Not set, not as Free" />
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            <ChartCard title="Accounts by plan" description="users.account_type" loading={loading} empty={s && !s.accounts}
              table={s && { columns: [{ key: 'label', header: 'Plan' }, { key: 'accounts', header: 'Accounts', align: 'right', format: formatCount }, { key: 'current', header: 'Expiry ahead', align: 'right', format: formatCount }, { key: 'expired', header: 'Expiry passed', align: 'right', format: formatCount }], rows: s.byType.map((t) => ({ ...t, label: PLAN_LABELS[t.type] ?? t.type })) }}>
              {s && <BarList valueLabel="accounts" items={s.byType.map((t) => ({ key: t.type, label: PLAN_LABELS[t.type] ?? t.type, value: t.accounts, hint: t.noExpiry === t.accounts ? 'no expiry date' : `${formatCount(t.current)} with expiry ahead` }))} />}
            </ChartCard>
            <ChartCard title="Plan expiry dates" description="Accounts with a plan expiry date, by month" loading={loading} empty={s && !s.expiryByMonth.length}
              table={s && { columns: [{ key: 'month', header: 'Month' }, { key: 'count', header: 'Accounts', align: 'right', format: formatCount }], rows: s.expiryByMonth }}>
              {s && <ColumnChart data={fillMonthSeries(s.expiryByMonth)} valueLabel="accounts" height={160} />}
            </ChartCard>
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            <Panel title="Prices seen in checkout orders" description="Distinct order amounts in the payments table. Not a published price list">
              {!pay ? <p className="text-sm text-slate-500">Payment figures aren&apos;t available.</p> : (
                <>
                  <ul className="divide-y divide-slate-100 text-sm">
                    {pay.pricePoints.map((p) => (
                      <li key={`${p.amount}-${p.currency}`} className="flex justify-between py-2">
                        <span className="font-medium tabular-nums">{formatINR(p.amount)}</span>
                        <span className="text-slate-600">{formatCount(p.count)} order{p.count === 1 ? '' : 's'}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-xs text-slate-500">
                    {formatCount(pay.total)} checkouts, {formatCount(pay.withPaymentId)} with a recorded gateway payment. <Link to={ADMIN_PATHS.payments} className="font-medium text-brand-700 hover:text-brand-900">See payments</Link>
                  </p>
                </>
              )}
            </Panel>
            <Panel title="Where this comes from">
              <ul className="space-y-2 text-sm text-slate-600">
                <li className="flex gap-2"><Database className="mt-0.5 size-4 shrink-0 text-slate-400" />Plan: <code className="text-xs">users.account_type</code> (FREE, PREMIUM or empty).</li>
                <li className="flex gap-2"><Database className="mt-0.5 size-4 shrink-0 text-slate-400" />Expiry: <code className="text-xs">users.plan_expiry_date</code>.</li>
                <li className="flex gap-2"><Database className="mt-0.5 size-4 shrink-0 text-slate-400" />The other application keeps no plan history, so start dates, renewals and plan names can&apos;t be shown.</li>
              </ul>
              {s && <p className="mt-3 text-xs text-slate-400">As of {formatDateTime(s.asOf)}</p>}
            </Panel>
          </div>

          <div className="mt-6">
            <PreviewNotice title="Plan management: coming after approval">
              Creating plans, setting prices and extending or ending an account&apos;s plan need new plan tables and a write permission,
              both waiting for the owner&apos;s decision (backend/docs/admin-management-plan.md §2.4). Nothing on this page changes any account.
            </PreviewNotice>
          </div>
        </>
      )}
    </>
  );
}
