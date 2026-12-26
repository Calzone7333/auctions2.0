import { Gavel, ExternalLink, Heart, CalendarClock } from 'lucide-react';
import { PATHS } from '@/config/site';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { Card } from '@/components/ui';
import { Callout, LinkCard } from '@/components/content/Content';

/** There is no bid data on Madras Auction: bids are placed on the bank's e-auction portal. */
export default function Bids() {
  useDocumentTitle('Bid history');
  return (
    <div className="space-y-6">
      <div><h2 className="text-xl">Bid history</h2><p className="text-sm text-slate-500">Where your bids are recorded.</p></div>
      <Card className="flex flex-col items-center px-6 py-12 text-center">
        <span className="grid size-14 place-items-center rounded-full bg-brand-50 text-brand-700"><Gavel className="size-7" /></span>
        <h3 className="mt-4 text-lg">No bids are recorded on Madras Auction</h3>
        <p className="mt-2 max-w-lg text-sm text-slate-600">
          Madras Auction doesn't host bidding. Every bid is placed on the bank's e-auction website named in the sale notice, so your bids, EMD receipts and results are kept in your account on that website.
        </p>
      </Card>
      <Callout title="To see a bid you placed">
        <span className="flex gap-2"><ExternalLink className="mt-0.5 size-4 shrink-0" />Log in to the e-auction portal where you registered for that auction, or contact the bank's authorised officer named in the sale notice.</span>
      </Callout>
      <div className="grid gap-3 sm:grid-cols-2">
        <LinkCard to={PATHS.saved} icon={Heart} title="Saved properties" description="Track the listings you're interested in" />
        <LinkCard to={PATHS.notifications} icon={CalendarClock} title="Upcoming dates" description="Auction dates for your saved properties" />
      </div>
    </div>
  );
}
