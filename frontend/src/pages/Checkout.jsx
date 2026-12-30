import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Check, CreditCard, Lock, LogIn, UserPlus } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { Button, Card, EmptyState, ErrorState, FormAlert, Skeleton } from '@/components/ui';
import { PATHS } from '@/config/site';
import { planView, usePricing } from '@/config/pricing';
import { useAuth } from '@/context/AuthContext';
import TestModeNotice from '@/components/pricing/TestModeNotice';
import { useCheckoutAccess } from '@/hooks/useCheckoutAccess';
import { useSeo } from '@/hooks/useSeo';
import { purchasePlan } from '@/services/paymentService';
import { loginLocation, registerPath } from '@/utils/authRedirect';
import { formatDate, formatINR } from '@/utils/format';

const STAGE_TEXT = { opening: 'Opening the secure payment window…', confirming: 'Confirming your payment with us…' };

function PlanSummary({ plan }) {
  return (
    <Card className="p-6 sm:p-7">
      <p className="eyebrow">Your plan</p>
      <h2 className="mt-1.5 text-2xl">{plan.name}</h2>
      <p className="mt-1 text-sm text-slate-600">Full access for {plan.durationLabel}</p>
      <div className="mt-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <span className="text-3xl font-bold text-brand-950 tabular-nums" data-testid="checkout-price">{formatINR(plan.price)}</span>
        {plan.originalPrice && (
          <>
            <s className="text-base text-slate-500 tabular-nums"><span className="sr-only">Original price </span>{formatINR(plan.originalPrice)}</s>
            <span className="rounded-full bg-success-50 px-2.5 py-0.5 text-xs font-semibold text-success-600">{plan.discount}% off</span>
          </>
        )}
      </div>
      {plan.months > 1 && <p className="mt-1 text-sm text-slate-600">{formatINR(plan.perMonth)} a month, paid once for the whole period</p>}
      {plan.features.length > 0 && (
        <ul className="mt-5 space-y-2 border-t border-line pt-5 text-sm text-slate-700">
          {plan.features.map((f) => <li key={f} className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-success-600" />{f}</li>)}
        </ul>
      )}
    </Card>
  );
}

/**
 * Checkout for one plan: /checkout/:planId. The plan and its amount come from GET /api/pricing (admin-managed); the
 * browser sends only the plan id, and the backend sets the price of the order. Guests sign in or register from here
 * and come back to this page. Whatever happens in the payment window, the buyer is taken to the result page, which
 * shows the order's status as the backend reports it.
 */
export default function Checkout() {
  const { planId } = useParams();
  const pricing = usePricing();
  const { status: authStatus, isAuthenticated, user } = useAuth();
  const checkout = useCheckoutAccess(pricing.checkout, { detail: true });
  const navigate = useNavigate();
  const [stage, setStage] = useState(null);
  const [error, setError] = useState(null);
  const here = PATHS.checkout(planId);
  const plans = pricing.plans.map((p) => planView(p, pricing.plans));
  const plan = plans.find((p) => p.id === planId);

  useSeo({ title: plan ? `Checkout – ${plan.name} plan` : 'Checkout', description: 'Secure checkout for a Madras Auction subscription plan.' });

  const pay = async () => {
    setError(null);
    setStage('opening');
    try {
      const result = await purchasePlan({ planId: plan.id, user, onStage: setStage });
      navigate(`${PATHS.paymentResult}?order=${encodeURIComponent(result.orderId)}`, { state: { outcome: result.status, message: result.message } });
    } catch (e) {
      if (e.orderId) {
        navigate(`${PATHS.paymentResult}?order=${encodeURIComponent(e.orderId)}`, { state: { outcome: 'refused', message: e.message } });
        return;
      }
      setError(e.message || 'The payment could not be started. Please try again.');
      setStage(null);
    }
  };

  const signIn = loginLocation({ next: here });
  let body;
  if (pricing.status === 'loading' || authStatus === 'checking' || checkout.checking) {
    body = <Card className="space-y-3 p-6" aria-busy="true"><Skeleton className="h-6 w-40" /><Skeleton className="h-10 w-56" /><Skeleton className="h-24 w-full" /></Card>;
  } else if (pricing.status === 'error') {
    body = <ErrorState title="This plan couldn't be loaded" description="Please check your connection and try again." onRetry={pricing.reload} />;
  } else if (!plan) {
    body = (
      <EmptyState icon={CreditCard} title="This plan isn't available" description="It may have been changed or withdrawn. Please choose a plan on the Pricing page."
        action={<Button to={PATHS.pricing}>See all plans</Button>} />
    );
  } else {
    let action;
    if (!checkout.enabled) {
      action = (
        <FormAlert tone="info" title="Online payment is coming soon">
          You can compare the plans now; payment opens here as soon as it is available.
        </FormAlert>
      );
    } else if (!isAuthenticated) {
      action = (
        <div className="space-y-4">
          <h2 className="text-lg">Sign in to continue</h2>
          <p className="text-sm text-slate-600">
            Already have an account? Log in with your existing email and password. New here? Create a free account,
            log in, and you&apos;ll come straight back to this plan.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button icon={LogIn} onClick={() => navigate(signIn.to, { state: signIn.state })}>Log in to continue</Button>
            <Button icon={UserPlus} variant="outline" to={registerPath(here)}>Create an account</Button>
          </div>
        </div>
      );
    } else {
      const premiumUntil = user?.accountType === 'PREMIUM' && user?.planExpiry ? user.planExpiry : null;
      action = (
        <div className="space-y-4">
          <h2 className="text-lg">Payment</h2>
          {checkout.testMode && <TestModeNotice />}
          <dl className="space-y-1 text-sm text-slate-700">
            <div className="flex justify-between gap-4"><dt>Account</dt><dd className="truncate font-medium">{user?.email}</dd></div>
            <div className="flex justify-between gap-4"><dt>Amount to pay</dt><dd className="font-semibold tabular-nums">{formatINR(plan.price)}</dd></div>
          </dl>
          {premiumUntil && (
            <FormAlert tone="info" title="You already have Premium">
              Your current plan runs until {formatDate(premiumUntil)}. This plan starts when it ends, so no days are lost.
            </FormAlert>
          )}
          {error && <FormAlert title="Payment not started">{error}</FormAlert>}
          <Button icon={Lock} className="w-full" onClick={pay} loading={stage !== null} disabled={stage !== null}>
            {stage ? STAGE_TEXT[stage] : `Pay ${formatINR(plan.price)}`}
          </Button>
          <p className="text-xs text-slate-500">
            Payments are handled by Razorpay. Your plan starts only after we have confirmed the payment with Razorpay.
          </p>
        </div>
      );
    }
    body = (
      <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
        <PlanSummary plan={plan} />
        <Card className="p-6 sm:p-7">{action}</Card>
      </div>
    );
  }

  return (
    <>
      <PageHero eyebrow="Checkout" title={plan ? `${plan.name} subscription` : 'Checkout'} crumbs={[{ label: 'Pricing', to: PATHS.pricing }, { label: 'Checkout' }]} />
      <div className="container-page section space-y-6">
        {body}
        <Link to={PATHS.pricing} className="inline-flex items-center gap-1.5 text-sm font-medium text-brand-600 hover:underline">
          <ArrowLeft className="size-4" />Choose a different plan
        </Link>
      </div>
    </>
  );
}
