import PageHero from '@/components/layout/PageHero';
import AuctionBrowser from '@/components/auction/AuctionBrowser';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

export default function Auctions() {
  useDocumentTitle('Bank auction listings in Tamil Nadu', 'Search all bank auction listings in Chennai and Tamil Nadu by category, city, bank, reserve price and date: property, vehicles, machinery and gold.');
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
