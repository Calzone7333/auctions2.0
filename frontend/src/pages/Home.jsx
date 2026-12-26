import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, ShieldCheck, FileSearch, CalendarClock, MapPin, Landmark, Gavel, Search, FileCheck2,
  BadgeIndianRupee, Gem, Truck, Building2, Sparkles,
} from 'lucide-react';
import { useSeo } from '@/hooks/useSeo';
import { useAsync } from '@/hooks/useAsync';
import { useAuctionStats } from '@/hooks/useAuctionStats';
import { PATHS, SITE } from '@/config/site';
import { ASSET_GROUPS, GOLD_CATEGORY, PROPERTY_CATEGORIES, countFor } from '@/config/taxonomy';
import { hasPrices, planView, usePricing } from '@/config/pricing';
import { HOME_FAQ, faqText } from '@/content/faq';
import { auctionService } from '@/services/auctionService';
import { cn, formatCount } from '@/utils/format';
import SearchBar from '@/components/auction/SearchBar';
import AuctionGrid from '@/components/auction/AuctionGrid';
import PlanCard from '@/components/pricing/PlanCard';
import PageImage from '@/components/ui/PageImage';
import Reveal from '@/components/ui/Reveal';
import { GopuramPaths } from '@/components/brand/BrandMark';
import { Accordion, CtaBand } from '@/components/content/Content';
import Tabs, { TabPanel } from '@/components/ui/Tabs';
import { Button, Card, EmptyState, SectionHeading, Skeleton } from '@/components/ui';

const WHY = [
  { icon: Landmark, title: 'From bank auction notices', text: 'Every listing comes from a bank or lender\'s auction notice, and the bank is named on every listing.' },
  { icon: FileSearch, title: 'Key facts on one page', text: 'Reserve price, EMD, auction date and documents together, wherever the notice provides them.' },
  { icon: MapPin, title: 'Focused on Tamil Nadu', text: 'Search Chennai and towns across Tamil Nadu by city, bank, category and budget.' },
  { icon: ShieldCheck, title: 'Clear, verified details', text: 'Each listing shows what the bank\'s notice records, with representative images clearly labelled.' },
];

const STEPS = [
  { icon: Search, title: 'Find', text: 'Search by category, city, bank and budget, and shortlist auctions that fit.' },
  { icon: FileCheck2, title: 'Check', text: 'Read the bank\'s sale notice, inspect the asset and verify title and dues.' },
  { icon: BadgeIndianRupee, title: 'Register & pay EMD', text: 'Register on the bank\'s e-auction platform and pay the EMD before the deadline.' },
  { icon: Gavel, title: 'Bid with the bank', text: 'Take part in the bank\'s auction on the date given. The bank confirms the result.' },
];

const HOME_JSONLD = {
  '@context': 'https://schema.org',
  '@graph': [
    { '@type': 'Organization', '@id': `${SITE.url}/#org`, name: SITE.name, url: SITE.url, logo: `${SITE.url}/brand/icon.svg`, description: 'Bank auction listing platform for Chennai and Tamil Nadu: property, vehicle, machinery and gold auctions from banks and lenders.' },
    {
      '@type': 'WebSite', '@id': `${SITE.url}/#website`, name: SITE.name, url: SITE.url, publisher: { '@id': `${SITE.url}/#org` },
      potentialAction: { '@type': 'SearchAction', target: `${SITE.url}${PATHS.auctions}?q={search_term_string}`, 'query-input': 'required name=search_term_string' },
    },
    {
      '@type': 'FAQPage',
      mainEntity: HOME_FAQ.map((f) => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: faqText(f.a) } })),
    },
  ],
};

/** Live figures under the search bar (from /api/auctions/stats; nothing shown if it fails). */
function HeroStats({ stats, loading }) {
  const items = [
    { icon: Gavel, label: 'Upcoming auctions', value: stats?.upcomingAuctions },
    { icon: CalendarClock, label: 'In the next 7 days', value: stats?.next7Days },
    { icon: MapPin, label: 'Cities', value: stats?.cities },
    { icon: Landmark, label: 'Banks & lenders', value: stats?.banks },
  ];
  return (
    <dl className="mt-8 grid max-w-4xl animate-fade-up grid-cols-2 gap-3 [animation-delay:240ms] sm:grid-cols-4">
      {items.map(({ icon: Icon, label, value }) => (
        <div key={label} className="rounded-xl border border-line bg-surface/80 px-4 py-3 shadow-card backdrop-blur-sm">
          <dt className="flex items-center gap-1.5 text-xs text-slate-500"><Icon className="size-3.5 text-brand-600" />{label}</dt>
          <dd className="mt-1 text-2xl font-semibold tracking-tight text-brand-950 tabular-nums">
            {loading ? <Skeleton className="h-7 w-14" /> : value != null ? formatCount(value) : '—'}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Hero: full-width photo with the text, search and figures on the left (the original layout).
 * A warm white wash keeps the text side neutral and lets the photo show on the right;
 * on small screens the wash covers the whole photo so text stays readable.
 */
function Hero({ stats, loading, error }) {
  return (
    <section className="relative isolate overflow-hidden border-b border-line bg-canvas">
      <PageImage name="home-hero" eager sizes="100vw" className="absolute inset-0 -z-10 size-full object-cover object-[70%_center] saturate-[.7]" />
      {/* Muted navy tint. Screen blending only lightens, so the photo's deep sky becomes a medium-light navy
          (≈ #7189A5–#8297B0) while the lit buildings keep their detail. Off in dark mode, where the hero stays dark. */}
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-br from-transparent from-35% to-[#5f7593] mix-blend-screen lg:bg-gradient-to-r lg:from-25% lg:via-[#5f7593]/80 lg:via-55% lg:to-[#5f7593] dark:hidden" />
      {/* Warm cream wash behind the text, fading out towards the photo. Stronger on small screens, where text spans the full width. */}
      <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-br from-canvas/95 from-30% via-canvas/75 via-60% to-canvas/20 lg:bg-gradient-to-r lg:from-canvas lg:from-32% lg:via-canvas/60 lg:via-52% lg:to-transparent lg:to-78%" />
      <div aria-hidden className="absolute inset-0 -z-10 bg-[radial-gradient(ellipse_at_bottom_left,rgb(224_165_38/0.12),transparent_55%),radial-gradient(ellipse_at_top_right,rgb(224_165_38/0.10),transparent_45%)]" />
      <div className="container-page py-10 sm:py-14 lg:py-16">
        <p className="eyebrow animate-fade-up">Bank auctions · Chennai &amp; Tamil Nadu</p>
        <h1 className="mt-3 max-w-3xl animate-fade-up text-3xl leading-tight [animation-delay:60ms] sm:text-5xl">
          Find bank auction properties, vehicles &amp; gold <span className="text-accent-600">in one place</span>
        </h1>
        <p className="mt-4 max-w-2xl animate-fade-up text-base text-slate-600 [animation-delay:120ms] sm:text-lg">
          Browse SARFAESI and bank auctions across Tamil Nadu, with reserve prices, EMD details and auction dates in IST, taken from banks&apos; auction notices.
        </p>
        <div className="mt-7 max-w-5xl animate-fade-up [animation-delay:180ms]"><SearchBar /></div>
        <div className="mt-4 flex animate-fade-up flex-wrap items-center gap-x-5 gap-y-2 text-sm font-medium [animation-delay:210ms]">
          <Link to={PATHS.auctions} className="inline-flex items-center gap-1.5 text-brand-700 hover:text-brand-950 hover:underline">Browse all bank auctions<ArrowRight className="size-4" /></Link>
          <Link to={PATHS.pricing} className="inline-flex items-center gap-1.5 text-accent-700 hover:text-brand-950 hover:underline">View subscription plans<ArrowRight className="size-4" /></Link>
        </div>
        {!error && <HeroStats stats={stats} loading={loading} />}
      </div>
    </section>
  );
}

/** Compact category tile: icon, name, one-line description and a live count. */
function CategoryCard({ to, icon: Icon, name, description, count, loading, i, tone = 'brand' }) {
  return (
    <Reveal stagger={i} className="h-full">
      <Link to={to} className="group flex h-full flex-col items-start gap-2.5 rounded-2xl border border-line bg-surface p-3.5 shadow-card lift hover:border-accent-300 sm:flex-row sm:gap-3.5 sm:p-4">
        <span className={cn('grid size-11 shrink-0 place-items-center rounded-xl transition-colors duration-300',
          tone === 'gold' ? 'bg-accent-100 text-accent-700' : 'bg-brand-50 text-brand-700 group-hover:bg-brand-900 group-hover:text-accent-300')}>
          <Icon className="size-5" />
        </span>
        <span className="w-full min-w-0 flex-1">
          <span className="flex items-center justify-between gap-2">
            <h3 className="text-[0.95rem]">{name}</h3>
            <ArrowRight className="size-4 shrink-0 text-slate-400 transition-all duration-300 group-hover:translate-x-0.5 group-hover:text-accent-600" />
          </span>
          <span className="mt-0.5 hidden sm:block"><span className="line-clamp-1 text-sm text-slate-600">{description}</span></span>
          <span className="mt-1.5 block text-xs font-medium text-slate-500">
            {loading ? <Skeleton className="h-3.5 w-20" /> : count ? (count.upcoming ? `${formatCount(count.upcoming)} upcoming` : `${formatCount(count.count)} listed`) : ' '}
          </span>
        </span>
      </Link>
    </Reveal>
  );
}

/** 2. Categories: property types, machinery & vehicles and gold, with live counts. */
function Categories({ stats, loading }) {
  const cats = stats?.categories ?? [];
  const property = PROPERTY_CATEGORIES.filter((c) => c.slug !== 'other');
  return (
    <section className="container-page section">
      <SectionHeading eyebrow="Auction categories" title="Explore bank auctions by category"
        description="Residential and commercial property, land, machinery, vehicles and gold auctions from banks and lenders across Chennai and Tamil Nadu." />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {property.map((c, i) => (
          <CategoryCard key={c.slug} i={i} to={PATHS.propertyCategory(c.slug)} icon={c.icon} name={c.name} description={c.description} count={stats ? countFor(c.api, cats) : null} loading={loading} />
        ))}
        {ASSET_GROUPS.map((g, i) => (
          <CategoryCard key={g.slug} i={i + property.length} to={PATHS.assetGroup(g.slug)} icon={g.icon} name={g.name} description={g.description} count={stats ? countFor(g.api, cats) : null} loading={loading} />
        ))}
        <CategoryCard i={7} tone="gold" to={PATHS.gold} icon={GOLD_CATEGORY.icon} name="Gold" description={GOLD_CATEGORY.description} count={stats ? countFor('gold', cats) : null} loading={loading} />
      </div>
    </section>
  );
}

/**
 * 3. Listings in one tabbed section instead of four stacked ones (less scrolling).
 * Every tab is real data from the API; an empty tab shows an empty state, never placeholders.
 */
function ListingTabs({ tabs }) {
  const [active, setActive] = useState(tabs[0].id);
  const tab = tabs.find((t) => t.id === active) ?? tabs[0];
  return (
    <section className="border-y border-line bg-surface">
      <div className="container-page section">
        <SectionHeading eyebrow="Latest listings" title="Bank auction listings in Tamil Nadu"
          description="Featured, upcoming and newly added auctions with reserve price, EMD and auction date. Times are in IST."
          action={<Button to={tab.to} variant="outline" icon={ArrowRight} className="flex-row-reverse">{tab.linkLabel}</Button>} />
        <Tabs items={tabs} value={tab.id} onChange={setActive} label="Auction listings" className="mb-6" />
        <TabPanel label={tab.label}>
          <AuctionGrid
            auctions={tab.items}
            loading={tab.state.loading}
            error={tab.state.error}
            onRetry={tab.state.reload}
            skeletons={3}
            empty={<EmptyState icon={tab.icon} title={tab.emptyTitle} description="New auctions are added as banks publish their notices." action={<Button to={tab.to} variant="outline">{tab.linkLabel}</Button>} />}
          />
        </TabPanel>
      </div>
    </section>
  );
}

/** 4. How to explore bank auction opportunities. */
function HowItWorksBand() {
  return (
    <section className="relative overflow-hidden bg-ink text-white">
      <svg aria-hidden viewBox="0 0 48 48" className="pointer-events-none absolute -top-12 -right-16 h-[20rem] fill-white/[0.03]"><GopuramPaths /></svg>
      <div className="container-page section relative">
        <div className="mb-8 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="max-w-2xl">
            <p className="eyebrow text-accent-300">How it works</p>
            <h2 className="mt-2 text-2xl text-white sm:text-[2rem] sm:leading-tight">How to buy at a bank auction, in four steps</h2>
            <p className="mt-2 text-white/70">Find the right listing here, then register and bid on the bank&apos;s e-auction portal named in its sale notice.</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-3">
            <Button to={PATHS.howItWorks} variant="accent" icon={ArrowRight} className="flex-row-reverse">How auctions work</Button>
            <Button to={PATHS.guide} variant="light">Buyer&apos;s guide</Button>
          </div>
        </div>
        <ol className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map(({ icon: Icon, title, text }, i) => (
            <Reveal as="li" key={title} stagger={i} className="relative rounded-2xl border border-white/10 bg-white/[0.04] p-5">
              <span className="absolute top-4 right-5 text-3xl font-semibold text-white/10 tabular-nums">{String(i + 1).padStart(2, '0')}</span>
              <span className="grid size-10 place-items-center rounded-xl bg-accent-400 text-[#0a1a31]"><Icon className="size-5" /></span>
              <h3 className="mt-3.5 text-base text-white">{title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-white/70">{text}</p>
            </Reveal>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** 5. Key platform benefits: one horizontal row. */
function Benefits() {
  return (
    <section className="container-page section">
      <SectionHeading eyebrow={`Why ${SITE.name}`} title="Bank auction opportunities, clearly presented" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {WHY.map(({ icon: Icon, title, text }, i) => (
          <Reveal key={title} stagger={i}>
            <Card className="h-full p-5">
              <span className="grid size-10 place-items-center rounded-xl bg-accent-50 text-accent-700"><Icon className="size-5" /></span>
              <h3 className="mt-3.5 text-base">{title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-slate-600">{text}</p>
            </Card>
          </Reveal>
        ))}
      </div>
    </section>
  );
}

/** 6. Pricing preview: same data and card as the Pricing page (config/pricing.js). */
function PricingPreview() {
  const pricing = usePricing();
  const plans = pricing.plans.map((p) => planView(p, pricing.plans));
  const priced = hasPrices(pricing);
  const cta = pricing.checkout.enabled ? { label: 'Choose plan', to: PATHS.pricing } : { label: 'Contact us', to: `${PATHS.contact}?subject=general` };
  return (
    <section className="border-y border-line bg-surface-2/60">
      <div className="container-page section">
        <SectionHeading
          eyebrow="Pricing"
          title="Subscription plans for auction buyers"
          description={priced
            ? 'Browse listings free, and subscribe for the period that suits your search.'
            : 'Browse listings free. Monthly, quarterly, half-yearly and annual plans are available; contact us for subscription details.'}
          action={<Button to={PATHS.pricing} variant="outline" icon={ArrowRight} className="flex-row-reverse">View pricing</Button>}
        />
        <div className="grid gap-4 pt-3 sm:grid-cols-2 lg:grid-cols-4">
          {plans.map((p, i) => <Reveal key={p.id} stagger={i}><PlanCard plan={p} compact cta={cta} /></Reveal>)}
        </div>
      </div>
    </section>
  );
}

const pick = (r) => r.data?.data ?? null;
const listState = (r) => ({ loading: r.loading, error: r.error, reload: r.reload });

export default function Home() {
  useSeo({
    description: 'Find bank auction properties in Chennai and Tamil Nadu: residential, commercial and industrial property, land, vehicles, machinery and gold auctions with reserve price, EMD and auction dates.',
    jsonLd: HOME_JSONLD,
  });
  const { stats, loading: statsLoading, error: statsError } = useAuctionStats();
  const featured = useAsync(() => auctionService.featured(6), []);
  const upcoming = useAsync(() => auctionService.list({ status: 'upcoming', sort: 'date_asc', limit: 12 }), []);
  const latest = useAsync(() => auctionService.list({ status: 'upcoming', sort: 'newest', limit: 12 }), []);
  const assets = useAsync(() => auctionService.list({ category: 'machinery-vehicles', status: 'all', sort: 'newest', limit: 6 }), []);
  const gold = useAsync(() => auctionService.list({ category: 'gold', status: 'all', sort: 'newest', limit: 6 }), []);

  const featuredItems = pick(featured) ?? [];
  const tabs = [
    { id: 'featured', label: 'Featured', icon: Building2, items: featuredItems, state: listState(featured), to: PATHS.propertyHub, linkLabel: 'All property auctions', emptyTitle: 'No featured auctions right now' },
    { id: 'upcoming', label: 'Upcoming', icon: CalendarClock, items: (pick(upcoming) ?? []).slice(0, 6), state: listState(upcoming), to: PATHS.upcoming, linkLabel: 'All upcoming auctions', emptyTitle: 'No upcoming auctions right now' },
    { id: 'recent', label: 'Recently added', icon: Sparkles, items: (pick(latest) ?? []).slice(0, 6), state: listState(latest), to: `${PATHS.auctions}?sort=newest`, linkLabel: 'All new listings', emptyTitle: 'No new listings right now' },
    { id: 'assets', label: 'Machinery & vehicles', icon: Truck, items: pick(assets) ?? [], state: listState(assets), to: PATHS.machineryVehicles, linkLabel: 'All machinery & vehicles', emptyTitle: 'No machinery or vehicle listings right now' },
    { id: 'gold', label: 'Gold', icon: Gem, items: pick(gold) ?? [], state: listState(gold), to: PATHS.gold, linkLabel: 'All gold auctions', emptyTitle: 'No gold auctions listed right now' },
  ];

  return (
    <>
      <Hero stats={stats} loading={statsLoading} error={statsError} />
      <Categories stats={stats} loading={statsLoading} />
      <ListingTabs tabs={tabs} />
      <HowItWorksBand />
      <Benefits />
      <PricingPreview />

      {/* 7. FAQ */}
      <section className="container-page section grid gap-8 lg:grid-cols-[1fr_1.6fr]">
        <div>
          <SectionHeading eyebrow="FAQ" title="Bank auction questions, answered" description="Quick answers about bank auctions, EMD, possession and Madras Auction plans." className="mb-5" />
          <Button to={PATHS.faq} variant="outline" icon={ArrowRight} className="flex-row-reverse">All FAQs</Button>
        </div>
        <Accordion items={HOME_FAQ} />
      </section>

      {/* 8. Final call to action */}
      <div className="container-page pb-12 sm:pb-16">
        <CtaBand title="Find your next bank auction opportunity" description="Search property, vehicle, machinery and gold auctions across Chennai and Tamil Nadu, all in one place.">
          <Button to={PATHS.auctions} variant="accent" icon={ArrowRight} className="flex-row-reverse">Browse auctions</Button>
          <Button to={PATHS.pricing} variant="light">View pricing</Button>
        </CtaBand>
      </div>
    </>
  );
}
