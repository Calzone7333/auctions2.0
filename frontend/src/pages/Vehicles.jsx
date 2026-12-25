import PageHero from '@/components/layout/PageHero';
import AuctionBrowser from '@/components/auction/AuctionBrowser';
import { PATHS } from '@/config/site';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

/** Listings whose property type the API groups as vehicles, plant or machinery. Status defaults to "All". */
export default function Vehicles() {
  useDocumentTitle('Vehicles & machinery auctions');
  return (
    <>
      <PageHero
        title="Vehicles & machinery"
        description="Cars, commercial vehicles, plant and equipment put up for auction by banks. Inspect the asset and read the bank's sale notice before bidding."
        crumbs={[{ label: 'Auctions', to: PATHS.auctions }, { label: 'Vehicles & machinery' }]}
      />
      <AuctionBrowser
        fixedFilters={{ category: 'vehicles' }}
        defaultStatus="all"
        emptyText="There are no vehicle or machinery listings in this view right now. Try the All tab."
      />
    </>
  );
}
