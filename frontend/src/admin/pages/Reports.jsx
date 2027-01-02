import { useState } from 'react';
import { Download } from 'lucide-react';
import { Button, useToast } from '@/components/ui';
import { cn, formatCount, formatDate, formatINR, formatINRCompact } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useUrlState } from '../hooks/useUrlState';
import { AdminError, LoadingBlock, PageHeader, Panel, RefreshButton } from '../components/feedback';
import { BarList, ChartCard, ColumnChart } from '../components/charts';
import { DataTable, DateRangeFilter, TableFooter } from '../components/data';
import { AUCTION_CSV, auctionColumns } from './Auctions';
import { downloadCsv, stamp, toCsv } from '../utils/csv';
import { fillMonthSeries } from '../utils/months';
import { PLAN_LABELS } from './Subscriptions';

const REPORTS = [
  { key: 'status', label: 'Status', group: 'status', title: 'Auction status report' },
  { key: 'bank', label: 'Banks', group: 'bank', title: 'Bank-wise report' },
  { key: 'city', label: 'Cities', group: 'city', title: 'City-wise report' },
  { key: 'category', label: 'Categories', group: 'category', title: 'Category report' },
  { key: 'month', label: 'Monthly', group: 'month', title: 'Auctions by month' },
  { key: 'upcoming', label: 'Upcoming auctions', list: 'upcoming', title: 'Upcoming auctions' },
  { key: 'completed', label: 'Completed auctions', list: 'past', title: 'Completed auctions' },
  { key: 'payments', label: 'Payments', special: 'payments', title: 'Checkout orders by month' },
  { key: 'plans', label: 'Plans', special: 'plans', title: 'Accounts by plan' },
];

const GROUP_CSV = [
  { header: 'Group', value: (r) => r.label },
  { header: 'Auctions', value: (r) => r.total },
  { header: 'Upcoming', value: (r) => r.upcoming },
  { header: 'Live', value: (r) => r.live },
  { header: 'Completed', value: (r) => r.completed },
  { header: 'Date TBC', value: (r) => r.tbc },
  { header: 'Unlisted', value: (r) => r.inactive },
  { header: 'Total reserve (INR, outliers excluded)', value: (r) => r.reserveTotal },
];

export default function Reports() {
  const [s, update] = useUrlState({ view: 'status', from: '', to: '', page: '1', limit: '25' });
  const report = REPORTS.find((r) => r.key === s.view) ?? REPORTS[0];
  const invalid = s.from && s.to && s.from > s.to;

  return (
    <>
      <PageHeader title="Reports" description="Auction figures grouped from the live database, with a date filter on the auction date. Exports contain exactly what is shown." />
      <div className="mb-4 flex flex-col gap-4 rounded-card border border-slate-200/80 bg-white p-4 shadow-card lg:flex-row lg:items-end lg:justify-between">
        <div role="tablist" aria-label="Report" className="flex flex-wrap gap-1.5">
          {REPORTS.map((r) => (
            <button key={r.key} type="button" role="tab" aria-selected={r.key === report.key} onClick={() => update({ view: r.key })}
              className={cn('rounded-lg px-3 py-1.5 text-sm font-medium', r.key === report.key ? 'bg-brand-900 text-white' : 'text-slate-600 hover:bg-slate-100')}>
              {r.label}
            </button>
          ))}
        </div>
        {!report.special && <DateRangeFilter from={s.from} to={s.to} onChange={(r) => update(r)} />}
      </div>
      <div role="tabpanel" aria-label={report.title}>
        {report.special === 'payments' ? <PaymentReport /> : report.special === 'plans' ? <PlanReport /> : invalid ? null : report.group ? <GroupReport report={report} from={s.from} to={s.to} /> : <ListReport report={report} s={s} update={update} />}
      </div>
    </>
  );
}

function rangeLabel(from, to) {
  if (!from && !to) return 'All auction dates';
  return `${from ? formatDate(from) : 'Start'} – ${to ? formatDate(to) : 'latest'}`;
}

function GroupReport({ report, from, to }) {
  const toast = useToast();
  const { data, error, loading, reload } = useAdminQuery(() => adminService.report({ groupBy: report.group, from, to }), [report.group, from, to]);
  if (error) return <AdminError error={error} onRetry={reload} />;
  if (loading) return <LoadingBlock rows={8} />;
  const rows = data.rows;
  const all = data.unassigned ? [...rows, data.unassigned] : rows;
  const columns = [
    { key: 'label', header: report.label === 'Monthly' ? 'Month' : report.label.replace(/s$/, ''), render: (r) => r.label },
    { key: 'total', header: 'Auctions', align: 'right', render: (r) => formatCount(r.total) },
    { key: 'upcoming', header: 'Upcoming', align: 'right', render: (r) => formatCount(r.upcoming) },
    { key: 'live', header: 'Live', align: 'right', hideBelow: 'lg', render: (r) => formatCount(r.live) },
    { key: 'completed', header: 'Completed', align: 'right', render: (r) => formatCount(r.completed) },
    { key: 'tbc', header: 'Date TBC', align: 'right', hideBelow: 'md', render: (r) => formatCount(r.tbc) },
    { key: 'reserve', header: 'Total reserve', align: 'right', hideBelow: 'sm', render: (r) => formatINRCompact(r.reserveTotal) },
  ];
  const chartRows = rows.slice(0, 15);
  return (
    <div className="space-y-6">
      <ChartCard title={report.title} description={`${rangeLabel(from, to)} · ${formatCount(data.totals.total)} auctions${rows.length > 15 && report.group !== 'month' ? ' · top 15 shown' : ''}`}
        empty={!data.totals.total}
        actions={<RefreshButton onClick={reload} />}
        table={{ columns: [{ key: 'label', header: 'Group' }, { key: 'total', header: 'Auctions', align: 'right', format: formatCount }], rows: all }}>
        {report.group === 'month'
          ? <ColumnChart data={rows.map((r) => ({ month: r.key, value: r.total }))} />
          : <BarList items={chartRows.map((r) => ({ key: r.key, label: r.label, value: r.total, hint: `${formatCount(r.upcoming)} upcoming` }))} />}
      </ChartCard>
      <Panel title="Breakdown" bodyClassName="p-0"
        actions={<Button size="sm" variant="outline" icon={Download} disabled={!all.length}
          onClick={() => {
            downloadCsv(`report-${report.key}-${from || 'start'}-${to || 'latest'}-${stamp()}.csv`, toCsv(GROUP_CSV, [...all, { ...data.totals, label: 'Total' }]));
            toast.success(`Exported ${all.length} row${all.length === 1 ? '' : 's'} and a total.`);
          }}>Export CSV</Button>}>
        <DataTable caption={report.title} columns={columns} rows={all} rowKey={(r) => r.key ?? 'unassigned'} />
        {all.length > 0 && (
          <p className="border-t border-slate-100 px-5 py-3 text-sm text-slate-600">
            <strong className="font-medium text-slate-900">Total:</strong> {formatCount(data.totals.total)} auctions · {formatCount(data.totals.upcoming)} upcoming · {formatCount(data.totals.completed)} completed · reserve {formatINRCompact(data.totals.reserveTotal)}
            {data.unassigned && <> · includes {formatCount(data.unassigned.total)} with no {report.group === 'month' ? 'date' : report.group} recorded</>}
          </p>
        )}
      </Panel>
      <p className="text-xs text-slate-500">Reserve totals leave out reserve prices above ₹1,000 Cr, which are treated as data-entry errors.</p>
    </div>
  );
}

function ListReport({ report, s, update }) {
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const params = { status: report.list, from: s.from, to: s.to, page: s.page, limit: s.limit, sort: 'auctionDate', order: report.list === 'upcoming' ? 'asc' : 'desc' };
  const { data, meta, error, loading, reload } = useAdminQuery(() => adminService.auctions(params), [JSON.stringify(params)]);

  async function exportAll() {
    setExporting(true);
    try {
      const rows = [];
      for (let page = 1; page <= 10; page++) {
        const res = await adminService.auctions({ ...params, page, limit: 100 });
        rows.push(...res.data);
        if (page >= res.meta.totalPages) break;
      }
      downloadCsv(`report-${report.key}-${stamp()}.csv`, toCsv(AUCTION_CSV, rows));
      toast.success(`Exported ${rows.length} auction${rows.length === 1 ? '' : 's'}.`);
    } catch {
      toast.error("The export couldn't be completed. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-slate-600">{rangeLabel(s.from, s.to)}{meta ? ` · ${formatCount(meta.total)} auctions` : ''}</p>
        <div className="flex gap-2">
          <RefreshButton onClick={reload} loading={loading && Boolean(data)} />
          <Button size="sm" variant="outline" icon={Download} onClick={exportAll} loading={exporting} disabled={!meta?.total}>Export CSV</Button>
        </div>
      </div>
      <DataTable caption={report.title} columns={auctionColumns} rows={data ?? []} loading={loading} error={error} onRetry={reload} />
      <TableFooter meta={meta} onPage={(page) => update({ page })} onLimit={(limit) => update({ limit })} />
      {meta?.total > 1000 && <p className="mt-2 text-xs text-slate-500">CSV export includes the first 1,000 rows.</p>}
    </>
  );
}

/** Checkout orders per month (GET /api/admin/payments/summary). Order value, not money received. */
function PaymentReport() {
  const toast = useToast();
  const { data, error, loading, reload } = useAdminQuery(() => adminService.paymentSummary(), []);
  if (error) return <AdminError error={error} onRetry={reload} />;
  if (loading) return <LoadingBlock rows={6} />;
  const columns = [
    { key: 'month', header: 'Month', render: (r) => r.month },
    { key: 'count', header: 'Orders', align: 'right', render: (r) => formatCount(r.count) },
    { key: 'amount', header: 'Order value', align: 'right', render: (r) => formatINR(r.amount) },
  ];
  return (
    <div className="space-y-6">
      <ChartCard title="Checkout orders by month" description={`${formatCount(data.total)} orders · ${formatCount(data.withPaymentId)} with a recorded gateway payment`} empty={!data.total}
        actions={<RefreshButton onClick={reload} />}
        table={{ columns: [{ key: 'month', header: 'Month' }, { key: 'count', header: 'Orders', align: 'right', format: formatCount }], rows: data.byMonth }}>
        <ColumnChart data={fillMonthSeries(data.byMonth)} valueLabel="orders" />
      </ChartCard>
      <Panel title="Breakdown" bodyClassName="p-0"
        actions={<Button size="sm" variant="outline" icon={Download} disabled={!data.byMonth.length} onClick={() => {
          downloadCsv(`report-payments-${stamp()}.csv`, toCsv([
            { header: 'Month', value: (r) => r.month }, { header: 'Orders', value: (r) => r.count }, { header: 'Order value (INR, not confirmed as paid)', value: (r) => r.amount },
          ], data.byMonth));
          toast.success(`Exported ${data.byMonth.length} months.`);
        }}>Export CSV</Button>}>
        <DataTable caption="Checkout orders by month" columns={columns} rows={data.byMonth} rowKey={(r) => r.month} />
        <p className="border-t border-slate-100 px-5 py-3 text-sm text-slate-600">
          <strong className="font-medium text-slate-900">Total:</strong> {formatCount(data.total)} orders · {formatINR(data.amount)} order value ·{' '}
          {data.byStatus.map((x) => `${formatCount(x.count)} ${x.status}`).join(', ')}
        </p>
      </Panel>
      <p className="text-xs text-slate-500">&quot;Order value&quot; is what each checkout asked for. Only a paid status or a recorded gateway payment shows money received.</p>
    </div>
  );
}

/** Accounts per plan (GET /api/admin/subscriptions). Counts only. */
function PlanReport() {
  const toast = useToast();
  const { data, error, loading, reload } = useAdminQuery(() => adminService.subscriptions(), []);
  if (error) return <AdminError error={error} onRetry={reload} />;
  if (loading) return <LoadingBlock rows={6} />;
  const rows = data.byType.map((t) => ({ ...t, label: PLAN_LABELS[t.type] ?? t.type }));
  const columns = [
    { key: 'label', header: 'Plan', render: (r) => r.label },
    { key: 'accounts', header: 'Accounts', align: 'right', render: (r) => formatCount(r.accounts) },
    { key: 'current', header: 'Expiry ahead', align: 'right', render: (r) => formatCount(r.current) },
    { key: 'soon', header: 'Expiring in 30 days', align: 'right', hideBelow: 'sm', render: (r) => formatCount(r.expiringSoon) },
    { key: 'expired', header: 'Expiry passed', align: 'right', render: (r) => formatCount(r.expired) },
    { key: 'none', header: 'No expiry date', align: 'right', hideBelow: 'md', render: (r) => formatCount(r.noExpiry) },
  ];
  return (
    <div className="space-y-6">
      <ChartCard title="Accounts by plan" description={`${formatCount(data.accounts)} Auctions2.0 members · Premium from paid orders on this site`} empty={!data.accounts}
        actions={<RefreshButton onClick={reload} />}
        table={{ columns: [{ key: 'label', header: 'Plan' }, { key: 'accounts', header: 'Accounts', align: 'right', format: formatCount }], rows }}>
        <BarList valueLabel="accounts" items={rows.map((r) => ({ key: r.type, label: r.label, value: r.accounts }))} />
      </ChartCard>
      <Panel title="Breakdown" bodyClassName="p-0"
        actions={<Button size="sm" variant="outline" icon={Download} onClick={() => {
          downloadCsv(`report-plans-${stamp()}.csv`, toCsv([
            { header: 'Plan', value: (r) => r.label }, { header: 'Accounts', value: (r) => r.accounts }, { header: 'Expiry ahead', value: (r) => r.current },
            { header: 'Expiring in 30 days', value: (r) => r.expiringSoon }, { header: 'Expiry passed', value: (r) => r.expired }, { header: 'No expiry date', value: (r) => r.noExpiry },
          ], rows));
          toast.success(`Exported ${rows.length} plans.`);
        }}>Export CSV</Button>}>
        <DataTable caption="Accounts by plan" columns={columns} rows={rows} rowKey={(r) => r.type} />
      </Panel>
    </div>
  );
}
