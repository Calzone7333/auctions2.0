import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Search, SearchX, MessageSquare } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { PATHS } from '@/config/site';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { Button, EmptyState, Input } from '@/components/ui';
import { Accordion, CtaBand } from '@/components/content/Content';
import { FAQ_GROUPS } from '@/content/faq';

export { FAQ_GROUPS };

const text = (node) => (typeof node === 'string' ? node : Array.isArray(node) ? node.map(text).join(' ') : node?.props ? text(node.props.children) : '');

export default function Faq() {
  useDocumentTitle('Bank auction FAQ', 'Answers to common questions about bank auctions, EMD, possession, title checks and Madras Auction accounts and plans.');
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const groups = useMemo(() => FAQ_GROUPS
    .map((g) => ({ ...g, items: needle ? g.items.filter((i) => `${i.q} ${text(i.a)}`.toLowerCase().includes(needle)) : g.items }))
    .filter((g) => g.items.length), [needle]);
  const count = groups.reduce((s, g) => s + g.items.length, 0);

  return (
    <>
      <PageHero title="Frequently asked questions" description="Answers about bank auctions, EMD, possession and your Madras Auction account." crumbs={[{ label: 'FAQ' }]} image="faq" />
      <div className="container-page section grid gap-10 lg:grid-cols-[220px_1fr]">
        <nav aria-label="FAQ topics" className="hidden lg:block">
          <ul className="sticky top-24 space-y-1 text-sm">
            {FAQ_GROUPS.map((g) => <li key={g.id}><a href={`#${g.id}`} className="block rounded-md px-3 py-1.5 text-slate-600 hover:bg-surface hover:text-brand-950">{g.title}</a></li>)}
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
