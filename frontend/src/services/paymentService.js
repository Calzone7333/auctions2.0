import { api } from './api';
import { withAuth } from './authService';

const CHECKOUT_SRC = 'https://checkout.razorpay.com/v1/checkout.js';
const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** /api/payments/* (backend/docs/payments.md). The browser sends a plan id, never an amount. */
export const paymentService = {
  createOrder: (planId) => withAuth((headers) => api.post('/payments/orders', { planId }, { headers }), { csrf: true }).then((r) => r.data),
  verify: (body) => withAuth((headers) => api.post('/payments/verify', body, { headers }), { csrf: true }).then((r) => r.data),
  /** → { allowed, mode: 'test' | 'live' }: may this account buy now */
  access: () => withAuth((headers) => api.get('/payments/access', { headers })).then((r) => r.data),
  /** This member's own payments, newest first */
  orders: () => withAuth((headers) => api.get('/payments/orders', { headers })).then((r) => r.data),
  order: (id) => withAuth((headers) => api.get(`/payments/orders/${encodeURIComponent(id)}`, { headers })).then((r) => r.data),
};

let loading = null;
/** Loads Razorpay Checkout only when someone starts a payment; a failed load can be tried again. */
export function loadCheckout() {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  loading ??= new Promise((resolve, reject) => {
    const el = document.createElement('script');
    el.src = CHECKOUT_SRC;
    el.async = true;
    const fail = () => { loading = null; el.remove(); reject(new Error('The payment window could not be loaded. Check your connection and try again.')); };
    el.onload = () => (window.Razorpay ? resolve(window.Razorpay) : fail());
    el.onerror = fail;
    document.head.appendChild(el);
  });
  return loading;
}

/**
 * Opens Checkout. → { reported } with the payment Razorpay reported (NOT proof of payment), or { reported: null, failure }
 * if the window was closed; `failure` is Razorpay's reason when the last attempt failed. A failed attempt doesn't end
 * the purchase by itself: Razorpay's window stays open so the buyer can try another method.
 */
const openCheckout = (Razorpay, order, user) => new Promise((resolve) => {
  let failure = null;
  const checkout = new Razorpay({
    key: order.keyId,
    order_id: order.razorpayOrderId,
    amount: order.amount,
    currency: order.currency,
    name: 'Madras Auction',
    description: `${order.plan.name} subscription`,
    prefill: { name: user?.fullName ?? '', email: user?.email ?? '', contact: user?.phone ?? '' },
    theme: { color: '#0b2545' },
    handler: (reported) => resolve({ reported }),
    modal: { ondismiss: () => resolve({ reported: null, failure }) },
  });
  checkout.on('payment.failed', (r) => { failure = r?.error?.description || 'The payment was declined.'; });
  checkout.open();
});

/** Asks the backend until it says paid, for payments that finish a little later (webhook). */
async function waitForPaid(id, { tries, delayMs }) {
  for (let i = 0; i < tries; i += 1) {
    if (i) await sleep(delayMs);
    const order = await paymentService.order(id).catch(() => null);
    if (order?.status === 'paid') return order;
  }
  return null;
}

/**
 * The whole purchase. "paid" is returned only when the BACKEND says the order is paid; what Razorpay's window reports
 * is just sent to the backend for checking.
 * → { status: 'paid' | 'pending' | 'cancelled' | 'failed', orderId, order?, message? }. Throws when the backend refuses the payment (the error
 * carries orderId once an order exists, so the result page can show that order's status).
 */
export async function purchasePlan({ planId, user, onStage = () => {}, poll = { tries: 10, delayMs: 3000 } }) {
  onStage('opening');
  const Razorpay = await loadCheckout();
  const order = await paymentService.createOrder(planId);
  const { reported, failure } = await openCheckout(Razorpay, order, user);
  onStage('confirming');

  if (!reported) {
    // Closed. A UPI payment may still have gone through, so ask once before saying it was cancelled.
    const paid = await waitForPaid(order.id, { tries: 1, delayMs: 0 });
    if (paid) return { status: 'paid', orderId: order.id, order: paid };
    return failure ? { status: 'failed', orderId: order.id, message: failure } : { status: 'cancelled', orderId: order.id };
  }
  try {
    const checked = await paymentService.verify({ orderId: order.id, paymentId: reported.razorpay_payment_id, signature: reported.razorpay_signature });
    if (checked.status === 'paid') return { status: 'paid', orderId: order.id, order: checked };
  } catch (e) {
    // 4xx: the backend looked and refused. No answer or 5xx: unknown, so keep asking.
    if (e.status >= 400 && e.status < 500) throw Object.assign(e, { orderId: order.id });
  }
  const paid = await waitForPaid(order.id, poll);
  return paid ? { status: 'paid', orderId: order.id, order: paid } : { status: 'pending', orderId: order.id };
}
