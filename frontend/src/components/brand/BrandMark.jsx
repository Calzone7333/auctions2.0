import { useId } from 'react';
import { cn } from '@/utils/format';

/**
 * Madras Auction mark: a geometric gopuram (tiered temple gateway tower) on a 48×48 grid —
 * four tapering tiers with cornices, an arched gateway, a barrel-vault crown and a kalasam finial.
 * The same drawing is used in public/brand/*.svg and public/favicon.svg; keep them in sync.
 */
export function GopuramPaths() {
  return (
    <>
      <path fillRule="evenodd" d="M9.1 40H38.9L35.93 33H12.07ZM21.5 40V36.9a2.5 2.5 0 0 1 5 0V40Z" />
      <path d="M11.62 31.5H36.38L33.85 26H14.15Z" />
      <path d="M13.69 24.5H34.31L32.07 20H15.93Z" />
      <path d="M15.47 18.5H32.53L30.59 15H17.41Z" />
      <path d="M18.6 13.5H29.4V12.2C29.4 10 27 8.9 24 8.9S18.6 10 18.6 12.2Z" />
      <path d="M24 2.4C25 4.2 25.7 5.3 25.7 6.1a1.7 1.7 0 0 1-3.4 0C22.3 5.3 23 4.2 24 2.4Z" />
    </>
  );
}

/** Centres the mark (drawn from y 2.4 to 40) inside the rounded tile. */
const TILE_TRANSFORM = 'translate(24 24) scale(.84) translate(-24 -21.2)';

/** `tile` = navy rounded square with the gold mark (app-icon form); otherwise the bare mark in currentColor. */
export default function BrandMark({ className, tile = true, title }) {
  const uid = useId().replace(/:/g, '');
  return (
    <svg viewBox="0 0 48 48" className={cn('shrink-0', className)} role={title ? 'img' : undefined} aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      {tile ? (
        <>
          <defs>
            <linearGradient id={`${uid}t`} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#16375f" /><stop offset="1" stopColor="#0b1d3c" /></linearGradient>
            <linearGradient id={`${uid}g`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#f3cd6b" /><stop offset="1" stopColor="#d4961f" /></linearGradient>
          </defs>
          <rect width="48" height="48" rx="11" fill={`url(#${uid}t)`} className="dark:stroke-white/10" strokeWidth="1" />
          <g fill={`url(#${uid}g)`} transform={TILE_TRANSFORM}><GopuramPaths /></g>
        </>
      ) : (
        <g fill="currentColor"><GopuramPaths /></g>
      )}
    </svg>
  );
}
