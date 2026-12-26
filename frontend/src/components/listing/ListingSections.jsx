import { useState } from 'react';
import { ChevronLeft, ChevronRight, CalendarCheck2, MessageSquare, Phone, Mail } from 'lucide-react';
import { PATHS, SITE } from '@/config/site';
import { cn, formatAuctionDate } from '@/utils/format';
import Card from '@/components/ui/Card';
import Button from '@/components/ui/Button';
import PropertyImage from '@/components/ui/PropertyImage';
import Reveal from '@/components/ui/Reveal';
import AuctionCard from '@/components/auction/AuctionCard';

/** Section card with a heading and optional icon. */
export function DetailSection({ icon: Icon, title, children, className, id }) {
  return (
    <Card as="section" id={id} aria-labelledby={id ? `${id}-h` : undefined} className={cn('p-6 sm:p-7', className)}>
      <h2 id={id ? `${id}-h` : undefined} className="flex items-center gap-2.5 text-lg">
        {Icon && <span className="grid size-8 place-items-center rounded-lg bg-accent-100 text-accent-700"><Icon className="size-4" /></span>}
        {title}
      </h2>
      <div className="mt-4">{children}</div>
    </Card>
  );
}

/**
 * Photos from the database first; any that fail to load are dropped. With none left, one category
 * "Representative image" (badged) is shown. Fallbacks never appear next to real photos.
 */
export function Gallery({ images, title, category, id }) {
  const [failed, setFailed] = useState(() => new Set());
  const [active, setActive] = useState(0);
  const ok = images.filter((src) => !failed.has(src));
  const drop = (src) => setFailed((f) => new Set(f).add(src));

  if (!ok.length) {
    return (
      <div>
        <div className="relative overflow-hidden rounded-card border border-line">
          <PropertyImage src={null} category={category} id={id} eager sizes="(min-width:1024px) 60vw, 100vw" className="aspect-[16/9] w-full object-cover" badgeClassName="bottom-3 left-3 text-xs" />
        </div>
        <p className="mt-2 text-xs text-slate-500">No photo of this listing is available. Any picture above only illustrates the category.</p>
      </div>
    );
  }
  const i = Math.min(active, ok.length - 1);
  const current = ok[i];
  const go = (d) => setActive((i + d + ok.length) % ok.length);
  return (
    <div>
      <div className="group relative overflow-hidden rounded-card border border-line bg-surface-2">
        <img key={current} src={current} alt={ok.length > 1 ? `${title} – photo ${i + 1} of ${ok.length}` : title} decoding="async"
          onError={() => drop(current)} className="aspect-[16/9] w-full animate-fade-in object-cover" />
        {ok.length > 1 && (
          <>
            <button type="button" onClick={() => go(-1)} aria-label="Previous photo" className="absolute top-1/2 left-3 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-surface/90 text-brand-950 opacity-0 shadow-card transition-opacity group-hover:opacity-100 focus-visible:opacity-100"><ChevronLeft className="size-5" /></button>
            <button type="button" onClick={() => go(1)} aria-label="Next photo" className="absolute top-1/2 right-3 grid size-10 -translate-y-1/2 place-items-center rounded-full bg-surface/90 text-brand-950 opacity-0 shadow-card transition-opacity group-hover:opacity-100 focus-visible:opacity-100"><ChevronRight className="size-5" /></button>
            <span className="absolute right-3 bottom-3 rounded-full bg-ink/75 px-2.5 py-0.5 text-xs font-medium text-white tabular-nums">{i + 1} / {ok.length}</span>
          </>
        )}
      </div>
      {ok.length > 1 && (
        <div className="mt-3 flex gap-2 overflow-x-auto pb-1">
          {ok.map((src, k) => (
            <button key={src} type="button" onClick={() => setActive(k)} aria-label={`Photo ${k + 1} of ${ok.length}`} aria-pressed={src === current}
              className={cn('h-16 w-24 shrink-0 overflow-hidden rounded-lg ring-2 transition-all', src === current ? 'ring-accent-400' : 'opacity-70 ring-transparent hover:opacity-100')}>
              <img src={src} alt="" loading="lazy" decoding="async" onError={() => drop(src)} className="size-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** Headline figures: [{ label, value, hint? }]. Empty values show "—", never invented. */
export function KeyFacts({ items }) {
  return (
    <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {items.map(({ label, value, hint }, k) => (
        <Reveal key={label} stagger={k} className="rounded-2xl border border-line bg-surface p-4 shadow-card">
          <dt className="text-xs text-slate-500">{label}</dt>
          <dd className="mt-1 text-lg font-semibold tracking-tight break-words text-brand-950 sm:text-xl">{value ?? '—'}</dd>
          {hint && <dd className="mt-0.5 text-xs text-slate-500">{hint}</dd>}
        </Reveal>
      ))}
    </dl>
  );
}

/**
 * Important dates in time order. items: [{ label, iso, timeKnown, locked?, lockedNode? }].
 * Dates already past are shown muted. Items without a date are left out.
 */
export function DateTimeline({ items, now = Date.now() }) {
  const dated = items.filter((d) => d.iso || d.locked).sort((a, b) => (Date.parse(a.iso ?? 0) || 0) - (Date.parse(b.iso ?? 0) || 0));
  if (!dated.length) return <p className="text-sm text-slate-500">The notice doesn't give any dates yet.</p>;
  return (
    <ol className="relative space-y-5 border-l border-line pl-6">
      {dated.map((d) => {
        const past = d.iso && Date.parse(d.iso) < now;
        return (
          <li key={d.label} className="relative">
            <span className={cn('absolute top-1 -left-[1.95rem] grid size-4 place-items-center rounded-full ring-4 ring-surface', past ? 'bg-slate-300' : 'bg-accent-400')} />
            <p className={cn('text-xs font-medium tracking-wide uppercase', past ? 'text-slate-400' : 'text-accent-700')}>{d.label}{past ? ' · passed' : ''}</p>
            <p className={cn('mt-0.5 text-sm font-medium', past ? 'text-slate-500' : 'text-brand-950')}>
              {d.locked ? d.lockedNode : formatAuctionDate(d.iso, d.timeKnown)}
            </p>
          </li>
        );
      })}
    </ol>
  );
}

/** Two-column specification list. items: [{ icon, label, value }] – items with no value are skipped. */
export function SpecList({ items }) {
  const shown = items.filter((s) => s.value != null && s.value !== '' && s.value !== false);
  return (
    <dl className="grid gap-x-8 sm:grid-cols-2">
      {shown.map(({ icon: Icon, label, value }) => (
        <div key={label} className="flex gap-3 border-b border-line py-3 last:border-b-0 sm:[&:nth-last-child(2):nth-child(odd)]:border-b-0">
          {Icon && <Icon className="mt-0.5 size-4 shrink-0 text-slate-400" />}
          <div className="min-w-0">
            <dt className="text-xs text-slate-500">{label}</dt>
            <dd className="mt-0.5 text-sm font-medium break-words text-brand-950">{value}</dd>
          </div>
        </div>
      ))}
    </dl>
  );
}

/** Enquiry card: contact Madras Auction about this listing (prefilled contact form), plus configured channels. */
export function EnquiryCard({ propertyId, id }) {
  const ref = propertyId ?? String(id);
  return (
    <Card className="overflow-hidden">
      <div className="bg-[linear-gradient(135deg,var(--color-brand-50),var(--color-surface))] p-6">
        <h2 className="flex items-center gap-2 text-base"><MessageSquare className="size-4 text-accent-600" />Questions about this listing?</h2>
        <p className="mt-2 text-sm text-slate-600">Send us a message with the listing ID <strong className="text-brand-950">{ref}</strong> and we'll help where we can. For bidding, EMD and inspection, contact the bank.</p>
        <Button to={`${PATHS.contact}?subject=listing&listing=${encodeURIComponent(ref)}`} className="mt-4 w-full" icon={MessageSquare}>Send an enquiry</Button>
        {(SITE.phone || SITE.email) && (
          <div className="mt-4 space-y-1.5 text-sm">
            {SITE.phone && <a href={`tel:${SITE.phone.replace(/\s/g, '')}`} className="flex items-center gap-2 text-slate-700 hover:text-brand-950"><Phone className="size-4 text-slate-400" />{SITE.phone}</a>}
            {SITE.email && <a href={`mailto:${SITE.email}?subject=${encodeURIComponent(`Listing ${ref}`)}`} className="flex items-center gap-2 text-slate-700 hover:text-brand-950"><Mail className="size-4 text-slate-400" />{SITE.email}</a>}
          </div>
        )}
      </div>
    </Card>
  );
}

/** "More like this": up to 3 other listings in the same category (real data; hidden when none). */
export function RelatedListings({ title, items }) {
  if (!items?.length) return null;
  return (
    <section className="container-page pb-16">
      <h2 className="mb-6 flex items-center gap-2 text-2xl"><CalendarCheck2 className="size-6 text-accent-600" />{title}</h2>
      <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((a, k) => <Reveal key={a.id} stagger={k}><AuctionCard auction={a} /></Reveal>)}
      </div>
    </section>
  );
}
