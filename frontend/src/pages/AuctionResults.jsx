import { Info } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import AuctionBrowser from '@/components/auction/AuctionBrowser';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';

/**
 * Past auctions. The database stores no outcomes (no winning bid, buyer or sale status),
 * so this page lists auctions whose date has passed and says so; it never shows results.
 */
export default function AuctionResults() {
  useDocumentTitle('Past bank auctions', 'Past bank auctions in Chennai and Tamil Nadu with reserve price, bank and auction date: a reference for property values and auction activity.');
  return (
    <>
      <PageHero
        title="Past auctions"
        description="Auctions whose date has passed, most recent first."
        crumbs={[{ label: 'Past auctions' }]}
      >
        <p className="mt-4 inline-flex max-w-2xl items-start gap-2 rounded-xl bg-accent-50 px-4 py-3 text-sm text-slate-700 ring-1 ring-accent-200">
          <Info className="mt-0.5 size-4 shrink-0" />
          Outcomes such as winning bids or sale status aren't published here. Contact the bank listed on each auction for its result.
        </p>
      </PageHero>
      <AuctionBrowser fixedStatus="past" emptyText="No past auctions found." />
    </>
  );
}
