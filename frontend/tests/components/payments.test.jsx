// The subscription journey in the browser: Pricing → Join Membership → Checkout → (sign in) → Razorpay → result page.
// Razorpay's window and the API are stand-ins; nothing leaves this machine. Backend side: backend/tests/journey.localdb.test.js.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';

const FREE = { fullName: 'Asha', email: 'asha@example.invalid', accountType: 'FREE', planExpiry: null };
const auth = { status: 'signedIn', isAuthenticated: true, user: FREE };
vi.mock('@/context/AuthContext', () => ({ useAuth: () => auth }));
const api = { get: vi.fn(), post: vi.fn() };
vi.mock('@/services/api', () => ({ api }));
const refreshSession = vi.fn(async () => {});
vi.mock('@/services/authService', () => ({ withAuth: (fn) => fn({ Authorization: 'Bearer t' }), refreshSession }));

const FEATURES = ['View All Auction Details', 'Bank Contact Details', 'Download Documents'];
const plan = (id, name, months, priceInr, originalPriceInr, discountPercent, badge = null) => ({ id, name, durationMonths: months, priceInr, originalPriceInr, discountPercent, badge, features: FEATURES, accountType: 'PREMIUM' });
const PUBLISHED = { available: true, currency: 'INR', checkoutAvailable: true, taxNote: null, includes: [], terms: [],
  plans: [plan('1-month', '1 Month', 1, 1200, 1500, 20), plan('3-months', '3 Months', 3, 2000, 3500, 43), plan('6-months', '6 Months', 6, 3500, 6000, 42, 'Most Popular'), plan('1-year', '1 Year', 12, 6000, 12000, 50)] };
const ORDER = { id: `ahp_${'a'.repeat(32)}`, razorpayOrderId: 'order_Test0001', keyId: 'rzp_test_public01', amount: 350000, currency: 'INR', plan: { id: '6-months', name: '6 Months', durationMonths: 6 } };
const STATUS = (status, over = {}) => ({ id: ORDER.id, status, plan: ORDER.plan, amount: 350000, currency: 'INR', accessStartsAt: null, accessEndsAt: null, ...over });
const PAID = STATUS('paid', { accessStartsAt: new Date(Date.now() - 1000).toISOString(), accessEndsAt: new Date(Date.now() + 182 * 864e5).toISOString() });
const REPORT = { razorpay_payment_id: 'pay_Test0001', razorpay_order_id: 'order_FromBrowser', razorpay_signature: 'f'.repeat(64) };
const httpError = (status, message = 'refused') => Object.assign(new Error(message), { status });

let access; let published; let opened; let verify; let orderStatus; let finish;
const { refreshPricing } = await import('@/config/pricing');
const { RESULT_POLL } = await import('@/pages/PaymentResult');
beforeEach(() => {
  Object.assign(auth, { status: 'signedIn', isAuthenticated: true, user: FREE });
  access = async () => ({ data: { allowed: true, mode: 'live' } });
  published = PUBLISHED; refreshPricing(); refreshSession.mockClear();
  Object.assign(RESULT_POLL, { delayMs: 5, tries: 24 });
  opened = []; finish = (o) => o.handler(REPORT);
  verify = async () => ({ data: PAID }); orderStatus = async () => ({ data: PAID });
  window.Razorpay = class { constructor(o) { this.o = o; this.on = (name, fn) => { o.events = { ...o.events, [name]: fn }; }; opened.push(o); } open() { setTimeout(() => finish(this.o), 0); } };
  api.get.mockReset().mockImplementation(async (url) => (url === '/pricing' ? { data: published } : url === '/payments/access' ? access() : orderStatus(url)));
  api.post.mockReset().mockImplementation(async (url, body) => (url === '/payments/orders' ? { data: ORDER } : verify(body)));
});

const { default: Pricing } = await import('@/pages/Pricing');
const { default: Checkout } = await import('@/pages/Checkout');
const { default: PaymentResult } = await import('@/pages/PaymentResult');
const { fromApi, PRICING } = await import('@/config/pricing');
const { purchasePlan } = await import('@/services/paymentService');

function Where() { const l = useLocation(); return <output data-testid="where">{l.pathname + l.search}</output>; }
const show = (path, state) => render(
  <MemoryRouter initialEntries={[state ? { pathname: path.split('?')[0], search: path.includes('?') ? `?${path.split('?')[1]}` : '', state } : path]}>
    <Routes>
      <Route path="/pricing" element={<Pricing />} />
      <Route path="/checkout/:planId" element={<Checkout />} />
      <Route path="/payment/result" element={<PaymentResult />} />
      <Route path="/login" element={<p>Login page</p>} />
    </Routes>
    <Where />
  </MemoryRouter>,
);
const where = () => screen.getByTestId('where').textContent;
const orderGets = () => api.get.mock.calls.filter(([u]) => u.startsWith('/payments/orders/')).length;
const pay = async () => userEvent.setup().click(await screen.findByRole('button', { name: 'Pay ₹3,500' }));
const quick = { tries: 2, delayMs: 1 };

describe('test mode', () => {
  const TESTERS = { ...PUBLISHED, checkoutAvailable: false, checkoutRestricted: true };
  test('named testers: the buttons and the payment open, with a TEST MODE notice', async () => {
    published = TESTERS; access = async () => ({ data: { allowed: true, mode: 'test' } });
    show('/pricing');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Join Membership: 6 Months' }));
    expect(await screen.findByRole('button', { name: 'Pay ₹3,500' })).toBeTruthy();
    expect(screen.getByText('TEST MODE')).toBeTruthy();
  });
  test('everyone else sees "coming soon", also when the check fails', async () => {
    published = TESTERS;
    for (const a of [async () => ({ data: { allowed: false, mode: 'test' } }), async () => { throw httpError(503); }]) {
      access = a; refreshPricing();
      const { unmount } = show('/checkout/6-months');
      expect(await screen.findByText('Online payment is coming soon')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
      unmount();
    }
    Object.assign(auth, { status: 'signedOut', isAuthenticated: false, user: null }); api.get.mockClear(); refreshPricing();
    show('/pricing');
    await screen.findByText(/Online payment is coming soon\. You can compare/);
    expect(api.get.mock.calls.some(([u]) => u === '/payments/access')).toBe(false);
  });
  test('live: no test notice', async () => {
    show('/checkout/6-months');
    await screen.findByRole('button', { name: 'Pay ₹3,500' });
    expect(screen.queryByText('TEST MODE')).toBeNull();
  });
  test('refunded payment: says Premium ended, and refreshes the session', async () => {
    orderStatus = async () => ({ data: STATUS('refunded', { mode: 'test', refundedAmount: 350000 }) });
    show(`/payment/result?order=${ORDER.id}`);
    expect(await screen.findByText('Payment refunded')).toBeTruthy();
    expect(screen.getByText('TEST MODE')).toBeTruthy();
    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
  });
  test('payment history: own payments with status and TEST label; nothing while payments are off', async () => {
    const { default: PaymentHistory } = await import('@/components/pricing/PaymentHistory');
    orderStatus = async () => ({ data: [{ ...PAID, mode: 'test' }, STATUS('refunded', { id: 'ahp_2', mode: 'live', refundedAmount: 350000 })] });
    const { unmount } = render(<MemoryRouter><PaymentHistory /></MemoryRouter>);
    expect(await screen.findByText('Paid')).toBeTruthy(); expect(screen.getByText('Refunded')).toBeTruthy(); expect(screen.getAllByText('Test')).toHaveLength(1);
    unmount();
    orderStatus = async () => { throw httpError(503); };
    render(<MemoryRouter><PaymentHistory /></MemoryRouter>);
    await new Promise((r) => { setTimeout(r, 20); });
    expect(screen.queryByText('Your payments')).toBeNull();
  });
});

describe('Pricing → Checkout', () => {
  test('Join Membership opens that plan\'s checkout: price, original price, discount, duration and features', async () => {
    show('/pricing');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Join Membership: 6 Months' }));
    await waitFor(() => expect(where()).toBe('/checkout/6-months'));
    expect((await screen.findByTestId('checkout-price')).textContent).toBe('₹3,500');
    expect(screen.getByText('₹6,000')).toBeTruthy();
    expect(screen.getByText('42% off')).toBeTruthy();
    expect(screen.getByText('Full access for 6 months')).toBeTruthy();
    for (const f of FEATURES) expect(screen.getByText(f)).toBeTruthy();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('signed out: Join Membership goes to login first and comes back to that plan; no order is created', async () => {
    Object.assign(auth, { status: 'signedOut', isAuthenticated: false, user: null });
    show('/pricing');
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Join Membership: 6 Months' }));
    await waitFor(() => expect(where()).toBe('/login?next=%2Fcheckout%2F6-months'));
    expect(api.post).not.toHaveBeenCalled();
  });

  test('signed out: the plan is shown, sign-in and registration both come back to it, no order is created', async () => {
    Object.assign(auth, { status: 'signedOut', isAuthenticated: false, user: null });
    show('/checkout/6-months');
    expect(await screen.findByText('Sign in to continue')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Create an account' }).getAttribute('href')).toBe('/register?next=%2Fcheckout%2F6-months');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Log in to continue' }));
    await waitFor(() => expect(where()).toBe('/login?next=%2Fcheckout%2F6-months'));
    expect(api.post).not.toHaveBeenCalled();
  });

  test('payments off: the plan is shown with "coming soon" and no pay button', async () => {
    published = { ...PUBLISHED, checkoutAvailable: false };
    show('/checkout/6-months');
    expect(await screen.findByText('Online payment is coming soon')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
  });

  test('a plan that is no longer offered says so', async () => {
    show('/checkout/gold-forever');
    expect(await screen.findByText("This plan isn't available")).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Pay/ })).toBeNull();
  });

  test('already Premium: told the new plan starts when the current one ends', async () => {
    auth.user = { ...FREE, accountType: 'PREMIUM', planExpiry: '2027-02-10 10:00:00' };
    show('/checkout/6-months');
    expect(await screen.findByText('You already have Premium')).toBeTruthy();
  });
});

describe('Checkout → payment → result page', () => {
  test('success: plan id only (never an amount) → verified by the backend → success page, session refreshed', async () => {
    show('/checkout/6-months'); await pay();
    expect(await screen.findByText('Payment successful')).toBeTruthy();
    expect(where()).toBe(`/payment/result?order=${ORDER.id}`);
    expect(api.post.mock.calls[0].slice(0, 2)).toEqual(['/payments/orders', { planId: '6-months' }]);
    expect(api.post.mock.calls[1].slice(0, 2)).toEqual(['/payments/verify', { orderId: ORDER.id, paymentId: 'pay_Test0001', signature: 'f'.repeat(64) }]);
    expect(opened[0]).toMatchObject({ key: 'rzp_test_public01', order_id: 'order_Test0001', amount: 350000 });
    expect(screen.getByText(/Premium is active until/)).toBeTruthy();
    expect(screen.getByText(ORDER.id)).toBeTruthy();
    await waitFor(() => expect(refreshSession).toHaveBeenCalledTimes(1));
  });

  test('Razorpay reports success but the backend refuses: no success, "not confirmed" with the reason', async () => {
    verify = async () => { throw httpError(400, 'We could not verify this payment.'); };
    orderStatus = async () => ({ data: STATUS('pending') });
    show('/checkout/6-months'); await pay();
    expect(await screen.findByText('Payment not confirmed')).toBeTruthy();
    expect(screen.getByText('We could not verify this payment.')).toBeTruthy();
    expect(screen.queryByText('Payment successful')).toBeNull();
    expect(refreshSession).not.toHaveBeenCalled();
  });

  test('window closed with nothing paid: "not completed", try again goes back to the same plan, no polling', async () => {
    finish = (o) => o.modal.ondismiss();
    orderStatus = async () => ({ data: STATUS('pending') });
    show('/checkout/6-months'); await pay();
    expect(await screen.findByText('Payment not completed')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Try again' }).getAttribute('href')).toBe('/checkout/6-months');
    const asked = orderGets();
    await new Promise((r) => { setTimeout(r, 40); });
    expect(orderGets()).toBe(asked);
  });

  test('failed payment: failure page, no Premium, try again', async () => {
    finish = (o) => o.modal.ondismiss();
    orderStatus = async () => ({ data: STATUS('failed') });
    show('/checkout/6-months'); await pay();
    expect(await screen.findByText('Payment failed')).toBeTruthy();
    expect(screen.getByText(/no Premium was added/)).toBeTruthy();
    expect(refreshSession).not.toHaveBeenCalled();
  });

  test('payment.failed, then closed: failure page with Razorpay\'s reason, even before the webhook arrives', async () => {
    finish = (o) => { o.events['payment.failed']({ error: { description: 'Your card was declined.' } }); o.modal.ondismiss(); };
    orderStatus = async () => ({ data: STATUS('pending') });
    show('/checkout/6-months'); await pay();
    expect(await screen.findByText('Payment failed')).toBeTruthy();
    expect(screen.getByText('Your card was declined.')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Try again' }).getAttribute('href')).toBe('/checkout/6-months');
  });

  test('payment.failed, then a second try in the same window succeeds: success', async () => {
    finish = (o) => { o.events['payment.failed']({ error: { description: 'Your card was declined.' } }); o.handler(REPORT); };
    show('/checkout/6-months'); await pay();
    expect(await screen.findByText('Payment successful')).toBeTruthy();
    expect(screen.queryByText('Your card was declined.')).toBeNull();
  });

  test('pending payment: the result page keeps asking and shows success once the backend confirms it', async () => {
    let n = 0;
    orderStatus = async () => ({ data: (n += 1) < 4 ? STATUS('pending') : PAID });
    show(`/payment/result?order=${ORDER.id}`);
    expect(await screen.findByText("We're confirming your payment")).toBeTruthy();
    expect(await screen.findByText('Payment successful')).toBeTruthy();
    expect(n).toBe(4);
  });

  test('a plan bought while Premium runs: shows when it starts and ends', async () => {
    orderStatus = async () => ({ data: { ...PAID, accessStartsAt: '2099-02-10T10:00:00.000Z', accessEndsAt: '2099-08-10T10:00:00.000Z' } });
    show(`/payment/result?order=${ORDER.id}`);
    expect(await screen.findByText(/It starts on/)).toBeTruthy();
  });

  test('result page while signed out: asks to log in and comes back to the same payment', async () => {
    Object.assign(auth, { status: 'signedOut', isAuthenticated: false, user: null });
    show(`/payment/result?order=${ORDER.id}`);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Log in' }));
    await waitFor(() => expect(where()).toBe(`/login?next=${encodeURIComponent(`/payment/result?order=${ORDER.id}`)}`));
    expect(orderGets()).toBe(0);
  });

  test('another account\'s order (404) or a bad id: nothing about it is shown', async () => {
    orderStatus = async () => { throw httpError(404, 'Not found'); };
    show(`/payment/result?order=${ORDER.id}`);
    expect(await screen.findByText("We couldn't find this payment")).toBeTruthy();
  });
});

describe('purchasePlan', () => {
  test('no answer from verify: asks the backend again, and "paid" comes from there', async () => {
    verify = async () => { throw httpError(503); };
    orderStatus = async () => ({ data: PAID });
    const r = await purchasePlan({ planId: '6-months', poll: quick });
    expect(r.status).toBe('paid'); expect(r.orderId).toBe(ORDER.id);
  });
  test('still unconfirmed: pending with the order id, never paid', async () => {
    verify = async () => ({ data: STATUS('pending') });
    orderStatus = async () => ({ data: STATUS('pending') });
    expect(await purchasePlan({ planId: '6-months', poll: quick })).toEqual({ status: 'pending', orderId: ORDER.id });
  });
  test('window closed after a payment that did go through: the backend decides', async () => {
    finish = (o) => o.modal.ondismiss();
    orderStatus = async () => ({ data: PAID });
    expect((await purchasePlan({ planId: '6-months', poll: quick })).status).toBe('paid');
  });
  test('a refusal carries the order id', async () => {
    verify = async () => { throw httpError(409, 'conflict'); };
    await expect(purchasePlan({ planId: '6-months', poll: quick })).rejects.toMatchObject({ status: 409, orderId: ORDER.id });
  });
});

describe('fromApi', () => {
  test('nothing published: the static page, no price and checkout off', () => {
    expect(fromApi({ available: false })).toBe(PRICING);
    expect(PRICING.checkout.enabled).toBe(false);
  });
  test('prices published but payments off: checkout stays off', () => {
    expect(fromApi({ ...PUBLISHED, checkoutAvailable: false }).checkout.enabled).toBe(false);
  });
});
