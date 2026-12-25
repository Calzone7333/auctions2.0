import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft, CalendarClock, CalendarX2, ClipboardCheck, FileText, Film, Hash, Image as ImageIcon,
  KeyRound, Landmark, Lock, LockOpen, MapPin, Ruler, SearchX, Tag, TriangleAlert,
} from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { PATHS } from '@/config/site';
import { useAsync } from '@/hooks/useAsync';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { auctionService } from '@/services/auctionService';
import { formatAuctionDate, formatINR, formatINRCompact } from '@/utils/format';
import { Badge, Button, Card, EmptyState, ErrorState, Skeleton, StatusBadge } from '@/components/ui';
import PropertyImage from '@/components/ui/PropertyImage';
import SaveButton from '@/components/auction/SaveButton';
import LoginDialog from '@/components/auth/LoginDialog';
import { useAuth } from '@/context/AuthContext';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const POSSESSION = { physical: 'Physical possession', symbolic: 'Symbolic possession' };
const DOC_ICON = { pdf: FileText, image: ImageIcon, video: Film };
const DOC_LABEL = { pdf: 'PDF', image: 'Image', video: 'Video' };

function Fact({ icon: Icon, label, children }) {
  if (children == null || children === '' || children === false) return null;
  return (
    <div className="flex gap-3 py-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-slate-400" />
      <div className="min-w-0">
        <dt className="text-xs text-slate-500">{label}</dt>
        <dd className="mt-0.5 text-sm font-medium break-words text-brand-950">{children}</dd>
      </div>
    </div>
  );
}

/**
 * Real photos from the database first. Photos that fail to load are dropped; if none is left, one
 * category "Representative image" is shown (badged, own alt text). Fallbacks never appear next to real photos.
 */
function Gallery({ images, title, category, id }) {
  const [failed, setFailed] = useState(() => new Set());
  const [active, setActive] = useState(0);
  const ok = images.filter((src) => !failed.has(src));
  const drop = (src) => setFailed((f) => new Set(f).add(src));

  if (!ok.length) {
    return (
      <div className="relative overflow-hidden rounded-card">
        <PropertyImage src={null} category={category} id={id} eager sizes="(min-width:1024px) 60vw, 100vw" className="aspect-[16/9] w-full object-cover" badgeClassName="bottom-3 left-3 text-xs" />
        <p className="mt-2 text-xs text-slate-500">No photo of this property is available. The picture above only illustrates the property type.</p>
      </div>
    );
  }
  const current = ok[Math.min(active, ok.length - 1)];
  return (
    <div>
      <img key={current} src={current} alt={title} decoding="async" onError={() => drop(current)} className="aspect-[16/9] w-full rounded-card bg-slate-100 object-cover" />
      {ok.length > 1 && (
        <div className="mt-3 flex gap-2 overflow-x-auto">
          {ok.map((src, i) => (
            <button key={src} type="button" onClick={() => setActive(i)} aria-label={`Photo ${i + 1} of ${ok.length}`} aria-pressed={src === current}
              className={`h-16 w-24 shrink-0 overflow-hidden rounded-lg ring-2 ${src === current ? 'ring-accent-400' : 'ring-transparent'}`}>
              <img src={src} alt="" loading="lazy" decoding="async" onError={() => drop(src)} className="size-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
function DetailsSkeleton() {
  return (
    <div className="container-page grid gap-8 py-10 lg:grid-cols-[1fr_360px]">
      <div className="space-y-6"><Skeleton className="aspect-[16/9]" /><Skeleton className="h-40" /></div>
      <Skeleton className="h-96" />
    </div>
  );
}

/** Human labels for fields the public endpoint can lock (login-gated details; see auction.routes.js). */
const LOCK_LABELS = {
  description: 'the full description', location: 'the full address', area: 'the area', bidIncrement: 'the bid increment',
  emdLastDate: 'the EMD deadline', inspectionDate: 'the inspection date', gallery: 'more photos',
  documents: 'the sale notice documents', bankContactDetails: 'bank contact details',
};

function LockedValue({ onUnlock, children = 'Log in to see' }) {
  return (
    <button type="button" onClick={onUnlock} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">
      <Lock className="size-3.5" />{children}
    </button>
  );
}

export default function PropertyDetails() {
  const { id } = useParams();
  const valid = ID_RE.test(id ?? '');
  const { status: authStatus } = useAuth();
  const [dialogOpen, setDialogOpen] = useState(false);
  const pub = useAsync(() => (valid ? auctionService.getById(id) : Promise.reject(Object.assign(new Error('Not found'), { status: 404 }))), [id]);
  const p = pub.data?.data;
  // Missing `access` = an API without the gate = full details (today's behaviour).
  const gated = p?.access === 'preview' && (p.locked?.length ?? 0) > 0;
  const full = useAsync(() => (gated && authStatus === 'signedIn' ? auctionService.getFull(id) : Promise.resolve(null)), [id, gated, authStatus]);
  const a = full.data?.data ?? p;
  const locked = gated && !full.data?.data ? p.locked : [];
  const isLocked = (k) => locked.includes(k);
  const unlock = () => setDialogOpen(true);
  useDocumentTitle(a?.title ?? 'Property details');

  const crumbs = [{ label: 'Auctions', to: PATHS.auctions }, { label: a?.propertyId ?? `#${id}` }];
  const { loading, error, reload } = pub;

  if (loading) return (<><PageHero title="Loading property…" compact crumbs={crumbs} /><DetailsSkeleton /></>);
  if (error?.status === 404) {
    return (
      <>
        <PageHero title="Property not found" compact crumbs={crumbs} />
        <div className="container-page section">
          <EmptyState icon={SearchX} title="We couldn't find this auction" description="It may have been removed, or the link is incorrect." action={<Button to={PATHS.auctions}>Browse auctions</Button>} />
        </div>
      </>
    );
  }
  if (error) return (<><PageHero title="Property details" compact crumbs={crumbs} /><div className="container-page section"><ErrorState error={error} onRetry={reload} /></div></>);

  const place = [a.locality, a.city].filter(Boolean).join(', ');
  const images = a.gallery ?? (a.image ? [a.image] : []);
  const description = a.description ?? a.summary;
  const labels = locked.map((k) => LOCK_LABELS[k]).filter(Boolean);
  const unlocking = gated && authStatus === 'signedIn' && full.loading;
  const fullError = gated && authStatus === 'signedIn' && full.error;

  return (
    <>
      <PageHero title={a.title} compact crumbs={crumbs}>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-white/80">
          <StatusBadge status={a.status} />
          {a.category?.name && <Badge tone="accent">{a.category.name}</Badge>}
          {place && <span className="flex items-center gap-1.5"><MapPin className="size-4" />{place}</span>}
        </div>
      </PageHero>

      <div className="container-page grid gap-8 py-10 lg:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-8">
          {locked.length > 0 && (
            <Card className="flex flex-col gap-4 border-accent-200 bg-accent-50 p-5 sm:flex-row sm:items-center" aria-live="polite">
              <Lock className="size-6 shrink-0 text-accent-600" />
              <div className="flex-1 text-sm text-slate-700">
                <p className="font-semibold text-brand-950">{unlocking ? 'Opening the full details…' : "You're viewing a preview"}</p>
                {fullError ? (
                  <p>{fullError.code === 'AUTH_UNAVAILABLE' ? "Full details can't be opened because sign-in isn't switched on yet." : fullError.status === 429 ? 'Too many requests. Please wait a few minutes and try again.' : "We couldn't open the full details. Please try again."}</p>
                ) : <p>Log in to see {labels.join(', ')}.</p>}
              </div>
              {fullError && fullError.code !== 'AUTH_UNAVAILABLE'
                ? <Button variant="outline" onClick={full.reload}>Try again</Button>
                : !unlocking && <Button variant="accent" icon={LockOpen} onClick={unlock}>Show more</Button>}
            </Card>
          )}

          <Gallery images={images} title={a.title} category={a.category?.slug} id={a.id} />
          {isLocked('gallery') && (
            <p className="-mt-5 text-sm text-slate-600"><ImageIcon className="mr-1.5 inline size-4 text-slate-400" />{a.galleryCount} photos in total. <LockedValue onUnlock={unlock}>Log in to see them all</LockedValue></p>
          )}

          <Card className="p-6">
            <h2 className="text-lg">About this property</h2>
            {description
              ? <p className="mt-3 text-sm leading-relaxed whitespace-pre-line text-slate-700">{description}</p>
              : <p className="mt-3 text-sm text-slate-500">No description was provided in the auction notice.</p>}
            {isLocked('description') && <div className="mt-3"><LockedValue onUnlock={unlock}>Show more</LockedValue></div>}
          </Card>

          {(a.location || isLocked('location')) && (
            <Card className="p-6">
              <h2 className="flex items-center gap-2 text-lg"><MapPin className="size-5 text-accent-500" />Property address</h2>
              {a.location
                ? <p className="mt-3 text-sm leading-relaxed whitespace-pre-line text-slate-700">{a.location}</p>
                : <div className="mt-3"><LockedValue onUnlock={unlock}>Log in to see the full address</LockedValue></div>}
            </Card>
          )}

          <Card className="p-6">
            <h2 className="flex items-center gap-2 text-lg"><FileText className="size-5 text-accent-500" />Auction notice &amp; documents</h2>
            {isLocked('documents') ? (
              <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-600">
                {a.documentCount} document{a.documentCount === 1 ? '' : 's'} from the bank. <LockedValue onUnlock={unlock}>Log in to view</LockedValue>
              </div>
            ) : a.documents?.length ? (
              <ul className="mt-4 divide-y divide-slate-100">
                {a.documents.map((d, i) => {
                  const Icon = DOC_ICON[d.type] ?? FileText;
                  return (
                    <li key={d.url} className="flex items-center justify-between gap-3 py-3">
                      <span className="flex items-center gap-2 text-sm text-slate-700"><Icon className="size-4 text-slate-400" />Auction notice {a.documents.length > 1 ? i + 1 : ''} <Badge>{DOC_LABEL[d.type] ?? d.type}</Badge></span>
                      <Button href={d.url} target="_blank" rel="noopener noreferrer" size="sm" variant="outline">Open</Button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-3 text-sm text-slate-500">No notice documents are available to view here yet. Contact the bank for the official sale notice.</p>
            )}
          </Card>
        </div>

        <aside className="space-y-6 lg:sticky lg:top-24 lg:self-start">
          <Card className="p-6">
            <p className="text-xs text-slate-500">Reserve price</p>
            <p className="mt-1 text-3xl font-semibold text-brand-950">{formatINRCompact(a.reservePrice)}</p>
            {a.reservePrice != null && <p className="text-xs text-slate-500">{formatINR(a.reservePrice)}</p>}
            <div className="mt-4 grid grid-cols-2 gap-4 border-t border-slate-100 pt-4">
              <div><p className="text-xs text-slate-500">EMD</p><p className="font-semibold text-brand-950">{formatINRCompact(a.emdAmount)}</p></div>
              <div><p className="text-xs text-slate-500">Bid increment</p>{isLocked('bidIncrement') ? <LockedValue onUnlock={unlock} /> : <p className="font-semibold text-brand-950">{formatINRCompact(a.bidIncrement)}</p>}</div>
            </div>
            <dl className="mt-2 divide-y divide-slate-100 border-t border-slate-100">
              <Fact icon={CalendarClock} label="Auction starts">{formatAuctionDate(a.auctionDate, a.auctionTimeKnown)}</Fact>
              <Fact icon={CalendarX2} label="Auction ends">{a.auctionEndDate && formatAuctionDate(a.auctionEndDate, true)}</Fact>
              <Fact icon={ClipboardCheck} label="Last date for EMD">{isLocked('emdLastDate') ? <LockedValue onUnlock={unlock} /> : a.emdLastDate && formatAuctionDate(a.emdLastDate, a.emdLastTimeKnown)}</Fact>
              <Fact icon={CalendarClock} label="Inspection">{isLocked('inspectionDate') ? <LockedValue onUnlock={unlock} /> : a.inspectionDate && formatAuctionDate(a.inspectionDate, true)}</Fact>
            </dl>
            <SaveButton auctionId={a.id} variant="button" className="mt-4" />
          </Card>

          <Card className="p-6">
            <h2 className="text-base">Property facts</h2>
            <dl className="mt-1 divide-y divide-slate-100">
              <Fact icon={Tag} label="Property type">{a.propertyType}</Fact>
              <Fact icon={Ruler} label="Area">{isLocked('area') ? <LockedValue onUnlock={unlock} /> : a.area}</Fact>
              <Fact icon={KeyRound} label="Possession">{POSSESSION[a.possession]}</Fact>
              <Fact icon={Landmark} label="Bank">{a.bankName}</Fact>
              <Fact icon={Hash} label="Property ID">{a.propertyId}</Fact>
            </dl>
          </Card>

          {isLocked('bankContactDetails') ? (
            <Card className="p-6">
              <h2 className="flex items-center gap-2 text-base"><Landmark className="size-4 text-accent-500" />Bank contact</h2>
              <div className="mt-3"><LockedValue onUnlock={unlock}>Log in to see bank contact details</LockedValue></div>
            </Card>
          ) : a.bankContactWithheld && !a.bankContactDetails && (
            <Card className="p-6">
              <h2 className="flex items-center gap-2 text-base"><Landmark className="size-4 text-accent-500" />Bank contact</h2>
              <p className="mt-3 text-sm text-slate-600">The authorised officer's contact details are given in the bank's official sale notice{a.documents?.length || a.documentCount ? ' (see "Auction notice & documents")' : ''}. AuctionHub doesn't show them here.</p>
            </Card>
          )}

          {a.bankContactDetails && (
            <Card className="p-6">
              <h2 className="flex items-center gap-2 text-base"><Landmark className="size-4 text-accent-500" />Bank contact</h2>
              <p className="mt-3 text-sm leading-relaxed whitespace-pre-line text-slate-700">{a.bankContactDetails}</p>
            </Card>
          )}

          <p className="flex gap-2 rounded-lg bg-warning-50 p-3 text-xs text-warning-600">
            <TriangleAlert className="size-4 shrink-0" />
            Details come from the bank's auction notice. Confirm the price, dates and terms with the bank before you bid.
          </p>
        </aside>
      </div>

      <div className="container-page pb-12">
        <Link to={PATHS.auctions} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline"><ArrowLeft className="size-4" />Back to all auctions</Link>
      </div>

      <LoginDialog open={dialogOpen} onClose={() => setDialogOpen(false)} lockedLabels={labels} />
    </>
  );
}