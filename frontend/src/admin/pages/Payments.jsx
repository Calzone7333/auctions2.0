import { useState } from 'react';
import { AlertTriangle, BadgeCheck, CircleDashed, Download, IndianRupee, RotateCcw, ShoppingCart, UserCheck } from 'lucide-react';
import { Badge, Button, EmptyState, useToast } from '@/components/ui';
import { formatCount, formatDate, formatDateTime, formatINR } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useUrlState } from '../hooks/useUrlState';
import { AdminError, PageHeader, Panel, RefreshButton } from '../components/feedback';
import { BarList, ChartCard, ColumnChart, StatCard } from '../components/charts';
import { DataTable, DateRangeFilter, FilterBar, FilterSelect, TableFooter, nextSort } from '../components/data';
import { PreviewActionButton } from '../components/preview';
import Purchases from '../components/Purchases';
import { downloadCsv, stamp, toCsv } from '../utils/csv';
import { fillMonthSeries } from '../utils/months';

const DEFAULTS = { page: '1', limit: '25', status: '', from: '', to: '', sort: 'createdAt', order: 'desc' };
const FILTER_KEYS = ['status', 'from', 'to'];
const STATUS_TEXT = { created: 'Order created', paid: 'Paid', captured: 'Captured', authorized: 'Authorised', failed: 'Failed', refunded: 'Refunded' };
const statusLabel = (s) => STATUS_TEXT[s] ?? (s ? s[0].toUpperCase() + s.slice(1) : 'Unknown');
const STATUS_TONE = { paid: 'success', captured: 'success', failed: 'danger', refunded: 'neutral', created: 'warning' };
export const PaymentStatusBadge = ({ status }) => <Badge tone={STATUS_TONE[status] ?? 'neutral'}>{statusLabel(status)}</Badge>;

const columns = [
  { key: 'id', header: '#', sortKey: null, className: 'tabular-nums text-slate-500', render: (p) => p.id },
  { key: 'createdAt', header: 'Created', sortKey: 'createdAt', className: 'whitespace-nowrap', render: (p) => (p.createdAt ? formatDateTime(p.createdAt) : '—') },
  { key: 'amount', header: 'Order value', sortKey: 'amount', align: 'right', className: 'tabular-nums whitespace-nowrap', render: (p) => `${formatINR(p.amount)}${p.currency && p.currency !== 'INR' ? ` ${p.currency}` : ''}` },
  { key: 'status', header: 'Status', render: (p) => <PaymentStatusBadge status={p.status} /> },
  {
    key: 'gateway', header: 'Gateway payment', hideBelow: 'md',
    render: (p) => (p.gatewayPaymentRecorded ? <Badge tone="success">Recorded</Badge> : <span className="text-slate-500">Not recorded</span>),
  },
  { key: 'order', header: 'Order ref.', hideBelow: 'lg', className: 'font-mono text-xs text-slate-500', render: (p) => p.orderRef ?? '—' },
  { key: 'description', header: 'Description', hideBelow: 'lg', className: 'max-w-64 truncate text-slate-600', render: (p) => p.description ?? '—' },
  { key: 'account', header: 'Account', hideBelow: 'sm', render: (p) => (p.linkedAccount ? 'Linked' : <span className="text-slate-500">None</span>) },
];

const CSV = [
  { header: 'Payment #', value: (p) => p.id },
  { header: 'Created', value: (p) => p.createdAt },
  { header: 'Order value (INR, not confirmed as paid)', value: (p) => p.amount },
  { header: 'Currency', value: (p) => p.currency },
  { header: 'Status (as stored)', value: (p) => p.status },
  { header: 'Gateway payment recorded', value: (p) => (p.gatewayPaymentRecorded ? 'yes' : 'no') },
  { header: 'Order ref. (last 4)', value: (p) => p.orderRef },
  { header: 'Description', value: (p) => p.description },
  { header: 'Linked to an account', value: (p) => (p.linkedAccount ? 'yes' : 'no') },
];

/**
 * Payments, read-only (GET /api/admin/payments*). Rows carry no customer name, email, phone or account id; the gateway
 * order id is cut to its last 4 characters. "Order value" is what a checkout asked for, not money received: only a
 * recorded gateway payment id (or a paid/captured status) would show that.
 */
export default function Payments() {
  const { data: sum, error: sumError, loading: sumLoading, reload: reloadSum } = useAdminQuery(() => adminService.paymentSummary(), []);
  const paid = sum ? sum.byStatus.filter((s) => ['paid', 'captured'].includes(s.status)).reduce((t, s) => t + s.count, 0) : null;
  const confirmed = sum ? Math.max(paid, sum.withPaymentId) : null;

  return (
    <>
      <PageHeader title="Payments" description="Purchases by Auctions2.0 members on this site, then AuctionBank's orders (a separate system). Read-only; customer names, emails and phone numbers are never loaded."
        actions={<>
          <RefreshButton onClick={reloadSum} loading={sumLoading && Boolean(sum)} />
          <PreviewActionButton icon={RotateCcw}>Refund</PreviewActionButton>
          <PreviewActionButton>Reconcile with gateway</PreviewActionButton>
        </>} />

      <Purchases />

      <h2 className="mt-10 mb-1 text-lg">AuctionBank orders (separate system)</h2>
      <p className="mb-3 text-sm text-slate-600">From AuctionBank&apos;s payments table. Not part of this site&apos;s revenue, never linked to an Auctions2.0 member, and not accepted as Premium here.</p>
      {sumError ? <AdminError error={sumError} onRetry={reloadSum} /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard loading={sumLoading} icon={ShoppingCart} label="Checkouts started" value={formatCount(sum?.total)}
              hint={sum?.first ? `${formatDate(sum.first)} – ${formatDate(sum.last)}` : ' '} />
            <StatCard loading={sumLoading} icon={confirmed ? BadgeCheck : CircleDashed} tone={confirmed ? 'success' : 'muted'} label="Confirmed paid" value={formatCount(confirmed)}
              hint="Paid/captured status or a recorded gateway payment id" />
            <StatCard loading={sumLoading} icon={IndianRupee} tone="accent" label="Order value" value={formatINR(sum?.amount)}
              hint={confirmed ? 'All orders, paid or not' : 'Unpaid: no order is confirmed as paid'} />
            <StatCard loading={sumLoading} icon={UserCheck} label="AuctionBank accounts with orders" value={formatCount(sum?.linkedAccounts)} hint="Counted, never named" />
          </div>

          {sum && sum.total > 0 && confirmed === 0 && (
            <div role="note" className="mt-4 flex gap-3 rounded-card border border-warning-600/30 bg-warning-50 p-4 text-sm text-brand-950">
              <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
              <p>
                Every one of the {formatCount(sum.total)} orders is still in status <strong>&quot;{sum.byStatus.map((s) => s.status).join('", "')}&quot;</strong> and none has a gateway
                payment id. A Razorpay order is &quot;created&quot; when checkout opens, so these figures show checkouts started, not money received.
                How payments are confirmed needs checking with the other application&apos;s owner before any revenue is reported.
              </p>
            </div>
          )}

          <div className="mt-6 grid gap-6 xl:grid-cols-3">
            <ChartCard className="xl:col-span-2" title="Orders per month" description="By order creation date" loading={sumLoading} empty={sum && !sum.byMonth.length}
              table={sum && { columns: [{ key: 'month', header: 'Month' }, { key: 'count', header: 'Orders', align: 'right', format: formatCount }, { key: 'amount', header: 'Order value', align: 'right', format: formatINR }], rows: sum.byMonth }}>
              {sum && <ColumnChart data={fillMonthSeries(sum.byMonth, 'count')} valueLabel="orders" />}
            </ChartCard>
            <div className="space-y-6">
              <ChartCard title="By status" description="As stored in the payments table" loading={sumLoading} empty={sum && !sum.byStatus.length}
                table={sum && { columns: [{ key: 'status', header: 'Status' }, { key: 'count', header: 'Orders', align: 'right', format: formatCount }], rows: sum.byStatus }}>
                {sum && <BarList valueLabel="orders" items={sum.byStatus.map((s) => ({ key: s.status, label: statusLabel(s.status), value: s.count, hint: formatINR(s.amount) }))} />}
              </ChartCard>
              <Panel title="Order amounts" description="Each distinct amount and how many orders used it">
                {sumLoading ? null : (
                  <ul className="divide-y divide-slate-100 text-sm">
                    {sum?.pricePoints.map((p) => (
                      <li key={`${p.amount}-${p.currency}`} className="flex justify-between py-2">
                        <span className="font-medium tabular-nums">{formatINR(p.amount)}{p.currency && p.currency !== 'INR' ? ` ${p.currency}` : ''}</span>
                        <span className="text-slate-600">{formatCount(p.count)} order{p.count === 1 ? '' : 's'}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
            </div>
          </div>
        </>
      )}

      <h2 className="mt-8 mb-3 text-lg">Transactions</h2>
      <PaymentTable statuses={sum?.byStatus.map((s) => s.status) ?? []} />
      <p className="mt-3 text-xs text-slate-500">Amounts are stored in paise (Razorpay&apos;s smallest unit) and shown in rupees. Order references show only the last 4 characters.</p>
    </>
  );
}

function PaymentTable({ statuses }) {
  const toast = useToast();
  const [s, update, reset] = useUrlState(DEFAULTS);
  const invalid = s.from && s.to && s.from > s.to;
  const { data, meta, error, loading, reload } = useAdminQuery(() => (invalid ? Promise.resolve(null) : adminService.payments(s)), [JSON.stringify(s)]);
  const [exporting, setExporting] = useState(false);

  async function exportAll() {
    setExporting(true);
    try {
      const rows = [];
      for (let page = 1; page <= 10; page++) {
        const res = await adminService.payments({ ...s, page, limit: 100 });
        rows.push(...res.data);
        if (page >= res.meta.totalPages) break;
      }
      downloadCsv(`payments-${stamp()}.csv`, toCsv(CSV, rows));
      toast.success(`Exported ${rows.length} payment${rows.length === 1 ? '' : 's'}.`);
    } catch {
      toast.error("The export couldn't be completed. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <FilterBar onReset={reset} active={FILTER_KEYS.filter((k) => s[k] !== DEFAULTS[k]).length}>
        <FilterSelect label="Status" value={s.status} onChange={(status) => update({ status })}
          options={[{ value: '', label: 'All statuses' }, ...statuses.map((v) => ({ value: v, label: statusLabel(v) }))]} />
        <DateRangeFilter className="sm:col-span-2" label="Created" from={s.from} to={s.to} onChange={(r) => update(r)} />
        <div className="flex items-end gap-2">
          <RefreshButton onClick={reload} loading={loading && Boolean(data)} />
          <Button size="sm" variant="outline" icon={Download} onClick={exportAll} loading={exporting} disabled={!meta?.total}>Export CSV</Button>
        </div>
      </FilterBar>
      <DataTable caption="Payments" columns={columns} rows={data ?? []} loading={loading} error={error} onRetry={reload}
        sort={{ key: s.sort, order: s.order }} onSort={(k) => update(nextSort({ key: s.sort, order: s.order }, k, 'desc'))}
        empty={<EmptyState title="No payments match" description="Try another status or date range." />} />
      <TableFooter meta={meta} onPage={(page) => update({ page })} onLimit={(limit) => update({ limit })} />
    </>
  );
}
