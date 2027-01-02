import { useState } from 'react';
import { Download, Eye, Plus } from 'lucide-react';
import { Button, useToast } from '@/components/ui';
import { useAsync } from '@/hooks/useAsync';
import { auctionService } from '@/services/auctionService';
import { formatAuctionDate, formatINR } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useUrlState } from '../hooks/useUrlState';
import { ADMIN_PATHS } from '../config';
import { PageHeader, RecordLink, RefreshButton } from '../components/feedback';
import { DataTable, DateRangeFilter, FilterBar, FilterSelect, SearchInput, TableFooter, nextSort } from '../components/data';
import { AUCTION_STATUS_LABELS, AuctionStatusBadge, ListedBadge } from '../components/badges';
import { downloadCsv, stamp, toCsv } from '../utils/csv';

const DEFAULTS = { page: '1', limit: '25', q: '', status: 'all', listed: 'all', bank: '', city: '', category: '', from: '', to: '', sort: 'updatedAt', order: 'desc' };
const FILTER_KEYS = ['q', 'status', 'listed', 'bank', 'city', 'category', 'from', 'to'];
const STATUS_OPTIONS = [
  { value: 'all', label: 'All statuses' }, { value: 'upcoming', label: 'Upcoming' }, { value: 'live', label: 'Live' },
  { value: 'past', label: 'Completed' }, { value: 'tbc', label: 'Date TBC' },
];
const DEFAULT_ORDER = { id: 'desc', title: 'asc', bank: 'asc', city: 'asc', reservePrice: 'desc', auctionDate: 'desc', updatedAt: 'desc' };

export const AUCTION_CSV = [
  { header: 'Auction ID', value: (a) => a.id },
  { header: 'Property ID', value: (a) => a.propertyId },
  { header: 'Title', value: (a) => a.title },
  { header: 'Category', value: (a) => a.category?.name },
  { header: 'Bank', value: (a) => a.bankName },
  { header: 'City', value: (a) => a.city },
  { header: 'Reserve price (INR)', value: (a) => a.reservePrice },
  { header: 'EMD (INR)', value: (a) => a.emdAmount },
  { header: 'Auction date (IST)', value: (a) => a.auctionDate },
  { header: 'Status', value: (a) => AUCTION_STATUS_LABELS[a.status] ?? a.status },
  { header: 'Listed', value: (a) => (a.listed ? 'Yes' : 'No') },
];

export const auctionColumns = [
  { key: 'id', header: 'ID', sortKey: 'id', className: 'text-slate-500 tabular-nums', render: (a) => a.id },
  {
    key: 'title', header: 'Property', sortKey: 'title', className: 'min-w-56 max-w-xs',
    render: (a) => (
      <div className="min-w-0">
        <RecordLink to={ADMIN_PATHS.auction(a.id)} className="block truncate font-medium text-brand-950 hover:text-brand-700">{a.title}</RecordLink>
        <span className="text-xs text-slate-500">{a.propertyId}</span>
      </div>
    ),
  },
  { key: 'bank', header: 'Bank', sortKey: 'bank', className: 'min-w-36 max-w-48 truncate', render: (a) => a.bankName ?? <span className="text-slate-400">Not recorded</span> },
  { key: 'city', header: 'City', sortKey: 'city', className: 'whitespace-nowrap', render: (a) => a.city ?? '—' },
  { key: 'reserve', header: 'Reserve price', sortKey: 'reservePrice', align: 'right', className: 'whitespace-nowrap', render: (a) => formatINR(a.reservePrice) },
  { key: 'date', header: 'Auction date', sortKey: 'auctionDate', className: 'whitespace-nowrap', render: (a) => formatAuctionDate(a.auctionDate, false) },
  { key: 'status', header: 'Status', className: 'min-w-32', render: (a) => <div className="flex flex-wrap gap-1"><AuctionStatusBadge status={a.status} /><ListedBadge listed={a.listed} /></div> },
  {
    key: 'actions', header: 'View', align: 'right', sticky: 'right', className: 'w-px whitespace-nowrap',
    render: (a) => <RecordLink to={ADMIN_PATHS.auction(a.id)} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-brand-700 hover:bg-brand-50" aria-label={`View auction ${a.id}`}><Eye className="size-3.5" />View</RecordLink>,
  },
];

/** Filter options (banks, cities, categories) from the public read-only filters endpoint. */
export function useFilterOptions() {
  const { data } = useAsync(() => auctionService.filters().then((r) => r.data).catch(() => null), []);
  const opt = (list, all) => [{ value: '', label: all }, ...(list ?? []).map((o) => ({ value: o.value, label: `${o.label} (${o.count})` }))];
  return {
    banks: opt(data?.banks, 'All banks'),
    cities: opt(data?.cities, 'All cities'),
    categories: opt(data?.categories, 'All categories'),
  };
}

export default function Auctions() {
  const [s, update, reset] = useUrlState(DEFAULTS);
  const opts = useFilterOptions();
  const toast = useToast();
  const [exporting, setExporting] = useState(false);
  const validRange = !(s.from && s.to && s.from > s.to);
  const { data, meta, error, loading, reload } = useAdminQuery(
    () => (validRange ? adminService.auctions(s) : Promise.resolve({ data: [], meta: null })), [JSON.stringify(s)],
  );
  const active = FILTER_KEYS.filter((k) => s[k] !== DEFAULTS[k]).length;

  // Ensure a bank/city in the URL (e.g. from a dashboard link) shows even if it isn't in the option list.
  const withCurrent = (options, value) => (value && !options.some((o) => o.value === value) ? [...options, { value, label: value }] : options);

  async function exportAll() {
    setExporting(true);
    try {
      const rows = [];
      for (let page = 1; page <= 10; page++) {
        const res = await adminService.auctions({ ...s, page, limit: 100 });
        rows.push(...res.data);
        if (page >= res.meta.totalPages) break;
      }
      downloadCsv(`auctions-${stamp()}.csv`, toCsv(AUCTION_CSV, rows));
      toast.success(`Exported ${rows.length} auction${rows.length === 1 ? '' : 's'}${meta?.total > rows.length ? ` (first ${rows.length} of ${meta.total})` : ''}.`);
    } catch {
      toast.error("The export couldn't be completed. Please try again.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <>
      <PageHeader title="Auctions" description="Every auction in the database, including listings hidden from the public site. Read-only."
        actions={<>
          <RefreshButton onClick={reload} loading={loading && Boolean(data)} />
          <Button variant="outline" size="sm" icon={Download} onClick={exportAll} loading={exporting} disabled={!meta?.total}>Export CSV</Button>
          <Button variant="accent" size="sm" icon={Plus} to={ADMIN_PATHS.auctionNew}>New auction</Button>
        </>} />

      <FilterBar onReset={reset} active={active}>
        <SearchInput className="sm:col-span-2" label="Search auctions" placeholder="Title, ID, property ID, locality, bank…" minLength={2} value={s.q} onChange={(q) => update({ q })} />
        <FilterSelect label="Status" value={s.status} onChange={(status) => update({ status })} options={STATUS_OPTIONS} />
        <FilterSelect label="Visibility" value={s.listed} onChange={(listed) => update({ listed })} options={[{ value: 'all', label: 'Listed and unlisted' }, { value: 'active', label: 'Listed only' }, { value: 'inactive', label: 'Unlisted only' }]} />
        <FilterSelect label="Bank" value={s.bank} onChange={(bank) => update({ bank })} options={withCurrent(opts.banks, s.bank)} />
        <FilterSelect label="City" value={s.city} onChange={(city) => update({ city })} options={withCurrent(opts.cities, s.city)} />
        <FilterSelect label="Category" value={s.category} onChange={(category) => update({ category })} options={opts.categories} />
        <DateRangeFilter className="sm:col-span-2" from={s.from} to={s.to} onChange={(r) => update(r)} />
      </FilterBar>

      <DataTable
        caption="Auctions"
        stickyHeader
        columns={auctionColumns}
        rows={data ?? []}
        loading={loading}
        error={error}
        onRetry={reload}
        sort={{ key: s.sort, order: s.order }}
        onSort={(k) => update(nextSort({ key: s.sort, order: s.order }, k, DEFAULT_ORDER[k]))}
      />
      <TableFooter meta={meta} onPage={(page) => update({ page })} onLimit={(limit) => update({ limit })} />
      {meta?.total > 1000 && <p className="mt-2 text-xs text-slate-500">CSV export includes the first 1,000 matching rows. Narrow the filters to export a specific set.</p>}
    </>
  );
}
