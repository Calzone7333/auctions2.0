import { Link } from 'react-router-dom';
import { SITE } from '@/config/site';
import { cn } from '@/utils/format';
import BrandMark from '@/components/brand/BrandMark';

/**
 * Horizontal logo: gopuram mark + "Madras Auction" wordmark.
 * light = on a dark band (footer); otherwise colours follow the theme.
 * compact = hide the descriptor line.
 */
export default function Logo({ light, compact, className }) {
  return (
    <Link to="/" aria-label={`${SITE.name} home`} className={cn('group flex shrink-0 items-center gap-2.5', className)}>
      <BrandMark className="size-9 transition-transform duration-300 group-hover:-translate-y-0.5 sm:size-10" />
      <span className="flex flex-col leading-none">
        <span className={cn('text-[1.15rem] font-semibold tracking-[-0.02em] sm:text-[1.22rem]', light ? 'text-white' : 'text-brand-950')}>
          Madras Auction
        </span>
        {!compact && (
          <span className={cn('mt-1.5 text-[0.6rem] font-semibold tracking-[0.2em] uppercase', light ? 'text-accent-300' : 'text-slate-500')}>
            Bank auctions · Tamil Nadu
          </span>
        )}
      </span>
    </Link>
  );
}
