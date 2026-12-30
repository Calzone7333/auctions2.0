import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, SearchX, ArrowRight } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { useAsync } from '@/hooks/useAsync';
import { auctionService } from '@/services/auctionService';
import { formatCount } from '@/utils/format';
import { Button, EmptyState, ErrorState, Input, Select, Skeleton } from '@/components/ui';
import { Callout } from './Content';

const SORTS = [{ value: 'count', label: 'Most listings first' }, { value: 'name', label: 'A to Z' }];

/**
 * Searchable list of banks or cities with live listing counts (GET /api/auctions/filters + /stats).
 * @param kind 'banks' | 'cities'
 */
export default function DirectoryPage({ kind, title, description, crumbs, icon: Icon, param, noun, missingNote }) {
  const { data, error, loading, reload } = useAsync(() => Promise.all([auctionService.filters(), auctionService.stats()]), []);
  const [q, setQ] = useState('');
  const [sort, setSort] = useState('count');

  const items = data?.[0]?.data?.[kind] ?? [];
  const total = data?.[1]?.data?.activeListings ?? null;
  const attributed = items.reduce((s, i) => s + i.count, 0);
  const missing = total != null ? total - attributed : 0;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const list = needle ? items.filter((i) => i.label.toLowerCase().includes(needle)) : [...items];
    return list.sort(sort === 'name' ? (a, b) => a.label.localeCompare(b.label) : (a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [items, q, sort]);

  return (
    <>
      <PageHero title={title} description={description} crumbs={crumbs} />
      <div className="container-page section space-y-6">
        {error ? <ErrorState error={error} onRetry={reload} /> : (
          <>
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <form role="search" className="flex-1" onSubmit={(e) => e.preventDefault()}>
                <Input label={`Search ${noun.plural}`} icon={Search} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Type a ${noun.singular} name`} maxLength={80} />
              </form>
              <Select label="Sort" className="sm:w-56" value={sort} onChange={(e) => setSort(e.target.value)} options={SORTS} />
            </div>
            <p className="text-sm text-slate-600" aria-live="polite">
              {loading ? `Loading ${noun.plural}…` : q.trim()
                ? `${formatCount(shown.length)} of ${formatCount(items.length)} ${noun.plural} match “${q.trim()}”`
                : `${formatCount(items.length)} ${noun.plural} with active listings`}
            </p>
            {loading ? (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">{Array.from({ length: 12 }, (_, i) => <Skeleton key={i} className="h-20" />)}</div>
            ) : !items.length ? (
              <EmptyState icon={Icon} title={`No ${noun.plural} to show`} description="There are no active listings right now." />
            ) : !shown.length ? (
              <EmptyState icon={SearchX} title={`No ${noun.plural} match “${q.trim()}”`} description="Check the spelling or try part of the name." action={<Button variant="outline" onClick={() => setQ('')}>Clear search</Button>} />
            ) : (
              <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {shown.map((i) => (
                  <li key={i.value}>
                    <Link to={`/auctions?status=all&${param}=${encodeURIComponent(i.value)}`}
                      className="group flex items-center gap-4 rounded-card border border-line bg-surface p-4 shadow-card transition-shadow hover:shadow-card-hover">
                      <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-brand-50 text-brand-700"><Icon className="size-5" /></span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium text-brand-950" title={i.label}>{i.label}</span>
                        <span className="text-sm text-slate-500">{formatCount(i.count)} listing{i.count === 1 ? '' : 's'}</span>
                      </span>
                      <ArrowRight className="size-4 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-accent-500" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            {!loading && missing > 0 && (
              <Callout title={`${formatCount(missing)} listings aren't counted here`}>{missingNote}</Callout>
            )}
          </>
        )}
      </div>
    </>
  );
}
