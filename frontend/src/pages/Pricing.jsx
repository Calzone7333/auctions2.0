import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Check, Crown, Info, ShieldCheck, ArrowRight, BadgeIndianRupee } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import PlanCard, { PlanCardSkeleton } from '@/components/pricing/PlanCard';
import Reveal from '@/components/ui/Reveal';
import { Button, Card, EmptyState, ErrorState, FormAlert } from '@/components/ui';
import { PATHS } from '@/config/site';
import { hasPrices, planView, usePricing } from '@/config/pricing';
import { useAuth } from '@/context/AuthContext';
import { useCheckoutAccess } from '@/hooks/useCheckoutAccess';
import { useSeo } from '@/hooks/useSeo';
import { loginLocation, rememberedAuction } from '@/utils/authRedirect';
import { cn, formatDate } from '@/utils/format';

const CheckList = ({ items, tone = 'text-success-600' }) => (
  <ul className="space-y-2 text-sm text-slate-700">
    {items.map((f) => <li key={f} className="flex gap-2.5"><Check className={`mt-0.5 size-4 shrink-0 ${tone}`} />{f}</li>)}
  </ul>
);

/** Grid columns follow the number of published plans, so one or two plans don't sit in a wide empty row. */
const gridFor = (n) => cn('grid gap-x-5 gap-y-8 pt-4', n === 1 ? 'mx-auto max-w-md' : n === 2 ? 'mx-auto max-w-3xl sm:grid-cols-2'
  : n === 3 ? 'sm:grid-cols-2 lg:grid-cols-3' : 'sm:grid-cols-2 xl:grid-cols-4');

/** An active member's status in place of the purchase cards; the plans open only when they choose to extend. */
function MembershipPanel({ planExpiry, extending, onExtend }) {
  return (
    <Card as="section" aria-labelledby="membership-title" className="mx-auto max-w-2xl p-6 sm:p-8" data-testid="membership-panel">
      <p className="eyebrow">Your membership</p>
      <h2 id="membership-title" className="mt-1.5 flex items-center gap-2 text-2xl"><Crown className="size-6 text-accent-500" />Premium is active</h2>
      <p className="mt-2 text-slate-700">{planExpiry ? <>Valid until <strong className="font-semibold text-brand-950">{formatDate(planExpiry)}</strong>.</> : 'Your account has Premium access.'}</p>
      <div className="mt-6 flex flex-wrap gap-3">
        <Button to={PATHS.auctions} icon={ArrowRight} className="flex-row-reverse">Browse auctions</Button>
        <Button to={PATHS.dashboard} variant="outline">Payment history</Button>
        {!extending && <Button variant="outline" onClick={onExtend}>Extend membership</Button>}
      </div>
      {extending && <p className="mt-5 text-sm text-slate-600">Choose a plan below. It starts when your current membership ends, so no days are lost.</p>}
    </Card>
  );
}

/**
 * Subscription plans. Plans, amounts, durations and features come only from GET /api/pricing (managed by a
 * SUPER_ADMIN in the admin panel); this page holds none. Plans are listed even while payments are off; the buttons work
 * only when the backend says checkout is on, and open that plan's checkout page (pages/Checkout.jsx).
 */
export default function Pricing() {
  const pricing = usePricing();
  const plans = pricing.plans.map((p) => planView(p, pricing.plans));
  const { status: authStatus, isAuthenticated, user } = useAuth();
  const premium = user?.accountType === 'PREMIUM';
  const [extending, setExtending] = useState(false);
  const showPlans = !premium || extending;
  const checkout = useCheckoutAccess(pricing.checkout);
  const navigate = useNavigate();
  // The selected plan travels in the URL, so it survives registration and sign-in. Signed out: log in first, then checkout.
  const join = (plan) => {
    const checkout = PATHS.checkout(plan.id);
    if (authStatus !== 'signedOut') { navigate(checkout); return; }
    const signIn = loginLocation({ next: checkout });
    navigate(signIn.to, { state: signIn.state });
  };
  const label = premium ? 'Extend membership' : 'Join Membership';
  const ctaFor = (plan) => (checkout.enabled
    ? { label, onClick: () => join(plan) }
    : { label, note: 'Online payment coming soon', disabled: true });
  const priced = hasPrices(pricing);
  const auction = rememberedAuction();
  const from = priced ? Math.min(...plans.map((p) => p.perMonth)) : null;

  useSeo({
    title: 'Pricing – bank auction subscription plans',
    description: `Madras Auction subscription plans${from ? ` from ₹${from.toLocaleString('en-IN')} a month` : ''} for buyers following bank auctions of property, vehicles, machinery and gold in Chennai and Tamil Nadu. Browse listings free.`,
  });

  return (
    <>
      <PageHero
        eyebrow="Pricing"
        title="Subscription plans for bank auction buyers"
        description="Browse every bank auction listing free. Subscribe for full access over the period that suits your property search."
        crumbs={[{ label: 'Pricing' }]}
      />

      <div className="container-page section space-y-8">
        {isAuthenticated && !premium && (
          <FormAlert tone="info" title="Your plan: Free">You can browse every listing on the free plan.</FormAlert>
        )}
        {premium && <MembershipPanel planExpiry={user.planExpiry} extending={extending} onExtend={() => setExtending(true)} />}

        {auction && !premium && (
          <FormAlert tone="info" title="Unlock this auction">
            Choose a plan to open the full details and sale notice{auction.title ? ` for ${auction.title}` : ''}. <Link className="font-medium underline" to={auction.path}>Back to the auction</Link>
          </FormAlert>
        )}

        {/* Plans: everything on each card comes from the backend. */}
        {showPlans && <section id="plans" aria-label="Subscription plans" aria-busy={pricing.status === 'loading' || authStatus === 'checking'} className="scroll-mt-28">
          {pricing.status === 'loading' || authStatus === 'checking' ? (
            <div className={gridFor(4)}>{[0, 1, 2, 3].map((i) => <PlanCardSkeleton key={i} />)}</div>
          ) : pricing.status === 'error' ? (
            <ErrorState title="Plans couldn't be loaded" description="Please check your connection and try again." onRetry={pricing.reload} />
          ) : !priced ? (
            <EmptyState icon={BadgeIndianRupee} title="Subscription plans will be listed here soon"
              description="No plan is open for subscription right now. Every listing can still be searched and browsed free." />
          ) : (
            <div className={gridFor(plans.length)}>
              {plans.map((p, i) => (
                <Reveal key={p.id} stagger={i}><PlanCard plan={p} cta={ctaFor(p)} /></Reveal>
              ))}
            </div>
          )}
        </section>}
        {showPlans && priced && (pricing.taxNote || !checkout.enabled) && (
          <p className="-mt-3 flex items-center justify-center gap-2 text-center text-sm text-slate-600">
            <Info className="size-4 shrink-0 text-accent-600" />
            {[pricing.taxNote, !checkout.enabled && 'Online payment is coming soon. You can compare the plans and prices now.'].filter(Boolean).join(' ')}
          </p>
        )}

        <div className="grid gap-5 lg:grid-cols-[1.25fr_1fr]">
          <Card className="p-6 sm:p-7">
            <h2 className="flex items-center gap-2 text-xl"><BadgeIndianRupee className="size-5 text-accent-600" />How subscriptions work</h2>
            <div className="mt-4">
              <CheckList items={[
                'Each plan gives full access for the duration shown on its card.',
                'The amount shown is the amount charged for the whole period.',
                'Your plan and its end date are shown on this page while you are signed in.',
              ]} />
            </div>
            {pricing.terms.length > 0 && (
              <div className="mt-6 border-t border-line pt-5">
                <h3 className="flex items-center gap-2 text-base"><ShieldCheck className="size-4 text-accent-600" />Good to know</h3>
                <div className="mt-3"><CheckList items={pricing.terms} tone="text-slate-400" /></div>
              </div>
            )}
          </Card>
          <Card id="free" className="flex scroll-mt-28 flex-col p-6 sm:p-7">
            <p className="eyebrow">Always free</p>
            <h2 className="mt-1.5 text-xl">{pricing.free.name}</h2>
            <p className="mt-1 text-sm text-slate-600">{pricing.free.description}</p>
            <div className="mt-4 flex-1"><CheckList items={pricing.free.includes} /></div>
            <div className="mt-6 flex flex-wrap gap-3">
              <Button to={PATHS.auctions} icon={ArrowRight} className="flex-row-reverse">Start browsing</Button>
              {!isAuthenticated && <Button to={PATHS.register} variant="outline">Create a free account</Button>}
            </div>
          </Card>
        </div>

        <p className="text-center text-sm text-slate-600">
          Questions about a plan? Read the <Link className="font-medium text-brand-600 hover:underline" to={PATHS.faq}>FAQ</Link>.
        </p>
      </div>
    </>
  );
}
