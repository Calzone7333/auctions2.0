import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { SlidersHorizontal, SearchX } from 'lucide-react';
import { auctionService } from '@/services/auctionService';
import { PATHS } from '@/config/site';
import { budgetToRange, SORT_OPTIONS, STATUS_TABS } from '@/data/categories';
import { normalizeSubtypes } from '@/config/taxonomy';
import { useAuth } from '@/context/AuthContext';
import { useAsync } from '@/hooks/useAsync';
import { cn, formatCount } from '@/utils/format';
import { Button, Card, EmptyState, Pagination, Select } from '@/components/ui';
import AuctionGrid from './AuctionGrid';
import AuctionFilters from './AuctionFilters';

const FILTER_KEYS = ['q', 'category', 'subtype', 'city', 'bank', 'minPrice', 'maxPrice', 'from', 'to', 'possession'];
const PAGE_SIZE = 12;

/** Reads filters from the URL. `budget=min-max` (from the homepage search) becomes minPrice/maxPrice. */
function readParams(sp) {
  const v = Object.fromEntries(FILTER_KEYS.map((k) => [k, sp.get(k) ?? '']));
  if (sp.get('budget') && !v.minPrice && !v.maxPrice) Object.assign(v, budgetToRange(sp.get('budget')));
  if (v.q.trim().length < 2) v.q = '';
  v.subtype = normalizeSubtypes(v.subtype); // unknown values in a hand-edited URL are dropped, not sent (API → 400)
  const page = Number.parseInt(sp.get('page') ?? '1', 10);
  return { ...v, sort: sp.get('sort') ?? '', status: sp.get('status') ?? '', page: Number.isFinite(page) && page > 0 ? page : 1 };
}

/**
 * Listing page body: status tabs, filters, sort, results and pagination, all kept in the URL.
 * @param fixedStatus  'upcoming' | 'past' | undefined; when set, the status tabs are hidden
 * @param fixedFilters e.g. { category: 'vehicles' }: always applied, hidden from the filter panel
 * @param defaultStatus status used on /auctions when the URL doesn't name one
 * @param toolbar       optional content above the results (e.g. category chips)
 */
export default function AuctionBrowser({ fixedStatus, fixedFilters = {}, defaultStatus = 'upcoming', emptyText, toolbar }) {
  const [sp, setSp] = useSearchParams();
  const values = { ...readParams(sp), ...fixedFilters };
  const status = fixedStatus ?? (STATUS_TABS.some((t) => t.value === values.status) ? values.status : defaultStatus);
  const [showFilters, setShowFilters] = useState(false);
  const resultsTop = useRef(null);

  const query = useMemo(() => ({
    ...Object.fromEntries(FILTER_KEYS.map((k) => [k, values[k]])),
    status, sort: values.sort, page: values.page, limit: PAGE_SIZE,
  }), [sp.toString(), status, JSON.stringify(fixedFilters)]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = JSON.stringify(query);

  const user = useAuth()?.user;
  const premium = user?.accountType === 'PREMIUM';
  // Past auctions' prices and dates are Premium: members get the same page from the signed-in endpoint.
  const list = useAsync(async () => {
    if (premium && (status === 'past' || status === 'all' || query.q)) {
      const r = await auctionService.members(query).catch(() => null); // refused (e.g. just expired) → the public list
      if (r) return r;
    }
    return auctionService.list(query);
  }, [key, premium]);
  const opts = useAsync(() => auctionService.filters(), []);

  // Residential subtype counts that follow the current tab and filters (not all-time totals).
  const showSubtypes = values.category === 'residential' || !!values.subtype;
  const facetKey = showSubtypes ? JSON.stringify({ ...query, page: '', limit: '', sort: '', subtype: '' }) : '';
  const facets = useAsync(() => (facetKey ? auctionService.facets(query) : Promise.resolve(null)), [facetKey]);
  const liveSubtypeCounts = facets.error ? null : facets.data?.data?.residentialSubtypes ?? null;

  const update = (patch, { keepPage = false } = {}) => {
    // Residential subtypes only make sense inside Residential: leaving it drops them.
    if ('category' in patch && patch.category !== 'residential') patch = { ...patch, subtype: '' };
    const next = new URLSearchParams(sp);
    next.delete('budget');
    for (const [k, v] of Object.entries(patch)) (v === '' || v == null ? next.delete(k) : next.set(k, String(v)));
    if (!keepPage) next.delete('page');
    setSp(next, { replace: false });
  };
  const clearFilters = () => {
    const next = new URLSearchParams();
    if (!fixedStatus && sp.get('status')) next.set('status', sp.get('status'));
    if (sp.get('sort')) next.set('sort', sp.get('sort'));
    setSp(next);
  };
  const activeCount = FILTER_KEYS.filter((k) => values[k] && k !== 'maxPrice' && !(k in fixedFilters)).length
    + (values.maxPrice && !values.minPrice ? 1 : 0);

  // Back to the top of the results when the page changes (not on first render).
  const firstRender = useRef(true);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    resultsTop.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [values.page]);

  const meta = list.data?.meta;
  const items = list.data?.data;
  const from = meta && meta.total ? (meta.page - 1) * meta.limit + 1 : 0;
  const to = meta ? Math.min(meta.page * meta.limit, meta.total) : 0;
  const outOfRange = meta && meta.total > 0 && items?.length === 0;

  return (
    <div className="container-page grid gap-8 py-10 lg:grid-cols-[280px_1fr]">
      <aside>
        <Button type="button" variant="outline" icon={SlidersHorizontal} className="w-full lg:hidden" aria-expanded={showFilters} onClick={() => setShowFilters((s) => !s)}>
          {showFilters ? 'Hide filters' : `Filters${activeCount ? ` (${activeCount})` : ''}`}
        </Button>
        <Card className={cn('mt-4 p-5 lg:sticky lg:top-24 lg:mt-0 lg:block', showFilters ? 'block' : 'hidden')}>
          <h2 className="mb-4 text-base">Filter auctions</h2>
          <AuctionFilters
            values={values} options={opts.data?.data} onChange={(p) => update(p)} onClear={clearFilters} activeCount={activeCount} hide={Object.keys(fixedFilters)}
            showSubtypes={showSubtypes} subtypeCounts={liveSubtypeCounts}
          />
        </Card>
      </aside>

      <section ref={resultsTop} className="min-w-0 scroll-mt-32" aria-label="Auction results">
        {toolbar}
        {!fixedStatus && (
          <div role="tablist" aria-label="Auction status" className="mb-5 flex gap-1 overflow-x-auto rounded-xl border border-line bg-surface p-1 shadow-card">
            {STATUS_TABS.map((t) => (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={status === t.value}
                onClick={() => update({ status: t.value === defaultStatus ? '' : t.value })}
                className={cn('shrink-0 rounded-lg px-4 py-2 text-sm font-medium transition-all duration-200', status === t.value ? 'bg-brand-900 text-white shadow-sm dark:bg-brand-500' : 'text-slate-600 hover:bg-surface-2 hover:text-brand-950')}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}

        <div className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-slate-600" aria-live="polite">
            {list.loading ? 'Loading auctions…' : meta ? (meta.total ? <>Showing <strong>{formatCount(from)}–{formatCount(to)}</strong> of <strong>{formatCount(meta.total)}</strong> auctions</> : 'No matching auctions') : ''}
          </p>
          <Select aria-label="Sort by" className="sm:w-64" value={values.sort} onChange={(e) => update({ sort: e.target.value })} options={SORT_OPTIONS} />
        </div>

        {meta?.pastFiltersLocked && !list.loading && (
          <p className="mb-5 rounded-xl border border-accent-200 bg-accent-50 p-3.5 text-sm text-slate-700">
            Past auctions&apos; prices and dates are part of Premium, so past auctions are left out while a price or date filter is on. <Link to={PATHS.pricing} className="font-medium text-brand-600 hover:underline">See Premium plans</Link>
          </p>
        )}

        <AuctionGrid
          auctions={items}
          loading={list.loading}
          error={list.error}
          onRetry={list.reload}
          skeletons={PAGE_SIZE}
          empty={outOfRange ? (
            <EmptyState icon={SearchX} title="This page is empty" description={`There are only ${meta.totalPages} pages of results.`} action={<Button onClick={() => update({ page: '' })}>Go to page 1</Button>} />
          ) : (
            <EmptyState
              icon={SearchX}
              title="No auctions match"
              description={activeCount ? 'Try removing a filter or searching for something broader.' : emptyText ?? 'There are no auctions in this list right now.'}
              action={activeCount ? <Button onClick={clearFilters}>Clear filters</Button> : null}
            />
          )}
        />

        {meta && !list.loading && !list.error && (
          <Pagination className="mt-10" page={meta.page} totalPages={meta.totalPages} onChange={(p) => update({ page: p === 1 ? '' : p }, { keepPage: true })} />
        )}
      </section>
    </div>
  );
}
