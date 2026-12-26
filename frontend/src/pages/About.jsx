import {
  ArrowRight, Search, SlidersHorizontal, CalendarClock, FileText, Heart, Landmark, MapPin, Shapes, ShieldCheck, Eye, Scale, MessageSquare,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import PageHero from '@/components/layout/PageHero';
import { PATHS } from '@/config/site';
import { useAsync } from '@/hooks/useAsync';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { auctionService } from '@/services/auctionService';
import { formatCount } from '@/utils/format';
import { Button, SectionHeading, Skeleton } from '@/components/ui';
import { Callout, CtaBand, Feature, StepList } from '@/components/content/Content';
import { DiscoveryIllustration } from '@/components/content/Illustrations';

const FEATURES = [
  { icon: Search, title: 'One search across banks', text: 'Listings from many banks in one place, searchable by locality, city, bank or property ID.' },
  { icon: SlidersHorizontal, title: 'Filters that matter', text: 'Narrow by property type, city, reserve price, auction date, bank and possession type.' },
  { icon: CalendarClock, title: 'Dates in IST', text: 'Each auction is labelled upcoming, live or past from its date in Indian Standard Time.' },
  { icon: FileText, title: 'Notice details up front', text: 'Reserve price, EMD, bid increment, EMD deadline and inspection date, where the notice gives them.' },
  { icon: Heart, title: 'Save properties', text: 'Keep a shortlist in your dashboard once account features are switched on.' },
  { icon: Eye, title: 'Straight from the notice', text: "Every detail comes from the bank's auction notice, so what you compare is what the bank published." },
];

const PROCESS = [
  { icon: Search, title: 'Discover', body: 'Browse upcoming auctions, or search and filter all listings by what matters to you.' },
  { icon: FileText, title: 'Review', body: "Open a listing for the reserve price, EMD, dates, address and the bank's notice where available." },
  { icon: Scale, title: 'Verify', body: 'Inspect the property and check the title and dues, with professional advice where needed.' },
  { icon: Landmark, title: 'Bid with the bank', body: "Register, pay the EMD and bid on the bank's e-auction website named in the sale notice." },
];

function LiveNumbers() {
  const { data, loading, error } = useAsync(() => auctionService.stats(), []);
  if (error) return null; // the rest of the page doesn't depend on these numbers
  const s = data?.data;
  const items = [
    { icon: Shapes, label: 'Active listings', value: s?.activeListings },
    { icon: CalendarClock, label: 'Upcoming auctions', value: s?.upcomingAuctions },
    { icon: Landmark, label: 'Banks', value: s?.banks },
    { icon: MapPin, label: 'Cities', value: s?.cities },
  ];
  return (
    <section aria-label="Madras Auction in numbers" className="rounded-card border border-line bg-surface p-6 shadow-card">
      <dl className="grid grid-cols-2 gap-6 lg:grid-cols-4">
        {items.map(({ icon: Icon, label, value }) => (
          <div key={label} className="flex items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-900 text-accent-300"><Icon className="size-5" /></span>
            <div>
              <dd className="text-2xl font-semibold text-brand-950">{loading ? <Skeleton className="h-7 w-16" /> : formatCount(value)}</dd>
              <dt className="text-xs text-slate-500">{label}</dt>
            </div>
          </div>
        ))}
      </dl>
      <p className="mt-4 text-xs text-slate-500">Live figures from the listings database.</p>
    </section>
  );
}

export default function About() {
  useDocumentTitle('About Madras Auction – bank auction listings in Tamil Nadu', 'Madras Auction brings bank auction listings for property, vehicles, machinery and gold across Chennai and Tamil Nadu into one searchable platform, straight from banks\' auction notices.');
  return (
    <>
      <PageHero title="About Madras Auction" description="A simpler way to find properties and assets that banks are selling by auction." crumbs={[{ label: 'About us' }]} image="about" />

      <section className="container-page section grid items-center gap-12 lg:grid-cols-2">
        <div>
          <p className="mb-2 text-xs font-semibold tracking-widest text-accent-600 uppercase">Who we are</p>
          <h2 className="text-2xl sm:text-3xl">Bank auction listings, in one place</h2>
          <div className="mt-4 space-y-4 leading-relaxed text-slate-700">
            <p>
              When a borrower can't repay a loan, banks recover the money by selling the property or asset by auction. The sale notices are published, but they're scattered
              across newspapers, bank websites and e-auction portals, in different formats, and hard to compare.
            </p>
            <p>
              Madras Auction brings those listings together. You can search and compare them by city, bank, property type, reserve price and auction date, then go to the bank's
              notice and e-auction website to take part.
            </p>
          </div>
        </div>
        <DiscoveryIllustration className="mx-auto w-full max-w-lg" />
      </section>

      <div className="container-page"><LiveNumbers /></div>

      <section className="container-page section grid gap-8 md:grid-cols-2">
        <div className="rounded-card bg-ink p-8 text-white">
          <p className="text-xs font-semibold tracking-widest text-accent-300 uppercase">Our purpose</p>
          <h2 className="mt-2 text-2xl text-white">Make bank auctions easier to find and understand</h2>
          <p className="mt-3 leading-relaxed text-white/80">Buyers should be able to see what's on offer, when and at what reserve price, without hunting through dozens of sources.</p>
        </div>
        <div className="rounded-card border border-accent-200 bg-accent-50 p-8">
          <p className="text-xs font-semibold tracking-widest text-accent-700 uppercase">Our mission</p>
          <h2 className="mt-2 text-2xl">Clear, accurate bank auction listings</h2>
          <p className="mt-3 leading-relaxed text-slate-700">We present each listing exactly as the bank's records describe it, with a direct route to the official sale notice, so every decision starts from the source.</p>
        </div>
      </section>

      <section className="bg-surface">
        <div className="container-page section">
          <SectionHeading eyebrow="Platform features" title="How Madras Auction helps you discover properties" align="center" />
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => <Feature key={f.title} icon={f.icon} title={f.title}>{f.text}</Feature>)}
          </div>
        </div>
      </section>

      <section className="container-page section grid gap-12 lg:grid-cols-2">
        <div>
          <SectionHeading eyebrow="For buyers" title="How to use Madras Auction" description="From the first search to the bank's auction." />
          <StepList items={PROCESS} />
        </div>
        <div className="space-y-6">
          <h2 className="text-2xl">Why use Madras Auction</h2>
          <ul className="space-y-4">
            {[
              ['Save time', 'Compare listings from many banks with the same filters, instead of reading notices one by one.'],
              ['See dates clearly', 'Upcoming, live and past auctions are separated, with dates and times in IST.'],
              ['Know what you are looking at', 'Reserve price, EMD and deadlines are shown together, with the bank and property ID for reference.'],
              ['Free to browse', 'Searching and viewing listings needs no account and no payment.'],
            ].map(([t, d]) => (
              <li key={t} className="flex gap-3"><ShieldCheck className="mt-0.5 size-5 shrink-0 text-accent-500" /><div><p className="font-semibold text-brand-950">{t}</p><p className="text-sm text-slate-600">{d}</p></div></li>
            ))}
          </ul>
          <Callout title="How bidding works">
            <p>Each auction is conducted by the bank or lender named in the listing, on the e-auction portal given in its sale notice. Registration, EMD and bids all go directly to the bank.</p>
            <p className="mt-2">Before bidding, verify the title, possession and dues with the bank and take professional advice. Our <Link to={PATHS.guide} className="font-medium text-brand-600 hover:underline">Buyer&apos;s guide</Link> lists the key checks.</p>
          </Callout>
        </div>
      </section>

      <div className="container-page pb-16">
        <CtaBand title="Find your next property at auction" description="Browse current listings, or get in touch if you have a question.">
          <Button to={PATHS.auctions} variant="accent" icon={ArrowRight}>View all auctions</Button>
          <Button to={PATHS.contact} variant="light" icon={MessageSquare}>Contact us</Button>
        </CtaBand>
      </div>
    </>
  );
}
