import { Link } from 'react-router-dom';
import { Check, Info, ShieldCheck, ArrowRight, Sparkles, MessageSquare } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import PlanCard from '@/components/pricing/PlanCard';
import Reveal from '@/components/ui/Reveal';
import { Button, Card, FormAlert } from '@/components/ui';
import { PATHS } from '@/config/site';
import { hasPrices, planView, usePricing } from '@/config/pricing';
import { useAuth } from '@/context/AuthContext';
import { useSeo } from '@/hooks/useSeo';
import { formatDate } from '@/utils/format';

const CheckList = ({ items, tone = 'text-success-600' }) => (
  <ul className="space-y-2 text-sm text-slate-700">
    {items.map((f) => <li key={f} className="flex gap-2.5"><Check className={`mt-0.5 size-4 shrink-0 ${tone}`} />{f}</li>)}
  </ul>
);

/** Subscription plans. Everything shown comes from config/pricing.js (prices, features, terms, checkout state). */
export default function Pricing() {
  const pricing = usePricing();
  const plans = pricing.plans.map((p) => planView(p, pricing.plans));
  const { isAuthenticated, user } = useAuth();
  const premium = user?.accountType === 'PREMIUM';
  // Plan cards use a short label; the full "Contact us for subscription details" CTA sits in the details card.
  const cta = pricing.checkout.enabled ? null : { label: 'Contact us', to: `${PATHS.contact}?subject=general` };
  const priced = hasPrices(pricing);
  const from = priced ? Math.min(...plans.filter((p) => p.perMonth != null).map((p) => p.perMonth)) : null;

  useSeo({
    title: 'Pricing – bank auction subscription plans',
    description: `Madras Auction subscription plans${from ? ` from ₹${from.toLocaleString('en-IN')} a month` : ''} for buyers following bank auctions of property, vehicles, machinery and gold in Chennai and Tamil Nadu. Browse listings free; contact us for subscription details.`,
  });

  return (
    <>
      <PageHero
        eyebrow="Pricing"
        title="Subscription plans for bank auction buyers"
        description="Browse every bank auction listing free. Monthly, quarterly, half-yearly and annual subscription plans are available for buyers who follow auctions closely."
        crumbs={[{ label: 'Pricing' }]}
      />

      <div className="container-page section space-y-8">
        {isAuthenticated && (
          <FormAlert tone="info" title={`Your plan: ${premium ? 'Premium' : 'Free'}`}>
            {premium && user?.planExpiry ? `Valid until ${formatDate(user.planExpiry)}.` : premium ? 'Your account has premium status.' : 'You can browse every listing on the free plan.'}
          </FormAlert>
        )}

        {/* Plans: price and duration only; the shared feature list is shown once below. */}
        <div className="grid gap-5 pt-3 sm:grid-cols-2 xl:grid-cols-4">
          {plans.map((p, i) => (
            <Reveal key={p.id} stagger={i}><PlanCard plan={p} cta={cta} /></Reveal>
          ))}
        </div>
        {(pricing.taxNote || !pricing.checkout.enabled) && (
          <p className="-mt-3 flex items-center justify-center gap-2 text-center text-sm text-slate-600">
            <Info className="size-4 shrink-0 text-accent-600" />
            {[pricing.taxNote, !pricing.checkout.enabled && pricing.checkout.unavailableNote].filter(Boolean).join(' ')}
          </p>
        )}

        <div className="grid gap-5 lg:grid-cols-[1.25fr_1fr]">
          <Card className="p-6 sm:p-7">
            {pricing.includesVerified ? (
              <>
                <h2 className="flex items-center gap-2 text-xl"><Sparkles className="size-5 text-accent-600" />Every plan includes</h2>
                <div className="mt-4"><CheckList items={pricing.includes} /></div>
              </>
            ) : (
              <>
                <h2 className="flex items-center gap-2 text-xl"><Sparkles className="size-5 text-accent-600" />Subscription details</h2>
                <p className="mt-3 text-sm leading-relaxed text-slate-700">
                  Rates and plan benefits are being finalised. Tell us which plan length suits you and we&apos;ll share the current subscription details.
                </p>
                <Button to={`${PATHS.contact}?subject=general`} variant="accent" icon={MessageSquare} className="mt-5">Contact us for subscription details</Button>
              </>
            )}
            {pricing.terms.length > 0 && (
              <div className="mt-6 border-t border-line pt-5">
                <h3 className="flex items-center gap-2 text-base"><ShieldCheck className="size-4 text-accent-600" />Good to know</h3>
                <div className="mt-3"><CheckList items={pricing.terms} tone="text-slate-400" /></div>
              </div>
            )}
          </Card>
          <Card className="flex flex-col p-6 sm:p-7">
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
          Questions about a plan? <Link className="font-medium text-brand-600 hover:underline" to={`${PATHS.contact}?subject=general`}>Contact us</Link> or read the <Link className="font-medium text-brand-600 hover:underline" to={PATHS.faq}>FAQ</Link>.
        </p>
      </div>
    </>
  );
}
