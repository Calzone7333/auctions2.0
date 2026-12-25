import Card from '@/components/ui/Card';
import Skeleton from '@/components/ui/Skeleton';

export default function AuctionCardSkeleton() {
  return (
    <Card className="overflow-hidden">
      <Skeleton className="aspect-[16/10] rounded-none" />
      <div className="space-y-3 p-5">
        <Skeleton className="h-3 w-24" />
        <Skeleton className="h-5 w-4/5" />
        <Skeleton className="h-4 w-1/2" />
        <Skeleton className="h-4 w-2/3" />
        <div className="grid grid-cols-2 gap-3 pt-3"><Skeleton className="h-9" /><Skeleton className="h-9" /></div>
      </div>
    </Card>
  );
}
