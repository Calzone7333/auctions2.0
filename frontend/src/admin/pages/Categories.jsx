import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { EmptyState } from '@/components/ui';
import { formatCount, formatINRCompact } from '@/utils/format';
import { adminService } from '../services/adminService';
import { useAdminQuery } from '../hooks/useAdminQuery';
import { useUrlState } from '../hooks/useUrlState';
import { ADMIN_PATHS } from '../config';
import { AdminError, LoadingBlock, PageHeader, Panel, RefreshButton } from '../components/feedback';
import { FilterBar, FilterSelect, SearchInput } from '../components/data';
import { SITE } from '@/config/site';

const auctionsFor = (category, extra = {}) => `${ADMIN_PATHS.auctions}?${new URLSearchParams({ category, ...extra })}`;

/** Filtering happens here: there are only a handful of categories, and the API returns all of them in one call. */
export function filterCategories(list, { q, show }) {
  const needle = q.trim().toLowerCase();
  return list.filter((c) =>
    (!needle || c.name.toLowerCase().includes(needle) || c.topPropertyTypes.some((t) => t.type.toLowerCase().includes(needle)))
    && (show !== 'upcoming' || c.upcoming > 0)
    && (show !== 'used' || c.total > 0));
}

export default function Categories() {
  const [s, update, reset] = useUrlState({ q: '', show: 'all' });
  const { data, error, loading, reload } = useAdminQuery(() => adminService.categories(), []);
  const list = useMemo(() => (data ? filterCategories(data, s) : []), [data, s]);

  return (
    <>
      <PageHeader title="Categories"
        description={`${SITE.name} groups the free-text property types recorded on each auction into categories. Each card shows how many auctions fall in it and which recorded types put them there.`}
        actions={<RefreshButton onClick={reload} loading={loading && Boolean(data)} />} />
      <FilterBar onReset={reset} active={(s.q ? 1 : 0) + (s.show !== 'all' ? 1 : 0)}>
        <SearchInput className="sm:col-span-2" label="Search categories" placeholder="Category or property type" value={s.q} onChange={(q) => update({ q })} />
        <FilterSelect label="Show" value={s.show} onChange={(show) => update({ show })}
          options={[{ value: 'all', label: 'All categories' }, { value: 'used', label: 'With auctions' }, { value: 'upcoming', label: 'With upcoming auctions' }]} />
      </FilterBar>

      {error ? <AdminError error={error} onRetry={reload} />
        : loading ? <LoadingBlock rows={6} />
          : list.length === 0 ? <EmptyState title="No categories match" description="Try a different search." />
            : (
              <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                {list.map((c) => (
                  <Panel key={c.slug} title={c.name} actions={<Link to={auctionsFor(c.slug)} className="text-xs font-medium text-brand-700 hover:text-brand-900">View auctions</Link>}>
                    <dl className="grid grid-cols-3 gap-3 text-center">
                      {[['Auctions', c.total, auctionsFor(c.slug)], ['Upcoming', c.upcoming, auctionsFor(c.slug, { status: 'upcoming' })], ['Completed', c.completed, auctionsFor(c.slug, { status: 'past' })]].map(([label, n, to]) => (
                        <div key={label} className="rounded-lg bg-slate-50 px-2 py-3">
                          <dt className="text-xs text-slate-500">{label}</dt>
                          <dd className="mt-0.5 text-lg font-semibold text-brand-950 tabular-nums"><Link to={to} className="hover:text-brand-700">{formatCount(n)}</Link></dd>
                        </div>
                      ))}
                    </dl>
                    <p className="mt-3 text-xs text-slate-500">Total reserve {formatINRCompact(c.reserveTotal)} · {formatCount(c.propertyTypes)} recorded property type{c.propertyTypes === 1 ? '' : 's'}</p>
                    {c.topPropertyTypes.length > 0 && (
                      <ul className="mt-3 flex flex-wrap gap-1.5" aria-label={`Most common property types in ${c.name}`}>
                        {c.topPropertyTypes.map((t) => (
                          <li key={t.type} className="rounded-full bg-brand-50 px-2.5 py-0.5 text-xs text-brand-700">{t.type} <span className="text-brand-400">{formatCount(t.count)}</span></li>
                        ))}
                      </ul>
                    )}
                  </Panel>
                ))}
              </div>
            )}
      <p className="mt-6 text-xs text-slate-500">Categories are computed, not stored. Adding, renaming or deleting categories isn&apos;t possible without a categories table, which hasn&apos;t been approved.</p>
    </>
  );
}
