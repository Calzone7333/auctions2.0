import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Clock, LogIn, RotateCcw, XCircle } from 'lucide-react';
import PageHero from '@/components/layout/PageHero';
import { Button, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { PATHS } from '@/config/site';
import TestModeNotice from '@/components/pricing/TestModeNotice';
import { useAuth } from '@/context/AuthContext';
import { useSeo } from '@/hooks/useSeo';
import { refreshSession } from '@/services/authService';
import { paymentService } from '@/services/paymentService';
import { loginLocation, rememberedAuction } from '@/utils/authRedirect';
import { formatDate, formatINR } from '@/utils/format';

/** How long a pending order is checked again (a payment that finishes a little later, by webhook). Tests shorten it. */
export const RESULT_POLL = { delayMs: 5000, tries: 24 };

const ORDER_ID = /^[A-Za-z0-9_-]{1,64}$/;

function Outcome({ icon: Icon, tone, title, children, actions }) {
  return (
    <Card className="mx-auto max-w-2xl p-6 text-center sm:p-8" role="status">
      <Icon className={`mx-auto size-12 ${tone}`} aria-hidden />
      <h2 className="mt-4 text-2xl">{title}</h2>
      <div className="mt-3 space-y-2 text-sm text-slate-700">{children}</div>
      <div className="mt-6 flex flex-wrap justify-center gap-3">{actions}</div>
    </Card>
  );
}

const Reference = ({ order }) => (
  <p className="text-xs text-slate-500">Payment reference: <span className="font-mono">{order.id}</span></p>
);

/**
 * /payment/result?order=<id>. The status shown is always the backend's (GET /api/payments/orders/:id), never what the
 * payment window said: "paid" means the backend verified the payment and recorded the subscription period. A pending
 * order is checked again for a while, since some payments are confirmed a little later.
 */
export default function PaymentResult() {
  const [params] = useSearchParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  const { status: authStatus, isAuthenticated } = useAuth();
  const id = params.get('order') ?? '';
  const valid = ORDER_ID.test(id);
  const [order, setOrder] = useState(null);
  const [failure, setFailure] = useState(null); // 'not_found' | 'error'
  const [attempt, setAttempt] = useState(0);
  const refreshed = useRef(false);
  const auction = rememberedAuction(); // the page they were reading when they chose Premium

  useSeo({ title: 'Payment status', description: 'The status of your Madras Auction subscription payment.' });

  useEffect(() => {
    if (!valid || !isAuthenticated) return undefined;
    let stop = false; let timer;
    const check = async (n) => {
      try {
        const o = await paymentService.order(id);
        if (stop) return;
        setOrder(o); setFailure(null);
        // A pending order is asked about again, unless the window was closed with nothing paid.
        if (o.status === 'pending' && !['cancelled', 'failed'].includes(state?.outcome) && n + 1 < RESULT_POLL.tries) {
          timer = setTimeout(() => check(n + 1), RESULT_POLL.delayMs);
        }
      } catch (e) {
        if (!stop) setFailure(e.status === 404 ? 'not_found' : 'error');
      }
    };
    check(0);
    return () => { stop = true; clearTimeout(timer); };
  }, [id, valid, isAuthenticated, state?.outcome, attempt]);

  // Paid: the session's account type and plan expiry come from the backend, so fetch them again once.
  useEffect(() => {
    if (['paid', 'refunded'].includes(order?.status) && !refreshed.current) {
      refreshed.current = true;
      refreshSession().catch(() => {});
    }
  }, [order?.status]);

  const retryPlan = order?.plan?.id ? PATHS.checkout(order.plan.id) : PATHS.pricing;
  const tryAgain = <Button key="again" icon={RotateCcw} to={retryPlan}>Try again</Button>;
  const allPlans = <Button key="plans" variant="outline" to={PATHS.pricing}>See all plans</Button>;
  let body;

  if (!valid) {
    body = <EmptyState icon={Clock} title="No payment to show" description="Choose a plan on the Pricing page to subscribe." action={<Button to={PATHS.pricing}>See plans</Button>} />;
  } else if (authStatus === 'checking') {
    body = <Card className="mx-auto max-w-2xl space-y-3 p-8" aria-busy="true"><Skeleton className="mx-auto h-12 w-12 rounded-full" /><Skeleton className="mx-auto h-6 w-64" /></Card>;
  } else if (!isAuthenticated) {
    const signIn = loginLocation({ next: `${PATHS.paymentResult}?order=${encodeURIComponent(id)}` });
    body = (
      <Outcome icon={LogIn} tone="text-brand-600" title="Log in to see this payment"
        actions={<Button icon={LogIn} onClick={() => navigate(signIn.to, { state: signIn.state })}>Log in</Button>}>
        <p>Payments can be seen only by the account that made them.</p>
      </Outcome>
    );
  } else if (failure === 'not_found') {
    body = <EmptyState icon={XCircle} title="We couldn't find this payment" description="It may belong to another account. Your plan and payments are shown when you sign in with the account you paid from." action={allPlans} />;
  } else if (failure) {
    body = <ErrorState title="We couldn't check this payment" description="Please check your connection and try again. If you paid, don't pay again." onRetry={() => setAttempt((n) => n + 1)} />;
  } else if (!order) {
    body = <Card className="mx-auto max-w-2xl space-y-3 p-8" aria-busy="true"><Skeleton className="mx-auto h-12 w-12 rounded-full" /><Skeleton className="mx-auto h-6 w-64" /></Card>;
  } else if (order.status === 'paid') {
    const later = order.accessStartsAt && new Date(order.accessStartsAt).getTime() > Date.now() + 60_000;
    body = (
      <Outcome icon={CheckCircle2} tone="text-success-600" title="Payment successful"
        actions={[auction
          ? <Button key="auction" to={auction.path}>Back to the auction</Button>
          : <Button key="browse" to={PATHS.auctions}>Start browsing auctions</Button>, <Button key="dash" variant="outline" to={PATHS.dashboard}>Go to my dashboard</Button>]}>
        <p>
          Thank you. Your <strong>{order.plan.name}</strong> Premium plan ({formatINR(order.amount / 100)}) is confirmed.
        </p>
        <p>
          {later
            ? <>It starts on <strong>{formatDate(order.accessStartsAt)}</strong>, when your current plan ends, and runs until <strong>{formatDate(order.accessEndsAt)}</strong>.</>
            : <>Premium is active until <strong>{formatDate(order.accessEndsAt)}</strong>.</>}
        </p>
        {auction && <p>The full description and sale notice{auction.title ? <> for <strong>{auction.title}</strong></> : null} are now open to you.</p>}
        <Reference order={order} />
      </Outcome>
    );
  } else if (order.status === 'refunded') {
    body = (
      <Outcome icon={RotateCcw} tone="text-slate-500" title="Payment refunded" actions={[allPlans]}>
        <p>{formatINR(order.refundedAmount / 100)} for the {order.plan.name} plan was refunded, so the Premium period it gave has ended.</p>
        <Reference order={order} />
      </Outcome>
    );
  } else if (order.status === 'failed' || state?.outcome === 'failed') {
    body = (
      <Outcome icon={XCircle} tone="text-danger-600" title="Payment failed" actions={[tryAgain, allPlans]}>
        <p>The payment for the {order.plan.name} plan did not go through, and no Premium was added to your account.</p>
        {state?.outcome === 'failed' && state.message && <p>{state.message}</p>}
        <p>If money left your account, contact us with the reference below.</p>
        <Reference order={order} />
      </Outcome>
    );
  } else if (state?.outcome === 'cancelled') {
    body = (
      <Outcome icon={XCircle} tone="text-slate-500" title="Payment not completed" actions={[tryAgain, allPlans]}>
        <p>The payment window was closed before a payment was made. Your account has not changed.</p>
        <p>If you did complete a payment, it will show here once it is confirmed; please don&apos;t pay twice.</p>
        <Reference order={order} />
      </Outcome>
    );
  } else {
    body = (
      <Outcome icon={Clock} tone="text-warning-600" title={state?.outcome === 'refused' ? 'Payment not confirmed' : "We're confirming your payment"} actions={[allPlans]}>
        {state?.outcome === 'refused' && state.message && <p>{state.message}</p>}
        <p>Premium starts as soon as the payment is confirmed. This page updates by itself; it can take a few minutes.</p>
        <p>If money left your account, please don&apos;t pay again. Contact us with the reference below if your plan doesn&apos;t start.</p>
        <Reference order={order} />
      </Outcome>
    );
  }

  return (
    <>
      <PageHero eyebrow="Payment" title="Subscription payment" crumbs={[{ label: 'Pricing', to: PATHS.pricing }, { label: 'Payment status' }]} compact />
      <div className="container-page section space-y-5">
        {order?.mode === 'test' && <TestModeNotice className="mx-auto max-w-2xl" />}
        {body}
      </div>
    </>
  );
}
