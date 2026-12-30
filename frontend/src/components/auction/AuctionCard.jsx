import { Link } from 'react-router-dom';
import { Crown, MapPin, CalendarClock, Landmark, ArrowUpRight } from 'lucide-react';
import { PATHS } from '@/config/site';
import { displayCategory } from '@/config/taxonomy';
import { cn, formatAuctionDate, formatINRCompact } from '@/utils/format';
import Card from '@/components/ui/Card';
import { StatusBadge } from '@/components/ui/Badge';
import PropertyImage from '@/components/ui/PropertyImage';
import SaveButton from './SaveButton';

/** Whole days from now until an ISO date (IST offset included in the string); null if unknown or past. */
export function daysUntil(iso, now = Date.now()) {
  const t = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(t) || t < now) return null;
  return Math.floor((t - now) / 86_400_000);
}

/** Card for one auction from GET /api/auctions (list shape). Missing values show as "—", never invented. */
export default function AuctionCard({ auction, showSave = true, className }) {
  const { id, title, category, city, locality, bankName, reservePrice, emdAmount, auctionDate, auctionTimeKnown, status, image, pastLocked } = auction;
  const place = [locality, city].filter(Boolean).join(', ');
  const group = displayCategory(category);
  const days = status === 'upcoming' ? daysUntil(auctionDate) : null;
  const slug = typeof category === 'string' ? undefined : category?.slug;
  return (
    <Card hover className={cn('group relative flex h-full flex-col overflow-hidden', className)}>
      <Link to={PATHS.property(id)} className="relative block aspect-[16/10] overflow-hidden bg-surface-2" aria-label={title} tabIndex={-1}>
        <PropertyImage src={image} alt="" category={slug} id={id} className="size-full object-cover transition-transform duration-700 ease-[cubic-bezier(.22,1,.36,1)] group-hover:scale-[1.05]" />
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-black/25 to-transparent" />
        <div className="absolute top-3 left-3 flex gap-1.5">
          <StatusBadge status={status} />
          {days != null && days <= 30 && (
            <span className="inline-flex items-center rounded-full bg-surface/90 px-2.5 py-0.5 text-xs font-medium text-brand-950 backdrop-blur-sm">
              {days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`}
            </span>
          )}
        </div>
      </Link>
      {showSave && <SaveButton auctionId={id} className="absolute top-3 right-3 z-10" />}
      <div className="flex flex-1 flex-col p-5">
        {group && <p className="eyebrow text-[0.68rem]">{group}</p>}
        <h3 className="mt-1.5 line-clamp-2 text-[1.02rem] leading-snug">
          <Link to={PATHS.property(id)} className="transition-colors after:absolute after:inset-0 after:content-[''] hover:text-brand-600 focus-visible:outline-none">{title}</Link>
        </h3>
        <ul className="mt-3 mb-5 space-y-1.5 text-sm text-slate-600">
          {place && <li className="flex items-start gap-2"><MapPin className="mt-0.5 size-4 shrink-0 text-slate-400" /><span className="line-clamp-1">{place}</span></li>}
          {bankName && <li className="flex items-start gap-2"><Landmark className="mt-0.5 size-4 shrink-0 text-slate-400" /><span className="line-clamp-1">{bankName}</span></li>}
          <li className="flex items-start gap-2"><CalendarClock className="mt-0.5 size-4 shrink-0 text-slate-400" />{pastLocked ? 'Auction finished' : formatAuctionDate(auctionDate, auctionTimeKnown)}</li>
        </ul>
        <div className="mt-auto flex items-end justify-between gap-3 border-t border-line pt-4">
          {pastLocked ? (
            // Past prices and dates are Premium (backend: hidePastInfo).
            <p className="flex items-center gap-2 text-sm text-slate-600"><Crown className="size-4 shrink-0 text-accent-600" />Past price and date with Premium</p>
          ) : <div className="grid grid-cols-2 gap-5">
            <div>
              <p className="text-xs text-slate-500">Reserve price</p>
              <p className="text-lg font-semibold tracking-tight text-brand-950">{formatINRCompact(reservePrice)}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">EMD</p>
              <p className="text-lg font-semibold tracking-tight text-brand-950">{formatINRCompact(emdAmount)}</p>
            </div>
          </div>}
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full border border-line text-slate-500 transition-all duration-300 group-hover:border-accent-400 group-hover:bg-accent-400 group-hover:text-brand-950 dark:group-hover:text-[#0a1a31]">
            <ArrowUpRight className="size-4" />
          </span>
        </div>
      </div>
    </Card>
  );
}
