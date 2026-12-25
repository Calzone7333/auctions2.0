import { Link } from 'react-router-dom';
import { ArrowRight, ShieldCheck, FileSearch, BellRing, Gavel, CalendarClock, MapPin, Landmark } from 'lucide-react';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { useAsync } from '@/hooks/useAsync';
import { PATHS } from '@/config/site';
import { CATEGORIES } from '@/data/categories';
import { auctionService } from '@/services/auctionService';
import { formatCount } from '@/utils/format';
import SearchBar from '@/components/auction/SearchBar';
import PageImage from '@/components/ui/PageImage';
import AuctionGrid from '@/components/auction/AuctionGrid';
import { Button, Card, EmptyState, SectionHeading, Skeleton } from '@/components/ui';

const FEATURES = [
  { icon: ShieldCheck, title: 'Taken from bank notices', text: 'Listings come from bank auction notices, with the bank named on every property.' },
  { icon: FileSearch, title: 'All the details up front', text: 'Reserve price, EMD and key auction dates on one page, where the notice provides them.' },
  { icon: BellRing, title: 'Never miss a date', text: 'Browse what is coming up next and plan your EMD before the deadline.' },
];

function StatsStrip({ stats, loading }) {
  const items = [
    { icon: Gavel, label: 'Upcoming auctions', value: stats?.upcomingAuctions },
    { icon: CalendarClock, label: 'In the next 7 days', value: stats?.next7Days },
    { icon: MapPin, label: 'Cities', value: stats?.cities },
    { icon: Landmark, label: 'Banks & lenders', value: stats?.banks },
  ];
  return (
    <dl className="mt-10 grid max-w-4xl grid-cols-2 gap-3 sm:grid-cols-4">
      {items.map(({ icon: Icon, label, value }) => (
        <div key={label} className="rounded-xl bg-white/10 px-4 py-3 ring-1 ring-white/15">
          <dt className="flex items-center gap-1.5 text-xs text-white/70"><Icon className="size-3.5" />{label}</dt>
          <dd className="mt-1 text-2xl font-semibold text-white">
            {loading ? <Skeleton className="h-7 w-14 bg-white/20" /> : value != null ? formatCount(value) : '—'}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export default function Home() {
  useDocumentTitle();
  const stats = useAsync(() => auctionService.stats(), []);
  const featured = useAsync(() => auctionService.featured(6), []);
  // Newly listed auctions that are still to come, minus those already shown as featured.
  const latest = useAsync(() => auctionService.list({ status: 'upcoming', sort: 'newest', limit: 12 }), []);

  const s = stats.data?.data;
  const counts = Object.fromEntries((s?.categories ?? []).map((c) => [c.value, c]));
  const featuredIds = new Set((featured.data?.data ?? []).map((a) => a.id));
  const latestItems = (latest.data?.data ?? []).filter((a) => !featuredIds.has(a.id)).slice(0, 6);

  return (
    <>
      {/* Hero */}
      <section className="relative overflow-hidden bg-brand-900">
        <PageImage name="home-hero" eager sizes="100vw" className="absolute inset-0 size-full object-[70%_center]" />
        <div aria-hidden className="absolute inset-0 bg-gradient-to-r from-brand-950/95 via-brand-900/80 to-brand-900/30" />
        <div aria-hidden className="absolute inset-0 bg-[radial-gradient(ellipse_at_bottom_left,rgba(224,165,38,0.15),transparent_55%)]" />
        <div className="container-page relative py-16 sm:py-24 lg:py-28">
          <p className="text-xs font-semibold tracking-widest text-accent-300 uppercase">Bank property e-auctions</p>
          <h1 className="mt-3 max-w-3xl text-3xl leading-tight text-white sm:text-5xl">
            Find bank auction properties in one place
          </h1>
          <p className="mt-4 max-w-2xl text-base text-white/75 sm:text-lg">
            Browse SARFAESI and NPA auctions from banks across the region, with reserve prices, EMD details and auction dates in IST.
          </p>
          <div className="mt-8 max-w-5xl"><SearchBar /></div>
          {!stats.error && <StatsStrip stats={s} loading={stats.loading} />}
        </div>
      </section>

      {/* Categories */}
      <section className="container-page section">
        <SectionHeading eyebrow="Browse" title="Explore by property type" />
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-7">
          {CATEGORIES.map(({ slug, name, icon: Icon }) => {
            const c = counts[slug];
            // Categories with nothing upcoming open the full list instead of an empty page.
            const to = c && !c.upcoming && c.count ? `${PATHS.auctions}?category=${slug}&status=all` : `${PATHS.auctions}?category=${slug}`;
            return (
              <Link key={slug} to={to}>
                <Card hover className="flex h-full flex-col items-center gap-3 p-5 text-center">
                  <span className="grid size-12 place-items-center rounded-xl bg-brand-50 text-brand-700"><Icon className="size-6" /></span>
                  <span className="text-sm font-medium text-brand-950">{name}</span>
                  <span className="text-xs text-slate-500">
                    {stats.loading ? <Skeleton className="mx-auto h-3 w-16" />
                      : c ? (c.upcoming ? `${formatCount(c.upcoming)} upcoming` : `${formatCount(c.count)} listed`) : ' '}
                  </span>
                </Card>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Featured: soonest upcoming */}
      <section className="bg-white">
        <div className="container-page section">
          <SectionHeading
            eyebrow="Featured"
            title="Upcoming auctions"
            description="The next auctions on the calendar. Times are in IST."
            action={<Button to={PATHS.upcoming} variant="outline" icon={ArrowRight}>View all upcoming</Button>}
          />
          <AuctionGrid
            auctions={featured.data?.data}
            loading={featured.loading}
            error={featured.error}
            onRetry={featured.reload}
            empty={<EmptyState icon={CalendarClock} title="No upcoming auctions right now" description="New auctions are added regularly. You can still browse past listings." action={<Button to={PATHS.results} variant="outline">See past auctions</Button>} />}
          />
        </div>
      </section>

      {/* Latest */}
      {(latest.loading || latest.error || latestItems.length > 0) && (
        <section className="container-page section">
          <SectionHeading
            eyebrow="Just added"
            title="Latest auctions"
            description="Recently listed properties with auctions still to come."
            action={<Button to={`${PATHS.auctions}?sort=newest`} variant="outline" icon={ArrowRight}>Browse all</Button>}
          />
          <AuctionGrid auctions={latestItems} loading={latest.loading} error={latest.error} onRetry={latest.reload} skeletons={3} />
        </section>
      )}

      {/* Why us */}
      <section className="bg-white">
        <div className="container-page section">
          <SectionHeading align="center" eyebrow="Why AuctionHub" title="A clearer way to buy bank-auctioned property" />
          <div className="grid gap-6 md:grid-cols-3">
            {FEATURES.map(({ icon: Icon, title, text }) => (
              <Card key={title} className="p-6">
                <Icon className="size-8 text-accent-500" />
                <h3 className="mt-4 text-lg">{title}</h3>
                <p className="mt-2 text-sm text-slate-600">{text}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>

      {/* CTA */}
      <section className="container-page section">
        <div className="flex flex-col items-start justify-between gap-6 rounded-2xl bg-brand-900 p-8 sm:flex-row sm:items-center sm:p-12">
          <div>
            <h2 className="text-2xl text-white">
              {s?.activeListings ? `${formatCount(s.activeListings)} bank auction listings to explore` : 'Explore bank auction listings'}
            </h2>
            <p className="mt-2 text-white/75">Search by city, property type, bank and budget.</p>
          </div>
          <Button to={PATHS.auctions} variant="accent" size="lg" icon={ArrowRight}>Browse auctions</Button>
        </div>
      </section>
    </>
  );
}
