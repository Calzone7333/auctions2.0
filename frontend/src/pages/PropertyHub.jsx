import { Navigate, useParams } from 'react-router-dom';
import PageHero from '@/components/layout/PageHero';
import AuctionBrowser from '@/components/auction/AuctionBrowser';
import CategoryChips from '@/components/auction/CategoryChips';
import HubStats from '@/components/content/HubStats';
import { PATHS, SITE } from '@/config/site';
import { ALL_ICON, PROPERTY_CATEGORIES, countFor, findPropertyCategory } from '@/config/taxonomy';
import { useAuctionStats } from '@/hooks/useAuctionStats';
import { useSeo } from '@/hooks/useSeo';

const HUB_SEO = {
  title: 'Bank auction properties in Chennai & Tamil Nadu',
  description: 'Browse bank auction properties across Chennai and Tamil Nadu: residential flats and houses, commercial and industrial property, land, plots and agricultural land, with reserve price, EMD and auction dates.',
};

/** /property (all property types) and /property/:category (one group from config/taxonomy.js). */
export default function PropertyHub() {
  const { category: slug } = useParams();
  const category = slug ? findPropertyCategory(slug) : null;
  const { stats, loading } = useAuctionStats();
  const cats = stats?.categories ?? [];
  const api = category?.api ?? 'property';
  const counts = countFor(api, cats);

  const crumbs = category ? [{ label: 'Property', to: PATHS.propertyHub }, { label: category.name }] : [{ label: 'Property' }];
  useSeo({
    title: category?.seo.title ?? HUB_SEO.title,
    description: category?.seo.description ?? HUB_SEO.description,
    jsonLd: {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [{ name: 'Home', path: '/' }, ...crumbs.map((c) => ({ name: c.label, path: c.to ?? (category ? PATHS.propertyCategory(category.slug) : PATHS.propertyHub) }))]
        .map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.name, item: `${SITE.url}${c.path}` })),
    },
  });

  if (slug && !category) return <Navigate to={PATHS.propertyHub} replace />;

  const chips = [
    { key: 'all', label: 'All properties', to: PATHS.propertyHub, end: true, icon: ALL_ICON, count: countFor('property', cats).count },
    ...PROPERTY_CATEGORIES.map((c) => ({ key: c.slug, label: c.short ?? c.name, to: PATHS.propertyCategory(c.slug), icon: c.icon, count: countFor(c.api, cats).count })),
  ];

  return (
    <>
      <PageHero
        eyebrow="Property auctions"
        title={category ? `${category.name} auctions` : 'Bank auction properties'}
        description={category
          ? `${category.description} Listed from bank auction notices in Chennai and across Tamil Nadu, with reserve price, EMD and auction dates.`
          : 'Residential, commercial and industrial property, land and plots from bank auction notices across Chennai and Tamil Nadu.'}
        crumbs={crumbs}
        aside={<HubStats loading={loading} items={[{ label: 'Upcoming auctions', value: stats ? counts.upcoming : null }, { label: 'Listings', value: stats ? counts.count : null }]} />}
      />
      <AuctionBrowser
        key={api}
        fixedFilters={{ category: api }}
        defaultStatus={!loading && stats && counts.upcoming === 0 ? 'all' : 'upcoming'}
        toolbar={<CategoryChips items={chips} loading={loading} label="Property types" />}
        emptyText="There are no listings in this view right now. Try the All tab or another property type."
      />
    </>
  );
}
