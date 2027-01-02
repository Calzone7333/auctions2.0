import { Link } from 'react-router-dom';
import { Bookmark, CalendarClock, CalendarX2, CheckCircle2, Crown, FileText, Gavel, Landmark, Newspaper, Radio, Shapes, ShoppingCart, Users } from 'lucide-react';
import { formatCount, formatDate, formatINR, formatINRCompact } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useUrlState } from '../hooks/useUrlState';
import { ADMIN_PATHS } from '../config';
import { AdminError, LoadingBlock, PageHeader, Panel, RecordLink, RefreshButton } from '../components/feedback';
import { ActivityList, BarList, ChartCard, ColumnChart, StatCard } from '../components/charts';
import { DateRangeFilter } from '../components/data';
import { AuctionStatusBadge, ListedBadge } from '../components/badges';
import { SITE } from '@/config/site';

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // IST date
const addDays = (ymd, n) => new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const PRESETS = [
  { label: 'All time', range: () => ({ from: '', to: '' }) },
  { label: 'Last 90 days', range: () => ({ from: addDays(today(), -90), to: today() }) },
  { label: 'Next 30 days', range: () => ({ from: today(), to: addDays(today(), 30) }) },
  { label: 'This year', range: () => ({ from: `${today().slice(0, 4)}-01-01`, to: `${today().slice(0, 4)}-12-31` }) },
];

const auctionsLink = (params) => `${ADMIN_PATHS.auctions}?${new URLSearchParams(params)}`;

export default function Dashboard() {
  const [range, setRange] = useUrlState({ from: '', to: '' });
  const valid = !(range.from && range.to && range.from > range.to);
  const { data: d, error, loading, reload } = useAdminQuery(
    () => (valid ? adminService.dashboard(range) : Promise.resolve(null)), [range.from, range.to, valid],
  );
  const t = d?.totals;
  const ranged = Boolean(range.from || range.to);
  const rangeText = ranged ? `${range.from ? formatDate(range.from) : 'the start'} – ${range.to ? formatDate(range.to) : 'today'}` : 'all dates';

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`Live figures from the ${SITE.name} database. Headline numbers cover every auction row; charts follow the date filter.`}
        actions={<RefreshButton onClick={reload} loading={loading && Boolean(d)} />}
      />

      <div className="mb-6 flex flex-col gap-3 rounded-card border border-slate-200/80 bg-white p-4 shadow-card lg:flex-row lg:items-end lg:justify-between">
        <DateRangeFilter from={range.from} to={range.to} onChange={setRange} label="Charts: auction date" />
        <div className="flex flex-wrap gap-2" role="group" aria-label="Date presets">
          {PRESETS.map((p) => (
            <button key={p.label} type="button" onClick={() => setRange(p.range())}
              className="rounded-full border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-600 hover:border-brand-400 hover:bg-brand-50 hover:text-brand-900">
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {error ? <AdminError error={error} onRetry={reload} /> : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard loading={loading} icon={Gavel} label="Total auctions" value={formatCount(t?.auctions)} hint={t ? `${formatCount(t.inactive)} unlisted from the public site` : ' '} to={ADMIN_PATHS.auctions} />
            <StatCard loading={loading} icon={CalendarClock} label="Upcoming" value={formatCount(t?.upcoming)} hint="Auction date still ahead" to={auctionsLink({ status: 'upcoming', sort: 'auctionDate', order: 'asc' })} />
            <StatCard loading={loading} icon={Radio} tone="accent" label="Live now" value={formatCount(t?.live)} hint="Auction window open today" to={auctionsLink({ status: 'live' })} />
            <StatCard loading={loading} icon={CheckCircle2} tone="success" label="Completed" value={formatCount(t?.completed)} hint="Auction date has passed" to={auctionsLink({ status: 'past' })} />
            <StatCard loading={loading} icon={CalendarX2} tone="muted" label="Date to be confirmed" value={formatCount(t?.dateTbc)} hint="No auction date recorded" to={auctionsLink({ status: 'tbc' })} />
            <StatCard loading={loading} icon={Landmark} label="Banks" value={formatCount(t?.banks)} hint={t ? `${formatCount(t.withoutBank)} auctions have no bank recorded` : ' '} to={ADMIN_PATHS.banks} />
            <StatCard loading={loading} icon={Shapes} label="Categories in use" value={t ? (t.categoriesTotal ? `${t.categories} of ${t.categoriesTotal}` : formatCount(t.categories)) : '—'} hint="Grouped from property types" to={ADMIN_PATHS.categories} />
            <UsersCard loading={loading} users={d?.users} />
          </div>

          <PlatformSection />

          {/* lg: two columns (short cards span both); xl: three. Cards in a row share its height, so the short Status list is spread
              over its card and the long activity list scrolls inside its card instead of stretching the bank and city charts. */}
          <div className="mt-6 grid gap-6 lg:grid-cols-2 xl:grid-cols-3">
            <ChartCard className="lg:col-span-2" title="Auctions per month" description={`By auction date · ${d?.trend?.range ? `${formatDate(d.trend.range.from)} – ${formatDate(d.trend.range.to)}` : ''}`}
              loading={loading} empty={d && !d.trend.months.some((m) => m.total)}
              table={d && { columns: [{ key: 'month', header: 'Month' }, { key: 'total', header: 'Auctions', align: 'right', format: formatCount }, { key: 'upcoming', header: 'Upcoming', align: 'right', format: formatCount }, { key: 'completed', header: 'Completed', align: 'right', format: formatCount }], rows: d.trend.months }}>
              {d && <ColumnChart data={d.trend.months.map((m) => ({ month: m.month, value: m.total }))} current={today().slice(0, 7)} />}
            </ChartCard>

            <ChartCard className="flex flex-col lg:col-span-2 xl:col-span-1" bodyClassName="flex-1" title="Status" description={`Auctions by status · ${rangeText}`} loading={loading} empty={d && !d.statusDistribution.length}
              table={d && { columns: [{ key: 'label', header: 'Status' }, { key: 'count', header: 'Auctions', align: 'right', format: formatCount }], rows: d.statusDistribution }}>
              {d && <BarList className="flex h-full flex-col justify-between gap-3" items={d.statusDistribution.map((s) => ({ key: s.key, label: s.label, value: s.count, to: auctionsLink({ status: s.key === 'closed' ? 'past' : s.key }) }))} />}
            </ChartCard>

            <ChartCard title="Top banks" description={`Auctions per bank · ${rangeText}`} loading={loading} empty={d && !d.topBanks.length}
              table={d && { columns: [{ key: 'label', header: 'Bank' }, { key: 'total', header: 'Auctions', align: 'right', format: formatCount }, { key: 'upcoming', header: 'Upcoming', align: 'right', format: formatCount }], rows: d.topBanks }}
              actions={<Link to={ADMIN_PATHS.banks} className="text-xs font-medium text-brand-700 hover:text-brand-900">All banks</Link>}>
              {d && <BarList items={d.topBanks.map((b) => ({ key: b.key, label: b.label, value: b.total, hint: `${formatCount(b.upcoming)} upcoming`, to: ADMIN_PATHS.bank(b.key) }))} />}
            </ChartCard>

            <ChartCard title="Top cities" description={`Auctions per city · ${rangeText}`} loading={loading} empty={d && !d.topCities.length}
              table={d && { columns: [{ key: 'label', header: 'City' }, { key: 'total', header: 'Auctions', align: 'right', format: formatCount }, { key: 'upcoming', header: 'Upcoming', align: 'right', format: formatCount }], rows: d.topCities }}>
              {d && <BarList items={d.topCities.map((c) => ({ key: c.key, label: c.label, value: c.total, hint: `${formatCount(c.upcoming)} upcoming`, to: auctionsLink({ city: c.key }) }))} />}
            </ChartCard>

            <Panel className="flex flex-col lg:col-span-2 xl:col-span-1" bodyClassName="py-1 xl:min-h-72 xl:flex-1 xl:overflow-y-auto xl:overscroll-contain xl:[contain:size]"
              title="Recent auction activity" description="Most recently added or updated listings">
              {loading ? <LoadingBlock rows={5} /> : (
                <ActivityList items={d?.recentActivity} render={(a) => (
                  <li key={a.id} className="flex items-start justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <RecordLink to={ADMIN_PATHS.auction(a.id)} className="block truncate text-sm font-medium text-brand-950 hover:text-brand-700">{a.title}</RecordLink>
                      <p className="truncate text-xs text-slate-500">{[a.bankName, a.city, formatINRCompact(a.reservePrice)].filter(Boolean).join(' · ')}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <div className="flex gap-1"><AuctionStatusBadge status={a.status} /><ListedBadge listed={a.listed} /></div>
                      <p className="text-xs whitespace-nowrap text-slate-400">Updated {formatDate(a.updatedAt)}</p>
                    </div>
                  </li>
                )} />
              )}
            </Panel>
          </div>

          {d?.users?.available && d.users.registrations?.length > 0 && (
            <ChartCard className="mt-6" title="New user registrations" description="Accounts created per month (last 6 months). Counts only: no names or emails"
              table={{ columns: [{ key: 'month', header: 'Month' }, { key: 'count', header: 'New accounts', align: 'right', format: formatCount }], rows: d.users.registrations }}>
              <ColumnChart data={d.users.registrations.map((m) => ({ month: m.month, value: m.count }))} valueLabel="new accounts" height={160} />
            </ChartCard>
          )}
          {d && <p className="mt-6 text-xs text-slate-400">Generated {new Date(d.generatedAt).toLocaleString('en-IN')} · figures are cached for up to 2 minutes.</p>}
        </>
      )}
    </>
  );
}

function UsersCard({ loading, users }) {
  if (loading || users?.available) {
    return <StatCard loading={loading} icon={Users} label="Registered users" value={formatCount(users?.total)} hint={users ? `${formatCount(users.newLast30Days)} new in the last 30 days` : ' '} to={ADMIN_PATHS.users} />;
  }
  return <StatCard icon={Users} tone="muted" label="Registered users" value="Unavailable" hint={`Account counts: ${users?.reason ?? 'not available'}`} />;
}

/**
 * Customers, billing and content (GET /api/admin/platform). Counts only. Each figure is loaded on its own, so a missing
 * database permission hides that card, never the auction figures above.
 */
function PlatformSection() {
  const { data: p, loading } = useAdminQuery(() => adminService.platform(), []);
  if (!loading && !p) return null;
  const off = (part) => !loading && !part?.available;
  const pay = p?.payments;
  return (
    <section aria-labelledby="platform-heading" className="mt-6">
      <h2 id="platform-heading" className="mb-3 text-lg">Customers, billing and content</h2>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <StatCard loading={loading} icon={ShoppingCart} label="Checkouts started" to={ADMIN_PATHS.payments}
          value={off(pay) ? 'Unavailable' : formatCount(pay?.total)}
          hint={off(pay) ? pay?.reason : pay ? `${formatCount(pay.withPaymentId)} confirmed paid · ${formatINR(pay.amount)} order value` : ' '} />
        <StatCard loading={loading} icon={Crown} label="Premium accounts" to={ADMIN_PATHS.subscriptions}
          value={off(p?.plans) ? 'Unavailable' : formatCount(p?.plans?.premium?.accounts)}
          hint={off(p?.plans) ? p?.plans?.reason : p?.plans ? `${formatCount(p.plans.premium.expiringSoon)} expiring in 30 days` : ' '} />
        <StatCard loading={loading} icon={Bookmark} label="Saved auctions" to={ADMIN_PATHS.users}
          value={off(p?.saved) ? 'Unavailable' : formatCount(p?.saved?.total)}
          hint={p?.saved?.available ? `by ${formatCount(p.saved.accounts)} account${p.saved.accounts === 1 ? '' : 's'}` : ' '} />
        <StatCard loading={loading} icon={FileText} label="Auctions with notice files" to={ADMIN_PATHS.media}
          value={off(p?.media) ? 'Unavailable' : formatCount(p?.media?.withNoticeFiles)}
          hint={p?.media?.available ? `${formatCount(p.media.withoutPhoto)} auctions have no photo` : ' '} />
        <StatCard loading={loading} icon={Newspaper} tone="muted" label="Blog posts" to={ADMIN_PATHS.blogs}
          value={off(p?.blogs) ? 'Unavailable' : formatCount(p?.blogs?.total)} hint={p?.blogs?.available ? `${formatCount(p.blogs.featured)} featured` : ' '} />
      </div>
    </section>
  );
}
