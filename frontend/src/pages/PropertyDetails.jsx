import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft, CalendarClock, FileText, Film, Hash, Image as ImageIcon, KeyRound, Landmark, Lock, LockOpen,
  MapPin, Ruler, SearchX, Tag, TriangleAlert, Layers, ExternalLink, ScrollText, Info, Download,
} from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { PATHS, SITE } from '@/config/site';
import { crumbsForCategory, displayCategory } from '@/config/taxonomy';
import { useAsync } from '@/hooks/useAsync';
import { useSeo } from '@/hooks/useSeo';
import { auctionService } from '@/services/auctionService';
import { formatAuctionDate, formatINR, formatINRCompact } from '@/utils/format';
import { Badge, Button, Card, EmptyState, ErrorState, Skeleton, StatusBadge } from '@/components/ui';
import SaveButton from '@/components/auction/SaveButton';
import { daysUntil } from '@/components/auction/AuctionCard';
import PremiumLock from '@/components/listing/PremiumLock';
import LoginDialog from '@/components/auth/LoginDialog';
import { DateTimeline, DetailSection, EnquiryCard, Gallery, KeyFacts, RelatedListings, SpecList } from '@/components/listing/ListingSections';
import { useAuth } from '@/context/AuthContext';
import { clearAuction, loginLocation, registerPath, rememberAuction, rememberedAuction } from '@/utils/authRedirect';

const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const POSSESSION = { physical: 'Physical possession', symbolic: 'Symbolic possession' };
const DOC_ICON = { pdf: FileText, image: ImageIcon, video: Film };
const DOC_LABEL = { pdf: 'PDF', image: 'Image', video: 'Video' };

/** Human labels for fields the public endpoint can lock (login-gated details; see auction.routes.js). */
const LOCK_LABELS = {
  description: 'the full description', location: 'the full address', area: 'the area', bidIncrement: 'the bid increment',
  emdLastDate: 'the EMD deadline', inspectionDate: 'the inspection date', gallery: 'more photos',
  pastAuction: "this past auction's price and dates", documents: 'the sale notice documents', bankContactDetails: 'bank contact details',
};

function LockedValue({ onUnlock, children }) {
  return (
    <button type="button" onClick={onUnlock} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">
      <Lock className="size-3.5" />{children}
    </button>
  );
}

function DetailsSkeleton() {
  return (
    <div className="container-page grid gap-8 py-10 lg:grid-cols-[1fr_380px]">
      <div className="space-y-6"><Skeleton className="aspect-[16/9] rounded-card" /><Skeleton className="h-24" /><Skeleton className="h-48" /></div>
      <Skeleton className="h-96 rounded-card" />
    </div>
  );
}

/** The same signed link, asking for a download instead of opening it. Files kept elsewhere simply open. */
const downloadUrl = (url) => (/\/uploads\/[^/?]+(\?|$)/.test(url) ? `${url}${url.includes('?') ? '&' : '?'}download=1` : url);

/** Unique, factual description for search results, built only from fields present in the listing. */
function seoDescription(a) {
  const place = [a.locality, a.city].filter(Boolean).join(', ');
  const parts = [
    `${displayCategory(a.category) ?? 'Bank'} auction${place ? ` in ${place}` : ''}`,
    a.bankName && `by ${a.bankName}`,
    a.reservePrice != null && `Reserve price ${formatINRCompact(a.reservePrice)}`,
    a.emdAmount != null && `EMD ${formatINRCompact(a.emdAmount)}`,
    a.auctionDate && `Auction ${formatAuctionDate(a.auctionDate, a.auctionTimeKnown)}`,
  ].filter(Boolean);
  return `${parts.join('. ')}. View details and the sale notice on ${SITE.name}.`;
}

export default function PropertyDetails() {
  const { id } = useParams();
  const valid = ID_RE.test(id ?? '');
  const { status: authStatus, user } = useAuth();
  const navigate = useNavigate();
  const [dialogOpen, setDialogOpen] = useState(false);
  const pub = useAsync(() => (valid ? auctionService.getById(id) : Promise.reject(Object.assign(new Error('Not found'), { status: 404 }))), [id]);
  const p = pub.data?.data;
  // Missing `access` = an API without the gate = full details (today's behaviour).
  const gated = p?.access === 'preview' && (p.locked?.length ?? 0) > 0;
  // Premium required (backend PREMIUM_ACCESS_REQUIRED): logging in is not enough, so the way in is a plan.
  const needsPremium = p?.requires === 'premium';
  const mayOpen = authStatus === 'signedIn' && (!needsPremium || user?.accountType === 'PREMIUM');
  const full = useAsync(() => (gated && mayOpen ? auctionService.getFull(id) : Promise.resolve(null)), [id, gated, mayOpen]);
  // Full details are shown only while this visitor may open them (they go as soon as the session ends).
  const opened = gated && mayOpen ? full.data?.data ?? null : null;
  const a = opened ?? p;
  const locked = gated && !opened ? p.locked : [];
  const isLocked = (k) => locked.includes(k);
  // Remember this auction, so signing up and paying ends back here.
  const here = PATHS.property(id);
  const remember = () => rememberAuction(here, p?.title);
  const unlock = () => { if (needsPremium) { remember(); navigate(PATHS.pricing); } else setDialogOpen(true); };
  const logIn = () => { remember(); const to = loginLocation({ next: here }); navigate(to.to, { state: to.state }); };
  const register = () => { remember(); navigate(registerPath(PATHS.pricing)); };
  const premiumActions = { signedOut: authStatus === 'signedOut', onPlans: unlock, onLogin: logIn, onRegister: register };
  useEffect(() => { if (opened && rememberedAuction()?.path === here) clearAuction(); }, [opened, here]);
  const see = needsPremium ? 'Get Premium' : 'Log in';

  // More in the same category (real listings; the current one is filtered out).
  const catSlug = a?.category?.slug;
  const related = useAsync(
    () => (catSlug ? auctionService.list({ category: catSlug, status: 'upcoming', sort: 'date_asc', limit: 4 }) : Promise.resolve(null)),
    [catSlug],
  );
  const relatedItems = (related.data?.data ?? []).filter((r) => r.id !== a?.id).slice(0, 3);

  const groupCrumbs = catSlug ? crumbsForCategory(catSlug, PATHS) : [{ label: 'Auctions', to: PATHS.auctions }];
  const crumbs = [...groupCrumbs, { label: a?.propertyId ?? `#${id}` }];
  useSeo({
    title: a ? `${a.title}${a.city ? ` – ${a.city}` : ''}` : 'Auction details',
    description: a ? seoDescription(a) : undefined,
    path: PATHS.property(id),
    type: 'article',
    image: a?.image ?? undefined,
    noindex: pub.error?.status === 404,
    jsonLd: a ? {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [{ label: 'Home', to: '/' }, ...groupCrumbs, { label: a.propertyId ?? `#${id}`, to: PATHS.property(id) }]
        .map((c, i) => ({ '@type': 'ListItem', position: i + 1, name: c.label, item: `${SITE.url}${c.to}` })),
    } : undefined,
  });

  const { loading, error, reload } = pub;
  if (loading) return (<><PageHero title="Loading listing…" compact crumbs={crumbs} /><DetailsSkeleton /></>);
  if (error?.status === 404) {
    return (
      <>
        <PageHero title="Listing not found" compact crumbs={crumbs} />
        <div className="container-page section">
          <EmptyState icon={SearchX} title="We couldn't find this auction" description="It may have been removed, or the link is incorrect." action={<Button to={PATHS.auctions}>Browse auctions</Button>} />
        </div>
      </>
    );
  }
  if (error) return (<><PageHero title="Auction details" compact crumbs={crumbs} /><div className="container-page section"><ErrorState error={error} onRetry={reload} /></div></>);

  const place = [a.locality, a.city].filter(Boolean).join(', ');
  const images = a.gallery ?? (a.image ? [a.image] : []);
  const description = a.description ?? a.summary;
  const labels = locked.map((k) => LOCK_LABELS[k]).filter(Boolean);
  const unlocking = gated && mayOpen && full.loading;
  const fullError = gated && mayOpen && full.error;
  const group = displayCategory(a.category);
  const days = a.status === 'upcoming' ? daysUntil(a.auctionDate) : null;
  const docs = !isLocked('documents') ? a.documents ?? [] : [];

  return (
    <>
      <PageHero title={a.title} compact crumbs={crumbs}>
        <div className="mt-4 flex flex-wrap items-center gap-2 text-sm text-slate-600">
          <StatusBadge status={a.status} />
          {group && <Badge tone="accent">{group}</Badge>}
          {days != null && <Badge tone="brand">{days === 0 ? 'Auction today' : days === 1 ? 'Auction tomorrow' : `Auction in ${days} days`}</Badge>}
          {place && <span className="flex items-center gap-1.5"><MapPin className="size-4 text-slate-400" />{place}</span>}
        </div>
      </PageHero>

      <div className="container-page pt-8">
        <KeyFacts items={[
          { label: 'Reserve price', value: a.pastLocked ? 'With Premium' : formatINRCompact(a.reservePrice), hint: a.reservePrice != null ? formatINR(a.reservePrice) : null },
          { label: 'EMD', value: a.pastLocked ? 'With Premium' : formatINRCompact(a.emdAmount), hint: a.emdAmount != null ? formatINR(a.emdAmount) : null },
          { label: 'Auction date', value: a.auctionDate ? formatAuctionDate(a.auctionDate, false) : a.pastLocked ? 'With Premium' : 'To be confirmed', hint: a.auctionDate && a.auctionTimeKnown ? formatAuctionDate(a.auctionDate, true) : null },
          { label: 'Bank', value: a.bankName ?? '—' },
        ]} />
      </div>

      <div className="container-page grid gap-8 py-8 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          {locked.length > 0 && (
            <Card className="flex flex-col gap-4 border-accent-200 bg-accent-50 p-5 sm:flex-row sm:items-center" aria-live="polite">
              <Lock className="size-6 shrink-0 text-accent-600" />
              <div className="flex-1 text-sm text-slate-700">
                <p className="font-semibold text-brand-950">{unlocking ? 'Opening the full details…' : "You're viewing a preview"}</p>
                {fullError ? (
                  <p>{fullError.code === 'AUTH_UNAVAILABLE' ? "Full details can't be opened because sign-in isn't switched on yet." : fullError.status === 429 ? 'Too many requests. Please wait a few minutes and try again.' : "We couldn't open the full details. Please try again."}</p>
                ) : <p>{see} to see {labels.join(', ')}.</p>}
              </div>
              {fullError && fullError.code !== 'AUTH_UNAVAILABLE'
                ? <Button variant="outline" onClick={full.reload}>Try again</Button>
                : !unlocking && <Button variant="accent" icon={LockOpen} onClick={unlock}>{needsPremium ? 'See Premium plans' : 'Show more'}</Button>}
              {needsPremium && authStatus === 'signedOut' && !unlocking && <Button variant="outline" onClick={logIn}>Log in</Button>}
            </Card>
          )}

          <Gallery images={images} title={a.title} category={a.category?.slug} id={a.id} />
          {isLocked('gallery') && (
            <p className="-mt-3 text-sm text-slate-600"><ImageIcon className="mr-1.5 inline size-4 text-slate-400" />{a.galleryCount ? `${a.galleryCount} photos in total.` : 'More photos are available.'} <LockedValue onUnlock={unlock}>{see} to see them all</LockedValue></p>
          )}

          <DetailSection id="specs" icon={Layers} title="Specifications">
            <SpecList items={[
              { icon: Tag, label: 'Category', value: group },
              { icon: ScrollText, label: 'Type (as described by the bank)', value: a.propertyType },
              { icon: Ruler, label: 'Area', value: isLocked('area') ? <LockedValue onUnlock={unlock}>{see} to see</LockedValue> : a.area },
              { icon: KeyRound, label: 'Possession', value: POSSESSION[a.possession] },
              { icon: MapPin, label: 'Locality', value: a.locality },
              { icon: MapPin, label: 'City', value: a.city },
              { icon: Landmark, label: 'Bank', value: a.bankName },
              { icon: Hash, label: 'Listing ID', value: a.propertyId },
            ]} />
          </DetailSection>

          <DetailSection id="about" icon={Info} title="About this listing">
            {isLocked('description') && needsPremium
              ? <PremiumLock blurred busy={unlocking} title="Full description is part of Premium" {...premiumActions}>Read the complete property description from the bank&apos;s auction notice.</PremiumLock>
              : description
              ? <p className="text-sm leading-relaxed whitespace-pre-line text-slate-700">{description}</p>
              : <p className="text-sm text-slate-500">No description was provided in the auction notice.</p>}
            {isLocked('description') && !needsPremium && <div className="mt-3"><LockedValue onUnlock={unlock}>Show more</LockedValue></div>}
          </DetailSection>

          {(a.location || isLocked('location') || place) && (
            <DetailSection id="location" icon={MapPin} title="Location">
              {a.location
                ? <p className="text-sm leading-relaxed whitespace-pre-line text-slate-700">{a.location}</p>
                : isLocked('location') ? <>{place && <p className="mb-2 text-sm text-slate-700">{place}</p>}<LockedValue onUnlock={unlock}>{see} to see the full address</LockedValue><br /></>
                  : <p className="text-sm text-slate-700">{place}</p>}
              {(a.location || place) && (
                <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([a.locality, a.city, 'Tamil Nadu'].filter(Boolean).join(', '))}`}
                  target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">
                  View area on Google Maps<ExternalLink className="size-3.5" />
                </a>
              )}
            </DetailSection>
          )}

          <DetailSection id="documents" icon={FileText} title="Auction notice & documents">
            {isLocked('documents') && needsPremium ? (
              <PremiumLock busy={unlocking} title="The sale notice is available to Premium members" {...premiumActions} />
            ) : isLocked('documents') ? (
              <div className="flex flex-wrap items-center gap-2 text-sm text-slate-600">
                {a.documentCount} document{a.documentCount === 1 ? '' : 's'} from the bank. <LockedValue onUnlock={unlock}>{see} to view</LockedValue>
              </div>
            ) : docs.length ? (
              <ul className="divide-y divide-line">
                {docs.map((d, i) => {
                  const Icon = DOC_ICON[d.type] ?? FileText;
                  return (
                    <li key={d.url} className="flex items-center justify-between gap-3 py-3 first:pt-0">
                      <span className="flex items-center gap-2 text-sm text-slate-700"><Icon className="size-4 text-slate-400" />Auction notice {docs.length > 1 ? i + 1 : ''} <Badge>{DOC_LABEL[d.type] ?? d.type}</Badge></span>
                      <span className="flex shrink-0 gap-2">
                        <Button href={d.url} target="_blank" rel="noopener noreferrer" size="sm" variant="outline" icon={ExternalLink}>Open</Button>
                        <Button href={downloadUrl(d.url)} target="_blank" rel="noopener noreferrer" size="sm" variant="outline" icon={Download}>Download</Button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-slate-500">No notice documents are available to view here yet. Contact the bank for the official sale notice.</p>
            )}
          </DetailSection>
        </div>

        <aside className="space-y-6 lg:sticky lg:top-28 lg:self-start">
          <Card className="p-6">
            <p className="text-xs text-slate-500">Reserve price</p>
            <p className="mt-1 text-3xl font-semibold tracking-tight text-brand-950">{a.pastLocked ? <LockedValue onUnlock={unlock}>Past price with Premium</LockedValue> : formatINRCompact(a.reservePrice)}</p>
            {a.reservePrice != null && <p className="text-xs text-slate-500">{formatINR(a.reservePrice)}</p>}
            <div className="mt-4 grid grid-cols-2 gap-4 border-t border-line pt-4">
              <div><p className="text-xs text-slate-500">EMD</p><p className="font-semibold text-brand-950">{formatINRCompact(a.emdAmount)}</p></div>
              <div><p className="text-xs text-slate-500">Bid increment</p>{isLocked('bidIncrement') ? <LockedValue onUnlock={unlock}>{see} to see</LockedValue> : <p className="font-semibold text-brand-950">{formatINRCompact(a.bidIncrement)}</p>}</div>
            </div>
            <div className="mt-5 border-t border-line pt-5">
              <h2 className="mb-4 flex items-center gap-2 text-sm font-semibold"><CalendarClock className="size-4 text-accent-600" />Important dates</h2>
              <DateTimeline items={[
                { label: 'Inspection', iso: a.inspectionDate, timeKnown: true, locked: isLocked('inspectionDate'), lockedNode: <LockedValue onUnlock={unlock}>{see} to see</LockedValue> },
                { label: 'Last date for EMD', iso: a.emdLastDate, timeKnown: a.emdLastTimeKnown, locked: isLocked('emdLastDate'), lockedNode: <LockedValue onUnlock={unlock}>{see} to see</LockedValue> },
                { label: 'Auction starts', iso: a.auctionDate, timeKnown: a.auctionTimeKnown, locked: a.pastLocked, lockedNode: <LockedValue onUnlock={unlock}>With Premium</LockedValue> },
                { label: 'Auction ends', iso: a.auctionEndDate, timeKnown: true },
              ]} />
            </div>
            {docs[0] && <Button href={docs[0].url} target="_blank" rel="noopener noreferrer" variant="accent" icon={FileText} className="mt-6 w-full">View sale notice</Button>}
            <SaveButton auctionId={a.id} variant="button" className="mt-3" />
          </Card>

          <Card className="p-6">
            <h2 className="flex items-center gap-2 text-base"><Landmark className="size-4 text-accent-600" />Bank information</h2>
            {a.bankName && <p className="mt-3 text-sm font-medium text-brand-950">{a.bankName}</p>}
            {isLocked('bankContactDetails') ? (
              <div className="mt-2"><LockedValue onUnlock={unlock}>{see} to see bank contact details</LockedValue></div>
            ) : a.bankContactDetails ? (
              <p className="mt-2 text-sm leading-relaxed whitespace-pre-line text-slate-700">{a.bankContactDetails}</p>
            ) : (
              <p className="mt-2 text-sm text-slate-600">
                {a.bankContactWithheld
                  ? `The authorised officer's contact details are given in the bank's official sale notice${docs.length || a.documentCount ? ' (see "Auction notice & documents")' : ''}.`
                  : 'Contact details for the authorised officer are in the bank\'s sale notice.'}
              </p>
            )}
          </Card>

          <EnquiryCard propertyId={a.propertyId} id={a.id} />

          <p className="flex gap-2 rounded-xl bg-warning-50 p-3.5 text-xs leading-relaxed text-warning-600">
            <TriangleAlert className="size-4 shrink-0" />
            Details come from the bank's auction notice. Confirm the price, dates and terms with the bank, which conducts this auction, before you bid.
          </p>
        </aside>
      </div>

      <RelatedListings title={`More upcoming ${group ? group.toLowerCase() : ''} auctions`.replace(/\s+/g, ' ')} items={relatedItems} />

      <div className="container-page pb-12">
        <Link to={groupCrumbs[groupCrumbs.length - 1]?.to ?? PATHS.auctions} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">
          <ArrowLeft className="size-4" />Back to {groupCrumbs[groupCrumbs.length - 1]?.label ?? 'all auctions'}
        </Link>
      </div>

      <LoginDialog open={dialogOpen} onClose={() => setDialogOpen(false)} lockedLabels={labels} />
    </>
  );
}
