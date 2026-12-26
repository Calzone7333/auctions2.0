import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { Info } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import AuctionBrowser from '@/components/auction/AuctionBrowser';
import CategoryChips from '@/components/auction/CategoryChips';
import HubStats from '@/components/content/HubStats';
import { PATHS } from '@/config/site';
import { ALL_ICON, ASSET_GROUPS, countFor, findAssetGroup } from '@/config/taxonomy';
import { useAsync } from '@/hooks/useAsync';
import { useAuctionStats } from '@/hooks/useAuctionStats';
import { useSeo } from '@/hooks/useSeo';
import { auctionService } from '@/services/auctionService';

const HUB_SEO = {
  title: 'Machinery & vehicle auctions in Tamil Nadu',
  description: 'Bank and lender auctions of vehicles, plant and machinery, and industrial equipment in Chennai and Tamil Nadu, with reserve price, EMD and auction dates.',
};

/** Live count for each keyword sub-type of a group (status: all). Failures just hide the count. */
function useTypeCounts(group) {
  return useAsync(async () => {
    if (!group) return {};
    const entries = await Promise.all(group.types.map(async (t) => {
      try {
        const r = await auctionService.list({ category: group.api, q: t.q || undefined, status: 'all', limit: 1 });
        return [t.slug, r?.meta?.total ?? null];
      } catch { return [t.slug, null]; }
    }));
    return Object.fromEntries(entries);
  }, [group?.slug]);
}

/** /machinery-vehicles (both groups) and /machinery-vehicles/:group (vehicles | machinery, optional ?q= sub-type). */
export default function MachineryVehicles() {
  const { group: slug } = useParams();
  const [sp] = useSearchParams();
  const group = slug ? findAssetGroup(slug) : null;
  const { stats, loading } = useAuctionStats();
  const cats = stats?.categories ?? [];
  const api = group?.api ?? 'machinery-vehicles';
  const counts = countFor(api, cats);
  const typeCounts = useTypeCounts(group);
  const q = sp.get('q') ?? '';
  const activeType = group?.types.find((t) => t.q === q) ?? group?.types.find((t) => !t.q);

  useSeo({ title: group?.seo.title ?? HUB_SEO.title, description: group?.seo.description ?? HUB_SEO.description });
  if (slug && !group) return <Navigate to={PATHS.machineryVehicles} replace />;

  const groupChips = [
    { key: 'all', label: 'All machinery & vehicles', to: PATHS.machineryVehicles, end: true, icon: ALL_ICON, count: countFor('machinery-vehicles', cats).count },
    ...ASSET_GROUPS.map((g) => ({ key: g.slug, label: g.name, to: PATHS.assetGroup(g.slug), icon: g.icon, count: countFor(g.api, cats).count })),
  ];
  const typeChips = group?.types.map((t) => ({
    key: t.slug, label: t.name, icon: t.icon, count: typeCounts.data?.[t.slug] ?? null,
    to: t.q ? `${PATHS.assetGroup(group.slug)}?q=${encodeURIComponent(t.q)}` : PATHS.assetGroup(group.slug),
  }));

  const toolbar = (
    <>
      <CategoryChips items={groupChips} loading={loading} label="Machinery and vehicle groups" active={group?.slug ?? 'all'} className="mb-3" />
      {typeChips && (
        <>
          <CategoryChips items={typeChips} loading={typeCounts.loading} label={`${group.name} types`} active={activeType?.slug} className="mb-3" />
          <p className="mb-6 flex items-start gap-2 text-xs text-slate-500">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            Types are matched by keyword in the bank's description, so check each listing. Types with no current listings show 0.
          </p>
        </>
      )}
    </>
  );

  return (
    <>
      <PageHero
        eyebrow="Machinery & vehicles"
        title={group ? `${group.name} auctions` : 'Machinery & vehicle auctions'}
        description={group?.description ?? 'Cars, commercial vehicles, plant and machinery and industrial equipment put up for auction by banks and lenders. Inspect the asset and read the sale notice before bidding.'}
        crumbs={group ? [{ label: 'Machinery & Vehicles', to: PATHS.machineryVehicles }, { label: group.name }] : [{ label: 'Machinery & Vehicles' }]}
        aside={<HubStats loading={loading} items={[{ label: 'Upcoming auctions', value: stats ? counts.upcoming : null }, { label: 'Listings', value: stats ? counts.count : null }]} />}
      />
      <AuctionBrowser
        key={api}
        fixedFilters={{ category: api }}
        defaultStatus="all"
        toolbar={toolbar}
        emptyText="There are no listings of this type right now. Try another type, or check back soon."
      />
    </>
  );
}
