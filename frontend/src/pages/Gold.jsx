import { FileText, Scale, CalendarClock, Landmark } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import AuctionBrowser from '@/components/auction/AuctionBrowser';
import HubStats from '@/components/content/HubStats';
import Reveal from '@/components/ui/Reveal';
import { Card } from '@/components/ui';
import { GOLD_CATEGORY, countFor } from '@/config/taxonomy';
import { useAuctionStats } from '@/hooks/useAuctionStats';
import { useSeo } from '@/hooks/useSeo';

// General buying checks only. Gold-specific details (weight, purity, item list) come from each bank's
// notice; the listing data has no such fields, so none are shown or invented here.
const CHECKS = [
  { icon: FileText, title: 'Read the sale notice', text: 'The bank\'s notice is the official description of the lot. Open it from the listing where available.' },
  { icon: Scale, title: 'Confirm the lot details', text: 'Check the item description, weight and purity with the bank before bidding, where the notice gives them.' },
  { icon: CalendarClock, title: 'Note the dates', text: 'Auction date, EMD deadline and any viewing date are shown on the listing when the bank provides them.' },
  { icon: Landmark, title: 'Deal with the bank', text: 'Gold auctions are conducted by the bank or lender. Madras Auction only lists them.' },
];

export default function Gold() {
  const { stats, loading } = useAuctionStats();
  const counts = countFor(GOLD_CATEGORY.api, stats?.categories ?? []);
  useSeo({ title: GOLD_CATEGORY.seo.title, description: GOLD_CATEGORY.seo.description });

  return (
    <>
      <PageHero
        eyebrow="Gold auctions"
        title="Gold & jewellery auctions"
        description="Gold ornaments and jewellery put up for auction by banks and lenders, listed with the bank, auction date and notice where available."
        crumbs={[{ label: 'Gold' }]}
        aside={<HubStats loading={loading} items={[{ label: 'Upcoming auctions', value: stats ? counts.upcoming : null }, { label: 'Listings', value: stats ? counts.count : null }]} />}
      />
      <section className="container-page pt-10">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {CHECKS.map(({ icon: Icon, title, text }, i) => (
            <Reveal key={title} stagger={i}>
              <Card className="h-full p-5">
                <span className="grid size-10 place-items-center rounded-xl bg-accent-100 text-accent-700"><Icon className="size-5" /></span>
                <h2 className="mt-4 text-base">{title}</h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{text}</p>
              </Card>
            </Reveal>
          ))}
        </div>
      </section>
      <AuctionBrowser
        fixedFilters={{ category: GOLD_CATEGORY.api }}
        defaultStatus="all"
        emptyText="There are no gold auctions listed right now. New listings are added as banks publish them."
      />
    </>
  );
}
