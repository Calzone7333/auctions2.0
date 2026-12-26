import AuctionCard from './AuctionCard';
import AuctionCardSkeleton from './AuctionCardSkeleton';
import EmptyState from '@/components/ui/EmptyState';
import ErrorState from '@/components/ui/ErrorState';
import Reveal from '@/components/ui/Reveal';
import { cn } from '@/utils/format';

const COLS = {
  3: 'sm:grid-cols-2 lg:grid-cols-3',
  4: 'sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4',
};

/** Grid of auction cards with loading, error and empty states. Cards appear with a short stagger. */
export default function AuctionGrid({ auctions, loading, error, onRetry, skeletons = 6, empty, columns = 3 }) {
  if (error && !loading) return <ErrorState error={error} onRetry={onRetry} />;
  const cols = COLS[columns] ?? COLS[3];
  return (
    <div className={cn('grid gap-6', cols)} aria-busy={loading || undefined}>
      {loading
        ? Array.from({ length: skeletons }, (_, i) => <AuctionCardSkeleton key={i} />)
        : auctions?.length
          ? auctions.map((a, i) => <Reveal key={a.id} stagger={i % columns}><AuctionCard auction={a} /></Reveal>)
          : <div className="col-span-full">{empty ?? <EmptyState title="No auctions found" description="Try changing your filters." />}</div>}
    </div>
  );
}
