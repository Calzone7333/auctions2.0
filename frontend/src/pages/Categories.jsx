import { Link } from 'react-router-dom';
import { ArrowRight, Shapes } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { PATHS } from '@/config/site';
import { ALL_CATEGORIES } from '@/data/categories';
import { useAsync } from '@/hooks/useAsync';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { auctionService } from '@/services/auctionService';
import { formatCount } from '@/utils/format';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { Callout } from '@/components/content/Content';

const DESCRIPTIONS = {
  apartments: 'Flats and apartments in residential buildings and gated communities.',
  houses: 'Independent houses, villas and row houses.',
  land: 'Residential and commercial plots and vacant land.',
  commercial: 'Shops, offices, showrooms and other commercial premises.',
  industrial: 'Factories, industrial sheds and warehouses.',
  agricultural: 'Farm and agricultural land.',
  vehicles: 'Cars, commercial vehicles, plant and machinery.',
  other: "Listings whose property type doesn't fit the groups above.",
};

const linkFor = (c) => (c.value === 'vehicles' ? PATHS.vehicles : `${PATHS.auctions}?category=${c.value}${c.upcoming ? '' : '&status=all'}`);

export default function Categories() {
  useDocumentTitle('Property categories');
  const { data, error, loading, reload } = useAsync(() => auctionService.stats(), []);
  const cats = data?.data?.categories ?? [];
  const order = ALL_CATEGORIES.map((c) => c.slug);
  const sorted = [...cats].sort((a, b) => b.count - a.count || order.indexOf(a.value) - order.indexOf(b.value));
  const iconOf = Object.fromEntries(ALL_CATEGORIES.map((c) => [c.slug, c.icon]));

  return (
    <>
      <PageHero
        title="Property categories"
        description="Every active listing grouped by property type, with live counts from the auction database."
        crumbs={[{ label: 'Property categories' }]}
      />
      <div className="container-page section space-y-8">
        {error ? <ErrorState error={error} onRetry={reload} /> : loading ? (
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-48" />)}</div>
        ) : !sorted.length ? (
          <EmptyState icon={Shapes} title="No categories to show" description="There are no active listings right now." />
        ) : (
          <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {sorted.map((c) => {
              const Icon = iconOf[c.value] ?? Shapes;
              return (
                <li key={c.value}>
                  <Link to={linkFor(c)} className="group flex h-full flex-col rounded-card border border-slate-200/80 bg-white p-6 shadow-card transition-shadow hover:shadow-card-hover">
                    <span className="grid size-12 place-items-center rounded-xl bg-brand-900 text-accent-300"><Icon className="size-6" /></span>
                    <h2 className="mt-4 text-lg">{c.label}</h2>
                    <p className="mt-1 flex-1 text-sm text-slate-600">{DESCRIPTIONS[c.value]}</p>
                    <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-sm">
                      <div><dt className="text-xs text-slate-500">Listings</dt><dd className="font-semibold text-brand-950">{formatCount(c.count)}</dd></div>
                      <div><dt className="text-xs text-slate-500">Upcoming</dt><dd className="font-semibold text-brand-950">{formatCount(c.upcoming)}</dd></div>
                    </dl>
                    <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-600">
                      {c.upcoming ? 'See upcoming' : 'See listings'}<ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
        <Callout title="How categories are assigned">
          Banks describe property types in their own words. AuctionHub groups those descriptions into the categories above, so check the property type in each listing and the bank's sale notice.
        </Callout>
      </div>
    </>
  );
}
