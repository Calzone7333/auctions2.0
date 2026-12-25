import { useParams } from 'react-router-dom';
import { CalendarClock, CheckCircle2, Gavel, IndianRupee } from 'lucide-react';
import { Button } from '@/components/ui';
import { formatCount, formatDate, formatINRCompact } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useUrlState } from '../hooks/useUrlState';
import { ADMIN_PATHS } from '../config';
import { AdminError, BackLink, PageHeader, Unavailable, useBackTo } from '../components/feedback';
import { StatCard } from '../components/charts';
import { DataTable, FilterSelect, TableFooter, nextSort } from '../components/data';
import { auctionColumns } from './Auctions';

const DEFAULTS = { page: '1', limit: '25', status: 'all', sort: 'auctionDate', order: 'desc' };
const DEFAULT_ORDER = { id: 'desc', title: 'asc', bank: 'asc', city: 'asc', reservePrice: 'desc', auctionDate: 'desc', updatedAt: 'desc' };

/**
 * One bank: its figures (from GET /api/admin/banks) and its auctions (GET /api/admin/auctions?bank=…).
 * There is no bank register in the database, so a "bank" is the name recorded on auction listings.
 */
export default function BankDetails() {
  const { bank } = useParams();
  const backTo = useBackTo(ADMIN_PATHS.banks);
  const [s, update] = useUrlState(DEFAULTS);
  const summary = useAdminQuery(() => adminService.banks({ q: bank, limit: 100 }), [bank]);
  const b = summary.data?.find((x) => x.key === bank) ?? null;
  const list = useAdminQuery(() => adminService.auctions({ ...s, bank }), [bank, JSON.stringify(s)]);
  const allAuctions = `${ADMIN_PATHS.auctions}?${new URLSearchParams({ bank })}`;

  return (
    <>
      <BackLink to={ADMIN_PATHS.banks}>All banks</BackLink>
      <PageHeader title={bank} crumbs={[{ label: 'Banks', to: backTo }]}
        description="Figures and auctions for this bank name as recorded on listings."
        actions={<Button size="sm" variant="outline" to={allAuctions}>Open in Auction Management</Button>} />

      {summary.error ? <AdminError error={summary.error} onRetry={summary.reload} />
        : !summary.loading && !b ? (
          <Unavailable title="Bank not found">No auction lists this bank name. It may have been renamed, or the address is wrong.</Unavailable>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard loading={summary.loading} icon={Gavel} label="Auctions" value={formatCount(b?.total)} hint={b ? `${formatCount(b.tbc)} with no date yet` : ' '} />
            <StatCard loading={summary.loading} icon={CalendarClock} label="Upcoming" value={formatCount(b?.upcoming)} hint={b?.nextAuction ? `Next on ${formatDate(b.nextAuction)}` : 'None scheduled'} />
            <StatCard loading={summary.loading} icon={CheckCircle2} tone="muted" label="Completed" value={formatCount(b?.completed)} />
            <StatCard loading={summary.loading} icon={IndianRupee} tone="accent" label="Total reserve" value={formatINRCompact(b?.reserveTotal)} hint="Reserve prices over ₹1,000 Cr excluded" />
          </div>
        )}

      <div className="mt-8 mb-3 flex flex-wrap items-end justify-between gap-3">
        <h2 className="text-lg">Auctions</h2>
        <FilterSelect className="w-48" label="Status" value={s.status} onChange={(status) => update({ status })}
          options={[{ value: 'all', label: 'All statuses' }, { value: 'upcoming', label: 'Upcoming' }, { value: 'live', label: 'Live' }, { value: 'past', label: 'Completed' }, { value: 'tbc', label: 'Date TBC' }]} />
      </div>
      <DataTable caption={`Auctions for ${bank}`} columns={auctionColumns.filter((c) => c.key !== 'bank')} rows={list.data ?? []}
        loading={list.loading} error={list.error} onRetry={list.reload}
        sort={{ key: s.sort, order: s.order }} onSort={(k) => update(nextSort({ key: s.sort, order: s.order }, k, DEFAULT_ORDER[k]))} />
      <TableFooter meta={list.meta} onPage={(page) => update({ page })} onLimit={(limit) => update({ limit })} />
    </>
  );
}
