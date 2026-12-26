import PageHero from '@/components/layout/PageHero';
import AuctionBrowser from '@/components/auction/AuctionBrowser';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

export default function UpcomingAuctions() {
  useDocumentTitle('Upcoming bank auctions in Chennai & Tamil Nadu', 'Upcoming bank auctions in Chennai and Tamil Nadu, soonest first, with reserve price, EMD and auction dates in IST.');
  return (
    <>
      <PageHero
        title="Upcoming auctions"
        description="Auctions scheduled from now on, soonest first. Times are in IST."
        crumbs={[{ label: 'Upcoming auctions' }]}
      />
      <AuctionBrowser fixedStatus="upcoming" emptyText="There are no upcoming auctions scheduled right now. Check back soon." />
    </>
  );
}
