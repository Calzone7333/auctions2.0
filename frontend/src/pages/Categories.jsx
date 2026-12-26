import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import Reveal from '@/components/ui/Reveal';
import { Callout } from '@/components/content/Content';
import { ErrorState, Skeleton } from '@/components/ui';
import { PATHS, SITE } from '@/config/site';
import { ASSET_GROUPS, GOLD_CATEGORY, PROPERTY_CATEGORIES, countFor } from '@/config/taxonomy';
import { useAuctionStats } from '@/hooks/useAuctionStats';
import { useSeo } from '@/hooks/useSeo';
import { formatCount } from '@/utils/format';

const SECTIONS = [
  { title: 'Property', items: PROPERTY_CATEGORIES.map((c) => ({ ...c, to: PATHS.propertyCategory(c.slug) })) },
  { title: 'Machinery & Vehicles', items: ASSET_GROUPS.map((g) => ({ ...g, to: PATHS.assetGroup(g.slug) })) },
  { title: 'Gold', items: [{ ...GOLD_CATEGORY, to: PATHS.gold }] },
];

/** Every auction category with live counts (GET /api/auctions/stats), grouped as in the main navigation. */
export default function Categories() {
  useSeo({ title: 'All auction categories', description: 'Every bank auction category on Madras Auction – residential, commercial, industrial, land, agricultural, vehicles, machinery and gold – with live listing counts.' });
  const { stats, loading, error, reload } = useAuctionStats();
  const cats = stats?.categories ?? [];
  return (
    <>
      <PageHero eyebrow="Browse" title="All auction categories" description="Every active listing grouped by category, with live counts from the auction database." crumbs={[{ label: 'Categories' }]} />
      <div className="container-page section space-y-12">
        {error ? <ErrorState error={error} onRetry={reload} /> : SECTIONS.map((s) => (
          <section key={s.title}>
            <h2 className="mb-5 text-xl">{s.title}</h2>
            <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {s.items.map((c, i) => {
                const n = countFor(c.api, cats);
                return (
                  <Reveal as="li" key={c.slug} stagger={i}>
                    <Link to={c.to} className="group flex h-full flex-col rounded-card border border-line bg-surface p-6 shadow-card lift">
                      <span className="grid size-12 place-items-center rounded-xl bg-brand-50 text-brand-700 transition-colors group-hover:bg-brand-900 group-hover:text-accent-300"><c.icon className="size-6" /></span>
                      <h3 className="mt-4 text-lg">{c.name}</h3>
                      <p className="mt-1 flex-1 text-sm text-slate-600">{c.description}</p>
                      <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-4 text-sm">
                        <div><dt className="text-xs text-slate-500">Listings</dt><dd className="font-semibold text-brand-950">{loading ? <Skeleton className="h-5 w-12" /> : formatCount(n.count)}</dd></div>
                        <div><dt className="text-xs text-slate-500">Upcoming</dt><dd className="font-semibold text-brand-950">{loading ? <Skeleton className="h-5 w-12" /> : formatCount(n.upcoming)}</dd></div>
                      </dl>
                      <span className="mt-4 inline-flex items-center gap-1 text-sm font-medium text-brand-600">Explore<ArrowRight className="size-4 transition-transform group-hover:translate-x-1" /></span>
                    </Link>
                  </Reveal>
                );
              })}
            </ul>
          </section>
        ))}
        <Callout title="How categories are assigned">
          Banks describe each asset in their own words. {SITE.name} groups those descriptions into the categories above (flats, houses and villas all appear under Residential), so check the type in each listing and the bank's sale notice.
        </Callout>
      </div>
    </>
  );
}
