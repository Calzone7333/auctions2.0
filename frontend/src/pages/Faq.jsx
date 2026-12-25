import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, SearchX, MessageSquare } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { PATHS } from '@/config/site';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { Button, EmptyState, Input } from '@/components/ui';
import { Accordion, CtaBand } from '@/components/content/Content';

const L = ({ to, children }) => <Link to={to} className="font-medium text-brand-600 hover:underline">{children}</Link>;

export const FAQ_GROUPS = [
  {
    id: 'auctions', title: 'Auctions and AuctionHub',
    items: [
      { q: 'What is AuctionHub?', a: <>AuctionHub is a website for finding properties and assets that banks are selling by auction. It collects listings in one place so you can search by city, bank, property type, price and date. See <L to={PATHS.about}>About us</L>.</> },
      { q: 'Does AuctionHub conduct the auctions?', a: "No. Every auction is conducted by the bank named in the listing, usually on an e-auction website given in the bank's sale notice. AuctionHub doesn't take bids or payments and isn't the seller." },
      { q: 'Where do the listings come from?', a: "From banks' public auction notices. We show what the notice records: reserve price, EMD, dates, property details. If a detail isn't in the record, we leave it blank rather than guess." },
      { q: 'What do "Upcoming", "Live now", "Past" and "Date TBC" mean?', a: <>They are worked out from the auction date in Indian Standard Time. <strong>Upcoming</strong>: the auction date is ahead. <strong>Live now</strong>: today is between the start and end times. <strong>Past</strong>: the date has passed. <strong>Date TBC</strong>: the record has no auction date yet.</> },
      { q: 'Can I see who won a past auction or the final price?', a: <>No. Banks don't publish results in the records we have, so <L to={PATHS.results}>Past auctions</L> lists the property and its reserve price only. We never show winning bids or "sold" labels.</> },
      { q: 'Why is there no photo for some properties?', a: "Many notices don't include photos, and some image files on the bank's server can't be loaded. In that case we show a picture of the property type, clearly labelled \"Representative image\". It is not a photo of that property." },
    ],
  },
  {
    id: 'emd', title: 'EMD and payments',
    items: [
      { q: 'What is the EMD?', a: 'The earnest money deposit is a refundable amount you pay to the bank to take part in the auction. The amount and the deadline are in the sale notice and on the property page.' },
      { q: 'How do I pay the EMD?', a: "Only as the bank's sale notice instructs: usually through the e-auction website or by bank transfer to the account given in the notice. AuctionHub never collects EMD." },
      { q: 'Do I get my EMD back if I lose?', a: "Unsuccessful bidders' EMD is refunded by the bank, without interest, as set out in the notice. If you win, it's adjusted against the sale price." },
      { q: 'What happens after I win?', a: 'You pay the balance in the stages and within the deadlines in the notice. Missing a deadline can mean forfeiting what you have paid. After full payment, the bank issues a sale certificate.' },
    ],
  },
  {
    id: 'legal', title: 'Legal checks and possession',
    items: [
      { q: 'Is the title guaranteed?', a: <>No. Bank sales are generally "as is where is, as is what is". Neither the bank (beyond the notice) nor AuctionHub guarantees the title, possession or the absence of dues. Have a lawyer check the documents. See the <L to={PATHS.guide}>Buyer's guide</L>.</> },
      { q: 'What is the difference between physical and symbolic possession?', a: 'With physical possession the bank holds the property and can hand it over. With symbolic possession the bank has legal possession but the property may still be occupied, so getting vacant possession can take time and legal steps.' },
      { q: 'Who pays outstanding dues such as property tax or maintenance?', a: "Usually the buyer, unless the notice says otherwise. Ask the bank which dues it knows of, and check with the local authority and the society." },
    ],
  },
  {
    id: 'account', title: 'Your AuctionHub account',
    items: [
      { q: 'Do I need an account to browse?', a: 'No. Searching and viewing listings is free and needs no account.' },
      { q: 'What does an account add?', a: <>Saving properties to your dashboard and managing your profile. Account features are switched on only when the secure sign-in service is ready; the <L to={PATHS.register}>Register</L> page tells you if they aren't available yet.</> },
      { q: 'Can I bid through my AuctionHub account?', a: "No. Bids are placed on the bank's e-auction website, so your bid history is held there, not on AuctionHub." },
      { q: 'Is there a paid plan?', a: <>Premium plans haven't been published on this website, and no payments are taken here. See <L to={PATHS.membership}>Membership plans</L>.</> },
    ],
  },
];

const text = (node) => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join(' ') : node?.props ? text(node.props.children) : '');

export default function Faq() {
  useDocumentTitle('FAQ');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const groups = useMemo(() => FAQ_GROUPS
    .map((g) => ({ ...g, items: needle ? g.items.filter((i) => `${i.q} ${text(i.a)}`.toLowerCase().includes(needle)) : g.items }))
    .filter((g) => g.items.length), [needle]);
  const count = groups.reduce((s, g) => s + g.items.length, 0);

  return (
    <>
      <PageHero title="Frequently asked questions" description="Answers about bank auctions, EMD, possession and your AuctionHub account." crumbs={[{ label: 'FAQ' }]} image="faq" />
      <div className="container-page section grid gap-10 lg:grid-cols-[220px_1fr]">
        <nav aria-label="FAQ topics" className="hidden lg:block">
          <ul className="sticky top-24 space-y-1 text-sm">
            {FAQ_GROUPS.map((g) => <li key={g.id}><a href={`#${g.id}`} className="block rounded-md px-3 py-1.5 text-slate-600 hover:bg-white hover:text-brand-900">{g.title}</a></li>)}
          </ul>
        </nav>
        <div className="min-w-0 space-y-10">
          <form role="search" onSubmit={(e) => e.preventDefault()}>
            <Input label="Search the FAQ" icon={Search} value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. EMD, possession, refund" maxLength={80}
              hint={needle ? `${count} question${count === 1 ? '' : 's'} found` : undefined} />
          </form>
          {groups.length ? groups.map((g) => (
            <section key={g.id} id={g.id} className="scroll-mt-24">
              <h2 className="mb-4 text-xl">{g.title}</h2>
              <Accordion key={needle} items={g.items} defaultOpen={needle ? 0 : -1} />
            </section>
          )) : (
            <EmptyState icon={SearchX} title={`No questions match “${q.trim()}”`} description="Try another word, or send us your question." action={<Button variant="outline" onClick={() => setQ('')}>Clear search</Button>} />
          )}
          <CtaBand title="Still have a question?" description="Tell us what you'd like to know.">
            <Button to={PATHS.contact} variant="accent" icon={MessageSquare}>Contact us</Button>
            <Button to={PATHS.howItWorks} variant="light">How it works</Button>
          </CtaBand>
        </div>
      </div>
    </>
  );
}
