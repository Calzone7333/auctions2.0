// Public Pricing page: everything comes from GET /api/pricing (plans published by an admin). No amount is hard-coded
// in the frontend, nothing is invented while loading or when nothing is published, and there is no Contact-us fallback.
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const auth = { isAuthenticated: false, user: null };
vi.mock('@/context/AuthContext', () => ({ useAuth: () => auth }));
const api = { get: vi.fn(), post: vi.fn() };
vi.mock('@/services/api', () => ({ api }));

const { default: Pricing } = await import('@/pages/Pricing');
const { PRICING, fromApi, refreshPricing, planView } = await import('@/config/pricing');

const PUBLISHED = {
  available: true, currency: 'INR', checkoutAvailable: false, updatedAt: '2026-12-28 10:00:00',
  plans: [
    { id: 'monthly', name: 'Monthly', durationMonths: 1, priceInr: 499, originalPriceInr: 998, discountPercent: 50, description: 'One month of access', features: ['All auction details', 'Bank notices'], badge: null },
    { id: 'yearly', name: 'Yearly', durationMonths: 12, priceInr: 3999, description: null, features: [], badge: 'Most popular' },
  ],
};
const show = () => render(<MemoryRouter initialEntries={['/pricing']}><Pricing /></MemoryRouter>);

beforeEach(() => { refreshPricing(); api.get.mockReset(); Object.assign(auth, { isAuthenticated: false, user: null, status: 'signedOut' }); });

describe('Pricing page', () => {
  test('shows the published plans: amount, duration, per month, description, features and badge', async () => {
    api.get.mockResolvedValue({ data: PUBLISHED });
    show();
    expect(await screen.findByText('₹499')).toBeTruthy();
    expect(screen.getByText('₹3,999')).toBeTruthy();
    expect(screen.getByText('₹333/month')).toBeTruthy();
    expect(screen.getAllByText(/\/month$/).length).toBe(1); // not on the one-month plan
    const struck = screen.getByText('₹998');
    expect(struck.tagName).toBe('S');
    expect(screen.getByText('50% off')).toBeTruthy();
    expect(screen.getAllByText('Membership').length).toBe(2);
    expect(document.querySelectorAll('#plans s').length).toBe(1); // no original price, no discount
    expect(screen.getByText('One month of access')).toBeTruthy();
    expect(screen.getByText('Bank notices')).toBeTruthy();
    expect(screen.getByText('Most popular')).toBeTruthy();
    expect(screen.getByText(/for 1 year/)).toBeTruthy();
    expect(api.get).toHaveBeenCalledWith('/pricing');
  });

  test('payments off: no Contact-us fallback, a disabled button and a plain note', async () => {
    api.get.mockResolvedValue({ data: PUBLISHED });
    show();
    const btn = await screen.findByRole('button', { name: 'Join Membership: Monthly' });
    expect(btn.disabled).toBe(true);
    expect(screen.getAllByText('Online payment coming soon').length).toBe(2);
    expect(screen.getByText(/Online payment is coming soon/)).toBeTruthy();
    expect(screen.queryByText(/contact us for subscription details/i)).toBeNull();
    expect(screen.queryByRole('link', { name: /^contact us$/i })).toBeNull();
  });

  test('four plans: each card has its own colour, side by side on desktop', async () => {
    const four = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, name: `Plan ${id}`, durationMonths: i + 1, priceInr: 100 + i, features: [], badge: i === 2 ? 'Most Popular' : null }));
    api.get.mockResolvedValue({ data: { ...PUBLISHED, plans: four } });
    show();
    const bands = [];
    for (const p of four) bands.push((await screen.findByRole('heading', { name: p.name })).parentElement.className.match(/\bbg-\S+/)[0]);
    expect(new Set(bands).size).toBe(4);
    expect(bands[2]).toBe('bg-accent-400');
    expect(document.querySelector('#plans > div').className).toMatch(/xl:grid-cols-4/);
  });

  test('nothing published → says so, shows no amount and no plan cards', async () => {
    api.get.mockResolvedValue({ data: { available: false, reason: 'not_approved', checkoutAvailable: false } });
    show();
    expect(await screen.findByText('Subscription plans will be listed here soon')).toBeTruthy();
    expect(within(document.querySelector('#plans')).queryByText(/₹/)).toBeNull();
    expect(screen.getByText('Free')).toBeTruthy();
  });

  test('loading shows placeholders, never an amount; an error offers a retry that reloads', async () => {
    let resolve;
    api.get.mockReturnValueOnce(new Promise((r) => { resolve = r; }));
    show();
    expect(document.querySelector('#plans').getAttribute('aria-busy')).toBe('true');
    expect(screen.queryByText(/₹/)).toBeNull();
    resolve(Promise.reject(new Error('offline')));
    const retry = await screen.findByRole('button', { name: 'Try again' });
    api.get.mockResolvedValue({ data: PUBLISHED });
    await userEvent.setup().click(retry);
    expect(await screen.findByText('₹499')).toBeTruthy();
  });

  test('active Premium: status and end date, no purchase cards; the plans open only to extend', async () => {
    Object.assign(auth, { isAuthenticated: true, status: 'signedIn', user: { accountType: 'PREMIUM', planExpiry: '2027-01-29 12:28:36' } });
    api.get.mockResolvedValue({ data: { ...PUBLISHED, checkoutAvailable: true } });
    show();
    const panel = await screen.findByTestId('membership-panel');
    expect(panel.textContent).toMatch(/Premium is active/);
    expect(panel.textContent).toMatch(/29 Jan 2027/);
    await vi.waitFor(() => expect(api.get).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(document.querySelector('#plans')).toBeNull();
    expect(screen.queryByText('₹499')).toBeNull();
    expect(screen.queryByRole('button', { name: /Join Membership/ })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Extend membership' }));
    expect(await screen.findByText('₹499')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Extend membership: Monthly' })).toBeTruthy();
    expect(screen.getByText(/starts when your current membership ends/)).toBeTruthy();
  });

  test('expired or refunded (the backend says FREE again): the plans are back, no membership panel', async () => {
    Object.assign(auth, { isAuthenticated: true, status: 'signedIn', user: { accountType: 'FREE', planExpiry: null } });
    api.get.mockResolvedValue({ data: PUBLISHED });
    show();
    expect(await screen.findByText('₹499')).toBeTruthy();
    expect(screen.getByText('Your plan: Free')).toBeTruthy();
    expect(screen.queryByTestId('membership-panel')).toBeNull();
  });

  test('while the session is still being checked no purchase card flashes up', async () => {
    auth.status = 'checking';
    api.get.mockResolvedValue({ data: PUBLISHED });
    show();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByText('₹499')).toBeNull();
    expect(document.querySelector('#plans').getAttribute('aria-busy')).toBe('true');
  });

  test('one plan is laid out narrow and centred, not stretched across four columns', async () => {
    api.get.mockResolvedValue({ data: { ...PUBLISHED, plans: [PUBLISHED.plans[0]] } });
    show();
    await screen.findByText('₹499');
    expect(document.querySelector('#plans > div').className).toMatch(/max-w-md/);
  });
});

describe('config/pricing.js holds no plans or amounts', () => {
  test('the static config has no plans', () => {
    expect(PRICING.plans).toEqual([]);
    expect(JSON.stringify(PRICING)).not.toMatch(/₹|\d{3,}/);
  });
  test('fromApi keeps only well-formed plans and maps features and badge', () => {
    const d = fromApi({ ...PUBLISHED, plans: [...PUBLISHED.plans, { id: 'bad', name: 'Bad', durationMonths: 1, priceInr: -5 }, { id: 'x', name: 'Float', durationMonths: 1, priceInr: 9.5 }] });
    expect(d.plans.map((p) => p.id)).toEqual(['monthly', 'yearly']);
    expect(d.plans[0].features).toEqual(['All auction details', 'Bank notices']);
    expect(d.plans[1].badge).toBe('Most popular');
    expect(fromApi({ available: true, plans: [{ id: 'bad', priceInr: 0 }] })).toBe(PRICING);
  });
  test('planView derives per-month, duration label and best value', () => {
    const plans = fromApi(PUBLISHED).plans;
    expect(planView(plans[1], plans)).toMatchObject({ perMonth: 333, durationLabel: '1 year', bestValue: true });
    expect(planView({ ...plans[0], months: 24 }, [plans[0]]).durationLabel).toBe('2 years');
  });
});
