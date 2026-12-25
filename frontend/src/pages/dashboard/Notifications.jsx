import { Link } from 'react-router-dom';
import { Bell, CalendarClock, Radio, BellOff } from 'lucide-react';
import { PATHS } from '@/config/site';
import { useAsync } from '@/hooks/useAsync';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { meService } from '@/services/authService';
import { formatAuctionDate, formatINRCompact } from '@/utils/format';
import { Button, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { Callout } from '@/components/content/Content';

const DAY = 86_400_000;

/**
 * There is no notifications service or table. This page shows reminders worked out in the browser
 * from the user's saved properties (auction dates from the database, in IST), and says so.
 */
export default function Notifications() {
  useDocumentTitle('Notifications');
  const { data, error, loading, reload } = useAsync(() => meService.saved({ page: 1, limit: 50 }), []);
  const now = Date.now();
  const items = (data?.data ?? [])
    .filter((a) => (a.status === 'upcoming' || a.status === 'live') && a.auctionDate)
    .sort((a, b) => Date.parse(a.auctionDate) - Date.parse(b.auctionDate));
  const total = data?.meta?.total ?? 0;

  const when = (a) => {
    if (a.status === 'live') return { tone: 'text-success-600', label: 'Auction live now', icon: Radio };
    const days = Math.ceil((Date.parse(a.auctionDate) - now) / DAY);
    return { tone: days <= 7 ? 'text-warning-600' : 'text-brand-700', label: days <= 1 ? 'Auction within a day' : `Auction in ${days} days`, icon: CalendarClock };
  };

  return (
    <div className="space-y-6">
      <div><h2 className="text-xl">Notifications</h2><p className="text-sm text-slate-500">Upcoming auction dates for the properties you've saved.</p></div>
      <Callout title="Email and SMS alerts aren't available yet">
        These reminders are worked out from your saved properties each time you open this page. Nothing is sent to you by email or SMS.
      </Callout>
      {error ? <ErrorState error={error} onRetry={reload} /> : loading ? (
        <div className="space-y-3">{Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-20" />)}</div>
      ) : !items.length ? (
        <EmptyState icon={total ? BellOff : Bell}
          title={total ? 'None of your saved properties has an auction coming up' : 'Nothing to remind you about yet'}
          description={total ? 'Their auction dates have passed or are still to be confirmed.' : 'Save upcoming auctions and their dates will appear here.'}
          action={<Button to={PATHS.upcoming}>Browse upcoming auctions</Button>} />
      ) : (
        <ul className="space-y-3">
          {items.map((a) => {
            const w = when(a); const Icon = w.icon;
            return (
              <li key={a.id}>
                <Card className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center">
                  <span className={`flex items-center gap-2 text-sm font-semibold sm:w-48 ${w.tone}`}><Icon className="size-4" />{w.label}</span>
                  <div className="min-w-0 flex-1">
                    <Link to={PATHS.property(a.id)} className="line-clamp-1 font-medium text-brand-950 hover:text-brand-600">{a.title}</Link>
                    <p className="text-sm text-slate-500">{formatAuctionDate(a.auctionDate, a.auctionTimeKnown)} · Reserve {formatINRCompact(a.reservePrice)}{a.bankName ? ` · ${a.bankName}` : ''}</p>
                  </div>
                  <Button to={PATHS.property(a.id)} size="sm" variant="outline">View</Button>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      {total > 50 && <p className="text-xs text-slate-500">Showing reminders from your 50 most recently saved properties.</p>}
    </div>
  );
}
