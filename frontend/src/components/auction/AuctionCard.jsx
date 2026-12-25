import { Link } from 'react-router-dom';
import { MapPin, CalendarClock, Landmark } from 'lucide-react';
import { PATHS } from '@/config/site';
import { formatAuctionDate, formatINRCompact } from '@/utils/format';
import Card from '@/components/ui/Card';
import { StatusBadge } from '@/components/ui/Badge';
import PropertyImage from '@/components/ui/PropertyImage';
import SaveButton from './SaveButton';

/** Card for one auction from GET /api/auctions (list shape). Missing values show as "—", never invented. */
export default function AuctionCard({ auction, showSave = true }) {
  const { id, title, category, city, locality, bankName, reservePrice, emdAmount, auctionDate, auctionTimeKnown, status, image } = auction;
  const place = [locality, city].filter(Boolean).join(', ');
  const categoryName = typeof category === 'string' ? category : category?.name;
  return (
    <Card hover className="group relative flex flex-col overflow-hidden">
      <Link to={PATHS.property(id)} className="relative block aspect-[16/10] bg-slate-100" aria-label={title}>
        <PropertyImage src={image} alt="" category={typeof category === 'string' ? undefined : category?.slug} id={id} className="size-full object-cover transition-transform duration-300 group-hover:scale-[1.03]" />
        <div className="absolute top-3 left-3"><StatusBadge status={status} /></div>
      </Link>
      {showSave && <SaveButton auctionId={id} className="absolute top-3 right-3" />}
      <div className="flex flex-1 flex-col p-5">
        {categoryName && <p className="text-xs font-medium tracking-wide text-accent-600 uppercase">{categoryName}</p>}
        <h3 className="mt-1 line-clamp-2 text-base leading-snug">
          <Link to={PATHS.property(id)} className="hover:text-brand-600">{title}</Link>
        </h3>
        <ul className="mt-3 mb-5 space-y-1.5 text-sm text-slate-600">
          {place && <li className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-slate-400" /><span className="line-clamp-1">{place}</span></li>}
          {bankName && <li className="flex items-start gap-2"><Landmark className="mt-0.5 size-4 shrink-0 text-slate-400" /><span className="line-clamp-1">{bankName}</span></li>}
          <li className="flex items-start gap-2"><CalendarClock className="mt-0.5 size-4 shrink-0 text-slate-400" />{formatAuctionDate(auctionDate, auctionTimeKnown)}</li>
        </ul>
        <div className="mt-auto grid grid-cols-2 gap-3 border-t border-slate-100 pt-4">
          <div>
            <p className="text-xs text-slate-500">Reserve price</p>
            <p className="font-semibold text-brand-950">{formatINRCompact(reservePrice)}</p>
          </div>
          <div>
            <p className="text-xs text-slate-500">EMD</p>
            <p className="font-semibold text-brand-950">{formatINRCompact(emdAmount)}</p>
          </div>
        </div>
      </div>
    </Card>
  );
}
