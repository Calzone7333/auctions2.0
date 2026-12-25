import PageHero from '@/components/layout/PageHero';
import AuctionBrowser from '@/components/auction/AuctionBrowser';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

export default function Auctions() {
  useDocumentTitle('Auction listings');
  return (
    <>
      <PageHero
        title="Auction listings"
        description="Bank property e-auctions with reserve prices, EMD details and auction dates. Times are in IST."
        crumbs={[{ label: 'Auction listings' }]}
      />
      <AuctionBrowser defaultStatus="upcoming" />
    </>
  );
}
