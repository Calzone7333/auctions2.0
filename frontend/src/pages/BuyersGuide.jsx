import { CheckCircle2, FileSearch, Scale, Home, Calculator, Landmark, CalendarClock, ArrowRight } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { PATHS } from '@/config/site';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { Button, Card } from '@/components/ui';
import { Callout, CtaBand } from '@/components/content/Content';

const SECTIONS = [
  {
    id: 'notice', icon: FileSearch, title: 'Read the sale notice line by line',
    points: [
      'Confirm the property description, address and area match what you expect.',
      'Note the reserve price, EMD amount, bid increment and every deadline (EMD, inspection, auction, balance payment).',
      'Find the e-auction website and the authorised officer named in the notice.',
      'Look for known encumbrances or dues the bank has disclosed, and any condition that applies to you as the buyer.',
    ],
  },
  {
    id: 'title', icon: Scale, title: 'Check the title and legal position',
    points: [
      'Ask a property lawyer to review the title documents the bank makes available.',
      'Check for pending litigation or claims on the property, and whether the borrower has challenged the sale.',
      'Bank sales are usually "as is where is, as is what is". The bank doesn\'t guarantee the title beyond what the notice states.',
    ],
  },
  {
    id: 'possession', icon: Home, title: 'Understand possession',
    points: [
      'Physical possession: the bank holds the property and can hand it over after the sale.',
      'Symbolic possession: the bank has legal possession but the property may still be occupied. Getting vacant possession can take extra time and legal steps.',
      'Madras Auction shows the possession type when the listing records it. Confirm it with the bank.',
    ],
  },
  {
    id: 'costs', icon: Calculator, title: 'Budget for the full cost',
    points: [
      'Your bid is not the only cost. Add stamp duty and registration charges, and any unpaid property tax, maintenance, electricity or water dues the buyer must clear.',
      'Tax rules can apply too (for example, TDS on purchases of immovable property above the threshold set by law). Check with a tax adviser.',
      'Arrange finance before you bid. The balance has to be paid within the deadlines in the notice.',
    ],
  },
  {
    id: 'inspect', icon: CalendarClock, title: 'Inspect before you bid',
    points: [
      'Visit on the inspection date in the notice; contact the authorised officer to arrange it.',
      'Check the structure, access, boundaries and the neighbourhood.',
      'For vehicles and machinery, check the condition, the registration papers and any pending challans or loans.',
    ],
  },
  {
    id: 'bank', icon: Landmark, title: 'Deal only with the bank',
    points: [
      'Pay the EMD and the sale price only as the sale notice instructs, to the bank or its named e-auction service provider.',
      'Be wary of anyone offering to "fix" an auction or asking for payment on the bank\'s behalf.',
      'Madras Auction helps you find and compare listings; every bid and payment goes directly to the bank.',
    ],
  },
];

export default function BuyersGuide() {
  useDocumentTitle("Buyer's guide to bank auctions", 'What to check before you bid at a bank auction in Tamil Nadu: the sale notice, title, dues, possession, EMD and payment deadlines.');
  return (
    <>
      <PageHero
        title="Buyer's guide to bank auctions"
        description="Practical checks to make before you bid on a bank-auctioned property. This is general guidance, not legal or financial advice."
        crumbs={[{ label: "Buyer's guide" }]}
        image="buyers-guide"
      />
      <div className="container-page section grid gap-10 lg:grid-cols-[220px_1fr]">
        <nav aria-label="On this page" className="hidden lg:block">
          <ul className="sticky top-24 space-y-1 text-sm">
            {SECTIONS.map((s) => <li key={s.id}><a href={`#${s.id}`} className="block rounded-md px-3 py-1.5 text-slate-600 hover:bg-surface hover:text-brand-950">{s.title}</a></li>)}
          </ul>
        </nav>
        <div className="space-y-6">
          {SECTIONS.map(({ id, icon: Icon, title, points }) => (
            <Card key={id} id={id} className="scroll-mt-24 p-6 sm:p-8">
              <h2 className="flex items-center gap-3 text-xl"><span className="grid size-10 place-items-center rounded-lg bg-accent-50 text-accent-600"><Icon className="size-5" /></span>{title}</h2>
              <ul className="mt-5 space-y-3">
                {points.map((p) => <li key={p} className="flex gap-3 text-sm leading-relaxed text-slate-700"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-600" />{p}</li>)}
              </ul>
            </Card>
          ))}
          <Callout tone="warning" title="Get professional advice">
            Rules, taxes and charges differ by state and change over time. Before you commit money, take advice from a lawyer and a chartered accountant, and rely on the bank's sale notice over any summary, including this one.
          </Callout>
          <CtaBand title="Start with the listings" description="Filter by city, bank, budget and auction date.">
            <Button to={PATHS.upcoming} variant="accent" icon={ArrowRight}>Upcoming auctions</Button>
            <Button to={PATHS.howItWorks} variant="light">How it works</Button>
          </CtaBand>
        </div>
      </div>
    </>
  );
}
