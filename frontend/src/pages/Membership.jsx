import { Check, Crown, Search, Heart, CalendarClock, FileText, ArrowRight, MessageSquare } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { PATHS } from '@/config/site';
import { useAuth } from '@/context/AuthContext';
import { useDocumentTitle } from '@/hooks/useDocumentTitle';
import { formatDate } from '@/utils/format';
import { Button, Card, FormAlert } from '@/components/ui';
import { Callout, CtaBand } from '@/components/content/Content';

const FREE = [
  { icon: Search, text: 'Search and filter every listing' },
  { icon: FileText, text: 'Full listing details: reserve price, EMD, dates, address and notices where available' },
  { icon: CalendarClock, text: 'Upcoming, live and past auctions, with dates in IST' },
  { icon: Heart, text: 'Save properties to your dashboard (with an account, once sign-in is switched on)' },
];

/**
 * Accounts carry a FREE or PREMIUM type in the database, but no premium plan, price or benefit list has been
 * published, and this site takes no payments. The page says exactly that rather than inventing a plan.
 */
export default function Membership() {
  useDocumentTitle('Membership plans');
  const { isAuthenticated, user } = useAuth();
  const premium = user?.accountType === 'PREMIUM';

  return (
    <>
      <PageHero title="Membership plans" description="What's included today, and what we can and can't tell you about premium plans." crumbs={[{ label: 'Membership plans' }]} image="membership" />
      <div className="container-page section space-y-10">
        {isAuthenticated && (
          <FormAlert tone="info" title={`Your plan: ${premium ? 'Premium' : 'Free'}`}>
            {premium && user?.planExpiry ? `Valid until ${formatDate(user.planExpiry)}.` : premium ? 'Your account has premium status.' : 'You have everything in the free plan below.'}
          </FormAlert>
        )}
        <div className="grid gap-6 lg:grid-cols-2">
          <Card className="flex flex-col p-8 ring-2 ring-accent-400">
            <p className="text-xs font-semibold tracking-widest text-accent-600 uppercase">Available now</p>
            <h2 className="mt-2 text-2xl">Free</h2>
            <p className="mt-1 text-3xl font-semibold text-brand-950">₹0</p>
            <p className="text-sm text-slate-500">No payment and no card needed.</p>
            <ul className="mt-6 flex-1 space-y-3">
              {FREE.map(({ icon: Icon, text }) => <li key={text} className="flex gap-3 text-sm text-slate-700"><Icon className="mt-0.5 size-4 shrink-0 text-accent-500" />{text}</li>)}
            </ul>
            <div className="mt-8 flex flex-wrap gap-3">
              <Button to={PATHS.auctions} variant="accent" icon={ArrowRight}>Start browsing</Button>
              {!isAuthenticated && <Button to={PATHS.register} variant="outline">Create a free account</Button>}
            </div>
          </Card>
          <Card className="flex flex-col p-8">
            <p className="text-xs font-semibold tracking-widest text-slate-500 uppercase">Not on sale here</p>
            <h2 className="mt-2 flex items-center gap-2 text-2xl"><Crown className="size-6 text-accent-500" />Premium</h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              Premium plans haven't been published on this website. There's no price or list of premium features we can show you yet, and AuctionHub doesn't take any payments.
            </p>
            <ul className="mt-6 flex-1 space-y-3 text-sm text-slate-700">
              <li className="flex gap-3"><Check className="mt-0.5 size-4 shrink-0 text-success-600" />Everything that is free today stays free to browse.</li>
              <li className="flex gap-3"><Check className="mt-0.5 size-4 shrink-0 text-success-600" />If premium plans are introduced, their price and benefits will be shown here before you pay anything.</li>
            </ul>
            <div className="mt-8"><Button to={PATHS.contact} variant="outline" icon={MessageSquare}>Ask about premium</Button></div>
          </Card>
        </div>
        <Callout tone="warning" title="No membership changes your chances at auction">
          Auctions are run by the banks. A membership on AuctionHub never gives priority, inside information or any advantage in a bank's auction.
        </Callout>
        <CtaBand title="Everything you need to start is free" description="Browse listings from banks across the region today.">
          <Button to={PATHS.upcoming} variant="accent" icon={ArrowRight}>Upcoming auctions</Button>
          <Button to={PATHS.faq} variant="light">Read the FAQ</Button>
        </CtaBand>
      </div>
    </>
  );
}
