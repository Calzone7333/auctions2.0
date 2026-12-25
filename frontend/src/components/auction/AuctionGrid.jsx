import AuctionCard from './AuctionCard';
import AuctionCardSkeleton from './AuctionCardSkeleton';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';

/** Grid of auction cards with loading, error and empty states. */
export default function AuctionGrid({ auctions, loading, error, onRetry, skeletons = 6, empty }) {
  if (error && !loading) return <ErrorState error={error} onRetry={onRetry} />;
  return (
    <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3" aria-busy={loading || undefined}>
      {loading
        ? Array.from({ length: skeletons }, (_, i) => <AuctionCardSkeleton key={i} />)
        : auctions?.length
          ? auctions.map((a) => <AuctionCard key={a.id} auction={a} />)
          : <div className="sm:col-span-2 lg:col-span-3">{empty ?? <EmptyState title="No auctions found" description="Try changing your filters." />}</div>}
    </div>
  );
}
