import { Link } from 'react-router-dom';
import { Download } from 'lucide-react';
import { Button, FormAlert, useToast } from '@/components/ui';
import { formatCount, formatDate, formatINRCompact } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useUrlState } from '../hooks/useUrlState';
import { ADMIN_PATHS } from '../config';
import { PageHeader, RecordLink, RefreshButton } from '../components/feedback';
import { DataTable, FilterBar, FilterSelect, SearchInput, TableFooter, nextSort } from '../components/data';
import { downloadCsv, stamp, toCsv } from '../utils/csv';

const DEFAULTS = { page: '1', limit: '25', q: '', sort: 'total', order: 'desc' };
const auctionsFor = (bank, extra = {}) => `${ADMIN_PATHS.auctions}?${new URLSearchParams({ bank, ...extra })}`;

const columns = [
  { key: 'label', header: 'Bank', sortKey: 'name', render: (b) => <RecordLink to={ADMIN_PATHS.bank(b.key)} className="font-medium text-brand-950 hover:text-brand-700">{b.label}</RecordLink> },
  { key: 'total', header: 'Auctions', sortKey: 'total', align: 'right', render: (b) => formatCount(b.total) },
  { key: 'upcoming', header: 'Upcoming', sortKey: 'upcoming', align: 'right', render: (b) => (b.upcoming ? <Link to={auctionsFor(b.key, { status: 'upcoming' })} className="text-brand-700 hover:underline">{formatCount(b.upcoming)}</Link> : 0) },
  { key: 'completed', header: 'Completed', align: 'right', hideBelow: 'md', render: (b) => formatCount(b.completed) },
  { key: 'tbc', header: 'Date TBC', align: 'right', hideBelow: 'lg', render: (b) => formatCount(b.tbc) },
  { key: 'reserve', header: 'Total reserve', sortKey: 'reserve', align: 'right', hideBelow: 'sm', render: (b) => formatINRCompact(b.reserveTotal) },
  { key: 'next', header: 'Next auction', hideBelow: 'lg', className: 'whitespace-nowrap', render: (b) => (b.nextAuction ? formatDate(b.nextAuction) : '—') },
];

const CSV = [
  { header: 'Bank', value: (b) => b.label },
  { header: 'Auctions', value: (b) => b.total },
  { header: 'Upcoming', value: (b) => b.upcoming },
  { header: 'Live', value: (b) => b.live },
  { header: 'Completed', value: (b) => b.completed },
  { header: 'Date TBC', value: (b) => b.tbc },
  { header: 'Total reserve (INR, outliers excluded)', value: (b) => b.reserveTotal },
  { header: 'Next auction', value: (b) => b.nextAuction },
];

export default function Banks() {
  const [s, update, reset] = useUrlState(DEFAULTS);
  const toast = useToast();
  const { data, meta, error, loading, reload } = useAdminQuery(() => adminService.banks(s), [JSON.stringify(s)]);
  return (
    <>
      <PageHeader title="Banks" description="Banks named on auction listings, with their auction counts. Derived from the auctions table; there is no separate bank register."
        actions={<>
          <RefreshButton onClick={reload} loading={loading && Boolean(data)} />
          <Button variant="outline" size="sm" icon={Download} disabled={!data?.length}
            onClick={() => { downloadCsv(`banks-${stamp()}.csv`, toCsv(CSV, data)); toast.success(`Exported ${data.length} bank${data.length === 1 ? '' : 's'}.`); }}>Export page</Button>
        </>} />
      {meta?.withoutBank > 0 && (
        <FormAlert tone="info" className="mb-4">
          {formatCount(meta.withoutBank)} auctions have no bank recorded, so they aren&apos;t counted under any bank. Similar spellings of a bank name are merged.
        </FormAlert>
      )}
      <FilterBar onReset={reset} active={s.q ? 1 : 0}>
        <SearchInput className="sm:col-span-2" label="Search banks" placeholder="Bank name" value={s.q} onChange={(q) => update({ q })} />
        <FilterSelect label="Sort by" value={s.sort} onChange={(sort) => update({ sort, order: sort === 'name' ? 'asc' : 'desc' })}
          options={[{ value: 'total', label: 'Most auctions' }, { value: 'upcoming', label: 'Most upcoming' }, { value: 'reserve', label: 'Highest total reserve' }, { value: 'name', label: 'Name' }]} />
      </FilterBar>
      <DataTable caption="Banks" columns={columns} rows={data ?? []} rowKey={(b) => b.key} loading={loading} error={error} onRetry={reload}
        sort={{ key: s.sort, order: s.order }} onSort={(k) => update(nextSort({ key: s.sort, order: s.order }, k, k === 'name' ? 'asc' : 'desc'))} />
      <TableFooter meta={meta} onPage={(page) => update({ page })} onLimit={(limit) => update({ limit })} />
    </>
  );
}
